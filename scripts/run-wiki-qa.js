"use strict";

/**
 * CLI：node scripts/run-wiki-qa.js --input <wiki集合> [--limit N] [--files a.md,b.md] [--overwrite]
 * 可选 LLM 生成层：默认读取本地 server/state.json 的 models.primary / llm 配置；
 * 传入 --no-llm 可强制使用确定性模板基线。提取参数仍只使用代码默认值 + 显式参数。
 */

const path = require("path");
const pipeline = require("../server/pipeline");
const { DEFAULT_OPTIONS, loadState, resolveLlmConfig } = require("../server/state");

function usage() {
  console.log(`用法:
  node scripts/run-wiki-qa.js --input <wiki集合或markdown目录> [选项]

选项:
  --input <dir>               wiki 集合目录（含 markdown/）；位置参数亦可
  --output <dir>              输出 qa 目录（缺省按 README 约定推导）
  --limit <N>                 只处理按文件名排序的前 N 条（0=全部）
  --files <a.md,b.md>         只处理指定条目（逗号或 | 分隔；与 --limit 互斥优先）
  --overwrite                 覆盖已有 <条目>-qa.jsonl；0 QA 时清除陈旧文件
  --no-combined               不写 qa-all.jsonl
  --no-overview               不生成 overview*.md 审阅总览
  --llm                       显式启用 LLM 生成层（默认：本地 state.json 已配置则启用）
  --no-llm                    强制确定性模板基线，不调用 LLM
  --concurrency <N>           LLM 单条目内并发请求数
  --entry-concurrency <N>     条目级并发处理数（多条目同时跑；默认 1）
  --verify / --no-verify      生成后是否用 judge 模型复核（默认读取 state.json，默认开启）
  --language <all|en|nl|fr|zh>   条目语言过滤
  --question-language <auto|en|nl|fr|zh> 问题语言（--no-llm 基线）
  --min-def <N> --min-lead <N> --min-section <N> --min-term <N>
  --max-answer <N>            单条答案超过此长度时按段落/句子拆分（0=不拆）
  --max-qa <N>                每条最多 QA 数（0=不限制）
  --max-paragraph <N>         超长段落按句群切分阈值（默认 1000）
  --min-domain <0..3>         条目领域相关性阈值（默认 2；0=不过滤）
  --deadline <YYYY-MM-DD>     修订时间早于此日期的来源标记为过时并跳过
  --no-definitions --no-lead --no-sections --no-glossary
  --help
`);
}

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") args.help = true;
    else if (a === "--overwrite") args.overwrite = true;
    else if (a === "--no-combined") args.combined = false;
    else if (a === "--no-overview") args.overview = false;
    else if (a === "--no-definitions") args.includeDefinitions = false;
    else if (a === "--no-lead") args.includeLead = false;
    else if (a === "--no-sections") args.includeSections = false;
    else if (a === "--no-glossary") args.includeGlossary = false;
    else if (a === "--llm") args.llm = true;
    else if (a === "--no-llm") args.llm = false;
    else if (a === "--verify") args.verify = true;
    else if (a === "--no-verify") args.verify = false;
    else if (a.startsWith("--")) {
      const key = a.slice(2);
      const val = argv[++i];
      args[key] = val;
    } else args._.push(a);
  }
  return args;
}

async function main() {
  const a = parseArgs(process.argv.slice(2));
  if (a.help) return usage();
  const inputRoot = String(a.input || a._[0] || "").trim();
  if (!inputRoot) {
    usage();
    process.exitCode = 1;
    return;
  }
  const opts = { ...DEFAULT_OPTIONS };
  if (a.language) opts.language = a.language;
  if (a["question-language"]) opts.questionLanguage = a["question-language"];
  if (a["min-def"] != null) opts.minDefinitionChars = Number(a["min-def"]);
  if (a["min-lead"] != null) opts.minLeadChars = Number(a["min-lead"]);
  if (a["min-section"] != null) opts.minSectionChars = Number(a["min-section"]);
  if (a["min-term"] != null) opts.minTermChars = Number(a["min-term"]);
  if (a["max-answer"]) opts.maxAnswerChars = Number(a["max-answer"]);
  if (a["max-qa"]) opts.maxQaPerArticle = Number(a["max-qa"]);
  if (a["max-paragraph"] != null) opts.maxParagraphChars = Math.max(300, Number(a["max-paragraph"]) || 1000);
  if (a["min-domain"] != null) opts.minDomainScore = Math.max(0, Math.min(3, Math.floor(Number(a["min-domain"]) || 0)));
  if (a.deadline != null) opts.deadline = String(a.deadline || "").trim();
  if (a.includeDefinitions === false) opts.includeDefinitions = false;
  if (a.includeLead === false) opts.includeLead = false;
  if (a.includeSections === false) opts.includeSections = false;
  if (a.includeGlossary === false) opts.includeGlossary = false;

  let llm = resolveLlmConfig(loadState().settings);
  if (a.llm === false) {
    llm = { ...llm, enabled: false, reason: "--no-llm" };
  } else if (a.llm === true && !llm.enabled) {
    console.warn(`! 已指定 --llm 但 LLM 不可用：${llm.reason || "未配置"}；回退到确定性规则基线。`);
  }
  if (a.concurrency != null) llm = { ...llm, concurrency: Math.max(1, Math.min(16, Number(a.concurrency) || 4)) };
  if (a.verify != null) llm = { ...llm, verify: !!a.verify };
  const entryConcurrency = a["entry-concurrency"] != null ? Math.max(1, Math.min(32, Math.floor(Number(a["entry-concurrency"]) || 1))) : 1;

  const files =
    a.files != null
      ? String(a.files)
          .split(/[,|]/)
          .map((x) => x.trim())
          .filter(Boolean)
      : null;

  const limit = a.limit != null ? Math.max(0, Number(a.limit) || 0) : 0;
  const overwrite = !!a.overwrite;
  const writeCombined = a.combined != null ? a.combined !== false : true;
  const writeOverview = !(a.overview === false);

  try {
    const result = await pipeline.processInput({
      inputRoot,
      outputDir: a.output || "",
      options: opts,
      limit,
      overwrite,
      writeCombined,
      writeOverview,
      llm,
      files,
      entryConcurrency,
      log: (line) => console.log(line),
    });
    console.log("\n=== 完成 ===");
    console.log(`输出目录: ${result.outputDir}`);
    console.log(
      `检查条目: ${result.processedFiles}/${result.totalFiles} | QA 文件: ${result.qaFiles} | QA: ${result.qaTotal}`
    );
    if (result.llm) {
      console.log(
        `生成方式: ${
          result.llm.enabled
            ? `LLM ${result.llm.generator.modelId || result.llm.generator.modelName}${result.llm.verify ? " + judge 复核" : ""}`
            : `确定性规则基线${result.llm.reason ? "（" + result.llm.reason + "）" : ""}`
        }`
      );
    }
    if (result.combinedPath) console.log(`合并文件: ${result.combinedPath}`);
    if (result.overview && result.overview.index)
      console.log(`overview: ${path.join(result.outputDir, result.overview.index)}（${result.overview.part_count} 部）`);
    console.log(`manifest: ${result.manifestPath}`);
  } catch (e) {
    console.error("失败: " + (e && e.message ? e.message : e));
    process.exitCode = 1;
  }
}

main();

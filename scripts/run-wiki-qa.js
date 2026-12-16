"use strict";

/**
 * CLI：node scripts/run-wiki-qa.js --input <wiki集合> [--output <dir>] [--limit N] [--overwrite]
 * 也可直接：node scripts/run-wiki-qa.js "/Users/xsc/d/wiki/costal wiki" --limit 10
 */

const path = require("path");
const pipeline = require("../server/pipeline");
const { DEFAULT_SETTINGS, DEFAULT_OPTIONS } = require("../server/state");

function usage() {
  console.log(`用法:
  node scripts/run-wiki-qa.js --input <wiki集合或markdown目录> [选项]

选项:
  --input <dir>               wiki 集合目录（含 markdown/）；位置参数亦可
  --output <dir>              输出 qa 目录（缺省按 README 约定推导）
  --limit <N>                 只处理按文件名排序的前 N 条（0=全部）
  --overwrite                 覆盖已有 <条目>-qa.jsonl；0 QA 时清除陈旧文件
  --no-combined               不写 qa-all.jsonl
  --no-overview               不生成 overview*.md 审阅总览
  --language <all|en|nl|fr>   条目语言过滤
  --question-language <auto|en|nl|fr> 问题语言
  --min-def <N> --min-lead <N> --min-section <N> --min-term <N>
  --max-answer <N>            单条答案超过此长度时按段落/句子拆分（0=不拆）
  --max-qa <N>                每条最多 QA 数（0=不限制）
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
  if (a.includeDefinitions === false) opts.includeDefinitions = false;
  if (a.includeLead === false) opts.includeLead = false;
  if (a.includeSections === false) opts.includeSections = false;
  if (a.includeGlossary === false) opts.includeGlossary = false;

  // CLI 只使用代码默认值 + 显式参数，不继承 Web UI 的 state.json，保证可复现。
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
      log: (line) => console.log(line),
    });
    console.log("\n=== 完成 ===");
    console.log(`输出目录: ${result.outputDir}`);
    console.log(`检查条目: ${result.processedFiles}/${result.totalFiles} | QA 文件: ${result.qaFiles} | QA: ${result.qaTotal}`);
    if (result.combinedPath) console.log(`合并文件: ${result.combinedPath}`);
    if (result.overview && result.overview.index) console.log(`overview: ${path.join(result.outputDir, result.overview.index)}（${result.overview.part_count} 部）`);
    console.log(`manifest: ${result.manifestPath}`);
  } catch (e) {
    console.error("失败: " + (e && e.message ? e.message : e));
    process.exitCode = 1;
  }
}

main();

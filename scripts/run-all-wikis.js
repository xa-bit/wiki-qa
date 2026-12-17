"use strict";

/**
 * 全量运行：对 wiki 根目录下所有有效集合（排除 Scholarpedia 与空集合）执行 wiki-qa。
 * 默认使用本地 server/state.json 的 LLM 配置；已有 <条目>-qa.jsonl 默认跳过（可续跑），
 * 需要重跑时加 --overwrite。
 *
 * 用法：
 *   node scripts/run-all-wikis.js [--wiki-root /Users/xsc/d/wiki] [--out-root /Users/xsc/d/try/wiki]
 *        [--concurrency 4] [--entry-concurrency 8] [--limit 0] [--overwrite]
 *        [--only "集合名"] [--no-llm] [--no-verify]
 */

const fs = require("fs");
const path = require("path");
const pipeline = require("../server/pipeline");
const { loadState, resolveLlmConfig } = require("../server/state");

const DEFAULT_WIKI_ROOT = "/Users/xsc/d/wiki";
const DEFAULT_OUT_ROOT = "/Users/xsc/d/try/wiki";
const EXCLUDED_COLLECTIONS = new Set(["scholarpedia"]);

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") args.help = true;
    else if (a === "--overwrite") args.overwrite = true;
    else if (a === "--no-llm") args.noLlm = true;
    else if (a === "--no-verify") args.noVerify = true;
    else if (a === "--parallel") args.parallel = true;
    else if (a.startsWith("--")) args[a.slice(2)] = argv[++i];
  }
  return args;
}

function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function listCollections(wikiRoot) {
  if (!isDir(wikiRoot)) throw new Error("wiki 根目录不存在: " + wikiRoot);
  return fs
    .readdirSync(wikiRoot, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith("."))
    .map((e) => e.name)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function countMarkdown(wikiRoot, collection) {
  const dir = path.join(wikiRoot, collection, "markdown");
  if (!isDir(dir)) return 0;
  return fs.readdirSync(dir).filter((f) => /\.md$/i.test(f)).length;
}

async function main() {
  const a = parseArgs(process.argv.slice(2));
  if (a.help) {
    console.log(`用法: node scripts/run-all-wikis.js [--wiki-root DIR] [--out-root DIR] [--concurrency 4] [--entry-concurrency 8] [--parallel] [--limit 0] [--overwrite] [--only COLLECTION] [--exclude A,B] [--no-llm] [--no-verify]`);
    return;
  }
  const wikiRoot = path.resolve(String(a["wiki-root"] || DEFAULT_WIKI_ROOT));
  const outRoot = path.resolve(String(a["out-root"] || DEFAULT_OUT_ROOT));
  const only = a.only ? String(a.only) : "";
  const excludeList = a.exclude ? String(a.exclude).split(",").map((x) => x.trim()).filter(Boolean) : [];
  const limit = a.limit != null ? Math.max(0, Number(a.limit) || 0) : 0;

  let llm = resolveLlmConfig(loadState().settings);
  if (a.noLlm) llm = { ...llm, enabled: false, reason: "--no-llm" };
  if (a.concurrency != null) llm = { ...llm, concurrency: Math.max(1, Math.min(16, Number(a.concurrency) || 4)) };
  if (a.noVerify) llm = { ...llm, verify: false };

  const entryConcurrency = a["entry-concurrency"] != null ? Math.max(1, Math.min(64, Math.floor(Number(a["entry-concurrency"]) || 1))) : Math.max(1, Number(llm.concurrency) || 4);
  const options = { ...pipeline.defaultOptions() };
  fs.mkdirSync(outRoot, { recursive: true });

  const all = listCollections(wikiRoot);
  const excluded = all.filter((c) => EXCLUDED_COLLECTIONS.has(c.toLowerCase()));
  const collections = all.filter(
    (c) => !EXCLUDED_COLLECTIONS.has(c.toLowerCase()) && !excludeList.includes(c) && (!only || c === only)
  );

  console.log(`已排除集合: ${excluded.join(", ") || "（无）"}`);
  console.log(`LLM: ${llm.enabled ? `${llm.generator && llm.generator.modelId} @ ${llm.generator && llm.generator.endpoint}（verify=${llm.verify}，concurrency=${llm.concurrency}，entryConcurrency=${entryConcurrency}）` : `未启用（${llm.reason || "确定性基线"}）`}`);

  const report = {
    started_at: new Date().toISOString(),
    generated_at: null,
    wiki_root: wikiRoot,
    out_root: outRoot,
    excluded_collections: excluded,
    options,
    entry_concurrency: entryConcurrency,
    llm: pipeline.publicLlmConfig(llm),
    collections: [],
  };
  const reportPath = path.join(outRoot, "all-wikis-manifest.json");
  const save = () => {
    report.generated_at = new Date().toISOString();
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n", "utf8");
  };

  const parallel = !!a.parallel;
  const slotByCollection = new Map(collections.map((c, i) => [c, i]));
  const results = new Array(collections.length).fill(null);
  async function runCollection(collection) {
    const mdCount = countMarkdown(wikiRoot, collection);
    if (!mdCount) {
      console.log(`○ ${collection}: 空集合（0 个 markdown），跳过`);
      return { collection, skipped: "empty_collection", markdown_files: 0, qa_total: 0 };
    }
    const outDir = path.join(outRoot, collection, "qa");
    const started = Date.now();
    console.log(`=== ${collection}（${mdCount} 个 markdown）→ ${outDir} ===`);
    try {
      const r = await pipeline.processInput({
        inputRoot: path.join(wikiRoot, collection),
        outputDir: outDir,
        options,
        limit,
        overwrite: !!a.overwrite,
        writeCombined: true,
        writeOverview: true,
        llm,
        entryConcurrency,
        log: (line) => {
          if (/^[✗]/.test(line)) console.log(`[${collection}] ${line}`);
        },
      });
      const elapsed = Math.round((Date.now() - started) / 100) / 10;
      console.log(`→ ${collection}: ${r.qaTotal} QA / ${r.processedFiles} entries，${elapsed}s`);
      return {
        collection,
        markdown_files: mdCount,
        processed_files: r.processedFiles,
        qa_files: r.qaFiles,
        qa_total: r.qaTotal,
        output_dir: outDir,
        elapsed_seconds: elapsed,
        manifest: r.manifestPath,
      };
    } catch (e) {
      console.log(`✗ ${collection}: ${e.message}`);
      return { collection, markdown_files: mdCount, error: e.message };
    }
  }
  const runOneAndSave = async (collection) => {
    const rec = await runCollection(collection);
    results[slotByCollection.get(collection)] = rec;
    const ordered = results.filter(Boolean);
    report.collections = ordered.slice();
    save();
    return rec;
  };
  if (parallel) {
    await Promise.all(collections.map(runOneAndSave));
  } else {
    for (const collection of collections) await runOneAndSave(collection);
  }
  report.collections = results.filter(Boolean);

  const totalFiles = report.collections.reduce((n, c) => n + (c.markdown_files || 0), 0);
  const totalQa = report.collections.reduce((n, c) => n + (c.qa_total || 0), 0);
  console.log(`\n=== 全部完成 ===`);
  console.log(`集合: ${report.collections.filter((c) => !c.skipped && !c.error).length} | markdown: ${totalFiles} | QA: ${totalQa}`);
  console.log(`记录: ${reportPath}`);
}

main().catch((e) => {
  console.error("失败: " + (e && e.message ? e.message : e));
  process.exitCode = 1;
});

"use strict";

/**
 * 跨集合回归：每个 wiki 集合抽取 2 条，输出到 <try>/wiki/<集合>/qa，
 * 并把本轮全部条目汇总成单文件 <try>/wiki/overview.md（左右对照 + 高亮 + 被拒段落）。
 *
 * 用法：
 *   node scripts/regress-collections.js [--no-llm] [--verify] [--concurrency 4]
 *        [--wiki-root "/Users/xsc/d/wiki"] [--out-root "/Users/xsc/d/try/wiki"]
 *        [--select "集合=文件1.md|文件2.md"]
 */

const fs = require("fs");
const path = require("path");
const pipeline = require("../server/pipeline");
const overview = require("../server/overview");
const wiki = require("../server/wiki");
const { loadState, resolveLlmConfig } = require("../server/state");

const DEFAULT_WIKI_ROOT = "/Users/xsc/d/wiki";
const DEFAULT_OUT_ROOT = "/Users/xsc/d/try/wiki";

/** 默认回归样本：每个集合 2 条，覆盖定义、条款列表、短词条、课程摘要、中英文等结构。 */
const DEFAULT_SELECTION = {
  "costal wiki": ["A review of biodiversity-ecosystem function research.md", "ACCOBAMS.md"],
  "AMS Glossary of Meteorology": ["mixing-potential.md", "absolute-angular-momentum.md"],
  "COMET MetEd": ["00111 - Gap Winds.md", "00772 - Coastal Climate Change.md"],
  "NOAA JetStream": ["Lightning.md", "The Hydrologic Cycle.md"],
  "NOAA Resource Collections": ["Ocean currents.md", "Carbon cycle.md"],
  "Scholarpedia": ["Autoresonance in nonlinear systems.md", "Backward differentiation formulas.md"],
  "中文维基百科": ["自由表面.md", "副熱帶高氣壓帶.md"],
};

function parseArgs(argv) {
  const args = { selects: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") args.help = true;
    else if (a === "--no-llm") args.llm = false;
    else if (a === "--llm") args.llm = true;
    else if (a === "--verify") args.verify = true;
    else if (a === "--no-verify") args.verify = false;
    else if (a.startsWith("--")) {
      const key = a.slice(2);
      const val = argv[++i];
      if (key === "select") {
        const m = String(val || "").match(/^([^=]+)=(.+)$/);
        if (m) {
          args.selects[m[1].trim()] = m[2].split("|").map((x) => x.trim()).filter(Boolean);
        }
      } else args[key] = val;
    }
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

function markdownFiles(wikiRoot, collection) {
  const dir = path.join(wikiRoot, collection, "markdown");
  if (!isDir(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => /\.md$/i.test(f))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Fallback: choose first two substantive markdown files (skip author-only stubs). */
function fallbackSelection(wikiRoot, collection, files) {
  const picked = [];
  for (const f of files) {
    try {
      const md = fs.readFileSync(path.join(wikiRoot, collection, "markdown", f), "utf8");
      const lines = md.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith("<!--") && !l.startsWith("#"));
      if (md.length >= 800 && lines.length >= 2) picked.push(f);
    } catch {
      /* ignore */
    }
    if (picked.length >= 2) break;
  }
  return picked.length ? picked : files.slice(0, 2);
}

async function main() {
  const a = parseArgs(process.argv.slice(2));
  if (a.help) {
    console.log(`用法: node scripts/regress-collections.js [--no-llm] [--verify] [--concurrency 4] [--wiki-root DIR] [--out-root DIR]`);
    return;
  }
  const wikiRoot = path.resolve(String(a["wiki-root"] || DEFAULT_WIKI_ROOT));
  const outRoot = path.resolve(String(a["out-root"] || DEFAULT_OUT_ROOT));
  const state = loadState();
  let llm = resolveLlmConfig(state.settings);
  if (a.llm === false) llm = { ...llm, enabled: false, reason: "--no-llm" };
  if (a.concurrency != null) llm = { ...llm, concurrency: Math.max(1, Math.min(16, Number(a.concurrency) || 4)) };
  if (a.verify != null) llm = { ...llm, verify: !!a.verify };

  const options = { ...pipeline.defaultOptions() };
  fs.mkdirSync(outRoot, { recursive: true });
  const collections = listCollections(wikiRoot);
  const report = {
    generated_at: new Date().toISOString(),
    wiki_root: wikiRoot,
    out_root: outRoot,
    llm: pipeline.publicLlmConfig(llm),
    collections: [],
  };
  const aggregateEntries = [];

  for (const collection of collections) {
    const files = markdownFiles(wikiRoot, collection);
    if (!files.length) {
      console.log(`○ ${collection}: 空集合（0 个 markdown），跳过`);
      report.collections.push({ collection, skipped: "empty_collection", qa_total: 0 });
      continue;
    }
    let chosen = a.selects[collection] || DEFAULT_SELECTION[collection] || fallbackSelection(wikiRoot, collection, files);
    const missing = chosen.filter((f) => !files.includes(f));
    if (missing.length) {
      console.log(`! ${collection}: 指定条目不存在 ${missing.join(", ")}，改用自动抽样`);
      chosen = fallbackSelection(wikiRoot, collection, files);
    }
    console.log(`\n=== ${collection} · ${chosen.join(" / ")} ===`);
    const outDir = path.join(outRoot, collection, "qa");
    const t0 = Date.now();
    try {
      const r = await pipeline.processInput({
        inputRoot: path.join(wikiRoot, collection),
        outputDir: outDir,
        options,
        files: chosen,
        overwrite: true,
        writeCombined: true,
        writeOverview: true,
        llm,
        log: (line) => console.log("  " + line),
      });
      console.log(`  → ${r.qaTotal} QA，${Math.round((Date.now() - t0) / 100) / 10}s`);
      report.collections.push({
        collection,
        files: chosen,
        output_dir: outDir,
        qa_total: r.qaTotal,
        llm: r.llm,
        entries: (r.entries || []).map((e) => ({
          title: e.title,
          file: e.source_file,
          qa_count: e.qa_count,
          language: e.language,
          generator: e.generator,
          rejected_count: e.rejected_count || 0,
          llm: e.llm || null,
        })),
      });
      for (const e of r.overviewEntries || []) {
        aggregateEntries.push({
          ...e,
          title: `${collection} · ${e.title}`,
          relFile: `${collection}/${e.relFile || ""}`,
        });
      }
    } catch (e) {
      console.log(`✗ ${collection}: ${e.message}`);
      report.collections.push({ collection, files: chosen, error: e.message });
    }
  }

  const ov = overview.writeOverviews({
    entries: aggregateEntries,
    outputDir: outRoot,
    collection: "Wiki Collections Regression",
    singleFile: true,
  });
  console.log(`\n聚合 overview: ${ov.indexPath}（${ov.entries} 个条目 / ${ov.qaTotal} QA，单文件）`);
  const reportPath = path.join(outRoot, "regression-manifest.json");
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n", "utf8");
  console.log(`回归记录: ${reportPath}`);
}

main().catch((e) => {
  console.error("失败: " + (e && e.message ? e.message : e));
  process.exitCode = 1;
});

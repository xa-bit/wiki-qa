"use strict";

/**
 * 跨集合回归：每个 wiki 集合抽取 5 条，输出到 <try>/wiki/<集合>/qa，
 * 并把本轮全部条目汇总成单文件 <try>/wiki/overview.md（左右对照 + 高亮 + 被拒段落）。
 * 输出各集合的拒绝原因分布（含 stability / time_sensitivity / judge_timeless 等）
 * 与标签、领域、模型信息，写入 regression-manifest.json。
 *
 * 说明：Scholarpedia 暂时不处理，已从任务列表排除；空集合（如两部未下载的 Encyclopedia）自动跳过。
 *
 * 用法：
 *   node scripts/regress-collections.js [--no-llm] [--verify] [--concurrency 4]
 *        [--wiki-root "/Users/xsc/d/wiki"] [--out-root "/Users/xsc/d/try/wiki"]
 *        [--min-domain 2] [--select "集合=文件1.md|文件2.md"]
 */

const fs = require("fs");
const path = require("path");
const pipeline = require("../server/pipeline");
const overview = require("../server/overview");
const wiki = require("../server/wiki");
const { loadState, resolveLlmConfig } = require("../server/state");

const DEFAULT_WIKI_ROOT = "/Users/xsc/d/wiki";
const DEFAULT_OUT_ROOT = "/Users/xsc/d/try/wiki";
const PER_COLLECTION = 5;

/** 暂时从任务列表移除的集合（不扫描、不处理、不进入聚合 overview）。 */
const EXCLUDED_COLLECTIONS = new Set(["scholarpedia"]);

/** 默认回归样本：每个集合 5 条，覆盖定义、条款列表、短词条、课程摘要、中英文等结构。 */
const DEFAULT_SELECTION = {
  "costal wiki": [
    "A review of biodiversity-ecosystem function research.md",
    "ACCOBAMS.md",
    "Active coastal zone.md",
    "Accretion.md",
    "Boundary conditions.md",
  ],
  "AMS Glossary of Meteorology": [
    "mixing-potential.md",
    "absolute-angular-momentum.md",
    "cloud-seeding.md",
    "accretion.md",
    "unsaturated-hydraulic-conductivity.md",
  ],
  "COMET MetEd": [
    "00111 - Gap Winds.md",
    "00772 - Coastal Climate Change.md",
    "00223 - Introduction to Ocean Tides.md",
    "00287 - Introduction to Ocean Currents.md",
    "00758 - Arctic Meteorology and Oceanography.md",
  ],
  "NOAA JetStream": [
    "Lightning.md",
    "The Hydrologic Cycle.md",
    "Ocean Circulations.md",
    "Sea Water.md",
    "Layers of the Ocean.md",
  ],
  "NOAA Resource Collections": [
    "Ocean currents.md",
    "Carbon cycle.md",
    "Ocean acidification.md",
    "El Niño and La Niña.md",
    "Tsunamis.md",
  ],
  "中文维基百科": ["自由表面.md", "副熱帶高氣壓帶.md", "埃克曼层.md", "鹽度.md", "科里奥利力.md"],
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

/** Fallback: choose up to PER_COLLECTION substantive markdown files (skip author-only stubs). */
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
    if (picked.length >= PER_COLLECTION) break;
  }
  return picked.length ? picked : files.slice(0, PER_COLLECTION);
}

function normalizeSkipReason(reason) {
  const s = String(reason || "");
  if (/^math_lost/.test(s)) return "math_lost";
  if (/^domain_filtered/.test(s)) return "skip_domain_filtered";
  if (/^language_filtered/.test(s)) return "skip_language_filtered";
  if (/^stale_source/.test(s)) return "skip_stale_source";
  if (/^no_extractable_content/.test(s)) return "skip_no_extractable_content";
  if (/^max_qa_per_article_capped/.test(s)) return "skip_max_qa_capped";
  if (/^llm_no_accepted_qa/.test(s)) return "skip_llm_no_accepted_qa";
  if (/^format_or_leakage_rejected/.test(s)) return "skip_format_or_leakage";
  return "skip_" + ((s.split(":")[0] || "other").trim() || "other");
}

function addCounts(target, src) {
  for (const [k, v] of Object.entries(src || {})) {
    if (!k) continue;
    target[k] = (target[k] || 0) + (Number(v) || 0);
  }
}

/** Always report these buckets (including zeros), so stability/time_sensitivity/timeless classes are visible. */
const CANONICAL_REASONS = [
  "llm_not_answerable",
  "time_sensitivity",
  "stability_relative_time",
  "stability_specific_year",
  "stability_organization_actor",
  "stability_news_or_report",
  "stability_education_or_lesson",
  "judge_timeless",
  "judge_trivial",
  "judge_unfaithful",
  "judge_self_contained",
  "judge_answerable",
  "judge_other",
  "math_lost",
  "skip_domain_filtered",
];

function summarizeCollectionStats(manifest) {
  const reasons = {};
  for (const k of CANONICAL_REASONS) reasons[k] = 0;
  addCounts(reasons, manifest.rejection_reason_counts || {});
  for (const e of manifest.entries || []) {
    if (!e.qa_count) {
      const hasDetailed = e.rejection_reasons && Object.keys(e.rejection_reasons).length > 0;
      for (const s of e.skip_reasons || []) {
        const k = normalizeSkipReason(s);
        if (hasDetailed && (k === "skip_format_or_leakage" || k === "skip_llm_no_accepted_qa" || k === "math_lost")) continue;
        reasons[k] = (reasons[k] || 0) + 1;
      }
    }
  }
  const generators = {};
  const models = {};
  for (const e of manifest.entries || []) {
    if (e.generator) generators[e.generator] = (generators[e.generator] || 0) + 1;
    if (e.llm && e.llm.model_id) models[e.llm.model_id] = (models[e.llm.model_id] || 0) + 1;
  }
  return {
    rejection_reason_counts: reasons,
    rejected_total: Object.values(reasons).reduce((a, b) => a + b, 0),
    domain_counts: manifest.domain_counts || {},
    knowledge_type_counts: manifest.knowledge_type_counts || {},
    time_sensitivity_counts: manifest.time_sensitivity_counts || {},
    generators,
    models,
    review_needed_count: (manifest.entries || []).reduce((n, e) => n + (Array.isArray(e.review_needed) ? e.review_needed.length : 0), 0),
  };
}

async function main() {
  const a = parseArgs(process.argv.slice(2));
  if (a.help) {
    console.log(`用法: node scripts/regress-collections.js [--no-llm] [--verify] [--concurrency 4] [--min-domain 2] [--wiki-root DIR] [--out-root DIR]`);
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
  if (a["min-domain"] != null) {
    options.minDomainScore = Math.max(0, Math.min(3, Math.floor(Number(a["min-domain"]) || 0)));
  }
  fs.mkdirSync(outRoot, { recursive: true });
  const allCollections = listCollections(wikiRoot);
  const excludedCollections = allCollections.filter((c) => EXCLUDED_COLLECTIONS.has(c.toLowerCase()));
  const collections = allCollections.filter((c) => !EXCLUDED_COLLECTIONS.has(c.toLowerCase()));
  if (excludedCollections.length) {
    console.log(`○ 已排除集合（暂不处理）: ${excludedCollections.join(", ")}`);
  }
  const report = {
    generated_at: new Date().toISOString(),
    wiki_root: wikiRoot,
    out_root: outRoot,
    excluded_collections: excludedCollections,
    llm: pipeline.publicLlmConfig(llm),
    options,
    totals: {
      entries: 0,
      qa_total: 0,
      rejection_reason_counts: {},
      domain_counts: {},
      knowledge_type_counts: {},
      time_sensitivity_counts: {},
      review_needed_count: 0,
    },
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
      const manifest = JSON.parse(fs.readFileSync(r.manifestPath, "utf8"));
      const stats = summarizeCollectionStats(manifest);
      console.log(`  → ${r.qaTotal} QA，${Math.round((Date.now() - t0) / 100) / 10}s`);
      console.log(`  拒绝原因分布: ${JSON.stringify(stats.rejection_reason_counts)}`);
      console.log(`  领域分布: ${JSON.stringify(stats.domain_counts)} | 标签: ${JSON.stringify(stats.knowledge_type_counts)} | 时间敏感性: ${JSON.stringify(stats.time_sensitivity_counts)}`);
      report.collections.push({
        collection,
        files: chosen,
        output_dir: outDir,
        qa_total: r.qaTotal,
        qa_files: r.qaFiles,
        llm: r.llm,
        stats,
        entries: (r.entries || []).map((e) => ({
          title: e.title,
          file: e.source_file,
          qa_count: e.qa_count,
          language: e.language,
          generator: e.generator,
          model_id: (e.llm && e.llm.model_id) || null,
          judge_model_id: (e.llm && e.llm.judge_model_id) || null,
          rejected_count: e.rejected_count || 0,
          rejection_reasons: e.rejection_reasons || {},
          skip_reasons: e.skip_reasons || [],
          domain: e.domain ? { score: e.domain.score, level: e.domain.level, title_score: e.domain.title_score, body_score: e.domain.body_score } : null,
          aliases: e.aliases || [],
          qa_labels: e.qa_labels || {},
          review_needed: e.review_needed || [],
          llm: e.llm || null,
        })),
      });
      report.totals.entries += r.processedFiles || 0;
      report.totals.qa_total += r.qaTotal || 0;
      addCounts(report.totals.rejection_reason_counts, stats.rejection_reason_counts);
      addCounts(report.totals.domain_counts, stats.domain_counts);
      addCounts(report.totals.knowledge_type_counts, stats.knowledge_type_counts);
      addCounts(report.totals.time_sensitivity_counts, stats.time_sensitivity_counts);
      report.totals.review_needed_count += stats.review_needed_count;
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
  console.log(`总体拒绝原因分布: ${JSON.stringify(report.totals.rejection_reason_counts)}`);
  const reportPath = path.join(outRoot, "regression-manifest.json");
  const reportJson = JSON.stringify(report, null, 2) + "\n";
  if (/"(?:apiKey|api_key)"\s*:/i.test(reportJson)) {
    throw new Error("拒绝写入：regression-manifest 中出现 API Key 字段");
  }
  fs.writeFileSync(reportPath, reportJson, "utf8");
  console.log(`回归记录: ${reportPath}`);
}

main().catch((e) => {
  console.error("失败: " + (e && e.message ? e.message : e));
  process.exitCode = 1;
});

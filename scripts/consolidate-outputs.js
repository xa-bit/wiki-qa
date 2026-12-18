"use strict";

/**
 * 整理已有 QA 输出（不调用 LLM）：
 *   - 对每个集合读取现有 <条目>-qa.jsonl，生成/重建 qa-all.jsonl、manifest.json、overview*.md；
 *   - 已完成集合（已有完整 manifest 且 processed_files === markdown 数）保留统计，不重新解析 QA；
 *   - 部分完成的集合会标记 partial=true，未处理条目写入 pending_files / pending_processed；
 *   - 汇总生成 try/wiki/all-wikis-manifest.json 与 try/wiki/SUMMARY.md（各集合进度与产出索引）。
 *
 * 用法：
 *   node scripts/consolidate-outputs.js [--wiki-root DIR] [--out-root DIR] [--rebuild-all]
 */

const fs = require("fs");
const path = require("path");
const pipeline = require("../server/pipeline");
const overviewMod = require("../server/overview");
const { loadState, resolveLlmConfig } = require("../server/state");

const DEFAULT_WIKI_ROOT = "/Users/xsc/d/wiki";
const DEFAULT_OUT_ROOT = "/Users/xsc/d/try/wiki";
const EXCLUDED_COLLECTIONS = new Set(["scholarpedia"]);

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") args.help = true;
    else if (a === "--rebuild-all") args.rebuildAll = true;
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

function readJsonl(file) {
  const rows = [];
  if (!fs.existsSync(file)) return rows;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    try {
      rows.push(JSON.parse(t));
    } catch {
      /* skip damaged line */
    }
  }
  return rows;
}

function writeJsonl(file, rows) {
  fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : ""), "utf8");
}

function summarizeLabels(rows, field) {
  const counts = {};
  const snake = String(field || "").replace(/[A-Z]/g, (m) => "_" + m.toLowerCase());
  for (const r of rows || []) {
    const src = r && r.source ? r.source : {};
    const v = src[field] || src[snake] || null;
    if (v) counts[v] = (counts[v] || 0) + 1;
  }
  return counts;
}

function isPendingEntry(e) {
  return !!(e && (e.pending || (Array.isArray(e.skip_reasons) && e.skip_reasons.includes("pending_not_processed"))));
}

function entryFromDet(det, f, qaFile, rows) {
  return {
    title: det.title,
    source_file: f,
    rel_file: det.relFile,
    qa_file: qaFile,
    qa_count: rows.length,
    language: det.language,
    question_language: det.questionLanguage,
    source_url: det.source.url || "",
    revid: det.source.revid || null,
    skip_reasons: det.skipReasons || [],
    qa_kinds: det.stats,
    domain: det.domain || null,
    page_types: det.pageTypes || null,
    aliases: det.aliases || [],
    generator: (rows[0] && rows[0].source && rows[0].source.generator) || "llm",
    rejected_count: 0,
    rejection_reasons: {},
    qa_labels: summarizeLabels(rows, "knowledgeType"),
    review_needed: [],
    rejected_paragraphs: [],
    llm: null,
    consolidated: true,
  };
}

function mergePrevEntry(entry, prev, hasQaRows) {
  if (!prev) return entry;
  for (const k of ["llm", "rejected_paragraphs", "rejected_count", "rejection_reasons", "review_needed", "qa_kinds"]) {
    if (prev[k] !== undefined) entry[k] = prev[k];
  }
  if (hasQaRows) {
    entry.skip_reasons = [];
  } else if (Array.isArray(prev.skip_reasons) && prev.skip_reasons.length) {
    entry.skip_reasons = prev.skip_reasons;
  }
  return entry;
}

function overviewFromDet(det, f, rows) {
  return {
    title: det.title,
    language: det.language,
    relFile: det.relFile,
    file: f,
    source: det.source,
    rows,
    blocks: det.blocks || [],
    skipReasons: [],
    rejected: [],
    stats: det.stats || {},
    llm: null,
    domain: det.domain || null,
    aliases: det.aliases || [],
    rejection_reasons: {},
    review_needed: [],
  };
}

function safeStemMap(files) {
  const map = new Map();
  for (const f of files) {
    const stem = pipeline.safeFileStem(f);
    if (!map.has(stem)) map.set(stem, f);
  }
  return map;
}

function consolidateCollection({ collection, wikiRoot, outRoot, rebuildAll, defaultOptions }) {
  const inputRoot = path.join(wikiRoot, collection);
  const input = pipeline.resolveInput(inputRoot);
  const mdFiles = pipeline.listMarkdownFiles(input);
  const qaDir = path.join(outRoot, collection, "qa");
  fs.mkdirSync(qaDir, { recursive: true });
  const manifestPath = path.join(qaDir, "manifest.json");
  const existingManifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, "utf8")) : null;

  // Fast path: a complete manifest already exists and no forced rebuild.
  if (
    !rebuildAll &&
    existingManifest &&
    !existingManifest.partial &&
    Array.isArray(existingManifest.entries) &&
    existingManifest.processed_files === mdFiles.length &&
    existingManifest.entries.length === mdFiles.length &&
    !existingManifest.entries.some(isPendingEntry) &&
    mdFiles.every((f) => existingManifest.entries.some((e) => e.source_file === f))
  ) {
    return { collection, skipped: "complete", manifest: existingManifest, qaDir, mdFiles };
  }

  const state = loadState();
  const llm = resolveLlmConfig(state.settings);
  const opts = { ...defaultOptions, ...(existingManifest && existingManifest.options ? existingManifest.options : {}) };
  const manifestInfo = pipeline.loadManifest(input);
  const map = pipeline.manifestMap(manifestInfo, input.wikiRoot);
  const stemMap = safeStemMap(mdFiles);
  const qaStemExists = new Map();
  for (const stem of stemMap.keys()) {
    const qaFile = path.join(qaDir, stem + "-qa.jsonl");
    if (fs.existsSync(qaFile)) qaStemExists.set(stem, qaFile);
  }

  // Determine the alphabetical prefix already processed (entry workers consume in order).
  const fileIndex = new Map(mdFiles.map((f, i) => [f, i]));
  let maxQaIdx = -1;
  for (const f of mdFiles) {
    const qaFile = path.join(qaDir, pipeline.safeFileStem(f) + "-qa.jsonl");
    if (fs.existsSync(qaFile)) maxQaIdx = Math.max(maxQaIdx, fileIndex.get(f));
  }
  const entries = [];
  const overviewEntries = [];
  const allRows = [];
  let qaFiles = 0;
  let qaTotal = 0;
  let processedCount = 0;
  let pendingCount = 0;
  let processedNoQa = 0;
  for (const f of mdFiles) {
    const stem = pipeline.safeFileStem(f);
    const qaFile = path.join(qaDir, stem + "-qa.jsonl");
    const idx = fileIndex.get(f);
    if (fs.existsSync(qaFile)) {
      const rows = readJsonl(qaFile);
      processedCount++;
      const det = pipeline.readEntry(input, f, map, opts);
      const prev = existingManifest && existingManifest.entries
        ? existingManifest.entries.find((e) => e.source_file === f)
        : null;
      if (rows.length) {
        entries.push(mergePrevEntry(entryFromDet(det, f, path.basename(qaFile), rows), prev, true));
        overviewEntries.push(overviewFromDet(det, f, rows));
        allRows.push(...rows);
        qaFiles++;
        qaTotal += rows.length;
      } else {
        processedNoQa++;
        entries.push(
          mergePrevEntry(
            { ...entryFromDet(det, f, null, []), skip_reasons: ["processed_no_qa"] },
            prev,
            false
          )
        );
      }
    } else if (
      existingManifest &&
      existingManifest.entries &&
      existingManifest.entries.some((e) => e.source_file === f && !isPendingEntry(e))
    ) {
      // Already known from a previous manifest (e.g. 0-QA/domain-filtered entry).
      const prev = existingManifest.entries.find((e) => e.source_file === f && !isPendingEntry(e));
      processedCount++;
      entries.push(prev);
    } else if (idx >= 0 && idx < maxQaIdx - 8) {
      // Before the processed prefix boundary and no QA file: processed with 0 accepted QA.
      processedCount++;
      processedNoQa++;
      const det = pipeline.readEntry(input, f, map, opts);
      entries.push({ ...entryFromDet(det, f, null, []), skip_reasons: ["processed_no_qa"] });
    } else {
      pendingCount++;
      entries.push({
        title: f.replace(/\.md$/i, ""),
        source_file: f,
        rel_file: path.relative(input.wikiRoot, path.join(input.markdownDir, f)).split(path.sep).join("/"),
        qa_file: null,
        qa_count: 0,
        language: "",
        skip_reasons: ["pending_not_processed"],
        pending: true,
      });
    }
  }

  if (allRows.length) writeJsonl(path.join(qaDir, "qa-all.jsonl"), allRows);

  let overview = null;
  if (overviewEntries.length) {
    const ov = overviewMod.writeOverviews({ entries: overviewEntries, outputDir: qaDir, collection });
    overview = {
      index: path.basename(ov.indexPath),
      parts: ov.partPaths.map((p) => path.basename(p)),
      part_count: ov.partCount,
      entries: ov.entries,
      qa_total: ov.qaTotal,
      max_entries: ov.maxEntries,
      max_chars: ov.maxChars,
    };
  }

  const manifestOut = {
    generator: "wiki-qa",
    schema: "wiki-qa/v1",
    generated_at: new Date().toISOString(),
    consolidated_at: new Date().toISOString(),
    partial: pendingCount > 0,
    input_root: input.inputRoot,
    wiki_root: input.wikiRoot,
    markdown_dir: input.markdownDir,
    source_manifest: manifestInfo.path,
    output_dir: qaDir,
    options: opts,
    llm: pipeline.publicLlmConfig(llm),
    total_files: mdFiles.length,
    processed_files: processedCount,
    pending_files: pendingCount,
    processed_no_qa: processedNoQa,
    qa_files: qaFiles,
    qa_total: qaTotal,
    rejection_reason_counts: pipeline.summarizeRejections(entries.flatMap((e) => e.rejected_paragraphs || [])),
    domain_counts: entries.reduce((acc, e) => {
      if (!e.domain) return acc;
      const k = `${e.domain.score}:${e.domain.level}`;
      acc[k] = (acc[k] || 0) + 1;
      return acc;
    }, {}),
    knowledge_type_counts: summarizeLabels(allRows, "knowledgeType"),
    time_sensitivity_counts: summarizeLabels(allRows, "timeSensitivity"),
    combined_file: "qa-all.jsonl",
    overview,
    entries,
  };
  fs.writeFileSync(manifestPath, JSON.stringify(manifestOut, null, 2) + "\n", "utf8");
  return { collection, skipped: "", manifest: manifestOut, qaDir, mdFiles };
}

function main() {
  const a = parseArgs(process.argv.slice(2));
  if (a.help) {
    console.log(`用法: node scripts/consolidate-outputs.js [--wiki-root DIR] [--out-root DIR] [--rebuild-all]`);
    return;
  }
  const wikiRoot = path.resolve(String(a["wiki-root"] || DEFAULT_WIKI_ROOT));
  const outRoot = path.resolve(String(a["out-root"] || DEFAULT_OUT_ROOT));
  const defaultOptions = pipeline.defaultOptions();
  const all = fs
    .readdirSync(wikiRoot, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith("."))
    .map((e) => e.name)
    .sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
  const collections = all.filter((c) => !EXCLUDED_COLLECTIONS.has(c.toLowerCase()));

  const summary = {
    generated_at: new Date().toISOString(),
    wiki_root: wikiRoot,
    out_root: outRoot,
    excluded_collections: all.filter((c) => EXCLUDED_COLLECTIONS.has(c.toLowerCase())),
    collections: [],
  };
  fs.mkdirSync(outRoot, { recursive: true });

  for (const collection of collections) {
    const mdDir = path.join(wikiRoot, collection, "markdown");
    if (!isDir(mdDir)) {
      summary.collections.push({ collection, skipped: "empty_collection", total_files: 0, processed_files: 0, qa_total: 0 });
      continue;
    }
    const mdFiles = fs.readdirSync(mdDir).filter((f) => /\.md$/i.test(f));
    if (!mdFiles.length) {
      summary.collections.push({ collection, skipped: "empty_collection", total_files: 0, processed_files: 0, qa_total: 0 });
      continue;
    }
    const t0 = Date.now();
    try {
      const res = consolidateCollection({ collection, wikiRoot, outRoot, rebuildAll: !!a.rebuildAll, defaultOptions });
      const m = res.manifest;
      const rec = {
        collection,
        total_files: m.total_files,
        processed_files: m.processed_files,
        pending_files: m.pending_files || 0,
        qa_files: m.qa_files,
        qa_total: m.qa_total,
        partial: !!m.partial,
        complete: !m.partial,
        output_dir: path.join(outRoot, collection, "qa"),
        manifest: path.join(outRoot, collection, "qa", "manifest.json"),
        overview: m.overview,
        domain_counts: m.domain_counts || {},
        knowledge_type_counts: m.knowledge_type_counts || {},
        time_sensitivity_counts: m.time_sensitivity_counts || {},
        rejection_reason_counts: m.rejection_reason_counts || {},
        elapsed_seconds: Math.round((Date.now() - t0) / 100) / 10,
        consolidated_skipped: res.skipped || "",
      };
      summary.collections.push(rec);
      console.log(
        `✔ ${collection}: ${rec.processed_files}/${rec.total_files} 已处理，${rec.qa_files} 个 QA 文件 / ${rec.qa_total} QA${rec.partial ? `，待处理 ${rec.pending_files}` : "，已完成"}（${rec.elapsed_seconds}s）`
      );
    } catch (e) {
      summary.collections.push({ collection, error: e.message });
      console.log(`✗ ${collection}: ${e.message}`);
    }
  }

  // Overall when everything is complete.
  const completeAll = summary.collections.every((c) => c.skipped || c.complete);
  summary.all_complete = completeAll;
  summary.totals = {
    collections: summary.collections.filter((c) => !c.skipped && !c.error).length,
    total_files: summary.collections.reduce((n, c) => n + (c.total_files || 0), 0),
    processed_files: summary.collections.reduce((n, c) => n + (c.processed_files || 0), 0),
    pending_files: summary.collections.reduce((n, c) => n + (c.pending_files || 0), 0),
    qa_files: summary.collections.reduce((n, c) => n + (c.qa_files || 0), 0),
    qa_total: summary.collections.reduce((n, c) => n + (c.qa_total || 0), 0),
    domain_counts: {},
    knowledge_type_counts: {},
    time_sensitivity_counts: {},
  };
  for (const c of summary.collections) {
    for (const [k, v] of Object.entries(c.domain_counts || {})) summary.totals.domain_counts[k] = (summary.totals.domain_counts[k] || 0) + v;
    for (const [k, v] of Object.entries(c.knowledge_type_counts || {})) summary.totals.knowledge_type_counts[k] = (summary.totals.knowledge_type_counts[k] || 0) + v;
    for (const [k, v] of Object.entries(c.time_sensitivity_counts || {})) summary.totals.time_sensitivity_counts[k] = (summary.totals.time_sensitivity_counts[k] || 0) + v;
  }
  fs.writeFileSync(path.join(outRoot, "all-wikis-manifest.json"), JSON.stringify(summary, null, 2) + "\n", "utf8");

  // Human-readable summary index.
  const lines = [
    "# wiki-qa 全量输出整理汇总",
    "",
    `- 生成时间：${summary.generated_at}`,
    `- 状态：${completeAll ? "全部集合已完成" : "部分完成（已暂停，可续跑）"}`,
    `- 集合：${summary.totals.collections} 个有效集合；已处理 ${summary.totals.processed_files}/${summary.totals.total_files} 个条目，待处理 ${summary.totals.pending_files} 个`,
    `- 产出：${summary.totals.qa_files} 个 QA 文件 / ${summary.totals.qa_total} 条 QA`,
    `- 排除：Scholarpedia（完全不参与实验）；空集合：${summary.collections.filter((c) => c.skipped === "empty_collection").map((c) => c.collection).join("、") || "无"}`,
    "",
    "| 集合 | 条目进度 | QA 文件 | QA 条数 | 状态 | 输出 |",
    "|---|---:|---:|---:|---|---|",
  ];
  for (const c of summary.collections) {
    if (c.skipped) {
      lines.push(`| ${c.collection} | 0/0 | 0 | 0 | 空集合 | — |`);
      continue;
    }
    if (c.error) {
      lines.push(`| ${c.collection} | — | — | — | 错误：${c.error} | — |`);
      continue;
    }
    const pct = c.total_files ? Math.round((c.processed_files / c.total_files) * 1000) / 10 : 0;
    const ov = c.overview && c.overview.index ? `[overview](${c.collection}/qa/${c.overview.index})（${c.overview.part_count} 部）` : "—";
    lines.push(
      `| ${c.collection} | ${c.processed_files}/${c.total_files}（${pct}%） | ${c.qa_files} | ${c.qa_total} | ${c.complete ? "✅ 已完成" : "⏸ 部分完成"} | ${ov} |`
    );
  }
  lines.push(
    "",
    "## 各集合明细",
    "",
    "- 每个集合输出目录：`<集合>/qa/`，含逐条目 `<条目>-qa.jsonl`、合并 `qa-all.jsonl`、`manifest.json`、`overview.md` + `overview*.md`。",
    "- 部分完成集合：`manifest.json` 标记 `partial: true`，已处理条目保留完整 QA 与元数据，未处理条目以 `pending: true` 记录并标注 `skip_reasons: [\"pending_not_processed\"]`；已生成条目可继续使用，后续重跑 `scripts/run-all-wikis.js` 会自动跳过已有非空 QA 文件。",
    "- 已完成集合：`manifest.json` 含完整 `rejection_reason_counts`、`domain_counts`、`knowledge_type_counts`、`time_sensitivity_counts` 与逐条 LLM 统计。"
  );
  fs.writeFileSync(path.join(outRoot, "SUMMARY.md"), lines.join("\n") + "\n", "utf8");
  console.log(`\n汇总: ${path.join(outRoot, "all-wikis-manifest.json")}`);
  console.log(`索引: ${path.join(outRoot, "SUMMARY.md")}`);
  console.log(JSON.stringify(summary.totals));
}

main();

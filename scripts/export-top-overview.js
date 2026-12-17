#!/usr/bin/env node
"use strict";

/**
 * 汇总总览：从 <root>/<集合>/qa 读取各 wiki 的现有结果，
 * 每个集合最多抽取 N 个有 QA 的条目，拼成单文件 <root>/overview.md。
 * 条目标题以 "<集合> · <条目标题>" 开头，便于看出结果来自哪个 wiki。
 * Scholarpedia 不参与汇总/实验（EXCLUDED_COLLECTIONS）。
 *
 * 用法：
 *   node scripts/export-top-overview.js [--root DIR] [--max-per-wiki 15]
 *        [--selection FILE]（按指定条目清单输出，用于回归固定同一批条目）
 */

const fs = require("fs");
const path = require("path");
const overview = require("../server/overview");
const { extractSourceBlocks } = require("../server/wiki");

const DEFAULT_ROOT = "/Users/xsc/d/try/wiki";
const DEFAULT_MAX_PER_WIKI = 15;
const EXCLUDED_COLLECTIONS = new Set(["scholarpedia"]);

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") args.help = true;
    else if (a.startsWith("--")) args[a.slice(2)] = argv[++i];
  }
  return args;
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

function pickEvenly(rows, k) {
  if (k <= 0 || !rows.length) return [];
  if (k >= rows.length) return rows.slice();
  const out = [];
  for (let i = 0; i < k; i++) {
    const idx = Math.floor(((i + 0.5) * rows.length) / k);
    out.push(rows[Math.min(rows.length - 1, idx)]);
  }
  return out;
}

function buildAggregateEntry({ collection, qaDir, manifest, entry, rows }) {
  const mdDir = manifest.markdown_dir || (manifest.input_root ? path.join(manifest.input_root, "markdown") : "");
  const mdPath = mdDir && entry.source_file ? path.join(mdDir, entry.source_file) : "";
  const blocks = mdPath && fs.existsSync(mdPath) ? extractSourceBlocks(fs.readFileSync(mdPath, "utf8")) : [];
  return {
    title: `${collection} · ${entry.title || String(entry.source_file || "").replace(/\.md$/i, "")}`,
    language: entry.language || "",
    relFile: `${collection}/${entry.rel_file || (entry.source_file ? "markdown/" + entry.source_file : "")}`,
    file: entry.source_file || "",
    source: { url: entry.source_url || "", revid: entry.revid || null },
    rows,
    blocks,
    skipReasons: entry.skip_reasons || [],
    rejected: entry.rejected_paragraphs || [],
    stats: entry.qa_kinds || {},
    llm: entry.llm || null,
    domain: entry.domain || null,
    aliases: entry.aliases || [],
    rejection_reasons: entry.rejection_reasons || {},
    review_needed: entry.review_needed || [],
  };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log("用法: node scripts/export-top-overview.js [--root DIR] [--max-per-wiki 15] [--selection FILE]");
    return;
  }
  const root = path.resolve(String(args.root || DEFAULT_ROOT));
  const maxPerWiki = Math.max(1, Number(args["max-per-wiki"]) || DEFAULT_MAX_PER_WIKI);
  let fixedSelection = null;
  if (args.selection) {
    const raw = JSON.parse(fs.readFileSync(path.resolve(String(args.selection)), "utf8"));
    fixedSelection = raw.collections || raw;
  }

  const collections = fs
    .readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .filter((name) => !EXCLUDED_COLLECTIONS.has(name.toLowerCase()))
    .filter((name) => fs.existsSync(path.join(root, name, "qa", "manifest.json")))
    .sort();

  const aggregate = [];
  const perCollection = [];
  for (const collection of collections) {
    const qaDir = path.join(root, collection, "qa");
    const manifest = JSON.parse(fs.readFileSync(path.join(qaDir, "manifest.json"), "utf8"));
    const eligible = [];
    for (const entry of manifest.entries || []) {
      if (!entry.qa_file) continue;
      const file = path.join(qaDir, entry.qa_file);
      if (!fs.existsSync(file)) continue;
      const rows = readJsonl(file);
      if (rows.length) eligible.push({ entry, rows });
    }
    let chosen = pickEvenly(eligible, maxPerWiki);
    if (fixedSelection && fixedSelection[collection]) {
      const wanted = fixedSelection[collection]
        .map((x) => (typeof x === "string" ? x : x && (x.file || x.source_file)))
        .filter(Boolean);
      const wantedSet = new Set(wanted);
      chosen = eligible.filter((x) => wantedSet.has(x.entry.source_file)).slice(0, maxPerWiki);
    }
    for (const item of chosen) {
      aggregate.push(buildAggregateEntry({ collection, qaDir, manifest, entry: item.entry, rows: item.rows }));
    }
    perCollection.push({
      collection,
      eligible_entries: eligible.length,
      contributed_entries: chosen.length,
      contributed_qa: chosen.reduce((n, x) => n + x.rows.length, 0),
    });
  }

  if (!aggregate.length) throw new Error(`没有可汇总的 wiki 结果：${root}`);
  const out = overview.writeOverviews({
    entries: aggregate,
    outputDir: root,
    collection: "Wiki Collections",
    singleFile: true,
  });
  console.log(JSON.stringify({ overview: out.indexPath, entries: out.entries, qa_total: out.qaTotal, max_per_wiki: maxPerWiki, collections: perCollection }, null, 2));
}

main();

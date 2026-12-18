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
 *        [--max-per-collection "costal wiki=45"|'{"costal wiki":45}']
 *        [--selection FILE]（按指定条目清单输出，用于回归固定同一批条目）
 *
 * --max-per-collection 仅覆盖显式指定 collection 的上限，未指定的 collection 仍用 --max-per-wiki。
 * 与 --selection 同用时，若该 collection 的已选条目少于上限，保留已选条目并从其余 eligible
 * 条目中按均匀步长补足到上限；未显式覆盖的 collection 仍保持原 --selection 行为不变。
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
    else if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq > 2) args[a.slice(2, eq)] = a.slice(eq + 1);
      else args[a.slice(2)] = argv[++i];
    }
  }
  return args;
}

/**
 * 解析 --max-per-collection：
 *   - "costal wiki=45"（可用逗号/分号分隔多个 collection=上限）
 *   - JSON 对象字符串 '{"costal wiki":45}'
 *   - 或指向上述 JSON 对象的文件路径
 * 返回 { collectionName: positiveInteger }。
 */
function parseMaxPerCollection(raw) {
  if (raw == null || String(raw).trim() === "") return {};
  let text = String(raw).trim();
  const looksLikeJson = text.startsWith("{") || text.startsWith("[");
  if (!looksLikeJson && !text.includes("=")) {
    const file = path.resolve(text);
    if (fs.existsSync(file)) text = fs.readFileSync(file, "utf8").trim();
  }
  const out = {};
  const add = (name, value) => {
    const key = String(name == null ? "" : name).trim();
    const n = Number(value);
    if (!key) throw new Error("--max-per-collection 缺少 collection 名称");
    if (!Number.isInteger(n) || n < 1) {
      throw new Error(`--max-per-collection 上限必须是正整数: ${key}=${value}`);
    }
    out[key] = n;
  };
  if (text.startsWith("{") || text.startsWith("[")) {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      throw new Error("--max-per-collection JSON 解析失败: " + e.message);
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error('--max-per-collection JSON 必须是对象，例如 {"costal wiki":45}');
    }
    for (const [key, value] of Object.entries(parsed)) add(key, value);
    return out;
  }
  for (const part of text.split(/[;,]/)) {
    const item = part.trim();
    if (!item) continue;
    const eq = item.indexOf("=");
    if (eq < 0) throw new Error(`--max-per-collection 格式应为 "collection=N" 或 JSON 对象: ${item}`);
    add(item.slice(0, eq), item.slice(eq + 1));
  }
  return out;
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

/**
 * 已选条目 + 均匀补足：保留 --selection 选中的条目（按 eligible 顺序），
 * 若少于上限，则从其余 eligible 条目中按均匀步长（pickEvenly）补足。
 */
function selectFromSelectionOrFill(eligible, wantedSet, limit) {
  const selected = eligible.filter((x) => wantedSet.has(x.entry.source_file));
  if (selected.length >= limit) {
    return { chosen: selected.slice(0, limit), fromSelection: limit, filledEvenly: 0 };
  }
  const remaining = eligible.filter((x) => !wantedSet.has(x.entry.source_file));
  const extra = pickEvenly(remaining, limit - selected.length);
  return { chosen: selected.concat(extra), fromSelection: selected.length, filledEvenly: extra.length };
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
    console.log(
      '用法: node scripts/export-top-overview.js [--root DIR] [--max-per-wiki 15] [--max-per-collection "costal wiki=45"|JSON] [--selection FILE]'
    );
    return;
  }
  const root = path.resolve(String(args.root || DEFAULT_ROOT));
  const maxPerWiki = Math.max(1, Number(args["max-per-wiki"]) || DEFAULT_MAX_PER_WIKI);
  let collectionOverrides;
  try {
    if (
      Object.prototype.hasOwnProperty.call(args, "max-per-collection") &&
      (args["max-per-collection"] == null || String(args["max-per-collection"]).trim() === "")
    ) {
      throw new Error('--max-per-collection 需要值，例如 "costal wiki=45" 或 JSON 对象');
    }
    collectionOverrides = parseMaxPerCollection(args["max-per-collection"]);
  } catch (e) {
    console.error("错误: " + e.message);
    process.exit(1);
  }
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
  const matchedOverrides = new Set();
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
    const hasOverride = Object.prototype.hasOwnProperty.call(collectionOverrides, collection);
    const limit = hasOverride ? collectionOverrides[collection] : maxPerWiki;
    if (hasOverride) matchedOverrides.add(collection);
    let chosen;
    let selectionInfo = null;
    if (fixedSelection && fixedSelection[collection]) {
      const wanted = fixedSelection[collection]
        .map((x) => (typeof x === "string" ? x : x && (x.file || x.source_file)))
        .filter(Boolean);
      const wantedSet = new Set(wanted);
      if (hasOverride) {
        const picked = selectFromSelectionOrFill(eligible, wantedSet, limit);
        chosen = picked.chosen;
        selectionInfo = { selection_entries: picked.fromSelection, filled_evenly: picked.filledEvenly };
      } else {
        chosen = eligible.filter((x) => wantedSet.has(x.entry.source_file)).slice(0, limit);
      }
    } else {
      chosen = pickEvenly(eligible, limit);
    }
    for (const item of chosen) {
      aggregate.push(buildAggregateEntry({ collection, qaDir, manifest, entry: item.entry, rows: item.rows }));
    }
    perCollection.push({
      collection,
      max_entries: limit,
      eligible_entries: eligible.length,
      contributed_entries: chosen.length,
      contributed_qa: chosen.reduce((n, x) => n + x.rows.length, 0),
      chosen_entries: chosen.map((x) => ({
        file: x.entry.source_file,
        title: x.entry.title,
        qa: x.rows.length,
      })),
      ...(selectionInfo || {}),
    });
  }
  const unmatchedOverrides = Object.keys(collectionOverrides).filter((name) => !matchedOverrides.has(name));
  if (unmatchedOverrides.length) {
    console.error(`[warn] --max-per-collection 未匹配到任何 collection（已忽略）: ${unmatchedOverrides.join(", ")}`);
  }

  if (!aggregate.length) throw new Error(`没有可汇总的 wiki 结果：${root}`);
  const out = overview.writeOverviews({
    entries: aggregate,
    outputDir: root,
    collection: "Wiki Collections",
    singleFile: true,
  });
  console.log(
    JSON.stringify(
      {
        overview: out.indexPath,
        entries: out.entries,
        qa_total: out.qaTotal,
        max_per_wiki: maxPerWiki,
        max_per_collection: collectionOverrides,
        collections: perCollection,
      },
      null,
      2
    )
  );
}

main();

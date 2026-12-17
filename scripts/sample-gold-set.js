"use strict";

/**
 * 金标集抽样（P2 评测骨架）：
 * 从跨集合回归输出 <outRoot>/<集合>/qa/qa-all.jsonl 中确定性地抽取约 100 条 QA，
 * 生成带人工标注字段（faithful / self_contained / timeless / non_trivial / domain_relevant）
 * 的 gold-set.jsonl。再次运行时保留已填写的标注（按 qa_id 合并）。
 *
 * 用法：
 *   node scripts/sample-gold-set.js [--root "/Users/xsc/d/try/wiki"] [--out ".../gold-set/gold-set.jsonl"]
 *        [--target 100] [--score]
 *   --score: 不重新抽样，只统计现有 gold-set 的标注完成度与通过率。
 */

const fs = require("fs");
const path = require("path");

const DEFAULT_ROOT = "/Users/xsc/d/try/wiki";
const DEFAULT_TARGET = 100;
const EXCLUDED_COLLECTIONS = new Set(["scholarpedia"]);
const ANNOTATION_FIELDS = ["faithful", "self_contained", "timeless", "non_trivial", "domain_relevant"];

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") args.help = true;
    else if (a === "--score") args.score = true;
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
      /* ignore malformed line */
    }
  }
  return rows;
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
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

function allocateQuotas(counts, target) {
  const n = counts.length;
  const quotas = new Array(n).fill(0);
  if (!n) return quotas;
  let remaining = Math.min(target, counts.reduce((a, b) => a + b, 0));
  // Equal share first, then redistribute leftovers to collections with remaining capacity.
  const base = Math.floor(remaining / n);
  for (let i = 0; i < n; i++) quotas[i] = Math.min(counts[i], base);
  remaining -= quotas.reduce((a, b) => a + b, 0);
  let guard = 0;
  while (remaining > 0 && guard++ < target * 2 + n) {
    let progressed = false;
    for (let i = 0; i < n && remaining > 0; i++) {
      if (quotas[i] < counts[i] && (quotas[i] === base || remaining > 0)) {
        // Prefer collections below the current average share; fall back to round-robin.
        if (quotas[i] <= Math.ceil(target / n) || n === 1) {
          quotas[i]++;
          remaining--;
          progressed = true;
        }
      }
    }
    if (!progressed) {
      let best = -1;
      for (let i = 0; i < n; i++) {
        if (quotas[i] < counts[i] && (best < 0 || counts[i] - quotas[i] > counts[best] - quotas[best])) best = i;
      }
      if (best < 0) break;
      quotas[best]++;
      remaining--;
    }
  }
  return quotas;
}

function existingAnnotationsByQaId(outPath) {
  const map = new Map();
  for (const row of readJsonl(outPath)) {
    const id = row.qa_id || row.source && row.source.qa_id || row.gold_id;
    if (id && row.annotation) map.set(String(id), row.annotation);
  }
  return map;
}

function scoreGold(file) {
  const rows = readJsonl(file);
  const total = rows.length;
  const perField = {};
  for (const f of ANNOTATION_FIELDS) perField[f] = { annotated: 0, pass: 0, fail: 0 };
  let fullyAnnotated = 0;
  let strictPass = 0;
  for (const row of rows) {
    const ann = row.annotation || {};
    let allDone = true;
    let allTrue = true;
    for (const f of ANNOTATION_FIELDS) {
      const v = ann[f];
      if (typeof v === "boolean") {
        perField[f].annotated++;
        if (v) {
          perField[f].pass++;
        } else {
          perField[f].fail++;
          allTrue = false;
        }
      } else {
        allDone = false;
        allTrue = false;
      }
    }
    if (allDone) fullyAnnotated++;
    if (allDone && allTrue) strictPass++;
  }
  const out = {
    file,
    total,
    fully_annotated: fullyAnnotated,
    strict_pass: strictPass,
    strict_pass_rate: fullyAnnotated ? Math.round((strictPass / fullyAnnotated) * 1000) / 10 + "%" : "n/a",
    fields: perField,
  };
  console.log(JSON.stringify(out, null, 2));
  return out;
}

function main() {
  const a = parseArgs(process.argv.slice(2));
  if (a.help) {
    console.log(`用法: node scripts/sample-gold-set.js [--root DIR] [--out FILE] [--target 100] [--score]`);
    return;
  }
  const root = path.resolve(String(a.root || DEFAULT_ROOT));
  const outPath = path.resolve(String(a.out || path.join(root, "gold-set", "gold-set.jsonl")));
  if (a.score) {
    scoreGold(outPath);
    return;
  }
  if (!isDir(root)) throw new Error("回归输出目录不存在: " + root);
  const target = Math.max(1, Math.floor(Number(a.target) || DEFAULT_TARGET));
  const report = readJson(path.join(root, "all-wikis-manifest.json")) || readJson(path.join(root, "regression-manifest.json"));
  const collections = [];
  if (report && Array.isArray(report.collections)) {
    for (const c of report.collections) {
      if (!c.collection || c.skipped || c.error) continue;
      if (EXCLUDED_COLLECTIONS.has(String(c.collection).toLowerCase())) continue;
      collections.push(c.collection);
    }
  } else {
    for (const name of fs.readdirSync(root, { withFileTypes: true })) {
      if (name.isDirectory() && !name.name.startsWith(".") && !EXCLUDED_COLLECTIONS.has(name.name.toLowerCase()) && isDir(path.join(root, name.name, "qa"))) {
        collections.push(name.name);
      }
    }
  }
  collections.sort();

  const perCollection = collections.map((collection) => {
    const qaDir = path.join(root, collection, "qa");
    const rows = readJsonl(path.join(qaDir, "qa-all.jsonl")).filter((r) => r && r.question && r.answer);
    const manifest = readJson(path.join(qaDir, "manifest.json")) || {};
    const entryByTitle = new Map();
    for (const e of manifest.entries || []) entryByTitle.set(e.title, e);
    return { collection, rows, entryByTitle };
  });
  const counts = perCollection.map((x) => x.rows.length);
  const quotas = allocateQuotas(counts, target);
  const existing = existingAnnotationsByQaId(outPath);
  const outRows = [];
  let goldSeq = 0;
  perCollection.forEach((pc, idx) => {
    const picked = pickEvenly(pc.rows, quotas[idx]);
    for (const row of picked) {
      const src = row.source || {};
      const entry = pc.entryByTitle.get(row.chunkName) || {};
      const qaId = row.id || "";
      const prev = existing.get(String(qaId)) || {};
      const annotation = {
        faithful: typeof prev.faithful === "boolean" ? prev.faithful : null,
        self_contained: typeof prev.self_contained === "boolean" ? prev.self_contained : null,
        timeless: typeof prev.timeless === "boolean" ? prev.timeless : null,
        non_trivial: typeof prev.non_trivial === "boolean" ? prev.non_trivial : null,
        domain_relevant: typeof prev.domain_relevant === "boolean" ? prev.domain_relevant : null,
        annotator: typeof prev.annotator === "string" ? prev.annotator : "",
        notes: typeof prev.notes === "string" ? prev.notes : "",
        annotated_at: typeof prev.annotated_at === "string" ? prev.annotated_at : "",
      };
      goldSeq++;
      outRows.push({
        gold_id: "gold-" + String(goldSeq).padStart(3, "0"),
        qa_id: qaId,
        collection: pc.collection,
        title: row.chunkName || entry.title || "",
        question: row.question,
        answer: row.answer,
        evidence_quotes: Array.isArray(row.evidence_quotes) ? row.evidence_quotes : src.evidence_quotes || [],
        generator: src.generator || entry.generator || "",
        model_id: src.model_id || (entry.llm && entry.llm.model_id) || "",
        judge_model_id: (entry.llm && entry.llm.judge_model_id) || "",
        knowledge_type: src.knowledge_type || "",
        time_sensitivity: src.time_sensitivity || "",
        domain: entry.domain ? { score: entry.domain.score, level: entry.domain.level } : null,
        aliases: Array.isArray(entry.aliases) ? entry.aliases : [],
        source: {
          wiki: src.wiki || "",
          page_title: src.page_title || row.chunkName || "",
          page_url: src.page_url || "",
          revid: src.revid != null ? src.revid : null,
          markdown_file: src.markdown_file || "",
          section: src.section || "",
          block_id: src.block_id || "",
          paragraph_index: src.paragraph_index != null ? src.paragraph_index : null,
          chunk_index: src.chunk_index != null ? src.chunk_index : null,
          chunk_count: src.chunk_count != null ? src.chunk_count : null,
        },
        annotation,
      });
    }
  });
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, outRows.map((r) => JSON.stringify(r)).join("\n") + "\n", "utf8");
  const byCollection = {};
  for (const r of outRows) byCollection[r.collection] = (byCollection[r.collection] || 0) + 1;
  console.log(`金标候选: ${outPath}（${outRows.length} 条 / ${collections.length} 个集合）`);
  console.log("集合分布: " + JSON.stringify(byCollection));
  const pending = outRows.filter((r) => ANNOTATION_FIELDS.some((f) => typeof r.annotation[f] !== "boolean")).length;
  console.log(`待标注: ${pending} 条；字段: ${ANNOTATION_FIELDS.join(", ")}`);
}

main();

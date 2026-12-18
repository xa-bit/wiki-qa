#!/usr/bin/env node
"use strict";

/**
 * Cross-article duplicate QA cleanup + globally unique IDs.
 *
 * The generator deduplicates within one article, but the same definition can
 * be extracted from several articles (AMS/NOAA/Coastal Wiki) and old IDs did
 * not include the collection, causing collisions between collections.
 *
 * Usage:
 *   node scripts/dedup-qa.js [--root /Users/xsc/d/try/wiki]
 *       [--wiki-root /Users/xsc/d/wiki] [--apply] [--no-overviews]
 *       [--report /tmp/wiki-qa-dedup-report.json]
 *
 * Without --apply it only reports what would be removed.
 */

const fs = require("fs");
const path = require("path");
const pipeline = require("../server/pipeline");
const wiki = require("../server/wiki");

const EXCLUDED_COLLECTIONS = new Set(["scholarpedia"]);

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--apply") args.apply = true;
    else if (a === "--no-overviews") args.noOverviews = true;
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

function listCollections(root) {
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !EXCLUDED_COLLECTIONS.has(d.name.toLowerCase()))
    .map((d) => d.name)
    .filter((name) => fs.existsSync(path.join(root, name, "qa", "manifest.json")))
    .sort();
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const root = path.resolve(args.root || "/Users/xsc/d/try/wiki");
  const wikiRoot = path.resolve(args["wiki-root"] || "/Users/xsc/d/wiki");
  const reportPath = path.resolve(args.report || "/tmp/wiki-qa-dedup-report.json");
  const collections = listCollections(root);
  const records = [];
  const idSeen = new Map();

  for (const collection of collections) {
    const qaDir = path.join(root, collection, "qa");
    const manifest = JSON.parse(fs.readFileSync(path.join(qaDir, "manifest.json"), "utf8"));
    for (let entryIndex = 0; entryIndex < (manifest.entries || []).length; entryIndex++) {
      const entry = manifest.entries[entryIndex];
      if (!entry.qa_file) continue;
      const file = path.join(qaDir, entry.qa_file);
      if (!fs.existsSync(file)) continue;
      const rows = readJsonl(file);
      rows.forEach((row, rowIndex) => {
        const qKey = wiki.normalizeQuestion(row.question);
        if (!qKey) return;
        records.push({ collection, qaDir, entryIndex, entry, qaFile: entry.qa_file, rowIndex, row, qKey });
        if (row.id) {
          const list = idSeen.get(row.id) || [];
          list.push(`${collection}/${entry.title}`);
          idSeen.set(row.id, list);
        }
      });
    }
  }

  const groups = new Map();
  for (const rec of records) {
    const list = groups.get(rec.qKey) || [];
    list.push(rec);
    groups.set(rec.qKey, list);
  }

  const duplicateGroups = [];
  const removals = new Map(); // collection|qaFile -> Set(rowIndex)
  for (const [qKey, recs] of groups) {
    if (recs.length < 2) continue;
    const ranked = recs.slice().sort((a, b) => {
      const am = wiki.isMainDefinitionQuestion(a.row.question, [a.entry.title, ...(a.entry.aliases || [])]);
      const bm = wiki.isMainDefinitionQuestion(b.row.question, [b.entry.title, ...(b.entry.aliases || [])]);
      if (am !== bm) return bm ? 1 : -1;
      const al = String(a.row.answer || "").length;
      const bl = String(b.row.answer || "").length;
      if (al !== bl) return bl - al;
      return `${a.collection}/${a.qaFile}/${a.rowIndex}`.localeCompare(`${b.collection}/${b.qaFile}/${b.rowIndex}`);
    });
    const winner = ranked[0];
    const losers = ranked.slice(1);
    for (const loser of losers) {
      const key = `${loser.collection}|${loser.qaFile}`;
      if (!removals.has(key)) removals.set(key, new Set());
      removals.get(key).add(loser.rowIndex);
    }
    duplicateGroups.push({
      question: qKey,
      winner: {
        collection: winner.collection,
        title: winner.entry.title,
        id: winner.row.id || "",
        answer_chars: String(winner.row.answer || "").length,
        main_definition: wiki.isMainDefinitionQuestion(winner.row.question, [winner.entry.title, ...(winner.entry.aliases || [])]),
      },
      losers: losers.map((x) => ({
        collection: x.collection,
        title: x.entry.title,
        id: x.row.id || "",
        answer_chars: String(x.row.answer || "").length,
      })),
    });
  }

  const duplicateIdsBefore = [...idSeen.entries()].filter(([, list]) => list.length > 1);
  const report = {
    generated_at: new Date().toISOString(),
    root,
    collections,
    records: records.length,
    duplicate_groups: duplicateGroups.length,
    duplicate_rows_removed: duplicateGroups.reduce((n, g) => n + g.losers.length, 0),
    articles_affected: new Set(
      duplicateGroups.flatMap((g) => g.losers.map((x) => `${x.collection}/${x.title}`))
    ).size,
    duplicate_id_groups_before: duplicateIdsBefore.length,
    duplicate_id_rows_before: duplicateIdsBefore.reduce((n, [, list]) => n + list.length, 0),
    groups: duplicateGroups,
  };

  if (!args.apply) {
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n", "utf8");
    console.log(
      JSON.stringify(
        {
          dry_run: true,
          records: report.records,
          duplicate_groups: report.duplicate_groups,
          duplicate_rows_removed: report.duplicate_rows_removed,
          articles_affected: report.articles_affected,
          duplicate_id_groups_before: report.duplicate_id_groups_before,
          duplicate_id_rows_before: report.duplicate_id_rows_before,
          report: reportPath,
        },
        null,
        2
      )
    );
    return;
  }

  let writtenCollections = 0;
  for (const collection of collections) {
    const qaDir = path.join(root, collection, "qa");
    const manifestPath = path.join(qaDir, "manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const entries = manifest.entries || [];
    for (const entry of entries) {
      if (!entry.qa_file) continue;
      const oldFile = path.join(qaDir, entry.qa_file);
      if (!fs.existsSync(oldFile)) continue;
      const rows = readJsonl(oldFile);
      const remove = removals.get(`${collection}|${entry.qa_file}`) || new Set();
      const kept = rows.filter((_, idx) => !remove.has(idx));
      const fileStem = String(entry.source_file || "").replace(/\.md$/i, "");
      const relFile = entry.rel_file || (entry.source_file ? "markdown/" + entry.source_file : "");
      const idBase = `${wiki.slugify(fileStem || entry.title)}-${wiki.shortHash(relFile + "|" + collection)}`;
      kept.forEach((row, idx) => {
        row.id = `${idBase}-q${idx + 1}`;
      });
      if (kept.length) {
        writeJsonl(oldFile, kept);
        entry.qa_file = path.basename(oldFile);
        entry.qa_count = kept.length;
        entry.qa_labels = summarizeLabels(kept, "knowledgeType");
      } else {
        try {
          fs.rmSync(oldFile);
        } catch {
          /* ignore */
        }
        entry.qa_file = null;
        entry.qa_count = 0;
        entry.qa_labels = {};
      }
    }

    const allRows = [];
    let qaFiles = 0;
    for (const entry of entries) {
      if (!entry.qa_file) continue;
      const file = path.join(qaDir, entry.qa_file);
      if (!fs.existsSync(file)) continue;
      allRows.push(...readJsonl(file));
      qaFiles++;
    }
    const combined = path.join(qaDir, "qa-all.jsonl");
    writeJsonl(combined, allRows);
    manifest.qa_files = qaFiles;
    manifest.qa_total = allRows.length;
    manifest.processed_no_qa = entries.filter((e) => !isPendingEntry(e) && !e.qa_file).length;
    manifest.knowledge_type_counts = summarizeLabels(allRows, "knowledgeType");
    manifest.time_sensitivity_counts = summarizeLabels(allRows, "timeSensitivity");
    manifest.combined_file = "qa-all.jsonl";
    manifest.deduped_at = new Date().toISOString();
    manifest.dedup_report = {
      duplicate_groups: duplicateGroups.length,
      duplicate_rows_removed: report.duplicate_rows_removed,
      unique_ids: true,
    };
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");

    if (!args.noOverviews) {
      pipeline.generateOverviews({
        inputRoot: path.join(wikiRoot, collection),
        outputDir: qaDir,
        log: () => {},
      });
    }
    writtenCollections++;
  }

  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n", "utf8");
  console.log(
    JSON.stringify(
      {
        applied: true,
        collections: writtenCollections,
        duplicate_groups: report.duplicate_groups,
        duplicate_rows_removed: report.duplicate_rows_removed,
        articles_affected: report.articles_affected,
        duplicate_id_groups_before: report.duplicate_id_groups_before,
        report: reportPath,
      },
      null,
      2
    )
  );
}

if (require.main === module) main();

module.exports = { main, readJsonl, writeJsonl, summarizeLabels };

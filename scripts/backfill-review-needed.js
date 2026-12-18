#!/usr/bin/env node
"use strict";

/**
 * Add deterministic review_needed flags for the regressed entries:
 *   - missing_main_definition: the article has a lead/definition target but no
 *     accepted QA asks the main definition of the article subject;
 *   - main_definition_not_first: a main-definition QA exists but is not first.
 *
 * Existing review items (e.g. organization_or_entity from the LLM/judge) are
 * preserved. Regenerates per-wiki overviews afterwards so the review markers
 * are visible in the review UI.
 *
 * Usage:
 *   node scripts/backfill-review-needed.js --selection /tmp/.../selection.json
 *      [--root /Users/xsc/d/try/wiki] [--wiki-root /Users/xsc/d/wiki]
 */

const fs = require("fs");
const path = require("path");
const pipeline = require("../server/pipeline");
const wiki = require("../server/wiki");

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) args[a.slice(2)] = argv[++i];
  }
  return args;
}
function readJsonl(file) {
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      try { return JSON.parse(l); } catch { return null; }
    })
    .filter(Boolean);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const root = path.resolve(args.root || "/Users/xsc/d/try/wiki");
  const wikiRoot = path.resolve(args["wiki-root"] || "/Users/xsc/d/wiki");
  const selection = JSON.parse(fs.readFileSync(path.resolve(args.selection), "utf8"));
  const affected = new Set();
  const stats = { entries: 0, missing_added: 0, missing_removed: 0, not_first_added: 0, not_first_removed: 0, already: 0 };
  for (const [collection, list] of Object.entries(selection.collections || {})) {
    const qaDir = path.join(root, collection, "qa");
    const manifestPath = path.join(qaDir, "manifest.json");
    if (!fs.existsSync(manifestPath)) throw new Error("missing manifest: " + manifestPath);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const bySource = new Map((manifest.entries || []).map((e) => [e.source_file, e]));
    let changed = false;
    for (const item of list) {
      const entry = bySource.get(item.file);
      if (!entry || !entry.qa_file) continue;
      const rows = readJsonl(path.join(qaDir, entry.qa_file));
      if (!rows.length) continue;
      stats.entries++;
      const mdPath = path.join(manifest.markdown_dir || path.join(wikiRoot, collection, "markdown"), entry.source_file);
      if (!fs.existsSync(mdPath)) continue;
      const prep = wiki.prepareArticle(fs.readFileSync(mdPath, "utf8"), {
        fileStem: String(entry.source_file).replace(/\.md$/i, ""),
        relFile: entry.rel_file || "markdown/" + entry.source_file,
        collection,
        options: manifest.options || {},
      });
      if (prep.filtered) continue;
      const names = [entry.title, entry.subject, ...(entry.aliases || [])].filter(Boolean);
      const idx = rows.findIndex((r) => wiki.isMainDefinitionQuestion(r.question, names));
      const reviews = Array.isArray(entry.review_needed) ? entry.review_needed : [];
      const isMissingReview = (x) => x && (x.type === "missing_main_definition" || x.reason === "missing_main_definition");
      const isNotFirstReview = (x) => x && (x.type === "main_definition_not_first" || x.reason === "main_definition_not_first");
      const hasMissing = reviews.some((x) => x && (x.type === "missing_main_definition" || x.reason === "missing_main_definition"));
      const hasNotFirst = reviews.some((x) => x && (x.type === "main_definition_not_first" || x.reason === "main_definition_not_first"));
      const wantMissing = prep.mainDefinitionRequired && idx < 0;
      const wantNotFirst = idx > 0;
      const filtered = reviews.filter((x) => {
        if (isMissingReview(x) && !wantMissing) {
          stats.missing_removed++;
          return false;
        }
        if (isNotFirstReview(x) && !wantNotFirst) {
          stats.not_first_removed++;
          return false;
        }
        return true;
      });
      let next = filtered;
      let updated = false;
      if (wantMissing && !hasMissing) {
        next = next.concat({
          type: "missing_main_definition",
          reason: "missing_main_definition",
          text: `The accepted QA do not contain a main definition of "${entry.title}".`,
        });
        updated = true;
        stats.missing_added++;
      } else if (wantNotFirst && !hasNotFirst) {
        next = next.concat({
          type: "main_definition_not_first",
          reason: "main_definition_not_first",
          text: `The main definition of "${entry.title}" is not the first accepted QA.`,
        });
        updated = true;
        stats.not_first_added++;
      } else if (!updated && (hasMissing || hasNotFirst)) {
        stats.already++;
      }
      if (updated || next.length !== reviews.length) {
        entry.review_needed = next;
        changed = true;
      }
    }
    if (changed) {
      fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
      affected.add(collection);
    }
  }
  for (const collection of affected) {
    pipeline.generateOverviews({
      inputRoot: path.join(wikiRoot, collection),
      outputDir: path.join(root, collection, "qa"),
      log: () => {},
    });
  }
  console.log(JSON.stringify({ ...stats, affected: [...affected] }, null, 2));
}

if (require.main === module) main();
module.exports = { main };

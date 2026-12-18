#!/usr/bin/env node
"use strict";

/**
 * Deterministic post-processing across the exported QA corpus:
 *   1. History/case cleanup (user decision: history events are not in the
 *      default stable-science export):
 *        - drop rows with knowledge_type === "history";
 *        - drop rows whose question matches checkHistoricalEvent (founding /
 *          organization history / first-name / year-event patterns);
 *        - drop rows with a dated event in question/answer ("July 4-5, 1999").
 *      Mechanism/relation QAs from the same articles are kept.
 *   2. First-use abbreviation expansion from the curated acronym dictionary
 *      (WMO/GTS/NWP/ENSO/MODIS/DART/...); ambiguous acronyms still require
 *      local/source evidence. Expands the first occurrence in each answer.
 *
 * The script re-IDs rows after removal, rebuilds qa-all/manifests and per-wiki
 * overviews. The top overview is regenerated separately by
 * scripts/export-top-overview.js.
 *
 * Usage:
 *   node scripts/postprocess-qa.js [--root /Users/xsc/d/try/wiki]
 *       [--wiki-root /Users/xsc/d/wiki] [--apply] [--no-overviews]
 *       [--report /tmp/wiki-qa-postprocess-report.json]
 */

const fs = require("fs");
const path = require("path");
const pipeline = require("../server/pipeline");
const wiki = require("../server/wiki");
const format = require("../server/format");
const acronyms = require("../server/acronyms");

const EXCLUDED = new Set(["scholarpedia"]);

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
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8").split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
    try { return JSON.parse(l); } catch { return null; }
  }).filter(Boolean);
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

/**
 * Conservative non-en/zh row detector. `wiki.detectLanguage` can misclassify a
 * short English row containing "per" as Italian; require either Spanish
 * punctuation or a set of >=5 distinctive stopwords before dropping a QA.
 */
function strongNonEnSignal(text) {
  const t = String(text || "");
  if (/[¿¡]/.test(t)) return "es";
  const maps = {
    es: /\b(?:que|el|los|las|del|por|para|una|es|son|sus|como|más|sobre|entre|desde|hasta|cuando|donde|porque|también|pero|muy|con|un|se|su|lo|al|fue|fueron|han|hay|según|durante|puede|pueden|debe|deben|tiene|tienen|otro|otra|otros|otras|todo|toda|todos|todas|así|aunque|mientras|través|dentro|fuera|bajo|ante|tras|contra|hacia)\b/g,
    fr: /\b(?:les|des|du|et|est|sont|une|pour|par|avec|dans|sur|au|aux|ce|cette|ces|qui|que|dont|comme|plus|entre|depuis|jusqu|mais|ou|où|être|était|étaient|leur|leurs|nous|vous|ils|elles|peut|peuvent|doit|doivent|selon|pendant|ainsi|aussi|très|autre|autres|tout|tous|toute|toutes|même|mêmes|chaque|plusieurs|vers|chez|sans|sous|avant|après|alors|donc|car|ni|soit|tant|tel|telle)\b/g,
    nl: /\b(?:het|een|van|op|te|dat|die|dit|deze|voor|met|aan|bij|uit|naar|om|als|ook|maar|of|wordt|worden|is|zijn|heeft|hebben|niet|meer|tussen|door|werd|werden|kan|kunnen|moet|moeten|volgens|tijdens|omdat|echter|zeer|ander|andere|veel|vele|zoals|zowel|geen|alleen|reeds|altijd|nooit|soms|vaak|hier|daar|waar|wanneer|terwijl|hoewel|want|dus|dan|toch|wel)\b/g,
    de: /\b(?:der|die|das|und|von|zu|den|dem|des|ein|eine|einen|einem|einer|ist|sind|mit|auf|für|im|am|an|als|auch|werden|wird|wurde|wurden|nicht|oder|aber|bei|aus|nach|über|zwischen|durch|kann|können|muss|müssen|sehr|mehr|nur|noch|schon|bereits|jedoch|sondern|sowie|sowohl|während|wegen|gegen|ohne|unter|vor|hinter|neben|innerhalb|außerhalb|aufgrund|bezüglich|hinsichtlich)\b/g,
    it: /\b(?:il|lo|gli|le|di|del|della|dei|delle|con|per|tra|fra|che|non|sono|è|un|una|uno|come|più|anche|ma|da|al|alla|nel|nella|essere|stato|stati|ha|hanno|viene|vengono|secondo|durante|può|possono|deve|devono|altro|altra|altri|altre|tutto|tutta|tutti|tutte|stesso|stessa|ogni|alcuni|alcune|molto|molta|molti|molte|sempre|mai|spesso|qui|qua|dove|quando|mentre|perché|poiché|affinché|sebbene|nonostante|tuttavia|inoltre|quindi|dunque|attraverso|verso|contro|senza|sopra|sotto|davanti|dietro|vicino|lontano)\b/g,
    pt: /\b(?:os|as|do|da|dos|das|em|no|na|nos|nas|por|para|com|que|não|são|é|um|uma|como|mais|também|mas|ou|entre|desde|até|sobre|ser|foi|foram|tem|têm|pode|podem|deve|devem|segundo|durante|outro|outra|outros|outras|todo|toda|todos|todas|mesmo|mesma|cada|alguns|algumas|muito|muita|muitos|muitas|sempre|nunca|aqui|ali|onde|quando|enquanto|porque|pois|embora|entretanto|portanto|através|contra|sem|acima|abaixo|diante|atrás|perto|longe)\b/g,
  };
  const lower = t.toLowerCase();
  for (const [lang, re] of Object.entries(maps)) {
    const set = new Set(lower.match(re) || []);
    if (set.size >= 5) return lang;
  }
  return "";
}
function listCollections(root) {
  return fs.readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !EXCLUDED.has(d.name.toLowerCase()))
    .map((d) => d.name)
    .filter((name) => fs.existsSync(path.join(root, name, "qa", "manifest.json")))
    .sort();
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const root = path.resolve(args.root || "/Users/xsc/d/try/wiki");
  const wikiRoot = path.resolve(args["wiki-root"] || "/Users/xsc/d/wiki");
  const reportPath = path.resolve(args.report || "/tmp/wiki-qa-postprocess-report.json");
  const collections = listCollections(root);
  const report = {
    generated_at: new Date().toISOString(),
    root,
    applied: !!args.apply,
    removed: { history_type: 0, historical_event: 0, specific_date_event: 0, language_mismatch: 0, script_mismatch: 0 },
    removed_examples: [],
    acronym: { rows_expanded: 0, examples: [] },
    script: { rows_converted: 0, rows_dropped: 0, examples: [] },
    collections: [],
  };
  let totalBefore = 0;
  let totalAfter = 0;
  let totalRemoved = 0;

  for (const collection of collections) {
    const qaDir = path.join(root, collection, "qa");
    const manifestPath = path.join(qaDir, "manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const entries = manifest.entries || [];
    const mdDir = manifest.markdown_dir || path.join(wikiRoot, collection, "markdown");
    const allowedLangs = String((manifest.options && manifest.options.language) || "en,zh").toLowerCase().split(/[\s,]+/).filter(Boolean);
    const allowAllLangs = !allowedLangs.length || allowedLangs.includes("all");
    let collectionChanged = false;
    let removed = 0;
    let expanded = 0;
    let scriptConverted = 0;
    let before = 0;
    let after = 0;

    for (const entry of entries) {
      if (!entry.qa_file) continue;
      const file = path.join(qaDir, entry.qa_file);
      if (!fs.existsSync(file)) continue;
      const rows = readJsonl(file);
      before += rows.length;
      const mdPath = path.join(mdDir, entry.source_file);
      const md = fs.existsSync(mdPath) ? fs.readFileSync(mdPath, "utf8").slice(0, 200000) : "";
      const sourceText = [entry.title, ...(entry.aliases || []), md].filter(Boolean).join("\n") || "source";
      const articleScript = wiki.detectChineseScript(String(entry.title || "") + "\n" + md).script;
      const kept = [];
      let entryExpanded = 0;
      let entryChanged = false;
      for (const row of rows) {
        const src = row.source || {};
        let dropReason = "";
        if (src.knowledge_type === "history") dropReason = "history_type";
        else if (!format.checkHistoricalEvent(row.question).ok) dropReason = "historical_event";
        else {
          const dateInQuestion = format.hasMonthDayYearEvent(row.question);
          const dateInAnswer = format.hasMonthDayYearEvent(row.answer);
          const eventCue = /\b(?:example\s+of|what\s+event|what\s+happened|when\s+did|why\s+did|history|historical|origin|prior\s+to|before|after|during|occurred|happened)\b/i.test(String(row.question || ""));
          if (dateInQuestion || (dateInAnswer && eventCue)) dropReason = "specific_date_event";
        }
        if (dropReason) {
          removed++;
          report.removed[dropReason]++;
          if (report.removed_examples.length < 40) {
            report.removed_examples.push({ collection, entry: entry.title, reason: dropReason, question: String(row.question || "").slice(0, 180) });
          }
          entryChanged = true;
          continue;
        }
        if (!allowAllLangs) {
          const rowLang = strongNonEnSignal(String(row.question || "") + "\n" + String(row.answer || ""));
          if (rowLang && !allowedLangs.includes(rowLang)) {
            removed++;
            report.removed.language_mismatch++;
            if (report.removed_examples.length < 40) {
              report.removed_examples.push({ collection, entry: entry.title, reason: "language_mismatch:" + rowLang, question: String(row.question || "").slice(0, 180) });
            }
            entryChanged = true;
            continue;
          }
        }
        // Chinese script consistency: convert a row in the opposite script to
        // the article's dominant script; drop only if conversion cannot fix it.
        if (
          (articleScript === "Hant" || articleScript === "Hans") &&
          /[\u3400-\u9fff]/.test(String(row.question || "") + String(row.answer || ""))
        ) {
          const beforeCheck = wiki.checkChineseScript(String(row.question || "") + "\n" + String(row.answer || ""), { script: articleScript });
          if (!beforeCheck.ok) {
            const beforeQuestion = String(row.question || "");
            row.question = wiki.normalizeChineseScript(row.question, articleScript);
            row.answer = wiki.normalizeChineseScript(row.answer, articleScript);
            const afterCheck = wiki.checkChineseScript(String(row.question || "") + "\n" + String(row.answer || ""), { script: articleScript });
            if (!afterCheck.ok) {
              removed++;
              report.removed.script_mismatch++;
              if (report.removed_examples.length < 40) {
                report.removed_examples.push({ collection, entry: entry.title, reason: "script_mismatch", question: beforeQuestion.slice(0, 180) });
              }
              entryChanged = true;
              continue;
            }
            scriptConverted++;
            entryChanged = true;
            if (report.script.examples.length < 20) {
              report.script.examples.push({ collection, entry: entry.title, target: articleScript, question: row.question.slice(0, 180) });
            }
          }
        }
        let answer = String(row.answer || "");
        const expandedAnswer = acronyms.expandAcronymsFromSource(answer, sourceText, entry.language || "en");
        if (expandedAnswer && expandedAnswer !== answer) {
          if (report.acronym.examples.length < 40) {
            report.acronym.examples.push({
              collection,
              entry: entry.title,
              before: answer.slice(0, 200),
              after: expandedAnswer.slice(0, 240),
            });
          }
          row.answer = expandedAnswer;
          entryExpanded++;
          entryChanged = true;
        }
        kept.push(row);
      }
      expanded += entryExpanded;
      if (!entryChanged) continue;
      // Re-ID remaining rows with the same collection+file hash as finalize/dedup.
      const fileStem = String(entry.source_file || "").replace(/\.md$/i, "");
      const relFile = entry.rel_file || "markdown/" + entry.source_file;
      const idBase = `${wiki.slugify(fileStem || entry.title)}-${wiki.shortHash(relFile + "|" + collection)}`;
      kept.forEach((row, idx) => { row.id = `${idBase}-q${idx + 1}`; });
      if (kept.length) {
        if (args.apply) writeJsonl(file, kept);
        entry.qa_file = path.basename(file);
        entry.qa_count = kept.length;
        entry.qa_labels = summarizeLabels(kept, "knowledgeType");
      } else {
        if (args.apply) {
          try { fs.rmSync(file); } catch { /* ignore */ }
        }
        entry.qa_file = null;
        entry.qa_count = 0;
        entry.qa_labels = {};
      }
      after += kept.length;
      collectionChanged = true;
    }
    // Entries that were untouched but have QA contribute to after counts.
    if (!collectionChanged) {
      after = before;
    } else {
      after = 0;
    }

    if (collectionChanged) {
      const allRows = [];
      let qaFiles = 0;
      let pending = 0;
      let processedNoQa = 0;
      for (const e of entries) {
        if (isPendingEntry(e)) { pending++; continue; }
        if (!e.qa_file) { processedNoQa++; continue; }
        const f = path.join(qaDir, e.qa_file);
        if (!fs.existsSync(f)) continue;
        allRows.push(...readJsonl(f));
        qaFiles++;
      }
      after = allRows.length;
      writeJsonl(path.join(qaDir, "qa-all.jsonl"), allRows);
      manifest.qa_files = qaFiles;
      manifest.qa_total = allRows.length;
      manifest.processed_no_qa = processedNoQa;
      manifest.pending_files = pending;
      manifest.processed_files = entries.length - pending;
      manifest.partial = pending > 0;
      manifest.knowledge_type_counts = summarizeLabels(allRows, "knowledgeType");
      manifest.time_sensitivity_counts = summarizeLabels(allRows, "timeSensitivity");
      manifest.combined_file = "qa-all.jsonl";
      manifest.postprocessed_at = new Date().toISOString();
      manifest.history_cleanup_removed = removed;
      if (args.apply) {
        fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
        if (!args.noOverviews) {
          pipeline.generateOverviews({ inputRoot: path.join(wikiRoot, collection), outputDir: qaDir, log: () => {} });
        }
      }
    }
    if (!args.apply) after = Math.max(0, before - removed);
    totalBefore += before;
    totalAfter += after;
    totalRemoved += removed;
    report.collections.push({ collection, before, after, removed, expanded, converted: scriptConverted, changed: collectionChanged });
  }
  report.acronym.rows_expanded = report.collections.reduce((n, c) => n + c.expanded, 0);
  report.script.rows_converted = report.collections.reduce((n, c) => n + c.converted, 0);
  report.script.rows_dropped = report.removed.script_mismatch;
  report.totals = { before: totalBefore, after: totalAfter, removed: totalRemoved };
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n", "utf8");
  console.log(JSON.stringify({ applied: !!args.apply, removed: report.removed, removed_total: totalRemoved, acronym_rows_expanded: report.acronym.rows_expanded, before: totalBefore, after: totalAfter, report: reportPath, collections: report.collections }, null, 2));
}

if (require.main === module) main();
module.exports = { main };

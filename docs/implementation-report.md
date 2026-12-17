# wiki-qa — Implementation Report（Round 1：确定性基线）

> 历史记录：Round 1 为不调用 LLM 的确定性提取基线。Round 2 已加入可选 LLM 生成层（`server/llm.js` / `server/llm-qa.js` / `prompts.md`）、新 wiki 集合适配、被拒段落可见性与跨集合回归。Round 3 进一步加入知识稳定性门禁与标签、默认 judge 复核（`deepseek-chat`）、每段最多 3 个原子 QA、条目领域过滤（`server/domain.js`）、站点清洗与 `math_lost`、别名/全称保证、5 条/集合回归（排除 Scholarpedia）与金标抽样；当前行为与统计以 README、`docs/llm-generation.md`、`docs/qa-rules.md`、`docs/regression-collections.md` 与 `docs/gold-set.md` 为准。

Date: 2026-12-16
Project: `/Users/xsc/d/git project/wiki-qa`
Source corpus: `/Users/xsc/d/wiki/costal wiki` (Coastal Wiki download; 1,829 Markdown entries in `markdown/`)
Requested output: `/Users/xsc/d/try/wiki/costal wiki/qa`

## 1. Scope

Build a standalone, LLM-free QA extractor for wiki entries. The wiki downloader already produces clean-ish Markdown with a clear structure (definition boxes, lead, sections, glossary terms). wiki-qa converts that structure deterministically into QA pairs, skips noisy material, and writes a uniform JSONL format. It intentionally does **not** generate thinking/reasoning tags, and applies the source-independence / answer-leakage / format rules of chunk-q-factual and q-a-factual as deterministic gates.

No third-party dependencies; Node.js built-ins only; no `npm install`.

## 2. Architecture

```text
wiki-qa/
├── server/index.js      HTTP server (port 3223): info/settings/list-dir/scan/preview/process/job/read-qa/open-dir
├── server/wiki.js       parser + cleaner + paragraph extraction + QA assembly + IDs/provenance
├── server/questions.js  topic classification + self-contained question templates (en/nl/fr)
├── server/paragraphs.js paragraph segmentation / transition filter / short substantive retention
├── server/format.js     question independence, answer source/citation, verbatim-leakage checks
├── server/pipeline.js   input resolution, default output mirror, per-entry processing, manifest/combined/overview
├── server/overview.js   two-column review overview: source blocks × QA, 8-color highlight/shadow, capacity splitting
├── server/state.js      settings defaults + state.json (runtime)
├── scripts/run-wiki-qa.js   CLI: --input/--output/--limit/--overwrite/--no-overview/...
├── scripts/export-overview.js  rebuild only overview*.md from existing manifest + QA
├── scripts/regress-first10.js  validate the current first-10 output against the rule gates
├── scripts/selftest.js      offline tests (synthetic + overview capacity + first 10 real entries)
└── web/                 simple Web UI (scan, preview, async process, output browser)
```

### Input resolution

- Input can be a wiki collection directory (contains `markdown/`) or the `markdown/` directory itself.
- If an upper directory contains exactly one collection below it (e.g. `/Users/xsc/d/wiki` → `/Users/xsc/d/wiki/costal wiki`), it is auto-resolved; with multiple collections the user must choose one.
- File order is **filename ascending (code-point order)**. `--limit 10` / UI “最多处理 N 条” selects the first N files. This is documented because “前十个” is otherwise ambiguous.
- Source provenance is parsed from the first HTML comment (`来源: wikitext/... · URL · revid ... · 抓取 ...`), with `manifest.json` as URL/revid fallback.

### Default output directory

- If source is `<base>/wiki/<collection>` and `<base>/try` exists → `<base>/try/wiki/<collection>/qa`.
- Otherwise `<collection>/qa`.
- Explicit output overrides this. For the required sample, the default is exactly `/Users/xsc/d/try/wiki/costal wiki/qa`.

### Extraction

1. Title = first heading; sections = subsequent headings with parent path stack.
2. Definition boxes: `**Definition of X:**`, `**Definitie van X:**`, `**Définition de X:**` inside the wiki tables; collect the following rows until the table footer (`This is the common definition`, `© VLIZ`, etc.).
3. Lead = lines before the first section heading; split into paragraphs.
4. Glossary page = title contains Definitions/Glossary/Terminology/…; `###` entries become term QAs.
5. Each substantive section/lead paragraph becomes one QA. Short intro/transition paragraphs are skipped; short factual paragraphs with a topic + predicate (e.g. OSPAR listing) are retained. Section-level long answers no longer exist.
6. Self-contained questions are generated from definition/term names, section headings, and coarse paragraph topics (production/use, fate, toxicity, regulation, provisions, experiments, evidence, etc.) using en/nl/fr templates.
7. Every question must pass source-independence format checks and the 7-word answer-leakage check; every answer must pass source/citation cleanup checks. Rejected QA rows are not written.
8. Deduplicate by question (keep the longest) and by normalized answer; IDs = `<file-stem-slug>-<6-char path hash>-qN`.

### Noise handling

Dropped from answer text:

- All table rows/borders (definition boxes, author boxes, reviewer boxes, Formula boxes, data tables).
- Author / reviewer citation boxes (`The main author…`, `Citation:`, `Article reviewed by`, `Please note…`).
- Reference/link/navigation sections: References/Referenties/Références, See also/Zie ook/Voir aussi, Related articles/Articles connexes, External/Internal links, Further reading, Disclaimer, Acknowledgements/Dankwoord/Remerciements, How to cite, Categories, Scientific name/Wetenschappelijke naam, Gallery, Photo credits.
- Figure captions and figure placeholders (`Fig. 1.`, `Figure 1:`, `:::` blocks and their indented labels), image/File links.
- Long-dash-bounded Formula/infobox blocks.
- HTML wrappers/entities, wiki templates, markdown link URLs, bare URLs, footnote markers, `[n]` markers.
- Figure/Table/Equation/Section/Chapter numbering references and parenthetical ranges.
- Website/source metadata (`Further details ... web site ...`).
- Author-year citations, `et al.` citations, numbered citation markers, DOI/URL.
- Generic markdown conversion artifacts.

Preserved/kept as source evidence:

- Definition text, lead paragraphs, section prose, glossary definitions, list content where it is prose-like.
- Inline LaTeX after conversion from `[math]…[/math]` to `$…$`.
- Source language and original wording; no paraphrase/generation.

An entry with 0 accepted QA is recorded in `manifest.json` with `skip_reasons`; no empty QA file is written. Current full-corpus dry run: 1,829 files → 19,412 QA, 43 entries with no retained QA; 954 individual answer paragraphs were rejected by the strict answer source/citation check. An in-memory full-corpus overview dry run produced 567 parts for 1,786 QA entries; the largest part file was ~106 KB.
- `3,3'-…` in the required first 10 now has one QA from its retained OSPAR paragraph (short factual paragraph, not an intro/transition).
- `AE-941` (Dutch) has two self-contained Dutch lead QAs; no source/“article” reference remains in the question.

### Output format

Per entry: `<stem>-qa.jsonl`, one JSON object per row:

```json
{
  "id": "...",
  "question": "...",
  "answer": "...",
  "label": "definition|lead|section|term|introduction",
  "gaPair": "",
  "track": "wiki",
  "chunkIndex": 0,
  "chunkName": "page title",
  "source": {
    "wiki": "coastalwiki.org",
    "page_title": "...",
    "page_url": "...",
    "revid": 77558,
    "markdown_file": "markdown/....md",
    "wikitext_file": "wikitext/....txt",
    "captured": "2026-12-16",
    "section": "Notes",
    "source_field": "section",
    "section_level": 2,
    "part": null,
    "parts": null,
    "block_id": "section:10"
  },
  "formatCheck": { "ok": true, "hits": [] },
  "answerFormatCheck": { "ok": true, "hits": [] },
  "leakageCheck": { "ok": true, "longest": 1 }
}
```

- No `thinking`, `thinkingPlan`, `reasoning`, or model fields.
- Compatible with the family's `-qa.jsonl` convention at least for `id/question/answer`; the extra `source` field preserves provenance.
- Aggregate: `qa-all.jsonl` (unless `--no-combined` / UI unchecked).
- Manifest: `manifest.json` with schema `wiki-qa/v1`, options, counts, per-entry `qa_file`, `qa_count`, `skip_reasons`, language, URL, revid, and an `overview` object (`index`, `parts`, `part_count`, `entries`, `qa_total`, `max_entries`, `max_chars`).
- Existing QA files are not overwritten by default; `--overwrite` rewrites them. 0-QA entries remove stale files when overwrite is on.
- `source.block_id` links each QA to its source block (`lead`, `definition:<line>`, `section:<line>`) for overview highlighting; it does not change QA text or IDs.
- `formatCheck`: question source-independence / document-structure check (ported from chunk-q-factual's rule-based format gate).
- `answerFormatCheck`: residual source references, author-year citations, numbered citations, DOI/URLs in the answer.
- `leakageCheck`: longest consecutive question/answer word overlap after removing allowed subject/title/heading terms (threshold < 7 words).

### Review overview

`writeOverview` is on by default. After writing QA files:

- `overview.md` — index of parts, entries, QA counts, skipped entries.
- `overview1.md, overview2.md…` — left/right review parts.

Design mirrors chunks-knowledge-groups / chunks-q-factual overview conventions:

- Left = cleaned complete useful source (Definition boxes + lead + prose sections, including short/no-QA sections); References / See also / Related articles / author/reviewer boxes / figure captions / formula tables are excluded.
- Right = generated QA cards.
- Each source paragraph <-> QA card share an alternating 8-color highlight background plus highlighter shadow; QA parts of the same paragraph keep the same color. Left source is paragraph-level highlighted, not sentence-level.
- Capacity: each part ≤ 10 wiki entries and ≈ ≤50,000 source+QA characters. Oversized entries are split into multiple parts; a single oversized block stays intact to avoid losing content. This keeps the required 10-entry / 51-QA sample in one part (~85 KB) while the full-corpus maximum part file is ~106 KB.
- `--no-overview` disables; `npm run overview` rebuilds from the existing manifest/QA files without re-extracting.
- For the required first-10 run, all 10 entries / 51 QA become 1 part (`overview1.md`, ~85 KB); there is no 0-QA skip list.

## 3. CLI / Web

```bash
npm start        # http://localhost:3223
npm test         # 92 passed；离线自测结果记录在输出目录 qa/test-record.md
npm run extract -- --input "/Users/xsc/d/wiki/costal wiki" --limit 10 --overwrite
npm run extract -- --input "/Users/xsc/d/wiki/costal wiki"          # all 1,829 entries
npm run overview -- --input "/Users/xsc/d/wiki/costal wiki"         # rebuild overview*.md only
npm run regress -- --input "/Users/xsc/d/wiki/costal wiki" --limit 10  # validate current output
```

Web UI: input/output directory choosers (server-side folder browser), limit, language filter, question-language, include flags, min length thresholds, max answer length, max QA per article, combined/overwrite/overview switches, scan list with per-entry QA counts and skip reasons, click-to-preview QA cards, async processing with logs/progress, output file list, open output directory; result panel shows the overview index and part count. The CLI/UI now use per-paragraph thresholds; short substantive paragraphs are retained by topic+predicate.

## 4. Test record location

The detailed test record for the required sample (first 10 entries, full-corpus dry run, npm test and UI/API smoke checks) is stored with the run output:

`/Users/xsc/d/try/wiki/costal wiki/qa/test-record.md`

The project-level offline test suite remains `scripts/selftest.js` (`npm test`). The architecture and extraction rules stay in this document; test results live with the output data.

## 5. Known limitations

1. Questions are template + topic-classifier generated, not natural-language rewrites; they are self-contained and format-checked but stylistically uniform.
2. Answers are cleaned source paragraphs, not paraphrases/summaries; no LLM rewriting is performed.
3. Tables, figure captions, images, and formula infoboxes are intentionally excluded; only inline `$…$` preserved. Downstream needing table data should use a separate extraction path.
4. The strict answer source/citation gate rejects 954 paragraphs on the full corpus; this is intentional rule enforcement, not silent loss (counts are in stats/manifest).
5. Short-paragraph retention is heuristic (topic category + predicate + transition patterns), not semantic understanding.
6. Language detection is a stopword heuristic for en/nl/fr; other languages fall back to English question templates while answers remain source-language.
7. No thinking tags, no LLM, no cross-entry merging; each entry's QA is independent.
8. The first-10 selection is filename-ordered by design. Using another ordering (manifest/download order) requires selecting those files explicitly or changing the scan order.
9. The overview left pane is cleaned source, not a byte-for-byte copy of the md: tables, author boxes, captions, and references are excluded. Highlighting is paragraph-level, not sentence-level.
10. Overview capacity uses entry count + raw source/QA character budgets; HTML/Markdown wrappers make the resulting file somewhat larger than the raw budget. A single oversized source block is kept intact and may make one part larger than the nominal budget.
11. Question format checks are deterministic and catch common/known source-dependent patterns; they are not an LLM semantic judge. Manual review remains useful via `overview*.md`.

## 6. Reproduce the required sample

```bash
cd "/Users/xsc/d/git project/wiki-qa"
node scripts/run-wiki-qa.js --input "/Users/xsc/d/wiki/costal wiki" --limit 10 --overwrite
node scripts/regress-first10.js --input "/Users/xsc/d/wiki/costal wiki" --limit 10
node scripts/export-overview.js --input "/Users/xsc/d/wiki/costal wiki"
# Equivalent UI: input the collection, set limit 10, scan, start processing.
```

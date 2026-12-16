"use strict";

/**
 * wiki-qa 离线自测（不联网、不调 LLM）：
 *   node scripts/selftest.js   （npm test）
 * 覆盖：Definition / 导言 / 章节 / 术语表、作者框与参考表噪声、语言模板、
 *       长答案拆分、QA schema（无 thinking）、输出目录/清单/合并文件，
 *       以及真实 Coastal Wiki 前 10 条样例。
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const wiki = require("../server/wiki");
const pipeline = require("../server/pipeline");
const overview = require("../server/overview");

let passed = 0;
let failed = 0;
let skipped = 0;

function check(name, cond, extra) {
  if (cond) {
    passed++;
    console.log("  ✔ " + name);
  } else {
    failed++;
    console.log("  ✗ " + name + (extra ? "\n    " + String(extra).slice(0, 800) : ""));
  }
}

function skip(name, reason) {
  skipped++;
  console.log("  ○ SKIP " + name + (reason ? " — " + reason : ""));
}

function hasKeyDeep(obj, re) {
  if (obj == null || typeof obj !== "object") return false;
  if (Array.isArray(obj)) return obj.some((x) => hasKeyDeep(x, re));
  for (const [k, v] of Object.entries(obj)) {
    if (re.test(k)) return true;
    if (hasKeyDeep(v, re)) return true;
  }
  return false;
}

const SYNTH = `<!-- 来源: wikitext/Synthetic climate.txt · https://example.org/wiki/Synthetic_climate · revid 12345 · 抓取 2026-12-16 -->

# Synthetic climate

+---------------------------------------------------------------------------------------------------------------+
| **Definition of Synthetic climate:**                                                                          |
| A synthetic climate is a controlled climate system used for testing.                                         |
| This is the common definition for Synthetic climate, other definitions can be discussed in the article        |
+---------------------------------------------------------------------------------------------------------------+

This article should be read in conjunction with another article.

The main author of this article is Jane Doe\\
[Please note that others may also have edited the contents of this article.]

## Notes
A synthetic climate is useful for numerical experiments ^[1]^ and controlled comparisons. See also: Other article. A synthetic climate should not be confused with a real climate (Fig. 1). This note has enough prose to become a QA answer.

  --------------------------------------------------------------------------------------------------------------------
  Synthetic climate

  Formula
  C~10~H~20~
  --------------------------------------------------------------------------------------------------------------------

## Environmental standards and legislation
Included in the example list of substances of priority action.

## See also
-   Other article
-   Another article

## References
1.  [Doe, J. (2020). Synthetic climates. Example Press.]
`;

const GLOSSARY = `<!-- 来源: wikitext/Definitions of example terms.txt · https://example.org/wiki/Definitions_of_example_terms · revid 222 · 抓取 2026-12-16 -->

# Definitions of example terms

## A
### Abrasion
The wearing away of material by friction.

### Accretion
The accumulation of material by deposition.

## S
### Salinity
The amount of dissolved salts in water.
`;

const DUTCH = `<!-- 来源: wikitext/Voorbeeld.txt · https://example.org/wiki/Voorbeeld · revid 333 · 抓取 2026-12-16 -->

# Voorbeeld

+-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------+
| [**Definitie van Voorbeeld:**]                                                                                                                                                                                                                                              |
| Een voorbeeld is een eenvoudige demonstratie van een begrip.                                                                                                                                                                                                                 |
| © VLIZ - Deze definities mogen worden overgenomen mits bronvermelding.                                                                                                                                                                                                       |
+-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------+

## Verspreiding
De soort komt voor in de kustwateren van Noord-Europa. De populaties zijn daar sinds de jaren tachtig sterk toegenomen en worden jaarlijks gemonitord.
`;

const NOISE_ONLY = `<!-- 来源: wikitext/Temp Main Page.txt · https://example.org/wiki/Temp_Main_Page · revid 444 · 抓取 2026-12-16 -->

# Temp Main Page

+---------------------------------------------------------------------------------------------------------------+
| The main author of this article is John Smith\\                                                              |
| Citation: **Smith, John** (2020): *Temp Main Page*. Available from http://example.org [accessed on 16-12-2026] |
+---------------------------------------------------------------------------------------------------------------+

## Related articles
Another article

## References
1.  [Smith, J. (2020). Example.]
`;

const FRENCH = `<!-- 来源: wikitext/Exemple.txt · https://example.org/wiki/Exemple · revid 555 · 抓取 2026-12-16 -->

# Exemple

## Les principales tâches
Deux tâches essentielles sont à entreprendre dans cette étape: recueillir des preuves et faire des prospectives.

## Les résultats attendus
Un rapport de diagnostic sera produit sur l'état actuel et les tendances futures de la région.
`;

console.log("== 合成：Definition / 导言 / 章节 / 噪声 ==");
const a = wiki.extractWikiQAs(SYNTH, { fileStem: "Synthetic climate", relFile: "markdown/Synthetic climate.md" });
check("标题", a.title === "Synthetic climate", a.title);
check("英文语言", a.language === "en", a.language);
check("Definition QA", a.qas.some((q) => q.kind === "definition" && q.question === "What is Synthetic climate?"), JSON.stringify(a.qas.map((q) => q.question)));
check("Definition 答案清洗", a.qas.some((q) => q.kind === "definition" && q.answer.includes("controlled climate system") && !q.answer.includes("common definition")));
check("Notes 章节 QA", a.qas.some((q) => q.kind === "section" && q.section === "Notes" && q.answer.includes("numerical experiments")), JSON.stringify(a.qas.map((q) => [q.kind, q.section])));
check("参考/链接章节被跳过", !a.qas.some((q) => /See also|References|Related articles/i.test(q.section || "")));
check("作者框/review 框不进答案", !a.qas.some((q) => /main author|Please note that others|Citation:/i.test(q.answer)));
check("图注与公式表不进答案", !a.qas.some((q) => /Fig\.|Formula|C~10~|----/.test(q.answer)));
check("裸 URL 不进答案", !a.qas.some((q) => /https?:\/\//.test(q.answer)));
check("脚注标记移除", !a.qas.some((q) => /\^\[|\^\[/.test(q.answer)));
check("定义框只给出一条 QA", a.qas.filter((q) => q.kind === "definition").length === 1, JSON.stringify(a.qas.map((q) => q.kind)));
check("ID 稳定且带文件 hash", a.qas[0].id === "synthetic-climate-" + wiki.shortHash("markdown/Synthetic climate.md") + "-q1", a.qas[0].id);
check("QA 行无 thinking 字段", !hasKeyDeep(wiki.buildQaRows(a, { relFile: "markdown/Synthetic climate.md" }), /think/i));
const row = wiki.buildQaRows(a, { relFile: "markdown/Synthetic climate.md" })[0];
check("QA 行含来源与 URL", row.source && row.source.page_url === "https://example.org/wiki/Synthetic_climate" && row.source.revid === 12345 && row.source.markdown_file === "markdown/Synthetic climate.md", JSON.stringify(row.source));
check("QA 行兼容字段", row.id && row.question && row.answer && row.label === "definition" && row.chunkName === "Synthetic climate");
check("QA 行含 source.block_id", row.source && row.source.block_id === "definition:5", JSON.stringify(row.source));
const sb = wiki.extractSourceBlocks(SYNTH);
check("源块：定义/Notes/其他章节", sb.some((b) => b.kind === "definition") && sb.some((b) => b.heading === "Notes") && sb.some((b) => b.heading === "Environmental standards and legislation"), JSON.stringify(sb.map((b) => [b.id, b.heading])));
check("源块：参考文献/See also 不进入", !sb.some((b) => /References|See also/i.test(b.heading || "")), JSON.stringify(sb.map((b) => b.heading)));
check("源块 id 与 QA 映射一致", a.qas.every((q) => sb.some((b) => b.id === q.blockId)), JSON.stringify(a.qas.map((q) => q.blockId)));
check("合成：问题/答案格式与泄漏检查字段", a.qas.every((q) => q.formatCheck && q.formatCheck.ok && q.answerFormatCheck && q.answerFormatCheck.ok && q.leakageCheck && q.leakageCheck.ok));
const fmt = require("../server/format");
check("格式检查：来源指向问题被拒", !fmt.formatQuestion(`What does the article "X" say about Notes?`).ok);
check("格式检查：图号答案被拒", !fmt.formatAnswer("As shown in Figure 2, the value is 5.").ok);
check("格式检查：正常问题通过", fmt.formatQuestion("What is the environmental fate of benzene?").ok);
check("泄漏检查：问题中复制答案长片段被拒", !fmt.leakage("What is the environmental fate and toxicity of benzene in marine systems?", "The environmental fate and toxicity of benzene in marine systems is a key concern.", ["benzene"]).ok);
const para = require("../server/paragraphs");
check("段落过滤：短过渡段落被跳过", para.shouldKeepParagraph("This article introduces the topic.", { kind: "section", category: "general", minChars: 80 }) === false);
check("段落过滤：短但承载监管事实的段落保留", para.shouldKeepParagraph("Included in the OSPAR list of substances of priority action", { kind: "section", category: "regulation", minChars: 80 }) === true);

console.log("\n== 合成：术语表 ==");
const g = wiki.extractWikiQAs(GLOSSARY, { fileStem: "Definitions of example terms", relFile: "markdown/Definitions of example terms.md", options: { maxQaPerArticle: 5 } });
check("术语表页面识别", g.stats.terms >= 3, JSON.stringify(g.stats));
check("词条 QA（What is …）", g.qas.some((q) => q.question === "What is Abrasion?") && g.qas.some((q) => q.question === "What is Salinity?"), JSON.stringify(g.qas.map((q) => q.question)));
check("术语 A/S 分组不作为自定义问题", !g.qas.some((q) => /^What is A\?$/.test(q.question)));

console.log("\n== 合成：荷兰语 / 法语 / 噪声条目 ==");
const d = wiki.extractWikiQAs(DUTCH, { fileStem: "Voorbeeld", relFile: "markdown/Voorbeeld.md" });
check("荷兰语检测", d.language === "nl", d.language);
check("荷兰语定义问题", d.qas.some((q) => q.question === "Wat is Voorbeeld?"), JSON.stringify(d.qas.map((q) => q.question)));
check("荷兰语章节问题（自含）", d.qas.some((q) => q.question === "Waar komt Voorbeeld voor in het milieu?"), JSON.stringify(d.qas.map((q) => q.question)));
const f = wiki.extractWikiQAs(FRENCH, { fileStem: "Exemple", relFile: "markdown/Exemple.md" });
check("法语检测", f.language === "fr", f.language);
check("法语章节问题（自含）", f.qas.length >= 2 && f.qas.every((q) => !/article|texte|passage/i.test(q.question)), JSON.stringify(f.qas.map((q) => q.question)));
const n = wiki.extractWikiQAs(NOISE_ONLY, { fileStem: "Temp Main Page", relFile: "markdown/Temp Main Page.md" });
check("纯噪声条目 0 QA", n.qas.length === 0, JSON.stringify(n.qas));
check("噪声条目记录跳过原因", n.skipReasons.includes("no_extractable_content"), JSON.stringify(n.skipReasons));

console.log("\n== 选项 / 长答案 / 语言强制 ==");
const forced = wiki.extractWikiQAs(DUTCH, { fileStem: "Voorbeeld", relFile: "markdown/Voorbeeld.md", options: { questionLanguage: "en" } });
check("强制英文问题（答案仍为原文）", forced.qas.some((q) => q.question.startsWith("What is ")), JSON.stringify(forced.qas.map((q) => q.question)));
const onlyDef = wiki.extractWikiQAs(SYNTH, { fileStem: "Synthetic climate", relFile: "markdown/Synthetic climate.md", options: { includeSections: false, includeLead: false } });
check("可关闭章节/导言，只留定义", onlyDef.qas.length >= 1 && onlyDef.qas.every((q) => q.kind === "definition"), JSON.stringify(onlyDef.qas.map((q) => q.kind)));
const split = wiki.splitAnswer("Para one. " + "word ".repeat(300) + "\n\n" + "Para two. " + "more ".repeat(300), 500);
check("长答案按块拆分且不丢内容", split.length > 1 && split.join(" ").includes("Para one.") && split.join(" ").includes("Para two."), JSON.stringify(split.map((x) => x.length)));
const longMd = `# Long\n\n## Notes\n${"A sentence for the long answer. ".repeat(200)}\n`;
const l = wiki.extractWikiQAs(longMd, { fileStem: "Long", relFile: "markdown/Long.md", options: { maxAnswerChars: 600 } });
check("长章节拆分为多个 QA 并带 part 标记", l.qas.length > 1 && l.qas[0].question.includes("(part 1/"), JSON.stringify(l.qas.map((q) => q.question)));

console.log("\n== 输出：默认目录 / manifest / qa-all ==");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "wiki-qa-test-"));
const base = path.join(root, "wiki", "Test Collection");
const mdDir = path.join(base, "markdown");
const tryDir = path.join(root, "try");
fs.mkdirSync(mdDir, { recursive: true });
fs.mkdirSync(tryDir, { recursive: true });
fs.writeFileSync(path.join(mdDir, "Synthetic climate.md"), SYNTH, "utf8");
fs.writeFileSync(path.join(mdDir, "Temp Main Page.md"), NOISE_ONLY, "utf8");
const defOut = pipeline.defaultOutputDir(pipeline.resolveInput(base));
check("默认输出镜像目录", defOut === path.join(tryDir, "wiki", "Test Collection", "qa"), defOut);

async function outputTests() {
  const r = await pipeline.processInput({ inputRoot: base, limit: 0, overwrite: true, writeCombined: true, log: () => {} });
  const expected = path.join(tryDir, "wiki", "Test Collection", "qa");
  check("process 使用默认输出目录", r.outputDir === expected, r.outputDir);
  check("生成 QA 文件", fs.existsSync(path.join(expected, "Synthetic climate-qa.jsonl")) && r.qaFiles >= 1, JSON.stringify({ qaFiles: r.qaFiles, qaTotal: r.qaTotal }));
  check("0 QA 条目不生成空文件", !fs.existsSync(path.join(expected, "Temp Main Page-qa.jsonl")));
  check("写 manifest", fs.existsSync(path.join(expected, "manifest.json")));
  check("写 qa-all", fs.existsSync(path.join(expected, "qa-all.jsonl")));
  check("写 overview 索引", r.overview && r.overview.index === "overview.md" && fs.existsSync(path.join(expected, "overview.md")));
  check("写 overview 分部", r.overview && r.overview.part_count >= 1 && fs.existsSync(path.join(expected, r.overview.parts[0])), JSON.stringify(r.overview));
  const ovIndex = fs.existsSync(path.join(expected, "overview.md")) ? fs.readFileSync(path.join(expected, "overview.md"), "utf8") : "";
  const ovPart = r.overview && r.overview.parts[0] && fs.existsSync(path.join(expected, r.overview.parts[0])) ? fs.readFileSync(path.join(expected, r.overview.parts[0]), "utf8") : "";
  check("overview 索引列出 0 QA 条目", ovIndex.includes("0 QA / 跳过条目") && ovIndex.includes("Temp Main Page"), ovIndex.slice(0, 500));
  check("overview 双栏 + 高亮阴影", ovPart.includes('width:50%') && ovPart.includes("源条目（清理后的有用信息）") && ovPart.includes("生成的 QA") && ovPart.includes("box-shadow:0 0 0 2px"));
  check("overview 左右内容对应", ovPart.includes("Definition of Synthetic climate") && ovPart.includes("Q: What is Synthetic climate?"));
  const rows = pipeline.readJsonlIfExists(path.join(expected, "qa-all.jsonl"));
  check("qa-all 行数一致", rows.length === r.qaTotal && rows.length > 0, JSON.stringify({ rows: rows.length, total: r.qaTotal }));
  check("输出无 thinking 字段", !hasKeyDeep(rows, /think/i));
  const m = JSON.parse(fs.readFileSync(path.join(expected, "manifest.json"), "utf8"));
  check("manifest 记录处理条目与 schema", m.schema === "wiki-qa/v1" && m.processed_files === 2 && Array.isArray(m.entries), JSON.stringify({ schema: m.schema, processed: m.processed_files }));
  const r2 = await pipeline.processInput({ inputRoot: base, limit: 0, overwrite: false, writeCombined: true, log: () => {} });
  check("默认续跑（已有文件不覆盖）", r2.qaFiles >= 1 && r2.qaTotal === r.qaTotal, JSON.stringify({ qaFiles: r2.qaFiles, qaTotal: r2.qaTotal }));
  check("scan 返回条目与 QA 计数", (() => {
    const s = pipeline.scanInput({ inputRoot: base, limit: 10 });
    return s.totalFiles === 2 && s.entries.length === 2 && s.entries.some((e) => e.qaCount > 0);
  })());
  // overview-only 重生成：清理旧 overview 文件，保留 test-record 等其他文件
  fs.writeFileSync(path.join(expected, "test-record.md"), "keep me", "utf8");
  fs.writeFileSync(path.join(expected, "overview99.md"), "stale", "utf8");
  const regen = pipeline.generateOverviews({ inputRoot: base, outputDir: expected });
  check("overview-only 重建 + 清理旧分部", regen.overview.index === "overview.md" && !fs.existsSync(path.join(expected, "overview99.md")) && fs.existsSync(path.join(expected, "overview.md")), JSON.stringify(regen.overview));
  check("overview-only 不动其他文件", fs.existsSync(path.join(expected, "test-record.md")) && fs.readFileSync(path.join(expected, "test-record.md"), "utf8") === "keep me");
}

console.log("\n== Overview 容量 / 拆部 ==");
const OV_BLOCKS = Array.from({ length: 5 }, (_, i) => ({ id: "section:" + i, kind: "section", heading: "S" + i, text: "source-block-" + i + " " + "x".repeat(500), path: ["S" + i] }));
const OV_ROWS = OV_BLOCKS.map((b, i) => ({ id: "big-q" + i, question: "Q" + i + "?", answer: "answer-" + i + " " + "y".repeat(500), label: "section", source: { block_id: b.id } }));
const bigBuilt = overview.buildOverviewParts({ entries: [{ title: "Big entry", language: "en", relFile: "markdown/Big.md", rows: OV_ROWS, blocks: OV_BLOCKS }], maxChars: 1200 });
check("超容量条目拆成多个 overview 分部", bigBuilt.parts.length > 1, JSON.stringify({ parts: bigBuilt.parts.length, maxChars: 1200 }));
check("拆部后源/QA 不丢", bigBuilt.parts.every((p) => p.qaCount > 0) && bigBuilt.parts.reduce((n, p) => n + p.qaCount, 0) === OV_ROWS.length, JSON.stringify(bigBuilt.parts.map((p) => p.qaCount)));
const smallEntries = [1, 2, 3].map((n) => ({
  title: "E" + n,
  language: "en",
  relFile: "markdown/E" + n + ".md",
  rows: [{ id: "e" + n, question: "QE" + n + "?", answer: "AE" + n, label: "section", source: { block_id: "lead" } }],
  blocks: [{ id: "lead", kind: "lead", heading: "Lead", text: "source E" + n }],
}));
const packed = overview.buildOverviewParts({ entries: smallEntries, maxEntries: 2, maxChars: 60000 });
check("每个 overview ≤2 个条目", packed.parts.length === 2 && packed.parts.every((p) => p.entries.length <= 2), JSON.stringify(packed.parts.map((p) => p.entries.length)));
check("overview 默认容量常量", overview.MAX_ENTRIES_PER_OVERVIEW === 10 && overview.MAX_CHARS_PER_OVERVIEW === 50000, JSON.stringify({ e: overview.MAX_ENTRIES_PER_OVERVIEW, c: overview.MAX_CHARS_PER_OVERVIEW }));
check("overview 高亮/转义工具", overview.escapeHtml("<x>") === "&lt;x&gt;" && overview.mdToHtml("**bold**").includes("<strong>bold</strong>"));

console.log("\n== 真实样例：Coastal Wiki 前 10 条 ==");
const REAL_ROOT = process.env.WIKI_QA_INPUT || "/Users/xsc/d/wiki/costal wiki";
async function realTests() {
  if (!fs.existsSync(path.join(REAL_ROOT, "markdown"))) {
    skip("真实 Coastal Wiki 前 10 条", "未找到 " + REAL_ROOT + "/markdown");
    return;
  }
  const s = pipeline.scanInput({ inputRoot: REAL_ROOT, limit: 10 });
  check("真实：按文件名取前 10 条", s.selectedFiles === 10 && s.totalFiles >= 10, JSON.stringify({ total: s.totalFiles, selected: s.selectedFiles }));
  check("真实：默认输出目录为 /d/try/wiki/<集合>/qa 约定", /\/try\/wiki\/[^/]+\/qa$/.test(s.outputDir) || s.outputDir.endsWith(path.sep + "qa"), s.outputDir);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wiki-qa-real-"));
  const r = await pipeline.processInput({ inputRoot: REAL_ROOT, outputDir: tmp, limit: 10, overwrite: true, writeCombined: true, log: () => {} });
  check("真实：处理 10 条、10 个 QA 文件、51 QA", r.processedFiles === 10 && r.qaFiles === 10 && r.qaTotal === 51, JSON.stringify({ processed: r.processedFiles, files: r.qaFiles, total: r.qaTotal }));
  check("真实：overview 索引 + 1 部", r.overview && r.overview.index === "overview.md" && r.overview.part_count === 1 && r.overview.qa_total === 51, JSON.stringify(r.overview));
  check("真实：overview 分部文件存在", r.overview && r.overview.parts.every((f) => fs.existsSync(path.join(tmp, f))), JSON.stringify(r.overview && r.overview.parts));
  const ov1Path = path.join(tmp, "overview1.md");
  const ov1 = fs.existsSync(ov1Path) ? fs.readFileSync(ov1Path, "utf8") : "";
  check("真实：overview 左栏源信息完整", ov1.includes("Definition of 1,2-dichloroethane") && ov1.includes("Notes") && ov1.includes("Environmental standards and legislation"));
  check("真实：overview 右栏 QA", ov1.includes("Q: What is 1,2-dichloroethane?") && ov1.includes("<strong>A:</strong>"));
  check("真实：overview 双栏 + 高亮阴影", ov1.includes("width:50%") && ov1.includes("background-color:#FFF3B0") && ov1.includes("box-shadow:0 0 0 2px"));
  check("真实：overview 排除作者框/参考文献", !ov1.includes("The main author") && !/^## References/m.test(ov1), ov1.slice(0, 300));
  check("真实：overview 索引无 0 QA 跳过项", !fs.readFileSync(path.join(tmp, "overview.md"), "utf8").includes("0 QA / 跳过条目"));
  check("真实：manifest 记录 overview", (() => { const m = JSON.parse(fs.readFileSync(path.join(tmp, "manifest.json"), "utf8")); return m.overview && m.overview.index === "overview.md" && m.overview.part_count === 1; })());
  const rows = pipeline.readJsonlIfExists(path.join(tmp, "qa-all.jsonl"));
  check("真实：无 thinking 字段", !hasKeyDeep(rows, /think/i));
  check("真实：ID 唯一", new Set(rows.map((x) => x.id)).size === rows.length, rows.length);
  const byQ = new Set(rows.map((x) => x.question));
  check("真实：化学条目定义 QA", byQ.has("What is 1,2-dichloroethane?") && byQ.has("What is 1,5,9-Cyclododecatriene (CDDT)?"), JSON.stringify([...byQ].slice(0, 5)));
  check("真实：章节/段落 QA", byQ.has("What is the environmental fate and persistence of 1,2-dichloroethane?") && byQ.has("What obligations does ACCOBAMS establish?"));
  check("真实：A review 导言 + 4 章节（按段 12 QA）", rows.filter((x) => x.chunkName === "A review of biodiversity-ecosystem function research").length === 12, rows.filter((x) => x.chunkName.includes("A review")).length);
  check("真实：荷兰语条目 AE-941 用荷兰语问题", rows.filter((x) => x.chunkName === "AE-941").length === 2 && rows.some((x) => x.question === "Wat is AE-941?"), JSON.stringify(rows.filter((x) => x.chunkName === "AE-941").map((x) => x.question)));
  check("真实：3,3' 只有有内容的监管段 QA", rows.filter((x) => x.chunkName.startsWith("3,3'")).length === 1, rows.filter((x) => x.chunkName.startsWith("3,3'")).length);
  check("真实：来源 URL/revid 保留", rows.every((x) => x.source && x.source.page_url && x.source.revid), JSON.stringify(rows[0].source));
  check("真实：标题/答案非空", rows.every((x) => x.question && x.answer && x.chunkName));
  check("真实：不产生裸 URL 答案", !rows.some((x) => /https?:\/\//.test(x.answer)));
  check("真实：问题不引用文章/段落/图号", !rows.some((x) => /\b(?:article|passage|chapter|section|figure|table)\b\s*\d*/i.test(x.question)));
  check("真实：问题通过格式独立性检查", rows.every((x) => x.formatCheck && x.formatCheck.ok), JSON.stringify(rows.filter((x) => !x.formatCheck || !x.formatCheck.ok).slice(0, 2)));
  check("真实：答案通过来源/引用格式检查", rows.every((x) => x.answerFormatCheck && x.answerFormatCheck.ok), JSON.stringify(rows.filter((x) => !x.answerFormatCheck || !x.answerFormatCheck.ok).slice(0, 2)));
  check("真实：问题不含原文答案泄漏", rows.every((x) => x.leakageCheck && x.leakageCheck.ok), JSON.stringify(rows.filter((x) => !x.leakageCheck || !x.leakageCheck.ok).slice(0, 2)));
  check("真实：答案一段话（无空行）", rows.every((x) => !/\n\s*\n/.test(x.answer)), JSON.stringify(rows.filter((x) => /\n\s*\n/.test(x.answer)).slice(0, 2)));
  check("真实：问题唯一", new Set(rows.map((x) => x.question.toLowerCase())).size === rows.length, rows.length);
  const mc = JSON.parse(fs.readFileSync(path.join(tmp, "manifest.json"), "utf8"));
  check("真实：manifest 记录 10 条与前 10 限制", mc.processed_files === 10 && mc.entries.length === 10 && mc.limit === 10, JSON.stringify({ processed: mc.processed_files, limit: mc.limit }));
  check("真实：10 个条目均有 QA", mc.entries.length === 10 && mc.entries.every((e) => e.qa_count > 0), JSON.stringify(mc.entries.filter((e) => e.qa_count === 0)));
  fs.rmSync(tmp, { recursive: true, force: true });
}

(async () => {
  await outputTests();
  await realTests();
  fs.rmSync(root, { recursive: true, force: true });
  console.log(`\n结果 / Result: ${passed} passed, ${failed} failed, ${skipped} skipped`);
  process.exit(failed ? 1 : 0);
})();

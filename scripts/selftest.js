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
const qaFilters = require("../server/qa-filters");
const acronyms = require("../server/acronyms");
const pageTypes = require("../server/page-types");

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
const a = wiki.extractWikiQAs(SYNTH, { fileStem: "Synthetic climate", relFile: "markdown/Synthetic climate.md", collection: "Test Collection" });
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
check("ID 稳定且带集合/文件 hash", a.qas[0].id === "synthetic-climate-" + wiki.shortHash("markdown/Synthetic climate.md|Test Collection") + "-q1", a.qas[0].id);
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
check("答案清理：作者-年份引用/URL 被剥离而不是整段丢弃", fmt.sanitizeAnswer("A value is 5 (Smith et al., 2020). See https://x.test/a.") === "A value is 5. See.");
check("答案检查：悬空指代 residue 检测", !fmt.checkResidue("Set out in the preceding paragraph.").ok && fmt.checkResidue("Parties apply the precautionary principle.").ok);
check("答案检查：完整句检测", !fmt.sentenceComplete("high volumes are used.").ok && fmt.sentenceComplete("High volumes are used.").ok);
check("泄漏检查：中文阈值放宽到 18 字", fmt.leakage("什么因素使副热带高压脊在寒冷季节向赤道迁移？", "副热带高压脊在寒冷季节向赤道迁移是由于温差。").ok);
check("格式检查：来源指向问题被拒", !fmt.formatQuestion(`What does the article "X" say about Notes?`).ok);
check("格式检查：图号答案被拒", !fmt.formatAnswer("As shown in Figure 2, the value is 5.").ok);
check("格式检查：正常问题通过", fmt.formatQuestion("What is the environmental fate of benzene?").ok);
// OpenCode Go provider adaptation (offline checks)
const stMod = require("../server/state");
const llmMod = require("../server/llm");
const ocMeta = stMod.MODEL_PROVIDERS.find((p) => p.id === "opencode-go");
check("OpenCode Go provider 元数据（endpoint/DeepSeek-only/默认模型）", ocMeta && /opencode\.ai\/inference\/go\/openai\/v1/.test(ocMeta.endpoint) && ocMeta.deepseekOnly === true && /^deepseek/.test(ocMeta.defaultModel), JSON.stringify(ocMeta));
check("OpenCode Go 强制 DeepSeek 模型，非 DeepSeek 回退默认", (() => {
  const s = stMod.sanitizeSettings({ models: { primary: { provider: "opencode-go", modelId: "gpt-6-luna" } } });
  return s.models.primary.modelId === "deepseek-v4.1-flash" && s.models.primary.modelName === "deepseek-v4.1-flash" && /opencode\.ai/.test(s.models.primary.endpoint);
})());
check("OpenCode Go 扫描选择最新 DeepSeek 版本", (() => {
  const r = llmMod.selectLatestDeepSeekModel([
    { id: "deepseek-v4-flash", release_date: "2026-06-01", last_updated: "2026-06-01" },
    { id: "deepseek-v4.1-flash", release_date: "2026-12-14", last_updated: "2026-12-14" },
    { id: "qwen3.8-max", release_date: "2026-12-20", last_updated: "2026-12-20" },
  ]);
  return r.ok && r.modelId === "deepseek-v4.1-flash";
})());
check("OpenCode endpoint 识别（会话 header 条件）", llmMod.isOpenCodeEndpoint("https://opencode.ai/inference/go/openai/v1") && !llmMod.isOpenCodeEndpoint("https://api.deepseek.com/v1"));
check("泄漏检查：问题中复制答案长片段被拒", !fmt.leakage("What is the environmental fate and toxicity of benzene in marine systems?", "The environmental fate and toxicity of benzene in marine systems is a key concern.", ["benzene"]).ok);
check(
  "泄漏检查：变化/比较问句的条件复述且答案含新增量信息时不误判",
  fmt.leakage(
    "How does the strength of gravitational pull change as the distance between two objects decreases?",
    "The pull of gravity becomes stronger as the distance between two objects decreases.",
    ["Tides"]
  ).ok
);
check("公式定界符统一：\\(…\\)→$…$，\\[…\\]→$$…$$", fmt.normalizeMathDelimiters("A \\(x+y\\) and \\[z\\].") === "A $x+y$ and $$z$$.");
check(
  "清洗：MediaWiki math 标签转为 $…$ 且正确还原转义",
  (() => {
    const cleaned = wiki.cleanInline(
      "Modeled by [\\[math\\]\\\\displaystyle{ f(z) }\\[/math\\]], with [\\[math\\]\\\\displaystyle{ \\\\; f(z)= 1 / ( 1+e\\^{-z}) }\\[/math\\]]."
    );
    return cleaned.includes("$f(z)$") && cleaned.includes("e^{-z}") && !cleaned.includes("$$math$$") && !cleaned.includes("\\^");
  })()
);
check(
  "overview：$…$ 渲染为 MathML",
  (() => {
    const html = overview.mdToHtml("The logistic function $f(z)=1/(1+e^{-z})$ is used.");
    return html.includes("<math") && !html.includes("$f(z)=");
  })()
);
check("overview：货币 $ 不误判为数学", (() => {
  const html = overview.mdToHtml("Damage was $243 billion (2017 dollars).");
  return !html.includes("<math") && html.includes("$243 billion");
})());
check(
  "overview：符号列表 / 函数表达式也渲染为 MathML",
  (() => {
    const html = overview.mdToHtml("where $H, L$ and $u(x,y,t), v(x,y,t)$ are the parameters.");
    return (html.match(/<math/g) || []).length === 2;
  })()
);
check(
  "overview：公式尾部孤立反斜杠修复后仍能渲染",
  (() => {
    const cleaned = wiki.cleanInline("value [\\[math\\]\\\\displaystyle{\\ Re\\ }\\[/math\\]].");
    return overview.mdToHtml(cleaned).includes("<math");
  })()
);
check("显式主语：英文代词开头被拒", !fmt.explicitSubject("It increases salinity.").ok && fmt.explicitSubject("Salinity increases in the subtropics.").ok);
check("显式主语：中文代词开头被拒", !fmt.explicitSubject("它会导致降水减少。").ok && fmt.explicitSubject("副热带高压会导致降水减少。").ok);
check("稳定性门禁：相对时间被拒", !fmt.checkStability("Ocean heat content has risen over the last 30 years.").ok && !fmt.checkStability("Since 1995 the index has increased.").ok);
check("稳定性门禁：年份个案被拒", !fmt.checkStability("2013年夏季，上海出现极端高温。").ok && !fmt.checkStability("An exceptional heatwave struck Shanghai in 2013.").ok);
check("稳定性门禁：机构作主语/新闻被拒", !fmt.checkStability("NOAA collects ocean temperature data.").ok && !fmt.checkStability("A new study shows that salinity increases.").ok);
check("稳定性门禁：教育/课程提示被拒", !fmt.checkStability("Learning Lesson: Ocean currents").ok);
check("稳定性门禁：带单位年份不误报", fmt.checkStability("The ocean area deeper than 2000 m covers most of the planet.").ok && fmt.checkStability("The ocean holds about 50 times more carbon than the atmosphere.").ok);
check(
  "稳定性门禁：机构职能/覆盖问题被拒",
  !fmt.checkOrganizationActor("What are the main functions of the U.S. tsunami warning centers?", { title: "Detection, Warning, and Forecasting" }).ok &&
    !fmt.checkOrganizationActor("Which regions does the National Tsunami Warning Center (NTWC) provide tsunami messages for?", { title: "Detection, Warning, and Forecasting" }).ok
);
check(
  "稳定性门禁：机构定义/职能不再按文章主体豁免",
  !fmt.checkOrganizationActor("What are the main functions of the National Tsunami Warning Center?", { title: "National Tsunami Warning Center" }).ok &&
    !fmt.checkOrganizationActor("What is the National Weather Service?", { title: "National Weather Service" }).ok
);
check(
  "稳定性门禁：机构页面上的非机构科学问题不误伤",
  fmt.checkOrganizationActor("What is a pilot balloon used to determine?", { title: "National Weather Service" }).ok
);
check(
  "稳定性门禁：历史/成立事件被拒",
  !fmt.checkHistoricalEvent("What event led to the establishment of the Pacific Tsunami Warning Center in Hawaii?").ok &&
    !fmt.checkHistoricalEvent("The center was established following a 1946 tsunami.").ok
);
check("稳定性门禁：课程/模块元信息被拒", !fmt.checkCourseMeta("Which topics does the module on sea ice and icebergs cover?").ok && fmt.checkCourseMeta("What is a jet stream?").ok);
check("问题风格：生硬情态问句被拒", !fmt.checkQuestionStyle("What may tsunami messages include when a tsunami is suspected?").ok && fmt.checkQuestionStyle("What do tsunami messages include when a tsunami is suspected?").ok);
check("清洗：课程简介段落不作为知识点", wiki.isCourseDescriptionParagraph("This lesson introduces forecasters to ten common NWP misconceptions.") && !wiki.isCourseDescriptionParagraph("Low-level coastal jets occur along many coastlines."));
const domain = require("../server/domain");
check("领域打分：海洋/海岸条目=3", domain.scoreDomain("Ocean currents", "Winds, water density and tides drive ocean currents.").score === 3);
check("领域打分：气象气候条目=2", domain.scoreDomain("Atmospheric mixing", "Turbulent mixing removes instability.").score === 2);
check("领域打分：边缘物理=1", domain.scoreDomain("Nonlinear physics", "Autoresonance in nonlinear systems and differential equation analysis.").score === 1);
check("领域打分：无关化学=0", domain.scoreDomain("3,3'-(ureylenedimethylene)bis(3,5,5-trimethylcyclohexyl) diisocyanate", "A chemical compound used in coatings.").score === 0);
const para = require("../server/paragraphs");
check("段落过滤：短过渡段落被跳过", para.shouldKeepParagraph("This article introduces the topic.", { kind: "section", category: "general", minChars: 80 }) === false);
check("段落过滤：短但承载监管事实的段落保留", para.shouldKeepParagraph("Included in the OSPAR list of substances of priority action", { kind: "section", category: "regulation", minChars: 80 }) === true);

console.log("\n== 新 QA 边界门禁 ==");
check("数据访问：Argo 数据获取总述保留", qaFilters.checkDataAccess("Argo 数据获取方面有哪些重要特征？", "Argo 数据获取具有全球覆盖、免费开放等重要特征。").ok);
check(
  "数据访问：GDAC 洋区划分 / 每天多剖面文件数被拒",
  !qaFilters.checkDataAccess("GDAC 洋区划分是什么？", "GDAC 按洋区划分。").ok &&
    !qaFilters.checkDataAccess("每天生成多少个多剖面文件？", "每天生成多个多剖面文件。").ok
);
check(
  "站点实测：Papa 站温盐被拒 vs 区域海表温度保留",
  !qaFilters.checkSiteObservation("阿拉斯加湾 Papa 海洋站的海表温度和盐度是多少？", "Papa 站海表温度约 15°C，盐度约 34 psu。").ok &&
    qaFilters.checkSiteObservation("北太平洋平均海表温度是多少？", "北太平洋平均海表温度约 15°C。").ok
);
check(
  "公式/文献/插图：编号公式、Who is credited、颜色图例被拒，概念问题保留",
  !qaFilters.checkFormulaReference("式（17）是什么？", "式（17）为准地转方程。").ok &&
    qaFilters.checkFormulaReference("What is the continuity equation?", "The continuity equation expresses mass conservation.").ok &&
    !qaFilters.checkLiteratureCredit("Who is credited with tracing the origin of the Coriolis effect?", "Gaspard-Gustave de Coriolis is credited.").ok &&
    !qaFilters.checkFigureDependency("What does the light green shading on the 500 mb chart indicate?", "Light green shading indicates rising air.").ok &&
    qaFilters.checkFigureDependency("What is a T–S diagram?", "A T–S diagram plots temperature against salinity.").ok
);
check(
  "政策行政：人口问题被拒、北极熊捕猎生态问题不误伤、条约条款保留",
  !qaFilters.checkPolicyAdminTopic("How many people inhabit Bricqueville-sur-Mer?", "Bricqueville-sur-Mer is inhabited by 1,169 people.").ok &&
    qaFilters.checkPolicyAdminTopic("海冰縮減如何影響北極熊捕獵海豹？", "海冰縮減使北極熊更難捕獵海豹。").ok &&
    qaFilters.checkPolicyAdminTopic("What obligations does ACCOBAMS establish for its Parties?", "Parties must take coordinated measures.", {
      title: "ACCOBAMS",
      aliases: ["Agreement on the Conservation of Cetaceans in the Black Sea Mediterranean Sea and Contiguous Atlantic Area"],
    }).ok
);
check(
  "产品规格：NHC 产品字段被拒、热带低压风速定义保留",
  !qaFilters.checkProductOrResource("What wind radii categories are used in a Tropical Cyclone Forecast/Advisory?", "Wind radii categories are ...").ok &&
    qaFilters.checkProductOrResource("What wind speed range defines the tropical depression stage of a cyclone?", "Tropical depressions have maximum sustained winds of 38 mph or less.").ok
);
check(
  "复合问句：and how 被拒、单一列表目标保留",
  !qaFilters.checkCompoundQuestion("What is the tidal force and how does it arise?").ok &&
    qaFilters.checkCompoundQuestion("What are perigee and apogee?").ok
);
const gmCtx = { title: "Artificial neural network", aliases: ["ANN"], domain: { general_method: true } };
check(
  "通用方法域：ANN 主定义保留、无海洋语境训练/验证问题被拒",
  qaFilters.checkGeneralMethodRelevance("What is an artificial neural network?", "An artificial neural network is a computing system inspired by biological neural networks.", { ...gmCtx, isMainDefinition: true }).ok &&
    !qaFilters.checkGeneralMethodRelevance("What is the difference between training and validation data?", "Training data fit the model and validation data evaluate it.", gmCtx).ok
);
const acSrc = "The World Meteorological Organization (WMO) coordinates the Global Telecommunication System (GTS).";
const acAns = acronyms.expandAcronymsFromSource("WMO coordinates the GTS.", acSrc, "en");
check(
  "缩写：WMO/GTS 首现全称展开且复核通过",
  acAns.includes("World Meteorological Organization (WMO)") &&
    acAns.includes("Global Telecommunication System (GTS)") &&
    acronyms.checkAcronymsExpanded("What is the role of WMO in GTS?", acAns, acSrc, "en").ok,
  acAns
);
check(
  "页面类型：Quiz/行政区域硬拒绝、ACCOBAMS 保留",
  pageTypes.detectPageTypes({ title: "Quiz Analysis Testing", lead: "Test your knowledge.", body: "Question 1 ..." }).hardReject &&
    pageTypes.detectPageTypes({ title: "Bricqueville-sur-Mer", lead: "Bricqueville-sur-Mer is a commune with 1,169 inhabitants.", body: "Population 1,169." }).hardReject &&
    pageTypes.detectPageTypes({ title: "Application of Land and Ecosystem Accounts (LEAC)", lead: "Land and ecosystem accounts.", body: "The LEAC framework supports policy accounting." }).hardReject &&
    pageTypes.detectPageTypes({ title: "Birds Directive, Habitats Directive, NATURA 2000", lead: "NATURA 2000 is an EU network of protected areas.", body: "Special Protection Areas and Special Areas of Conservation." }).hardReject &&
    !pageTypes.detectPageTypes({ title: "ACCOBAMS", lead: "ACCOBAMS is a cooperation agreement for the conservation of cetaceans.", body: "Parties shall take coordinated measures." }).hardReject
);
check(
  "问题格式：作者年份/et al./编号公式被拒",
  !fmt.formatQuestion("What did Larson et al. (2003) find?").ok && !fmt.formatQuestion("What does 式（17） describe?").ok
);
check("中文简繁：繁体源文中的简体回答被拒", !wiki.checkChineseScript("这个问题使用简体中文回答。", wiki.detectChineseScript("這是一個繁體中文的問題，討論海洋與氣候。")).ok);
check(
  "中文简繁：可转换为文章主导字形",
  wiki.checkChineseScript(
    wiki.toTraditional("表面蒸发带走能量导致的降水如何影响地球长波辐射？"),
    wiki.detectChineseScript("這是一個繁體中文的問題，討論海洋與氣候。")
  ).ok &&
    wiki.toSimplified("政府間氣候變化專門委員會") === "政府间气候变化专门委员会"
);
check(
  "近重复：前缀扩展合并、x/y 分量保留",
  wiki.isNearDuplicateQa(
    { question: "What is the tidal force?", answer: "The tidal force is the differential gravitational force that produces tides." },
    { question: "What is the tidal force and how does it arise?", answer: "The tidal force is the differential gravitational force that produces tides; it arises from the difference in gravitational pull across Earth." }
  ) &&
    !wiki.isNearDuplicateQa(
      { question: "地转风的 x 分量与位势高度 Φ 的关系是什么？", answer: "地转风的 x 分量满足 f0vg = ∂Φ/∂x，其中 f0 为科里奥利参数。" },
      { question: "地转风的 y 分量与位势高度 Φ 的关系是什么？", answer: "地转风的 y 分量满足 f0ug = −∂Φ/∂y，其中 f0 为科里奥利参数。" }
    )
);
check(
  "主定义：中文简繁与单复数标题/问题可匹配",
  wiki.isMainDefinitionQuestion("什麼是全球暖化在北極的影響？", ["全球暖化在北极的影响"]) &&
    wiki.isMainDefinitionQuestion("全球暖化在北極的影響是什麼？", ["全球暖化在北极的影响"]) &&
    wiki.isMainDefinitionQuestion("What are meddies?", ["meddy"])
);

console.log("\n== 合成：术语表 ==");
const g = wiki.extractWikiQAs(GLOSSARY, { fileStem: "Definitions of example terms", relFile: "markdown/Definitions of example terms.md", options: { maxQaPerArticle: 5 } });
check("术语表页面识别", g.stats.terms >= 3, JSON.stringify(g.stats));
check("词条 QA（What is …）", g.qas.some((q) => q.question === "What is Abrasion?") && g.qas.some((q) => q.question === "What is Salinity?"), JSON.stringify(g.qas.map((q) => q.question)));
check("术语 A/S 分组不作为自定义问题", !g.qas.some((q) => /^What is A\?$/.test(q.question)));

console.log("\n== 合成：荷兰语 / 法语 / 噪声条目 ==");
const d = wiki.extractWikiQAs(DUTCH, { fileStem: "Voorbeeld", relFile: "markdown/Voorbeeld.md", options: { language: "all" } });
check("荷兰语检测", d.language === "nl", d.language);
check("荷兰语定义问题", d.qas.some((q) => q.question === "Wat is Voorbeeld?"), JSON.stringify(d.qas.map((q) => q.question)));
check("荷兰语章节问题（自含）", d.qas.some((q) => /verspreiding/i.test(q.question) && q.question.includes("Voorbeeld")), JSON.stringify(d.qas.map((q) => q.question)));
const f = wiki.extractWikiQAs(FRENCH, { fileStem: "Exemple", relFile: "markdown/Exemple.md", options: { language: "all" } });
check("法语检测", f.language === "fr", f.language);
check("法语章节问题（自含）", f.qas.length >= 2 && f.qas.every((q) => !/article|texte|passage/i.test(q.question)), JSON.stringify(f.qas.map((q) => q.question)));
const n = wiki.extractWikiQAs(NOISE_ONLY, { fileStem: "Temp Main Page", relFile: "markdown/Temp Main Page.md" });
check("纯噪声条目 0 QA", n.qas.length === 0, JSON.stringify(n.qas));
check("噪声条目记录跳过原因", n.skipReasons.includes("no_extractable_content"), JSON.stringify(n.skipReasons));

console.log("\n== 合成：新 wiki 结构适配（列表合并 / AMS 短条目 / COMET 元数据 / 中文） ==");
const LISTY = `<!-- 来源: wikitext/Listy.txt · https://example.org/wiki/Listy · revid 1 · 抓取 2026-12-16 -->

# Listy

## Provisions
1. First clause requires Parties to co-operate closely on the conservation of marine habitats and species across their shared waters.

2. The measures shall address the following matters:

a) adoption of national legislation; b) habitat protection.

3. Third clause requires Parties to apply the precautionary principle when implementing conservation measures in all waters.
`;
const listy = wiki.extractWikiQAs(LISTY, { fileStem: "Listy", relFile: "markdown/Listy.md" });
check("列表导语+条款合并为一个 QA", listy.qas.some((q) => q.answer.includes("following matters") && q.answer.includes("a) adoption")), JSON.stringify(listy.qas.map((q) => q.answer.slice(0, 80))));
check("列表段落编号元数据保留", listy.qas[1] && listy.qas[1].paragraphIndex === 1, JSON.stringify(listy.qas.map((q) => [q.paragraphIndex, q.answer.slice(0, 20)])));
check("overview 有序列表保留原始编号", overview.mdToHtml("3. Third clause.").includes('value="3"'));
const AMS_MD = `<!-- 来源: AMS Glossary of Meteorology · https://glossary.ametsoc.org/wiki/foo/ · 抓取: 2026-12-16 -->

# foo

The amount of mixing needed to remove instability in the atmosphere.

_See_ another term.
`;
const ams = wiki.extractWikiQAs(AMS_MD, { fileStem: "foo", relFile: "markdown/foo.md" });
check("AMS 短条目保留定义段", ams.qas.length === 1 && ams.qas[0].question === "What is foo?" && ams.qas[0].kind === "definition", JSON.stringify(ams.qas.map((q) => q.question)));
check("_See_ 交叉引用行被排除", !ams.qas.some((q) => /another term/i.test(q.answer)));
const COMET_MD = `<!-- 来源: COMET MetEd · https://www.meted.ucar.edu/lesson/1 · 抓取: 2026-12-16 -->

# Gap Winds

- 来源: COMET MetEd
- 模块 ID: 1
- 关键词: a, b

continuation keyword, no sentence punctuation

## 摘要

Gap winds are controlled by synoptic-scale conditions and occur in mountain gaps.

## 教学目标

* Describe how gap winds form and behave in a gap.
`;
const comet = wiki.extractWikiQAs(COMET_MD, { fileStem: "Gap Winds", relFile: "markdown/Gap Winds.md" });
check("COMET 元数据/教学目标不进入 QA", comet.qas.length === 1 && comet.qas[0].answer.includes("synoptic-scale"), JSON.stringify(comet.qas.map((q) => q.answer)));
const ZH_MD = `<!-- 来源: 维基百科（中文） · https://zh.wikipedia.org/wiki/自由表面 · 抓取: 2026-12-16 -->

# 自由表面

在物理学中，自由表面是指两种互不相溶流体之间可以自由变形的边界，并且没有固体壁面限制。气体不能在其自身形成自由表面。
`;
const zh = wiki.extractWikiQAs(ZH_MD, { fileStem: "自由表面", relFile: "markdown/自由表面.md" });
check("中文条目语言与问题语言为 zh", zh.language === "zh" && zh.questionLanguage === "zh", JSON.stringify([zh.language, zh.questionLanguage]));
check("中文定义问题（非英文模板）", zh.qas.length === 1 && zh.qas[0].question.includes("自由表面") && /[？?]$/.test(zh.qas[0].question), JSON.stringify(zh.qas.map((q) => q.question)));

console.log("\n== 清洗与提取新规则 ==");
const NOAA_CARD_MD = `<!-- 来源: NOAA JetStream · https://www.noaa.gov/example · revid 1 · 抓取: 2026-12-16 -->

# Ocean currents

## Notes

Winds, water density, and tides all drive ocean currents across the globe. Surface currents are driven by wind, while deep currents are driven by density differences.

Learning Lesson: Ocean currents

Take it to the MAX!

NOAA's Ocean Service collects data from buoys.

The resources in this collection help educators teach about currents.
`;
const nc = wiki.extractWikiQAs(NOAA_CARD_MD, { fileStem: "Ocean currents", relFile: "markdown/Ocean currents.md" });
check(
  "清洗：NOAA 推荐卡片/课程提示被丢弃",
  nc.qas.length === 1 && nc.qas.every((q) => !/Learning Lesson|Take it to the MAX|NOAA's Ocean Service|resources in this collection/i.test(q.answer)),
  JSON.stringify(nc.qas.map((q) => q.question))
);
const ZH_CAP_MD = `<!-- 来源: 维基百科（中文） · https://zh.wikipedia.org/wiki/副热带高压 · 抓取: 2026-12-16 -->

# 副热带高压

副热带高压是位于副热带地区的暖性高压系统，其控制区域通常盛行下沉气流，天气晴朗少云。

在这张500百帕高度图上，副热带高压呈带状分布。

自水面下观察，可以看到海面的波浪。
`;
const zc = wiki.extractWikiQAs(ZH_CAP_MD, { fileStem: "副热带高压", relFile: "markdown/副热带高压.md" });
check("清洗：中文图注不进入 QA", zc.qas.length === 1 && zc.qas.every((q) => !/在这张|自水面下|高度图/.test(q.answer)), JSON.stringify(zc.qas.map((q) => q.answer)));
const ZH_LEGEND_CAP_MD = `<!-- 来源: 维基百科（中文） · https://zh.wikipedia.org/wiki/Argo计划 · 抓取: 2026-12-16 -->

# Argo计划

截至2016年4月Argo大洋观测网浮标分布，颜色编码代表拥有浮标的国家。

**Argo** 是一个海洋观测系统的名称，可为气候、天气、海洋学及渔业研究提供实时海洋观测数据。
`;
const zl = wiki.prepareArticle(ZH_LEGEND_CAP_MD, { fileStem: "Argo计划", relFile: "markdown/Argo计划.md", collection: "中文维基百科", options: {} });
check(
  "清洗：图例/颜色编码图注不占导言与主定义目标",
  zl.segments[0] && !/颜色编码/.test(zl.segments[0].text) && /海洋观测系统的名称/.test(zl.segments[0].text) && zl.segments[0].mainDefinitionTarget === true,
  JSON.stringify(zl.segments.slice(0, 2).map((s) => s.text.slice(0, 80)))
);
const ZH_NAVBOX_MD = `<!-- 来源: 维基百科（中文） · https://zh.wikipedia.org/wiki/全球暖化在北极的影响 · 抓取: 2026-12-16 -->

# 全球暖化在北极的影响

北極冰層覆蓋區域縮小後的面積（2012年，上圖）與1984年（下圖）的比較。 系列條目
展開背景
* 歸因
* 影響

全球變暖在北極的影響是指北極地區氣候變暖所帶來的環境與社會後果。這些影響包括海冰減少、永久凍土融化、生態系統改變以及對當地居民生活的衝擊，並進一步影響全球氣候系統與極地生態平衡。
`;
const zn = wiki.prepareArticle(ZH_NAVBOX_MD, { fileStem: "全球暖化在北极的影响", relFile: "markdown/全球暖化在北极的影响.md", collection: "中文维基百科", options: {} });
check(
  "清洗：中文系列导航框不占导言与主定义目标",
  zn.segments[0] && !/系列條目|展開背景/.test(zn.segments[0].text) && /全球變暖在北極的影響是指/.test(zn.segments[0].text) && zn.segments[0].mainDefinitionTarget === true,
  JSON.stringify(zn.segments.slice(0, 2).map((s) => s.text.slice(0, 100)))
);
const fixedSpaces = wiki.cleanWikiLines(["The outer layer is skin.The next layer is dermis.", "Bones include skeletons.Atmospheric pressure affects it."]);
check("清洗：句号后缺失空格修复", fixedSpaces.includes("skin. The") && fixedSpaces.includes("skeletons. Atmospheric"), fixedSpaces);
const AMS_LOST_MD = `<!-- 来源: AMS Glossary of Meteorology · https://glossary.ametsoc.org/wiki/absolute_angular_momentum/ · 抓取: 2026-12-16 -->

# absolute angular momentum

The absolute angular momentum per unit mass is defined as
`;
const lost = wiki.extractWikiQAs(AMS_LOST_MD, { fileStem: "absolute angular momentum", relFile: "markdown/absolute-angular-momentum.md" });
check("清洗：公式丢失段落整段跳过并记录 math_lost", lost.qas.length === 0 && lost.rejectedParagraphs.some((r) => r.reason === "math_lost"), JSON.stringify(lost.rejectedParagraphs));
const ACCO_MD = `<!-- 来源: Coastal Wiki · https://www.coastalwiki.org/wiki/ACCOBAMS · 抓取: 2026-12-16 -->

# ACCOBAMS

## Agreement on the Conservation of Cetaceans in the Black Sea Mediterranean Sea and Contiguous Atlantic Area

ACCOBAMS is a cooperation agreement for the conservation of cetaceans in the Black Sea and Mediterranean Sea.
`;
const aliasesRes = wiki.extractWikiQAs(ACCO_MD, { fileStem: "ACCOBAMS", relFile: "markdown/ACCOBAMS.md" });
check("别名：ACCOBAMS 抽取协定全称", aliasesRes.aliases.some((x) => /Agreement on the Conservation of Cetaceans in the Black Sea Mediterranean Sea/.test(x)), JSON.stringify(aliasesRes.aliases));
check(
  "别名：What is X? 定义问答包含全称",
  wiki.applyDefinitionAlias("What is ACCOBAMS?", "ACCOBAMS is a cooperation agreement for cetacean conservation.", "ACCOBAMS", aliasesRes.aliases) ===
    "ACCOBAMS (Agreement on the Conservation of Cetaceans in the Black Sea Mediterranean Sea and Contiguous Atlantic Area) is a cooperation agreement for cetacean conservation."
);
const lightAliasRes = wiki.extractAliases(
  "Lightning",
  wiki.parseDocument("# Lightning\n\nIn fact, lightning (and the resulting thunder) is what makes a storm a thunderstorm.\n"),
  {}
);
check("别名：不把括号小写短语当别名", !lightAliasRes.some((x) => /resulting thunder/i.test(x)), JSON.stringify(lightAliasRes));
const longText = Array.from({ length: 30 }, (_, i) => `Sentence ${i + 1} describes a stable process in the ocean system.`).join(" ");
const chunks = wiki.splitLongParagraph(longText, 300);
check(
  "长段按句群切分且保留 chunk 元数据",
  chunks.length > 1 && chunks.every((c) => c.text.length <= 480 && c.chunkCount === chunks.length) && chunks.map((c) => c.text).join(" ").includes("Sentence 1 "),
  JSON.stringify(chunks.map((c) => [c.text.length, c.chunkIndex, c.chunkCount]))
);
check(
  "近似语义去重：同问近答判重",
  wiki.isNearDuplicateQa(
    { question: "What drives ocean currents?", answer: "Winds, water density, and tides drive ocean currents." },
    { question: "What drives ocean currents?", answer: "Winds, water density, and tides drive ocean currents in the ocean." }
  ) &&
    !wiki.isNearDuplicateQa(
      { question: "What is salinity?", answer: "Salinity is the amount of dissolved salts in water." },
      { question: "What drives ocean currents?", answer: "Winds and tides drive ocean currents." }
    )
);

console.log("\n== 选项 / 长答案 / 语言强制 ==");
const forced = wiki.extractWikiQAs(DUTCH, { fileStem: "Voorbeeld", relFile: "markdown/Voorbeeld.md", options: { questionLanguage: "en", language: "all" } });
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
  check("overview 索引列出 0 QA 条目", ovIndex.includes("0 QA / skipped entries") && ovIndex.includes("Temp Main Page"), ovIndex.slice(0, 500));
  check("overview 双栏 + 高亮阴影", ovPart.includes('width:50%') && ovPart.includes("Source article (cleaned useful content)") && ovPart.includes("Generated QA") && ovPart.includes("box-shadow:0 0 0 2px"));
  check("overview 左右内容对应", ovPart.includes("Definition of Synthetic climate") && ovPart.includes("Q: What is Synthetic climate?"));
  const rows = pipeline.readJsonlIfExists(path.join(expected, "qa-all.jsonl"));
  check("qa-all 行数一致", rows.length === r.qaTotal && rows.length > 0, JSON.stringify({ rows: rows.length, total: r.qaTotal }));
  check("输出无 thinking 字段", !hasKeyDeep(rows, /think/i));
  const m = JSON.parse(fs.readFileSync(path.join(expected, "manifest.json"), "utf8"));
  check("manifest 记录处理条目与 schema", m.schema === "wiki-qa/v1" && m.processed_files === 2 && Array.isArray(m.entries), JSON.stringify({ schema: m.schema, processed: m.processed_files }));
  check(
    "manifest 记录领域/拒绝原因/标签统计字段",
    m.domain_counts && m.rejection_reason_counts && m.knowledge_type_counts && m.time_sensitivity_counts && Array.isArray(m.entries) && m.entries.every((e) => "domain" in e && Array.isArray(e.aliases) && e.rejection_reasons && Array.isArray(e.review_needed)),
    JSON.stringify({ d: m.domain_counts, r: m.rejection_reason_counts, k: m.knowledge_type_counts, t: m.time_sensitivity_counts })
  );
  const r2 = await pipeline.processInput({ inputRoot: base, limit: 0, overwrite: false, writeCombined: true, log: () => {} });
  check("默认续跑（已有文件不覆盖）", r2.qaFiles >= 1 && r2.qaTotal === r.qaTotal, JSON.stringify({ qaFiles: r2.qaFiles, qaTotal: r2.qaTotal }));
  check("scan 返回条目与 QA 计数", (() => {
    const s = pipeline.scanInput({ inputRoot: base, limit: 10 });
    return s.totalFiles === 2 && s.entries.length === 2 && s.entries.some((e) => e.qaCount > 0);
  })());
  check("manifest LLM 配置脱敏（不含 apiKey）", (() => {
    const pub = pipeline.publicLlmConfig({
      enabled: true,
      concurrency: 4,
      verify: false,
      fallbackToRules: true,
      generator: { endpoint: "https://x/v1", apiKey: "SECRET_KEY", modelId: "m" },
      judge: null,
    });
    return pub && pub.generator && pub.generator.modelId === "m" && !JSON.stringify(pub).includes("SECRET_KEY");
  })());
  check("LLM 配置：judge 未填 Key 时复用同 endpoint 的 primary Key，且公开配置不含 Key", (() => {
    const stateMod = require("../server/state");
    const cfg = stateMod.resolveLlmConfig({
      llm: { enabled: true, verify: true },
      models: {
        primary: { endpoint: "https://x/v1", apiKey: "SECRET_KEY", modelId: "gen-model" },
        judge: { endpoint: "https://x/v1", apiKey: "", modelId: "judge-model" },
      },
    });
    const pub = pipeline.publicLlmConfig(cfg);
    return cfg.judge && cfg.judge.apiKey === "SECRET_KEY" && cfg.judge.modelId === "judge-model" && pub.judge && pub.judge.modelId === "judge-model" && !JSON.stringify(pub).includes("SECRET_KEY");
  })());
  // single-file aggregate overview
  const aggDir = path.join(root, "aggregate");
  const agg = overview.writeOverviews({ entries: smallEntries, outputDir: aggDir, collection: "Aggregate", singleFile: true });
  const aggText = fs.readFileSync(path.join(aggDir, "overview.md"), "utf8");
  check("单文件聚合 overview 写出 overview.md", agg.indexPath === path.join(aggDir, "overview.md") && fs.existsSync(path.join(aggDir, "overview.md")) && !fs.existsSync(path.join(aggDir, "overview1.md")), JSON.stringify(agg));
  check("单文件聚合 overview 含左右对照与全部条目", aggText.includes("width:50%") && aggText.includes("QE1?") && aggText.includes("QE3?") && aggText.includes("source E2"), aggText.slice(0, 200));

  // LLM layer offline test with a mocked chatCompletion
  const llmClient = require("../server/llm");
  const llmQa = require("../server/llm-qa");
  const origChat = llmClient.chatCompletion;
  const LLM_MD = `<!-- 来源: wikitext/Ocean mixing.txt · https://example.org/wiki/Ocean_mixing · revid 7 · 抓取 2026-12-16 -->

# Ocean mixing

## Notes

Ocean mixing transfers heat and salt between water masses in the ocean.
`;
  llmClient.chatCompletion = async (_cfg, prompt) => {
    if (/Correction required/.test(prompt)) {
      return JSON.stringify({
        answerable: true,
        question: "What do ocean mixing processes transfer between water masses?",
        answer: "Ocean mixing transfers heat and salt between water masses.",
        evidence_quotes: ["Ocean mixing transfers heat and salt between water masses in the ocean."],
        knowledge_type: "mechanism",
        time_sensitivity: "stable",
        subject: "Ocean mixing",
        reason: "",
      });
    }
    return JSON.stringify({
      answerable: true,
      question: "What does ocean mixing transfer between water masses?",
      answer: "high volumes of heat and salt are transferred between water masses.",
      evidence_quotes: ["Ocean mixing transfers heat and salt between water masses in the ocean."],
      knowledge_type: "mechanism",
      time_sensitivity: "stable",
      subject: "Ocean mixing",
      reason: "",
    });
  };
  const llmRes = await llmQa.extractWikiQAsLlm(LLM_MD, { fileStem: "Ocean mixing", relFile: "markdown/Ocean mixing.md" }, {
    enabled: true,
    generator: { endpoint: "http://mock/v1", modelId: "mock-model" },
    concurrency: 1,
    retries: 1,
    verify: false,
    fallbackToRules: false,
  });
  llmClient.chatCompletion = origChat;
  check("LLM 层：门禁拒绝小写片段后带反馈重试成功", llmRes.qas.length === 1 && llmRes.qas[0].generator === "llm" && llmRes.qas[0].answer.startsWith("Ocean mixing"), JSON.stringify(llmRes.qas));
  check("LLM 层：记录 evidence_quotes 与 paragraph_index", llmRes.qas[0] && llmRes.qas[0].evidenceQuotes.length === 1 && llmRes.qas[0].blockId === "section:4" && llmRes.qas[0].paragraphIndex === 0, JSON.stringify(llmRes.qas[0] && llmRes.qas[0].paragraphIndex));
  check("LLM 层：llm 统计写入结果", llmRes.llm && llmRes.llm.calls === 2 && llmRes.llm.answerable === 1, JSON.stringify(llmRes.llm));

  llmClient.chatCompletion = async (_cfg, prompt) => {
    if (/Strict QA Quality Reviewer/.test(prompt)) {
      return JSON.stringify({
        faithful: true,
        self_contained: true,
        answerable: true,
        timeless: true,
        non_trivial: true,
        scientific_knowledge: true,
        natural_language: true,
        question_quality: 4,
        answer_quality: 4,
        reject_reason: "",
      });
    }
    return JSON.stringify({
      answerable: true,
      items: [
        {
          question: "What do ocean mixing processes transfer between water masses?",
          answer: "Ocean mixing transfers heat and salt between water masses.",
          evidence_quotes: ["Ocean mixing transfers heat and salt between water masses in the ocean."],
          knowledge_type: "mechanism",
          time_sensitivity: "stable",
          subject: "Ocean mixing",
        },
        {
          question: "What happened to ocean mixing in 2013?",
          answer: "Ocean mixing changed in 2013.",
          evidence_quotes: ["Ocean mixing transfers heat and salt between water masses in the ocean."],
          knowledge_type: "history",
          time_sensitivity: "time_bound",
          subject: "Ocean mixing",
        },
      ],
      reason: "",
    });
  };
  const llmMulti = await llmQa.extractWikiQAsLlm(LLM_MD, { fileStem: "Ocean mixing", relFile: "markdown/Ocean mixing.md" }, {
    enabled: true,
    generator: { endpoint: "http://mock/v1", modelId: "mock-gen" },
    judge: { endpoint: "http://mock/v1", modelId: "mock-judge" },
    concurrency: 1,
    retries: 0,
    verify: true,
    maxItemsPerParagraph: 3,
    fallbackToRules: false,
  });
  const multiRow = llmMulti.qas[0] ? wiki.buildQaRows(llmMulti)[0] : null;
  check(
    "LLM 层：多原子 items、time_bound 拒收与标签写入",
    llmMulti.qas.length === 1 &&
      llmMulti.qas[0].knowledgeType === "mechanism" &&
      llmMulti.qas[0].timeSensitivity === "stable" &&
      llmMulti.llm &&
      llmMulti.llm.verify === true &&
      llmMulti.llm.judge_model_id === "mock-judge" &&
      llmMulti.llm.timeSensitivityRejected === 1 &&
      multiRow &&
      multiRow.source.knowledge_type === "mechanism" &&
      multiRow.source.time_sensitivity === "stable",
    JSON.stringify({ qas: llmMulti.qas, llm: llmMulti.llm })
  );
  llmClient.chatCompletion = async (_cfg, prompt) => {
    if (/Strict QA Quality Reviewer/.test(prompt)) {
      return JSON.stringify({
        faithful: true,
        self_contained: true,
        answerable: true,
        timeless: false,
        non_trivial: true,
        scientific_knowledge: true,
        natural_language: true,
        question_quality: 3,
        answer_quality: 3,
        reject_reason: "time specific event",
      });
    }
    return JSON.stringify({
      answerable: true,
      items: [
        {
          question: "What do ocean mixing processes transfer between water masses?",
          answer: "Ocean mixing transfers heat and salt between water masses.",
          evidence_quotes: ["Ocean mixing transfers heat and salt between water masses in the ocean."],
          knowledge_type: "mechanism",
          time_sensitivity: "stable",
          subject: "Ocean mixing",
        },
      ],
      reason: "",
    });
  };
  const llmJudgeReject = await llmQa.extractWikiQAsLlm(LLM_MD, { fileStem: "Ocean mixing", relFile: "markdown/Ocean mixing.md" }, {
    enabled: true,
    generator: { endpoint: "http://mock/v1", modelId: "mock-gen" },
    judge: { endpoint: "http://mock/v1", modelId: "mock-judge" },
    concurrency: 1,
    retries: 0,
    verify: true,
    fallbackToRules: false,
  });
  llmClient.chatCompletion = origChat;
  check(
    "LLM 层：judge timeless 拒收并记录原因",
    llmJudgeReject.qas.length === 0 && (llmJudgeReject.rejectedParagraphs || []).some((r) => /^llm_judge_not_timeless/.test(r.reason)),
    JSON.stringify(llmJudgeReject.rejectedParagraphs)
  );

  // Fail-closed checks for missing metadata on otherwise valid items.
  llmClient.chatCompletion = async () =>
    JSON.stringify({
      answerable: true,
      items: [
        {
          question: "What do ocean mixing processes transfer between water masses?",
          answer: "Ocean mixing transfers heat and salt between water masses.",
          evidence_quotes: ["Ocean mixing transfers heat and salt between water masses in the ocean."],
          knowledge_type: "mechanism",
          subject: "Ocean mixing",
        },
      ],
      reason: "",
    });
  const llmMissingTime = await llmQa.extractWikiQAsLlm(LLM_MD, { fileStem: "Ocean mixing", relFile: "markdown/Ocean mixing.md" }, {
    enabled: true,
    generator: { endpoint: "http://mock/v1", modelId: "mock-gen" },
    concurrency: 1,
    retries: 0,
    verify: false,
    fallbackToRules: false,
  });
  check(
    "LLM 层：time_sensitivity 缺失 fail-closed",
    llmMissingTime.qas.length === 0 &&
      llmMissingTime.llm &&
      llmMissingTime.llm.timeSensitivityRejected === 1 &&
      (llmMissingTime.rejectedParagraphs || []).some((r) => /^llm_missing_time_sensitivity/.test(r.reason)),
    JSON.stringify({ qas: llmMissingTime.qas, llm: llmMissingTime.llm, rejected: llmMissingTime.rejectedParagraphs })
  );
  const validOceanItem = {
    question: "What do ocean mixing processes transfer between water masses?",
    answer: "Ocean mixing transfers heat and salt between water masses.",
    evidence_quotes: ["Ocean mixing transfers heat and salt between water masses in the ocean."],
    knowledge_type: "mechanism",
    time_sensitivity: "stable",
    subject: "Ocean mixing",
  };
  llmClient.chatCompletion = async (_cfg, prompt) => {
    if (/Strict QA Quality Reviewer/.test(prompt)) {
      return JSON.stringify({
        faithful: true,
        self_contained: true,
        answerable: true,
        timeless: true,
        non_trivial: true,
        natural_language: true,
        question_quality: 4,
        answer_quality: 4,
        reject_reason: "",
      });
    }
    return JSON.stringify({ answerable: true, items: [validOceanItem], reason: "" });
  };
  const llmJudgeMissingField = await llmQa.extractWikiQAsLlm(LLM_MD, { fileStem: "Ocean mixing", relFile: "markdown/Ocean mixing.md" }, {
    enabled: true,
    generator: { endpoint: "http://mock/v1", modelId: "mock-gen" },
    judge: { endpoint: "http://mock/v1", modelId: "mock-judge" },
    concurrency: 1,
    retries: 0,
    verify: true,
    fallbackToRules: false,
  });
  check(
    "LLM 层：judge 布尔字段缺失 fail-closed",
    llmJudgeMissingField.qas.length === 0 &&
      llmJudgeMissingField.llm &&
      llmJudgeMissingField.llm.judgeRejected === 1 &&
      (llmJudgeMissingField.rejectedParagraphs || []).some((r) => /^llm_judge_missing_field: scientific_knowledge/.test(r.reason)),
    JSON.stringify(llmJudgeMissingField.rejectedParagraphs)
  );
  llmClient.chatCompletion = async (_cfg, prompt) => {
    if (/Strict QA Quality Reviewer/.test(prompt)) {
      return JSON.stringify({
        faithful: true,
        self_contained: true,
        answerable: true,
        timeless: true,
        non_trivial: true,
        scientific_knowledge: true,
        natural_language: true,
        reject_reason: "",
      });
    }
    return JSON.stringify({ answerable: true, items: [validOceanItem], reason: "" });
  };
  const llmJudgeMissingQuality = await llmQa.extractWikiQAsLlm(LLM_MD, { fileStem: "Ocean mixing", relFile: "markdown/Ocean mixing.md" }, {
    enabled: true,
    generator: { endpoint: "http://mock/v1", modelId: "mock-gen" },
    judge: { endpoint: "http://mock/v1", modelId: "mock-judge" },
    concurrency: 1,
    retries: 0,
    verify: true,
    fallbackToRules: false,
  });
  check(
    "LLM 层：judge 质量分缺失 fail-closed",
    llmJudgeMissingQuality.qas.length === 0 &&
      llmJudgeMissingQuality.llm &&
      llmJudgeMissingQuality.llm.judgeRejected === 1 &&
      (llmJudgeMissingQuality.rejectedParagraphs || []).some((r) => /^llm_judge_missing_quality/.test(r.reason)),
    JSON.stringify(llmJudgeMissingQuality.rejectedParagraphs)
  );
  const defRoot = fs.mkdtempSync(path.join(os.tmpdir(), "wiki-qa-review-"));
  fs.mkdirSync(path.join(defRoot, "markdown"), { recursive: true });
  fs.writeFileSync(
    path.join(defRoot, "markdown", "Ocean mixing.md"),
    `<!-- 来源: wikitext/Ocean mixing.txt · https://example.org/wiki/Ocean_mixing -->

# Ocean mixing

Ocean mixing is the process that transfers heat and salt between water masses in the ocean.
`,
    "utf8"
  );
  const defInput = pipeline.resolveInput(defRoot);
  llmClient.chatCompletion = async () =>
    JSON.stringify({
      answerable: true,
      items: [
        {
          question: "What do ocean mixing processes transfer between water masses?",
          answer: "Ocean mixing transfers heat and salt between water masses.",
          evidence_quotes: ["Ocean mixing is the process that transfers heat and salt between water masses in the ocean."],
          knowledge_type: "mechanism",
          time_sensitivity: "stable",
          subject: "Ocean mixing",
        },
      ],
      reason: "",
    });
  const defItem = await pipeline.readEntryAsync(
    defInput,
    "Ocean mixing.md",
    new Map(),
    pipeline.defaultOptions(),
    {
      enabled: true,
      generator: { endpoint: "http://mock/v1", modelId: "mock-gen" },
      concurrency: 1,
      retries: 0,
      verify: false,
      fallbackToRules: false,
    }
  );
  llmClient.chatCompletion = origChat;
  check(
    "LLM 层：主定义缺失写入 reviewNeeded",
    defItem.rows.length === 1 &&
      (defItem.reviewNeeded || []).some((r) => r && (r.type === "missing_main_definition" || r.reason === "missing_main_definition")),
    JSON.stringify(defItem.reviewNeeded)
  );
  fs.rmSync(defRoot, { recursive: true, force: true });
  llmClient.chatCompletion = origChat;

  // 覆盖补全 pass：首轮只抽到 1 条，但该段有两个知识 cue，应再请求缺失项。
  const LLM_COV_MD = `<!-- 来源: wikitext/Ocean mixing.txt · https://example.org/wiki/Ocean_mixing -->

# Ocean mixing

## Notes

Ocean mixing is a type of turbulent diffusion that transfers heat and salt between water masses. Because the ocean is stratified, it is driven by winds and tides.
`;
  llmClient.chatCompletion = async (_cfg, prompt) => {
    if (/Additional coverage pass/.test(prompt)) {
      return JSON.stringify({
        answerable: true,
        items: [
          {
            question: "What drives ocean mixing in a stratified ocean?",
            answer: "Ocean mixing is driven by winds and tides because the ocean is stratified.",
            evidence_quotes: ["Because the ocean is stratified, it is driven by winds and tides."],
            knowledge_type: "mechanism",
            time_sensitivity: "stable",
            subject: "Ocean mixing",
          },
        ],
        reason: "",
      });
    }
    return JSON.stringify({
      answerable: true,
      items: [
        {
          question: "What does ocean mixing transfer between water masses?",
          answer: "Ocean mixing transfers heat and salt between water masses.",
          evidence_quotes: ["Ocean mixing is a type of turbulent diffusion that transfers heat and salt between water masses."],
          knowledge_type: "mechanism",
          time_sensitivity: "stable",
          subject: "Ocean mixing",
        },
      ],
      reason: "",
    });
  };
  const llmCoverage = await llmQa.extractWikiQAsLlm(LLM_COV_MD, { fileStem: "Ocean mixing", relFile: "markdown/Ocean mixing.md" }, {
    enabled: true,
    generator: { endpoint: "http://mock/v1", modelId: "mock-gen" },
    concurrency: 1,
    retries: 0,
    verify: false,
    maxItemsPerParagraph: 3,
    fallbackToRules: false,
  });
  llmClient.chatCompletion = origChat;
  check(
    "LLM 层：覆盖补全 pass 追补缺失知识点",
    llmCoverage.qas.length === 2 && llmCoverage.llm.coveragePasses >= 1 && llmCoverage.llm.coverageAdded === 1,
    JSON.stringify({ qas: llmCoverage.qas.map((q) => q.question), llm: llmCoverage.llm })
  );

  // 同一响应中一条 item 因 retryable gate 失败时，不应丢弃后续有效 item。
  const LLM_SIBLING_MD = `<!-- 来源: wikitext/Ocean mixing.txt · https://example.org/wiki/Ocean_mixing -->

# Ocean mixing

## Notes

Ocean mixing transfers heat and salt between water masses in the ocean. Because the ocean is stratified, mixing requires energy input from winds and tides.
`;
  llmClient.chatCompletion = async () =>
    JSON.stringify({
      answerable: true,
      items: [
        {
          question: "What transfers heat and salt between water masses in the ocean?",
          answer: "Ocean mixing transfers heat and salt between water masses in the ocean.",
          evidence_quotes: ["Ocean mixing transfers heat and salt between water masses in the ocean."],
          knowledge_type: "mechanism",
          time_sensitivity: "stable",
          subject: "Ocean mixing",
        },
        {
          question: "Why does ocean mixing require energy input from winds and tides?",
          answer: "Ocean mixing requires energy input from winds and tides because the ocean is stratified.",
          evidence_quotes: ["Because the ocean is stratified, mixing requires energy input from winds and tides."],
          knowledge_type: "mechanism",
          time_sensitivity: "stable",
          subject: "Ocean mixing",
        },
      ],
      reason: "",
    });
  const llmSibling = await llmQa.extractWikiQAsLlm(LLM_SIBLING_MD, { fileStem: "Ocean mixing", relFile: "markdown/Ocean mixing.md" }, {
    enabled: true,
    generator: { endpoint: "http://mock/v1", modelId: "mock-gen" },
    concurrency: 1,
    retries: 0,
    verify: false,
    maxItemsPerParagraph: 3,
    fallbackToRules: false,
  });
  llmClient.chatCompletion = origChat;
  check(
    "LLM 层：单条 retryable 失败不丢弃同响应其它有效 QA",
    llmSibling.qas.length === 1 && /require energy input from winds and tides/.test(llmSibling.qas[0].question),
    JSON.stringify(llmSibling.qas.map((q) => q.question))
  );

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
check("overview 默认容量常量", overview.MAX_ENTRIES_PER_OVERVIEW === 90 && overview.MAX_CHARS_PER_OVERVIEW === 450000, JSON.stringify({ e: overview.MAX_ENTRIES_PER_OVERVIEW, c: overview.MAX_CHARS_PER_OVERVIEW }));
check("overview 高亮/转义工具", overview.escapeHtml("<x>") === "&lt;x&gt;" && overview.mdToHtml("**bold**").includes("<strong>bold</strong>"));

console.log("\n== Overview 对齐布局 ==");
{
  const alignEntry = {
    title: "Align entry",
    language: "en",
    relFile: "markdown/Align entry.md",
    rows: [
      {
        id: "align-q1",
        question: "Q for second paragraph?",
        answer: "Answer for second paragraph.",
        label: "lead",
        source: { block_id: "lead", paragraph_index: 1 },
      },
    ],
    blocks: [{ id: "lead", kind: "lead", text: "First paragraph without QA.\n\nSecond paragraph with QA." }],
  };
  const built = overview.buildSingleOverview({ entries: [alignEntry], collection: "Align Test", outputDir: "qa/" });
  const rows = built.index.markdown.split(/<tr>|<\/tr>/);
  const qaRow = rows.find((r) => r.includes("Q for second paragraph?"));
  check(
    "overview 每个源段落独立成行，QA 与对应段落同行",
    !!qaRow && qaRow.includes("Second paragraph with QA.") && !qaRow.includes("First paragraph without QA."),
    qaRow && qaRow.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 300)
  );
  check(
    "overview 无 QA 段落保留左栏并右栏留白",
    rows.some((r) => r.includes("First paragraph without QA.") && /<td[^>]*>\s*<\/td>/.test(r)),
    rows
      .filter((r) => r.includes("First paragraph without QA."))
      .map((r) => r.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim())
      .join(" | ")
  );
}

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
  check("真实：处理 10 条、8 个 QA 文件、50 QA（3,3' 领域过滤，AE-941 语言过滤，A review 长段切分 12→15）", r.processedFiles === 10 && r.qaFiles === 8 && r.qaTotal === 50, JSON.stringify({ processed: r.processedFiles, files: r.qaFiles, total: r.qaTotal }));
  check("真实：overview 索引 + 1 部", r.overview && r.overview.index === "overview.md" && r.overview.part_count === 1 && r.overview.qa_total === 50 && r.overview.entries === 8, JSON.stringify(r.overview));
  check("真实：overview 分部文件存在", r.overview && r.overview.parts.every((f) => fs.existsSync(path.join(tmp, f))), JSON.stringify(r.overview && r.overview.parts));
  const ov1Path = path.join(tmp, "overview1.md");
  const ov1 = fs.existsSync(ov1Path) ? fs.readFileSync(ov1Path, "utf8") : "";
  check("真实：overview 左栏源信息完整", ov1.includes("Definition of 1,2-dichloroethane") && ov1.includes("Notes") && ov1.includes("Environmental standards and legislation"));
  check("真实：overview 右栏 QA", ov1.includes("Q: What is 1,2-dichloroethane?") && ov1.includes("<strong>A:</strong>"));
  check("真实：overview 双栏 + 高亮阴影", ov1.includes("width:50%") && ov1.includes("background-color:#FFF3B0") && ov1.includes("box-shadow:0 0 0 2px"));
  check("真实：overview 排除作者框/参考文献", !ov1.includes("The main author") && !/^## References/m.test(ov1), ov1.slice(0, 300));
  const ovIdx = fs.readFileSync(path.join(tmp, "overview.md"), "utf8");
  check(
    "真实：overview 索引列出 0 QA 跳过条目及原因",
    ovIdx.includes("0 QA / skipped entries") && ovIdx.includes("3,3'-(ureylenedimethylene)bis") && ovIdx.includes("domain_filtered:score_0_below_2"),
    ovIdx.slice(-500)
  );
  check("真实：manifest 记录 overview", (() => { const m = JSON.parse(fs.readFileSync(path.join(tmp, "manifest.json"), "utf8")); return m.overview && m.overview.index === "overview.md" && m.overview.part_count === 1; })());
  const rows = pipeline.readJsonlIfExists(path.join(tmp, "qa-all.jsonl"));
  check("真实：无 thinking 字段", !hasKeyDeep(rows, /think/i));
  check("真实：ID 唯一", new Set(rows.map((x) => x.id)).size === rows.length, rows.length);
  const byQ = new Set(rows.map((x) => x.question));
  check("真实：化学条目定义 QA", byQ.has("What is 1,2-dichloroethane?") && byQ.has("What is 1,5,9-Cyclododecatriene (CDDT)?"), JSON.stringify([...byQ].slice(0, 5)));
  check("真实：章节/段落 QA", byQ.has("What is the environmental fate and persistence of 1,2-dichloroethane?") && byQ.has("What obligations does ACCOBAMS establish?"));
  check("真实：A review 导言 + 4 章节（长段切分后 15 QA）", rows.filter((x) => x.chunkName === "A review of biodiversity-ecosystem function research").length === 15, rows.filter((x) => x.chunkName.includes("A review")).length);
  check("真实：荷兰语条目 AE-941 被 en/zh 语言白名单过滤", rows.filter((x) => x.chunkName === "AE-941").length === 0, rows.filter((x) => x.chunkName === "AE-941").length);
  check("真实：3,3' 被领域过滤为 0 QA", rows.filter((x) => x.chunkName.startsWith("3,3'")).length === 0, rows.filter((x) => x.chunkName.startsWith("3,3'")).length);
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
  const skippedEntry = mc.entries.find((e) => e.title.startsWith("3,3'"));
  const languageEntry = mc.entries.find((e) => e.title === "AE-941");
  check(
    "真实：8 个条目有 QA，3,3' 记录领域过滤原因，AE-941 记录语言过滤原因",
    mc.entries.filter((e) => e.qa_count > 0).length === 8 &&
      skippedEntry &&
      skippedEntry.qa_count === 0 &&
      skippedEntry.skip_reasons.some((x) => x.startsWith("domain_filtered:")) &&
      skippedEntry.domain &&
      skippedEntry.domain.score === 0 &&
      languageEntry &&
      languageEntry.qa_count === 0 &&
      languageEntry.skip_reasons.includes("language_filtered"),
    JSON.stringify({ zero: mc.entries.filter((e) => e.qa_count === 0).map((e) => [e.title, e.skip_reasons]), domain: skippedEntry && skippedEntry.domain })
  );
  const accEntry = mc.entries.find((e) => e.title === "ACCOBAMS");
  check(
    "真实：manifest 记录条目别名（ACCOBAMS 全称）",
    accEntry && Array.isArray(accEntry.aliases) && accEntry.aliases.some((x) => /Agreement on the Conservation of Cetaceans/.test(x)),
    JSON.stringify(accEntry && accEntry.aliases)
  );
  check(
    "真实：manifest 统计领域/拒绝原因/标签字段",
    mc.domain_counts && mc.domain_counts["0:unrelated"] === 2 && typeof mc.rejection_reason_counts === "object" && typeof mc.knowledge_type_counts === "object" && typeof mc.time_sensitivity_counts === "object",
    JSON.stringify({ domain: mc.domain_counts, labels: mc.knowledge_type_counts })
  );
  fs.rmSync(tmp, { recursive: true, force: true });
}

(async () => {
  await outputTests();
  await realTests();
  fs.rmSync(root, { recursive: true, force: true });
  console.log(`\n结果 / Result: ${passed} passed, ${failed} failed, ${skipped} skipped`);
  process.exit(failed ? 1 : 0);
})();

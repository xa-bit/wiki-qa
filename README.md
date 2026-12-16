# wiki-qa

**从 Coastal Wiki / MediaWiki 条目的清晰结构提取 Question–Answer：不调用 LLM、不生成 thinking，并按 chunk-q-factual / q-a-factual 的格式与泄漏规则做确定性检查。**

wiki-qa 读取下载器生成的 wiki Markdown（`markdown/<标题>.md`），按结构提取：

- **Definition / Definitie van / Définition de 定义框** → `What is <term>?`
- **导言 / 章节 / 术语表** → **一段话一个 QA**（短小的介绍/过渡段除外）
- **问句章节标题**（如 `Theme 2: What structures species diversity?`）→ 直接使用该问句
- **格式/泄漏检查通过后才输出**：问题自含、不引用文章/段落/图号、不把答案原文放进问题；答案不残留来源叙事/文献引用

问题按主题/标题模板生成（production/use、fate、toxicity、regulation、provisions、experiments 等），答案保留清理后的源段落。不做 LLM 改写、不生成 thinking。

## 启动与测试

```bash
cd "/Users/xsc/d/git project/wiki-qa"
npm start        # http://localhost:3223
npm test         # 离线自测（合成 + 真实前 10 条 + 格式/泄漏/段落规则）
npm run extract -- --input "/Users/xsc/d/wiki/costal wiki" --limit 10 --overwrite
npm run regress -- --input "/Users/xsc/d/wiki/costal wiki" --limit 10   # 检查现有前 10 条输出
npm run overview -- --input "/Users/xsc/d/wiki/costal wiki"              # 只重建 overview*.md
```

零第三方依赖；不需要 `npm install`。没有 API Key / 模型 / 提示词设置，也不会产生 `thinking`、`thinkingPlan` 等字段。CLI 不继承 Web UI 的 `server/state.json`，只使用默认值 + 显式参数，保证可复现；Web 设置保存在 `server/state.json`。

## 输入目录

```text
/Users/xsc/d/wiki/costal wiki/
├── manifest.json          # 可选：title / url / revid
├── markdown/              # 处理对象；也支持直接作为 --input
├── wikitext/              # 不处理
└── html/                  # 不处理
```

- 输入可给 wiki 集合目录（含 `markdown/`）或直接给 `markdown/`。
- 若给上层目录且只有一个含 `markdown/` 的集合，自动定位；多个集合时必须显式选择。
- 条目顺序按**文件名升序（码点序）**；`--limit 10` / UI「最多处理 N 条」取前 N 条。
- 每条读取首行 HTML 注释里的来源/URL/revid/日期；`manifest.json` 作为 URL/revid 兜底。

## 输出约定

默认输出目录：

- 源目录形如 `<base>/wiki/<集合>` 且 `<base>/try` 存在 → `<base>/try/wiki/<集合>/qa`
- 否则 `<集合>/qa`
- 也可在 UI / `--output` 显式指定。

当前样例：

```text
/Users/xsc/d/try/wiki/costal wiki/qa/
├── 1,2-Dichloroethane-qa.jsonl
├── ...
├── AE-941-qa.jsonl
├── qa-all.jsonl          # 本次 51 QA 合并（可关闭）
├── overview.md           # 审阅总览索引
├── overview1.md          # 左右对照分部（本批 1 部，约 85 KB）
├── manifest.json         # 条目、QA 数、跳过原因、选项与路径
└── test-record.md        # 本次前 10 条测试记录
```

- 有 QA 的条目写一个 `<原文件名>-qa.jsonl`；0 QA 条目不写空文件。
- `qa-all.jsonl` 仅合并本次处理的条目；`--no-combined` 可关闭。
- 默认不覆盖已有 `<条目>-qa.jsonl`；`--overwrite` / UI 复选框才覆盖。覆盖时 0 QA 条目会删除陈旧文件。
- `manifest.json`：schema `wiki-qa/v1`、输入/输出、选项、`processed_files/qa_files/qa_total`、逐条 `qa_file/qa_count/skip_reasons`、`overview`。
- `overview.md` / `overviewN.md` 默认自动生成；`--no-overview` / UI 复选框可关闭。
- `test-record.md` 是测试时写入的记录，不是流水线自动生成文件。

## Overview 审阅总览（左右对照）

```text
overview.md      索引：分部、覆盖条目、QA 数、跳过项
overview1.md…    真正的左右对照分部
```

- **左栏**：清理后的完整有用信息 = Definition 定义框 + 导言 + 正文章节（含未生成 QA 的短章节）；References / See also / Related articles / 作者/评审框 / 图注 / 公式表等噪声不进入。
- **右栏**：生成的 QA 卡片。
- 每个源**段落**与对应 QA 使用同一种 8 色循环高亮背景 + `box-shadow` 高亮阴影；左右同色即对应。一个源块内的多个 QA 段落按顺序交替着色；同一段拆出的 part 共用颜色。
- **容量**：每部最多 **10 个 wiki 条目**、源+QA 原始文本约 **≤50,000 字符**；超过自动拆部。这样当前 10 条（51 QA）合在 1 个分部中（约 85 KB），全量试跑最大单部约 106 KB。
- 左栏未高亮正文 = 保留但当前没有 QA 的正文；便于人工发现遗漏。
- 多级章节、列表、粗体/斜体、行内 `$...$` 做轻量 HTML 渲染；不加载外部字体/JS/KaTeX。
- 本批全部 10 个条目 → 1 部；3,3' 的监管段落也被保留为 1 个 QA。

## QA 行格式

```json
{
  "id": "1-2-dichloroethane-6b73ec-q1",
  "question": "What is 1,2-dichloroethane?",
  "answer": "1,2-Dichloroethane is a clear, chemically manufactured liquid. ...",
  "label": "definition",
  "gaPair": "",
  "track": "wiki",
  "chunkIndex": 0,
  "chunkName": "1,2-Dichloroethane",
  "source": {
    "wiki": "coastalwiki.org",
    "page_title": "1,2-Dichloroethane",
    "page_url": "https://www.coastalwiki.org/wiki/1%2C2-Dichloroethane",
    "revid": 77558,
    "markdown_file": "markdown/1,2-Dichloroethane.md",
    "wikitext_file": "wikitext/1,2-Dichloroethane.txt",
    "captured": "2026-12-16",
    "section": "Definition",
    "source_field": "definition",
    "section_level": null,
    "part": null,
    "parts": null,
    "block_id": "definition:5"
  },
  "formatCheck": { "ok": true, "hits": [] },
  "answerFormatCheck": { "ok": true, "hits": [] },
  "leakageCheck": { "ok": true, "longest": 1 }
}
```

- `label / source_field`：`definition`、`lead`、`section`、`term`、`introduction`。
- `id`：`<文件 stem slug>-<路径 6 位 hash>-qN`；单文件与 `qa-all.jsonl` 中唯一。
- **一段话一个 QA**：答案不含空行；只有单个段落超过 `maxAnswerChars`（默认 3000）时才按句子/块拆 part，问题追加 `(part i/n)`。
- `formatCheck`：问题独立性/来源引用/文档结构检查。
- `answerFormatCheck`：答案来源引用、作者-年份引用、编号引用、DOI/URL 检查。
- `leakageCheck`：问题与答案的连续原文重叠检查（7 词阈值；标题/术语/章节名等允许词先移除）。
- `source.block_id`：指向 overview 左栏源块（`definition:<line>` / `lead` / `section:<line>`）。
- 无 `thinking` / `thinkingPlan` / `reasoning` / `model` 字段；`track` 固定 `wiki`。

## 提取与问题规则

| 来源 | 进入 QA 的条件 | 问题风格 |
|---|---|---|
| Definition 框 | 清洗后 ≥ `minDefinitionChars`（默认 10） | `What is X?` / `Wat is X?` / `Qu'est-ce que X ?` |
| 导言 | 按段；每段 ≥ `minLeadChars`（默认 200 字符） | 主题/证据/定义型问题（如 `What is the significance of …?`） |
| 章节 | 按段；≥ `minSectionChars`（80）或短但有主题+谓词的实质段 | 按主题类别生成（如 `What is the environmental fate and persistence of …?`） |
| 术语表词条 | 术语页 `###` 词条，≥ `minTermChars`（30） | `What is X?` |
| 问句标题 | 标题以 `?` 结尾 | 直接使用该问句并做格式检查 |

**一段话一个 QA**：

- 章节/导言先按空行切段；每个有主旨的段落生成独立 QA。
- 排除短小介绍/过渡段（`This article...`、`Further details...`、无谓词的列表标签等）。
- 不把短监管事实段（如 `Included in the OSPAR list ...`）丢掉；`shouldKeepParagraph` 按“主题类别 + 谓词”保留。
- 当前前 10 条：review 5 → 12 QA，ACCOBAMS 2 → 7 QA，AE-941 1 → 2 QA；总计 **51 QA / 10 文件**。

**问题独立性 / 防泄漏规则**（确定性实现；详见 `docs/qa-rules.md`）：

- 问题不含 `according to the passage/text`、`the article/section says`、`in this chapter`、`Figure/Table/Section 3` 等来源/文档结构指向；不引用文章标题当“文章”。
- 问题不复制答案长片段；`leakageCheck` 检查去除标题/术语后的最长连续词重叠（阈值 7 词）。
- 问题不泄露定义全文、核心机制、因果链、分类结果或具体结论/数值。
- 答案清理 Figure/Table/Section 引用、网站来源、作者-年份引用、编号引用、URL、作者框、参考文献等；残留 source/citation 的 QA 被拒绝。
- 规则来源：`chunks-q-factual/server/prompts.js` 的生成/格式检查提示词，以及 `q-a-factual/server/selfcheck-prompt.md` 的 source/citation leakage 审计；本项目把其中可确定化的规则落到 `server/format.js`，不做 LLM 语义改写。

过滤/清洗摘要：

- **章节级跳过**：References/Referenties/Références、See also/Zie ook/Voir aussi、Related articles/Articles connexes、External/Internal links、Further reading/Meer weten、Disclaimer、Acknowledgements/Dankwoord/Remerciements、How to cite/Hoe verwijzen、Citation、Categories/Catégories、Wetenschappelijke naam/Scientific name、Gallery/Photos、Author contributions 等。
- **行级清洗**：表格、`:::` 图占位、图注/Photo credit、作者框/reviewer 框、`This is the common definition...`、HTML 残留、wiki 链接、`[math]`→`$...$`、脚注标记、URL、图表/公式/章节编号、网站元信息、作者-年份引用。
- 多语言：en / nl / fr；语言过滤和问题语言可配置。

## 选项默认值

```js
{
  language: "all",              // all | en | nl | fr
  questionLanguage: "auto",     // auto | en | nl | fr
  includeDefinitions: true,
  includeLead: true,
  includeSections: true,
  includeGlossary: true,
  minDefinitionChars: 10,
  minLeadChars: 200,
  minSectionChars: 80,
  minTermChars: 30,
  maxAnswerChars: 3000,         // 单段超长时拆 part；0=不拆
  maxQaPerArticle: 0            // 0=不限制
}
```

`minLeadChars` / `minSectionChars` 现在按**段**执行；章节短段若带主题类别和谓词仍保留。`writeOverview` 顶层默认 `true`。CLI 设置：`inputRoot/outputDir/limit/overwrite/writeCombined/writeOverview`。

## Web UI（端口 3223）

1. 选择 wiki 集合目录（服务端目录浏览器；也可直接选 `markdown/`）
2. 输出目录留空自动推导
3. 设置最多处理 N 条（前 10 条）或全部
4. 扫描条目 → 语言、QA 数、跳过原因
5. 点击条目预览 QA
6. 开始处理 → 异步进度/日志/输出列表；结果区显示 overview 索引与分部数

## 真实样例（Coastal Wiki 前 10 条）

源 `markdown/` 共 1829 条；按文件名升序前 10 条：

| # | 条目 | 语言 | QA | 结果 |
|---|---|---|---|---|
| 1 | 1,2-Dichloroethane | en | 5 | 定义 + 3 Notes 段 + 监管段 |
| 2 | 1,5,9 cyclododecatriene | en | 6 | 定义 + 4 Notes 段 + 监管段 |
| 3 | 2,4,6-Bromophenyl 1-2(2,3-dibromo-2-methylpropyl) | en | 3 | 定义 + Notes + 监管段 |
| 4 | 2,4,6-tri-tert-butylphenol | en | 5 | 定义 + 3 Notes 段 + 监管段 |
| 5 | 2-propenoic acid, (pentabromo)methyl ester | en | 4 | 定义 + 2 Notes 段 + 监管段 |
| 6 | 3,3'-(ureylenedimethylene)bis(3,5,5-trimethylcyclohexyl) diisocyanate | en | 1 | 监管短段 |
| 7 | 4-(dimethylbutylamino)diphenylamin | en | 6 | 定义 + 4 Notes 段 + 监管段 |
| 8 | A review of biodiversity-ecosystem function research | en | 12 | lead 2 段 + 章节 10 段 |
| 9 | ACCOBAMS | en | 7 | 定义 + 6 个 provision 段 |
| 10 | AE-941 | nl | 2 | 荷兰语 lead 2 段 |

合计：**51 QA / 10 个 QA 文件 / 0 条 0-QA 条目**，无 thinking 字段。输出在 `/Users/xsc/d/try/wiki/costal wiki/qa/`。

`npm test`：**92 passed, 0 failed, 0 skipped**（合成 + overview 容量 + 真实前 10 条 + 格式/泄漏/段落规则）。前 10 条 51/51 通过 question format / answer format / leakage 检查。

全量 dry run：1,829 文件 → **19,412 QA**，43 个条目无保留 QA；另有 954 个段落答案因严格的答案 source/citation 检查被拒绝。全量 overview：1,786 个有 QA 条目 → 567 部，最大单部约 106 KB。详细记录见 `test-record.md` 与 `docs/regression-first10.md`。

## 项目结构

```text
wiki-qa/
├── package.json
├── server/
│   ├── index.js        # 端口 3223 API / 静态服务
│   ├── wiki.js         # 解析、清洗、段落抽取、QA 组装、ID/来源
│   ├── questions.js    # 主题分类 + 自含问题模板（en/nl/fr）
│   ├── paragraphs.js   # 段落切分 / 过渡段过滤 / 短实质段保留
│   ├── format.js       # 问题独立性、答案来源/引用、原文泄漏检查
│   ├── pipeline.js     # 输入定位、默认输出目录、manifest/qa-all/overview、异步任务
│   ├── overview.js     # 左右对照 overview（高亮阴影、10 条目/50K、拆部）
│   └── state.js        # 设置默认值与 state.json
├── scripts/
│   ├── run-wiki-qa.js      # CLI
│   ├── export-overview.js  # 只重建 overview*.md
│   ├── regress-first10.js  # 对现有前 10 条输出做规则验收
│   └── selftest.js         # 离线自测
├── web/
│   └── index.html / app.js / style.css
└── docs/
    ├── qa-rules.md
    ├── regression-first10.md
    └── implementation-report.md
```

## 已知限制

- 问题由规则模板 + 段落主题分类生成，不是自然语言改写；风格较统一，但保证来源独立与格式可检查。
- 答案是被清理后的源段落，不做 LLM 改写/摘要；因而答案仍保留源文表达（但来源叙事/图表号/文献引用会被清掉或拒绝）。
- 严格答案 source/citation 检查会导致全量语料约 954 个段落不进入 QA；可通过 `--overwrite` 重跑，但规则检查不会放松。
- 短段落保留是启发式（主题类别 + 谓词 + 过渡段模式），不是语义理解；极端情况下可能保留/跳过不理想。
- 语言识别为 en/nl/fr 启发式；其他语言可能回落英文模板，答案保持原文。
- 不调用 LLM、不生成 thinking；不做跨条目合并。
- overview 左栏是清理后的源数据而非逐字节复制；高亮为源段落级（按 QA 段落匹配），不是逐句证据定位。
- overview 容量以条目数和原始源/QA 文本预算近似控制，HTML 包装会略大；单个超大源块可能独占一部。
- 回答格式检查是确定性规则（可捕获显式/常见模式），不能替代 LLM 语义 judge；人工审阅仍以 `overview*.md` 为准。

# wiki-qa

**从 Wiki Markdown 条目提取自含 Question–Answer：可选 LLM 生成层（OpenAI 兼容接口）+ 确定性门禁；`--no-llm` 保留确定性模板基线；生成左右对照 overview；不生成 thinking 字段。**

支持集合（同一套解析与抽取流程）：

- Coastal Wiki（Definition 框 / 章节 / 术语表 / 多语言 en·nl·fr）
- AMS Glossary of Meteorology（短词条，首段即定义）
- COMET MetEd（课程元数据 / 摘要 / 教学目标 / 更新说明）
- NOAA JetStream、NOAA Resource Collections（文章、问句章节标题、列表）
- Scholarpedia（LaTeX `\(...\)` / `\[...\]`、Contents / References、仅作者邀请句的空条目）
- 中文维基百科（中文语言识别与中文问题模板、中文噪声章节）

核心约定：

- **一段话一个 QA**（列表导语与列表项合并为一个段落块；长段落超长时才拆 `part i/n`）
- **LLM 生成（可选）**：对每个目标段落输出 `{answerable, question, answer, evidence_quotes, reason}`；生成后执行确定性门禁（evidence 逐字校验、问题自含、答案无引用/悬空指代/完整句、问题答案泄漏检查）；门禁不通过可带反馈重试一次
- **确定性基线**：`--no-llm` 或未配置模型时使用模板 + 分类器 + 同一套格式/泄漏检查
- **可追溯**：`source.block_id`、`source.paragraph_index`、`evidence_quotes`、`generator`、`model_id`、`revid`、URL 等
- **overview**：左右同色对照 + 有序编号保留 + **被拒/跳过段落及原因**；支持单文件聚合 `overview.md`
- 零第三方依赖；不需要 `npm install`；不生成 `thinking` / `thinkingPlan` / `reasoning` 字段

## 启动与测试

```bash
cd "/Users/xsc/d/git project/wiki-qa"
npm start        # http://localhost:3223
npm test         # 离线自测（合成 + overview + 规则 + 真实前 10 条 + LLM mock）

# 单个集合抽取（默认读取本地 server/state.json 的模型配置；--no-llm 用确定性基线）
npm run extract -- --input "/Users/xsc/d/wiki/costal wiki" --limit 10 --overwrite
npm run extract -- --input "/Users/xsc/d/wiki/costal wiki" --files "ACCOBAMS.md,A review of biodiversity-ecosystem function research.md" --no-llm
npm run extract -- --input "/Users/xsc/d/wiki/中文维基百科" --limit 2 --overwrite

# 跨集合回归：每个集合 2 条 → try/wiki/<集合>/qa + 单文件 try/wiki/overview.md
npm run regress:collections
node scripts/regress-collections.js --no-llm --concurrency 4
node scripts/regress-collections.js --verify          # 额外用 judge 模型复核

npm run regress -- --input "/Users/xsc/d/wiki/costal wiki" --limit 10   # 检查现有前 10 条输出
npm run overview -- --input "/Users/xsc/d/wiki/costal wiki"              # 只重建 overview*.md
```

### LLM 配置（`server/state.json`，已 .gitignore）

模型配置与 `q-a-factual` / `chunks-q-factual` 一致（OpenAI 兼容 `/chat/completions`）：

```json
{
  "settings": {
    "llm": { "enabled": true, "concurrency": 4, "verify": false, "fallbackToRules": true },
    "models": {
      "primary": {
        "provider": "deepseek",
        "endpoint": "https://api.deepseek.com/v1",
        "apiKey": "本地填写，不进入仓库",
        "modelId": "deepseek-flash",
        "modelName": "deepseek-flash",
        "temperature": 0.3,
        "maxTokens": 8192,
        "reasoningId": ""
      },
      "judge": { "endpoint": "https://api.deepseek.com/v1", "apiKey": "", "modelId": "deepseek-flash", "temperature": 0.1, "maxTokens": 4096 }
    }
  }
}
```

- 提示词唯一来源是项目根目录 **`prompts.md`**（分节标记 `<!-- prompt: wiki_qa_generate | language: en -->` 与 `wiki_qa_judge`；运行时读取，改完即生效）。占位符缺失会直接报错。
- 参考来源：`chunks-q-factual` 的自含/防来源导航/防答案泄漏规则与基本定义问风格；`q-a-factual` 的 source/citation leakage 控制。
- API Key 只保存在本地 `server/state.json`（被 `.gitignore` 忽略）或环境中的模型配置；**不会写入 manifest 或日志**。
- CLI 默认读取 `state.json` 的模型配置（便于回归复现）；`--no-llm` 强制确定性基线。提取参数仍只使用代码默认值 + 显式参数。
- Web UI 提供 LLM 开关、供应商/endpoint/API Key/模型/温度/max tokens/并发、judge 复核开关与「测试模型」按钮。

### LLM 生成流程与确定性门禁

```text
页面标题 + 章节路径 + 同章节上下文（前文约 1400 字符 / 后文约 500 字符）+ 目标段落
  → LLM JSON: {answerable, question, answer, evidence_quotes, reason}
  → 门禁：
      · answerable=false → 记录到「被拒/跳过段落及原因」，不产出 QA
      · evidence_quotes 1–3 条，每条必须是目标段落或上下文的逐字连续子串，且至少一条来自目标段落
      · 问题：来源独立、无文档/图表/章节导航、无悬空指代（preceding paragraph / following matters / 上述/上一段等）、无答案泄漏
      · 答案：完整句（首字母/中文/数字开头，句末标点）、无作者-年份/DOI/URL（自动剥离）、无来源引用、
              无悬空指代（the preceding paragraph / the following matters / described above / their…）、
              问题-答案最长连续词重叠阈值（英文 7 词；中文 18 字）
      · 可选 judge 复核（faithful / self_contained / answerable）
  → 不通过可带 rejection feedback 重试 1 次；LLM 调用错误时可按 fallbackToRules 回退规则模板
  → 一段话一个 QA；去重、稳定 ID、写入 rows + manifest + overview
```

确定性基线（`--no-llm`）：Definition 框 → `What is <term>?`；导言/章节/术语表按段落生成；en/nl/fr/zh 模板；同样的格式/泄漏/引用清理检查（引用清理后再判，不整段丢弃）。

## 输入目录

```text
/Users/xsc/d/wiki/<集合>/
├── manifest.json          # 可选：title / url / revid（兼容 files.markdown 与顶层 markdown）
├── markdown/              # 处理对象；也可直接作为 --input
├── wikitext/ / html/      # 不处理
└── README.md / failures.json / ...  # 忽略
```

- 输入可给集合目录（含 `markdown/`）或直接给 `markdown/`。
- 新集合 manifest 顶层 `markdown` 字段、中文来源注释（`页面ID / 修订 / 抓取`）、无 `revid` 来源均可解析。
- 空集合（0 个 markdown）在跨集合回归中自动跳过。
- 条目顺序按**文件名升序（码点序）**；`--limit N` 取前 N 条；`--files a.md,b.md` 按指定条目处理。

## 输出约定

默认输出目录：

- 源目录形如 `<base>/wiki/<集合>` 且 `<base>/try` 存在 → `<base>/try/wiki/<集合>/qa`
- 否则 `<集合>/qa`
- 也可在 UI / `--output` 显式指定。

```text
<qa目录>/
├── <条目>-qa.jsonl        # 有 QA 的条目；0 QA 不写空文件
├── qa-all.jsonl           # 本次处理条目合并（--no-combined 可关闭）
├── overview.md            # 审阅总览索引（普通模式）或单文件聚合总览（singleFile）
├── overview1.md…          # 左右对照分部（普通模式，每部 ≤10 条目 / 源+QA 约 ≤50K 字符）
├── manifest.json          # schema wiki-qa/v1：选项、LLM 脱敏配置、条目/QA/被拒段落/overview
└── test-record.md         # 手工/测试记录（非自动生成）
```

- 默认不覆盖已有 `<条目>-qa.jsonl`；`--overwrite` / UI 复选框才覆盖；覆盖时 0 QA 条目会删除陈旧文件。
- `manifest.json` 每条目含 `qa_file / qa_count / language / skip_reasons / qa_kinds / generator / rejected_count / rejected_paragraphs / llm`；不包含 API Key。
- `overview.md` 普通模式为索引；`singleFile: true`（跨集合回归聚合）时同一文件内直接给出全部条目的左右对照，不拆部。

## QA 行格式

```json
{
  "id": "accobams-xxxxxx-q1",
  "question": "What measures must Parties to ACCOBAMS take to conserve cetaceans?",
  "answer": "Parties to ACCOBAMS must take co-ordinated measures ...",
  "label": "section",
  "gaPair": "",
  "track": "wiki",
  "chunkIndex": 0,
  "chunkName": "ACCOBAMS",
  "evidence_quotes": ["Parties shall take co-ordinated measures ..."],
  "source": {
    "wiki": "coastalwiki.org",
    "page_title": "ACCOBAMS",
    "page_url": "https://www.coastalwiki.org/wiki/ACCOBAMS",
    "revid": 55335,
    "markdown_file": "markdown/ACCOBAMS.md",
    "wikitext_file": "wikitext/ACCOBAMS.txt",
    "captured": "2026-12-16",
    "section": "Provisions of the Agreement",
    "source_field": "section",
    "section_level": 2,
    "part": null,
    "parts": null,
    "block_id": "section:30",
    "paragraph_index": 0,
    "generator": "llm",
    "model_id": "deepseek-flash",
    "evidence_quotes": ["..."]
  },
  "formatCheck": { "ok": true, "hits": [] },
  "answerFormatCheck": { "ok": true, "hits": [] },
  "leakageCheck": { "ok": true, "longest": 1 },
  "residueCheck": { "ok": true, "hits": [] },
  "sentenceCheck": { "ok": true, "reason": "" },
  "evidenceCheck": { "ok": true, "quotes": 2 }
}
```

- `source.generator`：`llm` / `rules` / `rules-fallback`；`source.model_id` 记录模型（不含 Key）。
- `source.block_id` + `source.paragraph_index` 定位 overview 左栏源块中的段落（LLM 改写后的答案不再依赖文本匹配着色；旧行无该字段时回退文本匹配）。
- `label / source_field`：`definition`、`lead`、`section`、`term`、`introduction`。
- LLM 行额外带 `residueCheck` / `sentenceCheck` / `evidenceCheck`。
- 无 `thinking` / `thinkingPlan` / `reasoning` 字段；`track` 固定 `wiki`。

## Overview 审阅总览

- **左栏**：清理后的完整有用信息 = Definition 定义框 + 导言 + 正文章节（含未生成 QA 的段落）；References / See also / Related articles / 作者/评审框 / 图注 / 公式表 / COMET 元数据与教学目标等噪声不进入。
- **右栏**：生成的 QA 卡片；每个源**段落**与对应 QA 使用同一种 8 色循环高亮 + `box-shadow`；左右同色即对应；同一段拆出的 part 共用颜色。
- **被拒段落**：每个条目下方可展开 `<details>被拒 / 跳过段落及原因（N）</details>`，列出 reason、section/block_id/paragraph_index 与文本片段（格式/引用/泄漏/证据/LLM not-answerable/错误等）。
- **列表**：列表导语（以 `:` 结尾）与紧随的列表/条款合并为一个段落块；有序列表保留原始编号（`<li value="3">` / `start`），不再全部显示成 `1.`。
- **容量**：普通模式每部最多 10 个条目、源+QA 约 ≤50K 字符（含拒绝列表），超过自动拆部；单文件聚合模式不自动拆部（按需求保留全部）。
- 多级章节、列表、粗体/斜体、行内 `$...$` 做轻量 HTML 渲染；不加载外部字体/JS/KaTeX。

## 解析与清洗规则（新 wiki 适配）

- **语言**：en / nl / fr / zh 检测（CJK 比例）；中文问题使用中文模板（`什么是…？` / `…有什么重要意义？` 等）；阈值对中文按字符缩放（`minLeadChars` 等 ×0.5）。
- **AMS 短词条**：无定义框且无实质章节时，首段作为定义（不低于 30 字符且含句末标点），不再因 `minLeadChars=200` 整段丢失；`_See_ ...` / `_compare_ ...` 交叉引用行排除；blockquote `>` 标记剥离。
- **COMET MetEd**：`来源 / 模块 ID / 主题 / 类型 / 语言 / 发布时间 / 时长 / 关键词 / 原站路径 / 全文状态` 元数据行及跨空行的关键词续行跳过；`教学目标 / 更新说明 / 访问方式` 章节视为噪声跳过；摘要段保留（LLM 提示词要求从课程摘要中提取科学知识）。
- **Scholarpedia**：`\(...\)` / `\[...\]` 与 `\\(...\\)` / `\\[...\\]` 归一化为 `$...$` / `$$...$$`；Contents / References / Further reading / External links / See also 跳过；仅作者邀请句的空条目 → 0 QA。
- **中文维基**：`参考文献 / 参见 / 另見 / 外部連結 / 分类 / 目录` 等噪声章节跳过；`*[查]: …` 等模板导航行跳过；表格残留、图片说明短行由长度/LLM answerable 判定过滤。
- **列表与段落**：连续列表行保持在一个段落块内（保留单换行）；以 `:` 结尾的导语与下一列表/条款块合并；避免把 `following matters:` 与 `a)…f)` 拆成两个 QA。
- **清洗**：表格/作者框/图注/公式表/占位块/`[math]`→`$...$`/脚注标记/URL/markdown 链接/粗体斜体/图表章节编号/作者-年份引用/DOI；答案中的引用会被清理而非整段拒绝（剩余 source-reference 仍拒绝）。

## 规则检查

- `formatCheck`（问题）：来源独立性、无 `according to the passage/text` / `in this chapter` / `Figure 1` / `Section 3` / 中文「文中/本段/本章」等。
- `answerFormatCheck`（答案）：来源引用、作者-年份、编号引用、DOI/URL；答案先经 `sanitizeAnswer` 清理可识别引用，再判断剩余来源叙事。
- `leakageCheck`：问题与答案的最长连续词重叠（移除标题/术语/章节名等允许词后）；英文阈值 7 词，中文 18 字（CJK 按字计 token）。
- 新增 LLM 门禁：`checkResidue`（preceding/following paragraph、described above、上述/上一段/以下事项等悬空指代）、`sentenceComplete`（首字母/中文/数字起始 + 句末标点）、`evidenceCheck`（逐字子串校验）。
- 详见 `docs/qa-rules.md` 与 `docs/llm-generation.md`。

## 选项默认值

```js
{
  language: "all",              // all | en | nl | fr | zh
  questionLanguage: "auto",     // auto | en | nl | fr | zh（确定性基线）
  includeDefinitions: true,
  includeLead: true,
  includeSections: true,
  includeGlossary: true,
  minDefinitionChars: 10,
  minLeadChars: 200,            // 中文实际生效 100
  minSectionChars: 80,          // 中文实际生效 40
  minTermChars: 30,             // 中文实际生效 20
  maxAnswerChars: 3000,
  maxQaPerArticle: 0
}
```

LLM 顶层设置：`llm.enabled / concurrency / verify / fallbackToRules`、`models.primary / models.judge`。

## 跨集合回归（`try/wiki/overview.md`）

`scripts/regress-collections.js` 默认按集合抽样 2 条验证过的知识点（可用 `--select "集合=文件1|文件2"` 覆盖）：

| 集合 | 抽样条目 |
|---|---|
| costal wiki | A review of biodiversity-ecosystem function research；ACCOBAMS |
| AMS Glossary of Meteorology | mixing-potential；absolute-angular-momentum |
| COMET MetEd | 00111 - Gap Winds；00772 - Coastal Climate Change |
| NOAA JetStream | Lightning；The Hydrologic Cycle |
| NOAA Resource Collections | Ocean currents；Carbon cycle |
| Scholarpedia | Autoresonance in nonlinear systems；Backward differentiation formulas |
| 中文维基百科 | 自由表面；副熱帶高氣壓帶 |
| Encyclopedia of Atmospheric Sciences / Encyclopedia of Ocean Sciences | 空集合，自动跳过 |

每个集合输出到 `/Users/xsc/d/try/wiki/<集合>/qa`（含各自的 manifest、qa-all、overview）；本轮全部结果汇总为单文件 `/Users/xsc/d/try/wiki/overview.md`，以及 `/Users/xsc/d/try/wiki/regression-manifest.json`。首轮 10 条确定性基线已归档在 `/Users/xsc/d/try/wiki/costal wiki/qa-round1-rules/`。

**本轮回归结果（DeepSeek Flash，7 个非空集合 / 14 个条目 / 93 QA）：**

| 集合 | 条目 | QA | 被拒/跳过段落 |
|---|---|---:|---:|
| AMS Glossary of Meteorology | mixing potential；absolute angular momentum | 3 | 0 |
| COMET MetEd | Gap Winds；Coastal Climate Change | 2 | 0 |
| NOAA JetStream | Lightning；The Hydrologic Cycle | 16 | 4（图注/课程标题） |
| NOAA Resource Collections | Ocean currents；Carbon cycle | 17 | 6（图注/标题/泄漏/无效 JSON） |
| Scholarpedia | Autoresonance in nonlinear systems；Backward differentiation formulas | 22 | 7（公式片段/表头/泄漏） |
| costal wiki | A review of biodiversity-ecosystem function research；ACCOBAMS | 18 | 0 |
| 中文维基百科 | 自由表面；副熱帶高氣壓帶 | 15 | 2（图像说明） |
| Encyclopedia of Atmospheric Sciences / Encyclopedia of Ocean Sciences | 空集合跳过 | — | — |
| **合计** | **14 条** | **93** | **19** |

- 93/93 行为 `generator=llm`，全部带 `evidence_quotes`、`source.paragraph_index`、`source.model_id`；question/answer/leakage 检查 93/93 通过；ID 与问题全部唯一。
- 聚合总览 `try/wiki/overview.md` 约 158 KB：14 个条目左右对照、8 色段落高亮、ACCOBAMS 有序条款编号（`value="1"…"4"`）、每个条目可展开「被拒 / 跳过段落及原因」。
- 本轮执行命令：`node scripts/regress-collections.js --concurrency 4`（LLM 由本地 `server/state.json` 配置）。详细记录见 `docs/regression-collections.md`。

## 测试

`npm test`：**110 passed, 0 failed, 0 skipped**（离线，不联网；含合成新 wiki 结构适配、列表合并、中文、overview 单文件、LLM mock 门禁+重试、真实 Coastal Wiki 前 10 条确定性基线）。

## 项目结构

```text
wiki-qa/
├── package.json
├── prompts.md          # LLM 提示词唯一来源（generate / judge）
├── server/
│   ├── index.js        # 端口 3223 API / 静态服务 / llm-test
│   ├── wiki.js         # 解析、清洗、prepareArticle/segments、确定性基线、ID/来源
│   ├── questions.js    # 主题分类 + 自含问题模板（en/nl/fr/zh）
│   ├── paragraphs.js   # 段落切分 / 列表合并 / 过渡段过滤
│   ├── format.js       # 格式、引用清理、泄漏、悬空指代、完整句检查
│   ├── llm.js          # OpenAI 兼容客户端（fetch，零依赖）
│   ├── prompts.js      # prompts.md 加载与 JSON 容错提取
│   ├── llm-qa.js       # LLM 生成 + 门禁 + 反馈重试 + 可选 judge
│   ├── pipeline.js     # 输入定位、manifest/qa-all/overview、文件选择、异步任务
│   ├── overview.js     # 左右对照 overview、拒绝段落、单文件聚合
│   └── state.js        # 设置/模型配置/LLM 解析与脱敏
├── scripts/
│   ├── run-wiki-qa.js      # CLI（--llm/--no-llm/--files/--verify）
│   ├── regress-collections.js # 跨集合 2 条回归 + 单文件 overview
│   ├── export-overview.js  # 只重建 overview*.md
│   ├── regress-first10.js  # 对现有前 10 条输出做规则验收
│   └── selftest.js         # 离线自测
├── web/                # Web UI（LLM 设置、测试模型、预览被拒段落）
└── docs/
```

## 已知限制

- LLM 可能对少数段落生成不可通过门禁的候选（被拒并记录原因，不进入 QA）；可启用 `--verify` 或人工查看 `overview.md` 的被拒列表。
- 证据校验是逐字子串匹配，LLM 改写证据会被拒（这是有意防幻觉）；OCR/换行差异可能导致偶发拒绝。
- 列表合并基于标点/列表标记启发式；极长列表或特殊排版可能合并过度或不足。
- 已过滤 COMET 教学目标/更新说明/访问方式；如需从教学目标生成 QA，可调整 `NOISE_HEADING_ZH_RE` 并补充提示词。
- 确定性基线的问题仍以模板/标题为主，跨域泛化有限；LLM 是主生成方式，基线用于离线与对比。
- 语言识别为启发式；未知语言回退英文模板（LLM 生成层要求跟随原语言）。

# wiki-qa

**从 Wiki Markdown 条目提取稳定、自含 Question–Answer：LLM 生成层（OpenAI 兼容接口）+ 确定性门禁 + 默认 judge 复核；`--no-llm` 保留确定性模板基线；生成左右对照 overview；不生成 thinking 字段。**

支持集合（同一套解析与抽取流程）：

- Coastal Wiki（Definition 框 / 章节 / 术语表 / 多语言 en·nl·fr）
- AMS Glossary of Meteorology（短词条，首段即定义；公式丢失 `math_lost` 跳过）
- COMET MetEd（课程元数据 / 摘要 / 教学目标 / 更新说明）
- NOAA JetStream、NOAA Resource Collections（文章、问句章节标题、列表；推荐卡片/课程提示清洗）
- 中文维基百科（中文语言识别与中文问题模板、中文图注清洗、中文噪声章节）
- Scholarpedia：**完全不参与实验**（所有运行、回归、聚合脚本均排除，不生成也不进入 overview/SUMMARY；`EXCLUDED_COLLECTIONS`）
- `Encyclopedia of Atmospheric Sciences` / `Encyclopedia of Ocean Sciences`：当前目录为空（0 文件），无数据可处理

核心约定：

- **每段最多 3 个原子 QA**（主命题优先；列表导语与列表项合并为一个段落块；长段落按句群切分 `chunk_index/chunk_count`；只有单段超 `maxAnswerChars` 才拆 `part i/n`）
- **知识稳定性**：只导出定义/机制/关系/定量/分类/监管等稳定知识；机构/机构服务中心作为主语及其职能/覆盖范围/运营、历史成立事件、新闻/报告、绑定年份事件、相对时间、成员名单、学习目标、课程/模块简介、同义反复由确定性门禁 + 提示词 + judge（`timeless` / `scientific_knowledge` / `non_trivial`）多层拦截；默认不导出 case/history 类（`knowledge_type: history` 与带具体年份的历史事件记录 `case_history`），历史背后的稳定机制仍保留；无法判定的规则冲突写入 manifest `review_needed`
- **LLM 生成**：每段输出 `items`（1–3 条）`{question, answer, evidence_quotes, knowledge_type, time_sensitivity, subject}`；`time_sensitivity` 必须为 `stable`；答案必须以明确主体开头（拒绝 `It/This/它` 开头）
- **确定性门禁**：evidence 逐字校验、问题自含、答案无引用/悬空指代/完整句/显式主语/同义反复、稳定性、问题答案泄漏检查、机构/历史/课程元信息、问题自然度检查；新增数据访问/站点实测/公式编号/文献署名/插图依赖/政策行政/产品资源/复合问句/通用方法域/简繁一致/缩写展开等 `qa-filters` 与 `acronyms` 门禁；不通过可带反馈重试一次；judge 默认开启，七个布尔字段全为 true 且质量分 ≥4（缺失即拒收），`scientific_knowledge` / `natural_language` 与质量分逐条落盘 `judgeCheck`
- **领域过滤与清洗**：条目级 0–3 领域相关性打分（海洋/海岸=3、气象/气候=2、边缘=1、无关=0），默认 `minDomainScore=2`；通用 ML/数学和政策治理主导页面封顶；页面类型 `server/page-types.js` 硬拒绝 quiz/数据资源目录/行政区域案例/政策治理（含 LEAC 生态账户、NATURA 2000/Birds-Habitats Directive）/目录页；默认语言白名单 `en,zh`，混合语言文章按章节过滤非英文/中文章节；站点级清洗（NOAA 卡片/课程提示、中文图注、公式定界符、缺失空格、`math_lost`）
- **确定性基线**：`--no-llm` 或未配置模型时使用模板 + 分类器 + 同一套格式/泄漏检查
- **可追溯**：`source.block_id`、`source.paragraph_index`、`chunk_index`、`evidence_quotes`、`generator`、`model_id`、`knowledge_type`、`time_sensitivity`、`revid`、URL 等
- **overview**：左右同色对照 + 有序编号保留 + 标签/领域/别名 + **被拒/跳过段落及原因** + `review_needed`；支持单文件聚合 `overview.md`
- 无需 `npm install`（overview 数学预览使用 vendored KaTeX 0.16.11，仅生成时转 MathML）；不生成 `thinking` / `thinkingPlan` / `reasoning` 字段

## 本轮回归结果（2026-12-18，最终版）

- 回归范围：原总览 90 条选择 + costal wiki 全部 197 条已生成 QA（并集 272 条），随后合并、全局精确去重、历史/语言/简繁/缩写后处理，再重建 per-wiki overview 与 top overview。
- 生产语料：**2421 个 QA 文件 / 10374 条 QA**（回归前 2511 / 11860）；`time_sensitivity=stable` 10374/10374；跨条目完全重复与 ID 冲突均为 0；en/zh 之外 QA 与中文简繁 mismatch 均为 0；`knowledge_type=history` 0。
- 总览主版本：**178 条 / 2248 QA**（回归前 81 / 1177）；costal **121 条 / 1671 QA**（回归前 15 / 400；条目 8.07×、QA 4.18×；costal QA 占比 34.0%→74.3%）。全部 178 张表 50/50 布局。另保留 45 条 costal 精选版 `overview-costal45.md`（102 条/1207 QA，costal 45/630，条目 3×、QA 1.58×）。详见 [docs/top-overview-regression.md](docs/top-overview-regression.md)。
- costal 最终 121 条 QA 文件（197 条中 76 条未产出：17 语言、38 页面类型、9 领域、12 条 0 QA；LEAC 40 QA 与 NATURA 2000/Birds-Habitats Directive 13 QA 已额外硬拒绝）。
- per-wiki overview 容量 **30/150K → 90/450K（3×）**；costal 分部 13 → 3（121 条/1671 QA/3.03MB）。
- 主定义：总览 97 条严格首条主定义、80 条宽松标题定义、40 条 review、0 条后置；81 条缺失中约 41 条为课程/纯章节条目无 lead/definition target（未伪造）。全部 costal 纳入后严格首条比例 54.5%；45 条精选版此前为 63/102。
- 模型：OpenCode Go `deepseek-v4.1-flash`，generator 与 judge 同模型（`verify=true`）；本次回归/总览的 2248 条 QA 均带完整 `judgeCheck`，全库 8126 条旧 QA 仍无逐条 judgeCheck（旧批次未落盘）。旧 `deepseek-flash` 169 条同样为历史遗留。
- 独立审计：[docs/qa-audit-report.md](docs/qa-audit-report.md)（全库）、[docs/top-overview-audit.md](docs/top-overview-audit.md)（总览）。最终总览独立诊断 41 条（product 1、data 4、admin 13、historical_event 1 误报、year 7、compound 15），硬门禁类别 0；全库残余 816/10374 行在未重跑旧条目，详见报告与回归记录的「仍需确认」。

## 启动与测试

```bash
cd "/Users/xsc/d/git project/wiki-qa"
npm start        # http://localhost:3223
npm test         # 离线自测（合成 + overview + 规则 + 真实前 10 条 + LLM mock）

# 单个集合抽取（默认读取本地 server/state.json 的模型配置；--no-llm 用确定性基线）
npm run extract -- --input "/Users/xsc/d/wiki/costal wiki" --limit 10 --overwrite
npm run extract -- --input "/Users/xsc/d/wiki/costal wiki" --files "ACCOBAMS.md,A review of biodiversity-ecosystem function research.md" --no-llm
npm run extract -- --input "/Users/xsc/d/wiki/中文维基百科" --limit 2 --overwrite

# 跨集合回归：每个非空集合 5 条（自动排除 Scholarpedia 与空集合）→ try/wiki/<集合>/qa + 单文件 try/wiki/overview.md
npm run regress:collections
node scripts/regress-collections.js --no-llm --concurrency 4
node scripts/regress-collections.js --concurrency 8             # 默认 verify=true（judge 复核）
node scripts/regress-collections.js --no-verify --min-domain 0

# 金标集（约 100 条，含人工标注字段）
npm run gold
node scripts/sample-gold-set.js --score

npm run regress -- --input "/Users/xsc/d/wiki/costal wiki" --limit 10   # 检查现有前 10 条输出
npm run overview -- --input "/Users/xsc/d/wiki/costal wiki"              # 只重建 overview*.md
npm run overview:all                                                    # 从各集合现有结果重建 try/wiki/overview.md（每集合最多 15 个条目）
node scripts/export-top-overview.js --selection <selection.json> --max-per-collection "costal wiki=45"  # 回归时固定同一批条目并覆盖集合上限
```

### LLM 配置（`server/state.json`，已 .gitignore）

模型配置与 `q-a-factual` / `chunks-q-factual` 一致（OpenAI 兼容 `/chat/completions`）：

```json
{
  "settings": {
    "llm": { "enabled": true, "concurrency": 4, "verify": true, "fallbackToRules": true, "maxItemsPerParagraph": 3 },
    "models": {
      "primary": {
        "provider": "opencode-go",
        "endpoint": "https://opencode.ai/inference/go/openai/v1",
        "apiKey": "本地填写，不进入仓库",
        "modelId": "deepseek-v4.1-flash",
        "modelName": "deepseek-v4.1-flash",
        "temperature": 0.3,
        "maxTokens": 8192,
        "reasoningId": "thinking:disabled"
      },
      "judge": { "provider": "opencode-go", "endpoint": "https://opencode.ai/inference/go/openai/v1", "apiKey": "本地填写", "modelId": "deepseek-v4.1-flash", "temperature": 0.1, "maxTokens": 4096 }
    }
  }
}
```

- 提示词唯一来源是项目根目录 **`prompts.md`**（分节标记 `<!-- prompt: wiki_qa_generate | language: en -->`、`wiki_qa_judge`、`wiki_qa_coverage`；运行时读取，改完即生效）。占位符缺失会直接报错。
- 参考来源：`chunks-q-factual` 的自含/防来源导航/防答案泄漏规则与基本定义问风格；`q-a-factual` 的 source/citation leakage 控制。
- API Key 只保存在本地 `server/state.json`（被 `.gitignore` 忽略）或环境中的模型配置；**不会写入 manifest 或日志**（回归脚本写出 manifest 前会检查并拒绝含 `apiKey/api_key` 字段）。
- CLI 默认读取 `state.json` 的模型配置（便于回归复现）；`--no-llm` 强制确定性基线。提取参数支持 `--entry-concurrency`、`--min-domain`、`--max-paragraph`、`--deadline` 等。
- Web UI 提供 LLM 开关、供应商/endpoint/API Key/模型/温度/max tokens/并发、judge 复核开关与「扫描模型」「测试模型」按钮。
- **OpenCode Go 适配**：供应商 `opencode-go`，endpoint `https://opencode.ai/inference/go/openai/v1`（OpenAI 兼容）；只选择 DeepSeek 模型，默认 `deepseek-v4.1-flash`；「扫描模型」调用 `POST /api/models` 过滤 DeepSeek 并按发布日期选出最新版本；`server/llm.js` 自动附加 OpenCode 网关要求的 `x-opencode-session` 请求头；`reasoningId: "thinking:disabled"` 可关闭推理段以降低延迟。
- **全量运行**：`npm run extract:all` / `node scripts/run-all-wikis.js`（遍历除 Scholarpedia 外的所有非空集合，默认续跑已有 QA 文件；`--overwrite` 强制重跑；`--concurrency` 单条目并发、`--entry-concurrency` 条目级并发；`--parallel` 集合级并行；`--exclude "集合A,集合B"` 排除集合；`--only` 只跑指定集合）。
- **整理已有输出**：`npm run consolidate` / `node scripts/consolidate-outputs.js`（不调用 LLM，从现有 `<条目>-qa.jsonl` 重建每集合 `qa-all.jsonl`、`manifest.json`、`overview*.md`，并生成 `/Users/xsc/d/try/wiki/SUMMARY.md` 与 `all-wikis-manifest.json`；部分完成集合标记 `partial: true` 与 `pending_files`，已完成集合直接复用完整 manifest）。

### LLM 生成流程与确定性门禁

```text
标题 + 别名/全称 + 章节路径 + 同章节上下文（前文约 1400 字符 / 后文约 500 字符）+ 目标段落
  → LLM JSON: {answerable, items:[{question, answer, evidence_quotes, knowledge_type, time_sensitivity, subject}], reason}
  → 门禁（逐 item）：
      · answerable=false → 记录到「被拒/跳过段落及原因」，不产出 QA
      · knowledge_type 合法；time_sensitivity 必须为 stable（time_bound/volatile 拒收）
      · evidence_quotes 必须是目标段落或上下文的逐字连续子串，且至少一条来自目标段落
      · 问题：来源独立、无文档/图表/章节导航、无悬空指代、无答案泄漏、自然语言风格（拒绝 awkward modal 等生硬问法）
      · 答案：完整句、显式主语开头（拒绝 It/This/它）、非同义反复、无作者-年份/DOI/URL（自动剥离）、无来源引用、
              无悬空指代、问题-答案最长连续词重叠阈值（英文 7 词；中文 18 字）
      · 稳定性：相对时间、年份个案、机构/服务中心作主语及其职能/覆盖/运营、机构成立事件、新闻/报告、课程/模块简介、教育/课程提示一律拒收
      · 课程简介：前置过滤以课程/模块介绍开头的段落；后置拒绝任何课程/模块/学习目标/主题清单式 QA
      · judge 复核（默认开启）：faithful / self_contained / answerable / timeless / non_trivial / scientific_knowledge / natural_language，并按 question_quality / answer_quality 分数把关
  → 覆盖补全：段落含多个知识 cue 但首轮抽取不足时，追加请求缺失的稳定知识点（带泄漏短语反馈重试）；答案可合并同段/上下文直接相关的稳定事实
  → 不通过可带 rejection feedback 重试 1 次；LLM 调用错误时可按 fallbackToRules 回退规则模板
  → 每段最多 3 条原子 QA；近似语义去重、稳定 ID、写入 rows + manifest + overview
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
├── overview1.md…          # 左右对照分部（普通模式，每部 ≤90 条目 / 源+QA 约 ≤450K 字符）
├── manifest.json          # schema wiki-qa/v1：选项、LLM 脱敏配置、条目/QA/被拒段落/overview
└── test-record.md         # 手工/测试记录（非自动生成）
```

- 默认不覆盖已有 `<条目>-qa.jsonl`；`--overwrite` / UI 复选框才覆盖；覆盖时 0 QA 条目会删除陈旧文件。
- `manifest.json` 总览含 `rejection_reason_counts`、`domain_counts`、`knowledge_type_counts`、`time_sensitivity_counts`；每条目含 `qa_file / qa_count / language / skip_reasons / qa_kinds / domain / page_types / aliases / generator / rejected_count / rejection_reasons / qa_labels / review_needed / rejected_paragraphs / llm`；不包含 API Key。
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
    "chunk_index": null,
    "chunk_count": null,
    "generator": "llm",
    "model_id": "deepseek-v4.1-flash",
    "knowledge_type": "regulation",
    "time_sensitivity": "stable",
    "subject": "ACCOBAMS",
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
- `source.knowledge_type` / `source.time_sensitivity` 由 LLM 输出并经门禁校验；确定性基线行为空字符串。
- `source.block_id` + `source.paragraph_index`（+ `chunk_index/chunk_count`）定位 overview 左栏源块中的段落（LLM 改写后的答案不再依赖文本匹配着色；旧行无该字段时回退文本匹配）。
- `label / source_field`：`definition`、`lead`、`section`、`term`、`introduction`。
- LLM 行额外带 `residueCheck` / `sentenceCheck` / `evidenceCheck`。
- 无 `thinking` / `thinkingPlan` / `reasoning` 字段；`track` 固定 `wiki`。

## Overview 审阅总览

- **左栏**：清理后的完整有用信息 = Definition 定义框 + 导言 + 正文章节（含未生成 QA 的段落）；References / See also / Related articles / 作者/评审框 / 图注 / 公式表 / COMET 元数据与教学目标等噪声不进入。
- **右栏**：生成的 QA 卡片（标注 `label · knowledge_type · time_sensitivity`）；每个源**段落**与对应 QA 使用同一种 8 色循环高亮 + `box-shadow`；左右同色即对应；同一段拆出的 part 共用颜色。
- **上下对齐**：每个源段落单独占一个表格行，同一行右栏从该段落生成的 QA 卡片与该段落顶部对齐（同一段多张 QA 卡片在右栏纵向排列）；无 QA 的源段落保留左栏、右栏留白，从而浏览时左右始终一一对应。
- **条目元信息**：语言、源文件、页面、revid、领域相关性（`score/3 level`）、别名/全称、生成方式、QA 数。
- **被拒段落 / 人工判定**：每个条目下方可展开 `<details>被拒 / 跳过段落及原因（N）</details>` 与 `<details>需人工判定 / 规则冲突（N）</details>`（`review_needed`），列出 reason、section/block_id/paragraph_index 与文本片段。
- **列表**：列表导语（以 `:` 结尾）与紧随的列表/条款合并为一个段落块；有序列表保留原始编号（`<li value="3">` / `start`），不再全部显示成 `1.`。
- **容量**：普通模式每部最多 90 个条目、源+QA 约 ≤450K 字符（含拒绝列表），超过自动拆部；单文件聚合模式不自动拆部（按需求保留全部）。
- **跨集合汇总总览**：`try/wiki/overview.md` 由 `scripts/export-top-overview.js` 从各集合现有 `<条目>-qa.jsonl` 中确定性均匀抽取生成，每个集合默认最多 15 个条目；`--max-per-collection "costal wiki=45"` 可为单个集合覆盖上限（也支持逗号分隔多个集合或 JSON 文件）；标题带 `<集合> · ` 前缀，源文件路径也带集合目录，便于识别来源；Scholarpedia 不参与。回归时可用 `--selection <selection.json>` 固定同一批条目。
- 多级章节、列表、粗体/斜体做轻量 HTML 渲染；`$...$` / `$$...$$` 在生成时用 vendored KaTeX 转为原生 MathML，预览时无需外部字体/JS/CSS；货币等非数学 `$` 保持原样。

## 解析与清洗规则（新 wiki 适配）

- **语言**：en / nl / fr / zh 检测（CJK 比例）；中文问题使用中文模板（`什么是…？` / `…有什么重要意义？` 等）；阈值对中文按字符缩放（`minLeadChars` 等 ×0.5）。
- **AMS 短词条**：无定义框且无实质章节时，首段作为定义（不低于 30 字符且含句末标点），不再因 `minLeadChars=200` 整段丢失；`_See_ ...` / `_compare_ ...` 交叉引用行排除；blockquote `>` 标记剥离；公式定界符统一；公式丢失段落（如 `absolute angular momentum`）跳过并记录 `math_lost`。
- **COMET MetEd**：`来源 / 模块 ID / 主题 / 类型 / 语言 / 发布时间 / 时长 / 关键词 / 原站路径 / 全文状态` 元数据行及跨空行的关键词续行跳过；`教学目标 / 更新说明 / 访问方式` 章节视为噪声跳过；以课程/模块/lesson/webcast 介绍开头的摘要段前置丢弃，其余摘要段保留但后置拦截任何课程/模块介绍式 QA。
- **Scholarpedia**：完全不参与实验（保留通用 LaTeX 归一化与领域打分能力，但所有运行、回归、聚合脚本均排除该集合）。
- **NOAA（JetStream / Resource Collections）**：推荐卡片/teaser 段、`Learning Lesson:`、`Take it to the MAX!`、Education Connection、图片说明/credit 不进入 QA。
- **中文维基**：`参考文献 / 参见 / 另見 / 外部連結 / 分类 / 目录` 等噪声章节跳过；`*[查]: …` 等模板导航行跳过；中文图注/图片说明（`在这张…`、`如图…`、`自水面下观察…` 等）不进入标题/正文；表格残留过滤。
- **列表与段落**：连续列表行保持在一个段落块内（保留单换行）；以 `:` 结尾的导语与下一列表/条款块合并；避免把 `following matters:` 与 `a)…f)` 拆成两个 QA；超长段落按句群切分（`chunk_index/chunk_count`）。
- **清洗**：表格/作者框/图注/公式表/占位块/`[math]`→`$...$`/脚注标记/URL/markdown 链接/粗体斜体/图表章节编号/作者-年份引用/DOI；修复句号后缺失空格（`skin.The`→`skin. The`）；公式定界符统一为 `$...$` / `$$...$$`；答案中的引用会被清理而非整段拒绝（剩余 source-reference 仍拒绝）。

## 规则检查

- `formatCheck`（问题）：来源独立性、无 `according to the passage/text` / `in this chapter` / `Figure 1` / `Section 3` / 中文「文中/本段/本章」等。
- `answerFormatCheck`（答案）：来源引用、作者-年份、编号引用、DOI/URL；答案先经 `sanitizeAnswer` 清理可识别引用，再判断剩余来源叙事。
- `leakageCheck`：问题与答案的最长连续词重叠（移除标题/别名/术语/章节名等允许词后）；英文阈值 7 词，中文 18 字（CJK 按字计 token）。
- 新增 LLM 门禁：`checkResidue`（preceding/following paragraph、described above、上述/上一段/以下事项等悬空指代）、`sentenceComplete`（首字母/中文/数字起始 + 句末标点）、`explicitSubject`（禁止 It/This/它 开头）、`checkStability`（相对时间/年份个案/机构作主语/新闻/课程提示）、`checkOrganizationActor`（机构职能/覆盖/运营，条目标题是机构时豁免）、`checkHistoricalEvent`（历史成立事件/年份事件）、`checkCourseMeta`（课程/模块/学习目标元信息）、`checkQuestionStyle`（生硬情态问句）、`isTautological`、`evidenceCheck`（逐字子串校验）、judge `timeless` / `scientific_knowledge` / `natural_language` / `non_trivial`。
- 领域过滤：`server/domain.js` 条目级 0–3 打分，默认 `minDomainScore=2`（3 海洋/海岸、2 气象/气候、1 边缘、0 无关）；写回 manifest 与 overview。
- 详见 `docs/qa-rules.md` 与 `docs/llm-generation.md`。

## 选项默认值

```js
{
  language: "en,zh",            // 逗号分隔白名单：en,zh（默认）| en | zh | all（多语言基线）
  questionLanguage: "auto",     // auto | en | zh（确定性基线；nl/fr 仅在 language=all 时使用）
  includeDefinitions: true,
  includeLead: true,
  includeSections: true,
  includeGlossary: true,
  minDefinitionChars: 10,
  minLeadChars: 200,            // 中文实际生效 100
  minSectionChars: 80,          // 中文实际生效 40
  minTermChars: 30,             // 中文实际生效 20
  maxAnswerChars: 3000,
  maxQaPerArticle: 40,          // 每篇上限；保留主定义+均匀采样；0 关闭
  maxParagraphChars: 1000,      // 超长段落按句群切分
  minDomainScore: 2,            // 0=不过滤；2=气象/气候及以上；3=海洋/海岸
  deadline: ""                  // 可选 YYYY-MM-DD；修订早于此日期视为过时来源
}
```

LLM 顶层设置：`llm.enabled / concurrency / verify / fallbackToRules / maxItemsPerParagraph`、`models.primary / models.judge`。当前生产配置使用 OpenCode Go API 的 `deepseek-v4.1-flash`，primary 与 judge 同模型（verify 默认 true）；旧 `deepseek-chat` 仅作兼容值。judge 所有布尔字段缺失或非 true、质量分缺失或 <4 均按拒收处理，并逐条写入 `judgeCheck`。

## 跨集合回归（`try/wiki/overview.md`）

`scripts/regress-collections.js` 默认按集合抽样 5 条验证过的知识点（可用 `--select "集合=文件1|文件2"` 覆盖）；Scholarpedia 完全不参与实验、不进入聚合 overview：

| 集合 | 抽样条目 |
|---|---|
| costal wiki | A review of biodiversity-ecosystem function research；ACCOBAMS；Active coastal zone；Accretion；Boundary conditions |
| AMS Glossary of Meteorology | mixing-potential；absolute-angular-momentum；cloud-seeding；accretion；unsaturated-hydraulic-conductivity |
| COMET MetEd | 00111 - Gap Winds；00772 - Coastal Climate Change；00223 - Introduction to Ocean Tides；00287 - Introduction to Ocean Currents；00758 - Arctic Meteorology and Oceanography |
| NOAA JetStream | Lightning；The Hydrologic Cycle；Ocean Circulations；Sea Water；Layers of the Ocean |
| NOAA Resource Collections | Ocean currents；Carbon cycle；Ocean acidification；El Niño and La Niña；Tsunamis |
| 中文维基百科 | 自由表面；副熱帶高氣壓帶；埃克曼层；鹽度；科里奥利力 |
| Encyclopedia of Atmospheric Sciences / Encyclopedia of Ocean Sciences | 空集合，自动跳过 |

每个集合输出到 `/Users/xsc/d/try/wiki/<集合>/qa`（含各自的 manifest、qa-all、overview）；本轮全部结果汇总为单文件 `/Users/xsc/d/try/wiki/overview.md`，以及 `/Users/xsc/d/try/wiki/regression-manifest.json`。首轮 10 条确定性基线已合并进 `/Users/xsc/d/try/wiki/costal wiki/qa/`（与后续抽样/全量结果重叠的条目，以后续实验结果直接覆盖）。

**历史回归结果（Round 3；当时含 Scholarpedia，现该集合完全不参与实验与聚合）：**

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

`npm test`：**179 passed, 0 failed, 0 skipped**（离线，不联网；含合成新 wiki 结构适配、列表合并、中文、导航框/图注清洗、稳定性/机构/历史/课程/自然度门禁、覆盖补全 pass、显式主语/领域打分/长段切分/近似去重、别名全称、overview 单文件与 90/450K 容量、LLM mock 多原子 items + judge 拒收 + time_sensitivity/judge 缺失 fail-closed、新 QA 边界过滤器、缩写展开、页面类型、主定义简繁/单复数匹配、中文简繁转换、真实 Coastal Wiki 前 10 条确定性基线；AE-941 等非 en/zh 条目按新白名单过滤）。

## 项目结构

```text
wiki-qa/
├── package.json
├── prompts.md          # LLM 提示词唯一来源（generate / coverage / judge）
├── server/
│   ├── index.js        # 端口 3223 API / 静态服务 / llm-test
│   ├── wiki.js         # 解析、清洗、prepareArticle/segments、确定性基线、ID/来源
│   ├── questions.js    # 主题分类 + 自含问题模板（en/nl/fr/zh）
│   ├── paragraphs.js   # 段落切分 / 列表合并 / 过渡段过滤
│   ├── format.js       # 格式、引用清理、泄漏、悬空指代、完整句、显式主语、稳定性检查
│   ├── domain.js       # 条目级领域相关性 0–3 打分
│   ├── page-types.js   # 页面类型硬/软过滤（quiz/数据资源/行政区域/政策治理/目录）
│   ├── qa-filters.js   # 数据访问/站点实测/公式/文献/插图/政策/产品/复合问句/通用方法域
│   ├── acronyms.js     # 首现缩写全称展开与复核（WMO/GTS/GDAC 等）
│   ├── llm.js          # OpenAI 兼容客户端（fetch，零依赖）
│   ├── prompts.js      # prompts.md 加载与 JSON 容错提取
│   ├── llm-qa.js       # LLM 生成（多原子 items）+ 门禁 + 反馈重试 + judge
│   ├── pipeline.js     # 输入定位、manifest/qa-all/overview、文件选择、异步任务
│   ├── overview.js     # 左右对照 overview、标签/领域/拒绝段落/review_needed、单文件聚合
│   ├── math.js         # KaTeX → MathML（overview 数学预览；非数学 $ 不误判）
│   └── state.js        # 设置/模型配置/LLM 解析与脱敏
├── scripts/
│   ├── run-wiki-qa.js      # CLI（--llm/--no-llm/--files/--verify/--min-domain/--max-paragraph/--deadline）
│   ├── regress-collections.js # 跨集合 5 条回归（排除 Scholarpedia）+ 拒绝原因分布 + 单文件 overview
│   ├── sample-gold-set.js  # 约 100 条金标抽样 + 人工标注字段 + --score 统计
│   ├── export-overview.js  # 只重建 overview*.md
│   ├── export-top-overview.js # 从各 wiki 聚合总览（每集合默认 ≤15 条；--selection 固定回归条目；--max-per-collection 覆盖集合上限）
│   ├── dedup-qa.js         # 跨条目完全重复去重 + 全局唯一 ID 重算
│   ├── postprocess-qa.js   # 历史/日期事件清理、非 en/zh 清理、中文简繁转换、缩写展开、qa-all/manifest/overview 重建
│   ├── backfill-review-needed.js # 主定义缺失/后置 review_needed 回填
│   ├── qa-audit.js         # 独立语料审计（重复/ID/主定义/judge/语言/简繁/布局 + JSON/Markdown）
│   ├── regress-first10.js  # 对现有前 10 条输出做规则验收
│   └── selftest.js         # 离线自测
├── vendor/katex/       # vendored KaTeX 0.16.11（MIT；仅用于生成 MathML）
├── web/                # Web UI（LLM 设置、测试模型、预览被拒段落）
└── docs/               # llm-generation / qa-rules / regression-collections / gold-set / …
```

## 已知限制

- LLM 可能对少数段落生成不可通过门禁的候选（被拒并记录原因，不进入 QA）；可启用 `--verify` 或人工查看 `overview.md` 的被拒列表。
- 证据校验是逐字子串匹配，LLM 改写证据会被拒（这是有意防幻觉）；OCR/换行差异可能导致偶发拒绝。
- 列表合并基于标点/列表标记启发式；极长列表或特殊排版可能合并过度或不足。
- 已过滤 COMET 教学目标/更新说明/访问方式；如需从教学目标生成 QA，可调整 `NOISE_HEADING_ZH_RE` 并补充提示词。
- 确定性基线的问题仍以模板/标题为主，跨域泛化有限；LLM 是主生成方式，基线用于离线与对比。
- 语言识别为加权启发式（标题 CJK/假名、停用词、中文繁简）；默认只处理 en/zh，未知/其他语言按 `language_filtered` 跳过；历史多语言基线需显式 `language: "all"`。
- 本轮只对「总览 90 条 + costal 197 条」做 LLM 回归；其余旧 AMS/COMET/NOAA/中文条目（约 8126 条 QA）未重跑，仍带旧分类残余且无逐条 `judgeCheck`。全库 0 命中需要全量重跑或确定性内容过滤（后者仍无法补主定义/元数据）。
- 总览独立审计仍有 41 条诊断信号（中文并列/多成分问句、admin 正则对 population/fishing 的误报、长期记录/条约年份、污染生物监测、飓风损失归一化、Ballast water 等环境管理边界）；硬门禁类别为 0。LEAC 与 NATURA 2000/Birds-Habitats Directive 已硬拒绝；若 Ballast water/飓风损失归一化/条约也要剔除，需再加规则并重跑。
- 主版本纳入全部 121 个 eligible costal 条目以达成 costal 3×，代价是总览主定义严格首条 97/178（54.5%）、40 条 review；如更重视主定义覆盖，可切换到 45 条精选版 `overview-costal45.md`（102 条/1207 QA，costal 45/630）。
- 历史 case 默认不进导出并已全局清理 165 条；未建独立 case/history 归档流。被拒生成期记录仍在 `case_history` / `rejected_paragraphs`。
- 主定义 100% 未达成：18 条有 review、约 21 条课程/纯章节条目无 lead/definition target；是过滤还是接受 review 需决策。
- 100 条人工金标尚未标注；独立审计/judge 不能替代人工 faithful≥95% 结论。非 en/zh 源文件未物理删除（共享 `/Users/xsc/d/wiki`），只在 QA 提取/导出层过滤。

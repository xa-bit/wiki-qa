# LLM QA 生成层说明

## 配置

- 提示词：`prompts.md`（唯一来源，运行时读取；`wiki_qa_generate` / `wiki_qa_coverage` / `wiki_qa_judge` 三节）。
- 模型：`server/state.json` 的 `settings.llm` 与 `settings.models.primary/judge`（OpenAI 兼容接口；API Key 仅本地，已 gitignore，不写 manifest/日志）。
- 参考配置：生成 `deepseek-flash`（`temperature 0.3`、`maxTokens 8192`），judge 默认 `deepseek-chat`（`temperature 0.1`、`maxTokens 4096`，与生成模型不同）。
- judge 复核默认开启：`settings.llm.verify = true`；CLI 可用 `--no-verify` 关闭、`--verify` 强制开启。
- 每段最多原子 QA 数：`settings.llm.maxItemsPerParagraph = 3`（1–5）。
- CLI：默认读取本地 state 配置；`--no-llm` 强制确定性模板基线；`--concurrency N` 调整单条目内并发生成；`--entry-concurrency N` 调整条目级并发；`--min-domain N` 调整条目领域阈值；`--max-paragraph N` 调整长段切分阈值；`--deadline YYYY-MM-DD` 过滤过时来源。
- Web UI：可配置开关/供应商/endpoint/API Key/模型/温度/max tokens/并发/复核，并提供「扫描模型」「测试模型」。

### OpenCode Go 适配

- 供应商 `opencode-go`（Web UI「OpenCode Go（DeepSeek）」）：
  - endpoint：`https://opencode.ai/inference/go/openai/v1`（OpenAI 兼容 `/chat/completions` 与 `/models`）；
  - **模型只选择 DeepSeek**：`state.sanitizeSettings` 强制 `opencode-go` 的模型 ID 必须含 `deepseek`，非 DeepSeek 或为空时回退默认 `deepseek-v4.1-flash`，并强制使用 OpenCode endpoint；
  - 「扫描模型」按钮调用 `POST /api/models`，拉取 `/models` 后过滤出 DeepSeek 模型，`llm.selectLatestDeepSeekModel` 按 `last_updated/release_date`（其次版本号）选出最新 DeepSeek 版本并填入模型 ID；当前扫描结果为 `deepseek-v4.1-flash`（DeepSeek V4.1 Flash 1214，release `2026-12-14`）；
  - `server/llm.js` 对 `opencode.ai` endpoint 自动附加 `x-opencode-session` 请求头（OpenCode Go 网关要求，缺失会返回 `MissingSessionID`）；
  - `POST /api/llm-test` 返回测试结果、过滤后的 DeepSeek 模型列表与最新 DeepSeek 版本；
  - 本地 `server/state.json` 中已配置 `models.primary` 与 `models.judge` 为 `provider: "opencode-go"`、`modelId: "deepseek-v4.1-flash"`、API Key（不写入仓库/日志/manifest）。`reasoningId: "thinking:disabled"` 可关闭推理段以降低延迟（OpenCode Go 对 DeepSeek V4.1 Flash 支持 `thinking: {type: "disabled"}`）；不设置时默认带推理。
- 全量运行脚本：`node scripts/run-all-wikis.js`（默认读取本地 state，遍历除 Scholarpedia 外的所有非空 wiki 集合；默认续跑，已有 QA 文件不重复调用 LLM；`--overwrite` 强制重跑）。

## 输入与输出

每个候选段落（`prepareArticle` 生成的 segment）包含：

- 页面标题 `title`、别名/全称 `aliases`（如 ACCOBAMS 协定全称）、章节路径 `section`、语言 `language`；
- 目标段落 `target`（清洗后，列表导语与条款块已合并；超长段落按 `maxParagraphChars=1000` 句群切分，带 `chunk_index/chunk_count`）；
- 同章节上下文 `context`：前文约 1400 字符 + 后文约 500 字符（仅用于消解指代/术语，不扩展答案事实）。

模型返回 JSON（每段 1–3 个原子 QA；主命题优先）：

```json
{
  "answerable": true,
  "items": [
    {
      "question": "...",
      "answer": "...",
      "evidence_quotes": ["..."],
      "knowledge_type": "definition",
      "time_sensitivity": "stable",
      "subject": "..."
    }
  ],
  "reason": ""
}
```

- `knowledge_type`：`definition | mechanism | relation | quantitative | regulation | classification | history | other`。
- `time_sensitivity`：`stable | time_bound | volatile`；**只有 `stable` 会被导出**，`time_bound/volatile` 一律拒收并记录 `time_sensitivity`。
- 拒绝原因归一化类别（回归统计中即使为 0 也会列出）：`llm_not_answerable`、`time_sensitivity`、`stability_relative_time`、`stability_specific_year`、`stability_organization_actor`、`stability_news_or_report`、`stability_education_or_lesson`、`judge_timeless`、`judge_trivial`、`judge_unfaithful`、`judge_self_contained`、`judge_answerable`、`judge_other`、`math_lost`、`skip_domain_filtered` 等。
- `subject`：答案的明确主语；答案必须以明确主体开头，禁止 `It/They/This/...`、中文 `它/它们/其` 开头。
- 兼容旧的单 QA 输出结构（`{answerable, question, answer, evidence_quotes}`）；若模型只返回单个 QA 也按 1 项处理。

`answerable: false` 的段落（导航、元数据、纯教学目标、图注、推荐卡片、新闻/年度报告、时间绑定事件、机构/服务中心作主语及其职能/覆盖/运营、机构成立事件、相对时间表述、成员名单、学习目标、课程/模块介绍、修辞句、同义反复、无法自含等）记录到 `rejected_paragraphs`，不产出 QA。

## Knowledge stability（最高优先级）

只允许稳定知识：定义、机制、因果关系、分类、定性关系、物理常数、长期定量事实，以及当协定/法规本身是条目主题时的条款内容。

禁止导出：

- 机构/项目/产品/服务中心作为行为主体及其职能、服务、覆盖范围、运营（"NOAA collects..."、"What are the main functions of the U.S. tsunami warning centers?"、"Which regions does NTWC provide messages for?"），除非机构/条约/法规本身是条目主题（如 ACCOBAMS 条款）；
- 新闻、新闻稿、推荐阅读卡片、年度报告预览、"最新研究/新研究显示"；
- 绑定具体年份的一次性事件（如"2013 年夏季热浪"）以及导致机构/中心成立的历史事件（如"What event led to the establishment of the Pacific Tsunami Warning Center?"）——应改问背后的稳定机制/事实；
- 相对时间/现状表述（"over the last 30 years"、"currently"、"since 1995"、"as of 2020"、"近年来"、"目前"）；
- 成员国名单、统计快照、学习目标、课程/模块/lesson/webcast 介绍、主题清单、教育连接段、修辞句；
- 同义反复/零信息复述。

无法判定的规则冲突（如机构是否确为条目主题、成员名单例外）不自行猜测，写入 manifest 的 `review_needed` 列表供人工判定。

## 确定性门禁（全部通过才写入）

1. JSON 可解析、`answerable === true`；`items` 非空；每项 question/answer 非空、长度范围、问题以 `?`/`？` 结尾。
2. 标签：`knowledge_type` 落在允许集合（未知归 `other`）；`time_sensitivity` 必须合法且为 `stable`。
3. `evidence_quotes`：1–5 条（提示词建议 1–3），每条 6–500 字符，是目标段落或上下文的逐字连续子串（空白归一化），至少一条来自目标段落。
4. 问题：`formatQuestion`（无来源/文档导航）、`checkResidue`（无悬空指代）。
5. 答案：清洗阶段先把 MediaWiki `[math]`（含 `[\[math\]...]` 转义形式）还原为 `$...$`，再统一 `\(...\)→$...$` / `\[...\]→$$...$$`；公式内的 Markdown 转义（`\_`、`\^`、`\<` 等）会还原为合法 LaTeX；`sanitizeAnswer` 清理作者-年份/编号/DOI/URL；`formatAnswer`、`checkResidue`、`sentenceComplete`（完整句）、`explicitSubject`（显式主语开头）、`isTautological`（非同义反复）。
6. `checkStability`：文本不得命中相对时间、年份个案、机构行为、新闻/报告、教育/课程提示；`checkOrganizationActor`（机构职能/覆盖/运营，条目标题/别名是机构时豁免）、`checkHistoricalEvent`（历史/成立事件）、`checkCourseMeta`（课程/模块/学习目标元信息）、`checkQuestionStyle`（生硬情态问句）均须通过；命中即拒收（`stability_*` / `llm_course_meta` / `llm_question_style`）。
7. 可选 judge（默认开启）：`faithful / self_contained / answerable / timeless / non_trivial / scientific_knowledge / natural_language` 均不得为 false；`question_quality` / `answer_quality` 低于 4 拒收；拒收原因细分为 `judge_timeless`、`judge_trivial`、`judge_unfaithful`、`judge_self_contained`、`judge_answerable`、`judge_not_scientific`、`judge_unnatural`、`judge_question_quality`、`judge_answer_quality` 等。
8. `leakage`：去除标题/别名/术语/章节等允许词后的最长连续词重叠；英文 <7 词，中文 <18 字。对 `how does X change/vary as Y` 或比较类问句，若答案含问题中未出现的新增定量/比较信息（如 `stronger`、`6.27 ft`），则允许条件从句复述，不视为答案泄漏。
9. 段落内最多 `maxItemsPerParagraph`（默认 3）项；同响应中单条 item 失败不会丢弃后续有效 item，继续评估其余 item；仅当整段没有任何可接受项且失败可重试时，才带 `Correction required` 反馈（泄漏时附最长重叠短语）重试一次；judge 拒绝不重试；LLM 调用错误时可按 `fallbackToRules` 回退确定性模板（只对调用/解析错误回退，不对 `answerable:false` 回退）。
10. 覆盖补全 pass：首轮已接受项少于 `maxItemsPerParagraph` 且段落的知识 cue 句数大于已接受项数时，追加请求剩余稳定知识；最多 2 次尝试，带 gate 反馈；结果计入 `coveragePasses` / `coverageAdded` / `coverageErrors`。

## 提取与去重

- 每段最多 3 个原子 QA：优先主定义/机制，列表项不丢失；文章的定义/导言段首项必须是文章主定义（不能被半日潮、涨潮、落潮等子类型/相关术语替代），其余稳定事实可另成 QA 或并入最相关答案；
- 长段落按句群切分（`maxParagraphChars`，默认 1000），切分后的每块保留 `paragraph_index` 与 `chunk_index/chunk_count`；
- 标题、别名/全称（`aliases`）作为事实来源，`What is X?` 类问题可带全称（如 ACCOBAMS 全称）；对缩写标题条目，`finalizeArticle` 会确定性确保 `What is <缩写>?` 的答案以 `<缩写> (<全称>) is ...` 形式包含全称（提示词同时要求模型直接输出全称）；提取别名时过滤从正文括号误抓的小写描述片段（如 `and the resulting thunder`）。
- 条目级领域相关性打分 `server/domain.js`：`3` 海洋/海岸/海气、`2` 气象/气候/水文、`1` 边缘物理、`0` 无关；默认 `minDomainScore = 2` 才处理（`0` 关闭过滤），结果写入 manifest；
- 字符串近似语义去重：同问近答（question Jaccard ≥ 0.8 且 answer ≥ 0.6）或答案高度近似（≥ 0.88 且长度差 ≤ 40）判重；保留首次出现；
- 证据引用的答案必须与源文逐字一致（可含清洗后的标点/引用差异），拒绝改写证据。

## 元数据与可追溯

每条 QA 行增加：

- `evidence_quotes`、`source.block_id`、`source.paragraph_index`、`source.chunk_index`、`source.chunk_count`
- `source.generator`（`llm` / `rules` / `rules-fallback`）、`source.model_id`
- `source.knowledge_type`、`source.time_sensitivity`、`source.subject`
- `residueCheck`、`sentenceCheck`、`evidenceCheck`（LLM 行）；`subjectCheck` / `stabilityCheck` 记录在生成阶段门禁对象中

manifest 记录：

- 脱敏后的 LLM 配置（不含 API Key）与逐条 `llm` 统计（calls、tokens、paragraphsAnswerable、answerable、notAnswerable、rejected、gateRejected、stabilityRejected、timeSensitivityRejected、judgeRejected、parseErrors、errors、fallback、coveragePasses、coverageAdded、coverageErrors、model_id、judge_model_id、max_items_per_paragraph）；
- `domain`、`aliases`、`skip_reasons`、`rejection_reasons`、`qa_labels`、`review_needed`；
- 汇总 `rejection_reason_counts`、`domain_counts`、`knowledge_type_counts`、`time_sensitivity_counts`。

## 清洗层（站点适配，`server/wiki.js`）

- NOAA/JetStream/Resource Collections：丢弃推荐卡片标题与 teaser 段、`Learning Lesson:`、`Take it to the MAX!`、课程/教育连接段、图片说明与 credit；
- COMET MetEd：元数据、`教学目标 / 更新说明 / 访问方式` 跳过；以课程/模块/lesson/webcast 介绍开头的摘要段前置丢弃；其余摘要段保留，但后置拦截课程/模块/学习目标/主题清单式 QA；
- 中文维基：中文图注/图片说明不进入标题或正文；`参考文献/参见/分类` 等噪声章节跳过；
- 修复句号后缺失空格（`skin.The` → `skin. The`、`skeletons.Atmospheric` → `skeletons. Atmospheric`）；
- 公式定界符统一为 `$...$` / `$$...$$`；
- 公式丢失检测：段落结尾为悬空公式引导/残留公式碎片（如 AMS `absolute angular momentum` 的 "approximated by"）→ 整段跳过并记录 `reason="math_lost"`；
- 独立标题行/图注/公式碎片/短修辞问句过滤；真实句子（如监管条款 `Included in ...`）保留。

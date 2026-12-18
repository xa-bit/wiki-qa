# wiki-qa 问答规则（对齐 chunk-q-factual / q-a-factual）

wiki-qa 当前提供两种生成方式，二者都执行同一套确定性门禁：
- **LLM 生成层（默认，配置模型后）**：按 `prompts.md` 生成每段最多 3 条原子自含 QA + `evidence_quotes` + 标签，再经格式/引用/泄漏/悬空指代/完整句/显式主语/稳定性/机构与历史/课程元信息/自然度/证据逐字校验；新增数据访问/站点实测/公式编号/文献署名/插图依赖/政策行政/产品资源/复合问句/通用方法域/简繁一致/缩写展开等门禁（`qa-filters.js` / `acronyms.js`）；支持带反馈重试、覆盖补全 pass 和默认开启的 judge 复核（全部字段 fail-closed）。
- **确定性模板基线（`--no-llm` 或未配置模型）**：Definition 框/导言/章节/术语表按段落套用 en/nl/fr/zh 模板；保持可重复、可离线运行。

规则来源：

- `../chunks-q-factual/server/prompts.js`
  - `INDIVIDUAL_BASIC_GENERATION_PROMPT_EN`
  - `INDIVIDUAL_GENERATION_PROMPT_EN`
  - `FORMAT_CHECK_PROMPT`（问题独立性 auditor）
- `../q-a-factual/server/selfcheck-prompt.md`
  - source reference / document structure / literature citation / answer format
- `../q-a-factual/prompts.md`：source independence、information leakage、citation control

## 0. 知识稳定性（最高优先级）

只导出稳定知识：定义、机制、因果/定性关系、分类、物理常数、长期定量事实，以及当协定/法规本身是条目主题时的条款内容。禁止导出：

- 机构/项目/产品/服务中心作为行为主体及其职能、服务、覆盖范围、运营、历史成立事件（"NOAA collects…"、"What are the main functions of the U.S. tsunami warning centers?"、"What event led to the establishment of the Pacific Tsunami Warning Center?"），除非机构/条约/法规本身是条目主题（如 ACCOBAMS 条款）；
- 新闻、新闻稿、推荐阅读卡片、年度报告预览、"latest research/new study"；
- 绑定具体年份的一次性事件（如"2013 年夏季热浪"）——改问其背后的稳定机制/事实；
- 相对时间/现状表述（"over the last 30 years"、"currently"、"since 1995"、"as of 2020"、"近年来"、"目前"）；
- 成员国名单、统计快照、学习目标、课程/模块/lesson/webcast 介绍、主题清单、Education Connection、修辞句；
- 同义反复/零信息复述。

实现：
- `format.checkStability(text)` 命中相对时间、年份个案、机构行为、新闻/报告、教育/课程提示即拒收；
- `format.checkOrganizationActor`（机构职能/覆盖/运营；条目标题或别名是机构时豁免）、`checkHistoricalEvent`（历史/成立事件）、`checkCourseMeta`（课程/模块/学习目标元信息）、`checkQuestionStyle`（生硬情态问句）单独命中拒收；
- `wiki.isCourseDescriptionParagraph` 在清洗阶段丢弃以课程/模块/lesson/webcast 介绍开头的段落；LLM 层再拒绝课程/模块元信息式 QA；
- 年份后接单位（如 `2000 m depth`）不误报；
- LLM 输出 `time_sensitivity = time_bound | volatile` 一律拒收；默认只导出 `stable`；
- 无法判定的规则冲突（如机构是否确为条目主题）写入 manifest `review_needed`，不自行猜测。

## 1. 问题必须自含（source independence）

每个问题必须能脱离 wiki 原文独立理解：

- 不出现 `according to the passage/text/article/source`；
- 不出现 `in this chapter/section/paragraph`、`as described above`；
- 不出现 `the passage states/shows/discusses`、`what information is provided`；
- 不出现 `Figure 1 / Table 2 / Section 3 / Chapter 4` 等文档结构导航；
- 不出现荷兰语/法语的等价来源指向（`in de tekst`、`dit artikel`、`dans le texte`、`cet article` 等）；
- 不使用“文章说了什么”式的问题；问题直接询问科学对象、过程、机制、影响或监管要求。

原有 `What does the article "<title>" say about "<section>"?` 已删除。

## 2. 禁止原文/答案信息泄漏（question leakage）

问题只能测试知识，不能把答案直接放进题干：

- 不复制答案中的长片段；`leakage` 会删除题目、标题、别名、术语、章节名等允许词后，检查问题与答案的最长连续词重叠；英文阈值 7 个连续词；中文因按字符计 token，阈值放宽为 18 个连续字。
- 对 `how does X change/vary as Y` / 比较类问句，如果答案提供问题中未出现的新增定量或比较信息（如 `stronger`、`6.27 ft`），允许重复条件从句，不视为答案泄漏；但答案仍不得只复述题干。
- 不泄露定义全文、核心机制、因果链、分类结果或结论。
- 不泄露具体数值、实验结论或“文中给出的条件”。
- 保留标准科学术语、已命名概念和必要限定条件；术语本身不算 answer leakage。
- 模板问题只用主题类别（production/use、environmental fate、toxicity、regulation、provisions 等），不把段落中的结论句拼进问题。

## 3. 答案的 source / citation 泄漏控制

答案来自清理后的源段落，但会清除可识别的来源叙事：

- Figure/Table/Equation/Section/Chapter 编号引用；
- `Further details ... web site`、网站/URL 元信息；
- 作者-年份引用、`et al.`、编号引用、DOI/URL；
- 作者框、reviewer 框、参考文献节；
- 页面导航/参见链接。

答案先经 `sanitizeAnswer` 清理可识别的作者-年份引用、et al.、编号引用、DOI/URL 和 markdown 链接，再检查剩余 source reference / citation，避免整段因单条引用被丢弃。仍残留来源叙事/悬空指代的段落会被拒绝并计入 `rejected_paragraphs` / `format_or_leakage_rejected`。

LLM 生成层额外检查：

- 答案必须是完整句（首字母/中文/数字起始，句末标点），拒绝 `high volumes of … are used`、`Included in …` 这类片段；
- 答案/问题不得含悬空指代：`the preceding/previous paragraph`、`the following matters`、`described/prescribed above`、`上述/上一段/以下事项` 等；
- **显式主语**：答案必须以明确主体开头，禁止 `It/They/This/...`、`它/它们/他/她/其` 开头（`format.explicitSubject`）；
- 同义反复检测：问题与答案词几乎完全重合且无新信息则拒收（`isTautological`）；
- `evidence_quotes` 必须是目标段落或同章节上下文的逐字连续子串，且至少一条来自目标段落；
- `source.paragraph_index` 与 `chunk_index/chunk_count` 记录 QA 在源块内的段落/分片位置，供 overview 无需文本匹配即可着色。

## 4. 提取粒度：每段最多 3 个原子 QA

- 导言和章节正文先按空行切段；每个有主旨的段落最多生成 3 个彼此独立的原子 QA（定义、机制、关系、分类、定量、监管等），优先主命题。
- 长段落超过 `maxParagraphChars`（默认 1000）时按句群切分为多块，保留章节路径与上下文，并记录 `chunk_index/chunk_count`；块间近似重复由语义去重处理。
- 连续列表行保持一个段落块（保留单换行）；以 `:` 结尾的导语与下一列表/条款块自动合并（如 `the following matters:` 与 `a)…f)`）；有序列表编号在 overview 中保留（`<li value="N">`）。
- 短词条（如 AMS Glossary）无定义框且无实质章节时，首段作为定义保留；中文阈值按字符缩放（×0.5）。
- 长 section 不再合并成一个 QA；例如 review 页面由 5 个 section 级 QA 变为长段切分后的段落级 QA。
- 明显短小、仅起介绍/过渡作用、没有谓词的段落（`This article introduces ...`、`Further details ...`、列表标签等）跳过。
- 短但承载事实的段落保留（如 59 字符的 `Included in the OSPAR list ...`）；这是“短但无主要内容”与“短但有监管事实”的区别。
- 标题、别名/全称作为事实来源（如 ACCOBAMS 全称）；`What is X?` 类定义 QA 在生成时带全称，缩写标题条目由 `applyDefinitionAlias` 确定性保证答案以 `<缩写> (<全称>) is ...` 开头；别名抽取过滤正文括号中的小写描述片段。
- 只有单个段落超过 `maxAnswerChars` 时才按句子/块拆 part，并附 `(part i/n)`；正常段落不拆。
- 去重：同问题保留最长答案；同答案保留首条；近重复（qSim≥0.8 且 aSim≥0.6，或 aSim≥0.88 且长度差≤40）跳过。

## 5. 条目级领域过滤与清洗

- 条目领域相关性打分（`server/domain.js`）：`3` 海洋/海岸/海气、`2` 气象/气候/水文、`1` 边缘物理、`0` 无关；默认 `minDomainScore=2` 才处理，可设 `0` 关闭；分数写入 manifest 与 overview。Scholarpedia 等非线性物理/数值分析条目因此默认被过滤；同时任务列表已显式排除 Scholarpedia。
- 清洗（`server/wiki.js`）：
  - NOAA 推荐卡片/teaser、`Learning Lesson:`、`Take it to the MAX!`、Education Connection 等段落跳过；
  - COMET 元数据/`教学目标/更新说明/访问方式` 跳过；
  - 中文图注/图片说明不进入标题或正文；独立标题行、公式碎片、短修辞问句跳过；
  - 修复句号后缺失空格（`skin.The`→`skin. The`、`skeletons.Atmospheric`→`skeletons. Atmospheric`）；
  - 公式定界符统一为 `$...$` / `$$...$$`；
  - 公式丢失（段落以悬空公式引导/残留公式结尾，如 AMS `absolute angular momentum`）整段跳过并记录 `math_lost`；
  - 真实句子（即使无句末标点，如监管条款 `Included in ...`）不误删。

## 6. 确定性检查字段

每条 QA 行附带：

```json
{
  "formatCheck": { "ok": true, "hits": [] },
  "answerFormatCheck": { "ok": true, "hits": [] },
  "leakageCheck": { "ok": true, "longest": 1 }
}
```

- `formatCheck`：问题独立性/来源引用/文档结构检查。
- `answerFormatCheck`：答案的来源引用、作者-年份、编号引用、DOI/URL 检查。
- `leakageCheck`：问题与答案的连续原文重叠检查（7 词阈值）。
- LLM 行额外有 `residueCheck` / `sentenceCheck` / `evidenceCheck`；生成门禁含 `subjectCheck` / `stabilityCheck`。
- 未通过的 QA 不进入输出；`manifest.json` 的 `qa_kinds`/`skip_reasons`/`rejection_reasons`/`qa_labels` 保留统计；拒绝原因在回归中归一化为 `llm_not_answerable`、`time_sensitivity`/`time_sensitivity_missing`、`stability_*`、`case_history`、`data_access`、`site_observation`、`formula_reference`、`literature_credit`、`figure_dependency`、`policy_admin`、`product_or_resource`、`compound_question`、`off_domain`、`chinese_script`、`judge_missing_field`/`judge_missing_quality`、`judge_timeless`、`judge_trivial`、`judge_unfaithful`、`math_lost`、`skip_domain_filtered` 等类别。

## 7. 与 LLM prompts 的关系

- `prompts.md` 的 `wiki_qa_generate` 参考了 `chunks-q-factual` 的自含/防来源导航/防答案泄漏/基本定义问规则，以及 `q-a-factual` 的 source/citation leakage 控制；同时要求解决指代（preceding paragraph / following matters / their sovereignty）、遵守知识稳定性规则、每段输出 1–3 个原子 QA 与逐字 `evidence_quotes`、并标注 `knowledge_type / time_sensitivity / subject`；要求最大化利用段落中的稳定事实、定义问尽量直接问命名术语、避免生硬情态问句；不再把剩余事实并入答案，剩余事实由 coverage pass 或另成 QA 处理。
- `wiki_qa_coverage` 是覆盖补全 pass：首轮抽取不足且段落含多个知识 cue 时，追加请求剩余独立知识点，带 gate 反馈最多尝试 2 次。
- `wiki_qa_judge` 默认启用（`llm.verify=true`，当前与生成同模型 `deepseek-v4.1-flash`）；检查 `faithful / self_contained / answerable / timeless / non_trivial / scientific_knowledge / natural_language`、答案完整性与问题质量；七个布尔字段必须为 true（缺失/非布尔按 `judge_missing_field` 拒收），`question_quality` / `answer_quality` 必须存在且 ≥4（缺失按 `judge_missing_quality` 拒收）；逐条写入 `judgeCheck`。
- 生成与检查都不产生 `thinking` / `thinkingPlan` / `reasoning` 字段（LLM 若返回 `reasoning_content` 会被忽略，不作为 JSON 答案）。
- 规则式检查无法覆盖所有语义问题；`npm test`、`scripts/regress-first10.js`、`scripts/regress-collections.js`、`scripts/sample-gold-set.js` 与 `overview.md` 的被拒段落列表用于可重复回归与人工审阅。

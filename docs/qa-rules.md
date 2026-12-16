# wiki-qa 问答规则（对齐 chunk-q-factual / q-a-factual）

本项目不调用 LLM，但生成 QA 时仍执行 chunk-q-factual 的“问题生成 / 问题独立性格式检查”规则，以及 q-a-factual 的 source-leakage / citation-leakage 规则中可确定化执行的部分。规则来源：

- `../chunks-q-factual/server/prompts.js`
  - `INDIVIDUAL_BASIC_GENERATION_PROMPT_EN`
  - `INDIVIDUAL_GENERATION_PROMPT_EN`
  - `FORMAT_CHECK_PROMPT`（问题独立性 auditor）
- `../q-a-factual/server/selfcheck-prompt.md`
  - source reference / document structure / literature citation / answer format
- `../q-a-factual/prompts.md`：source independence、information leakage、citation control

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

- 不复制答案中的长片段；`leakage` 会删除题目、标题、章节名等允许词后，检查问题与答案的最长连续词重叠；阈值 7 个连续词。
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

格式检查会检查答案中残留的 source reference / citation；第一版样例（51 QA）全部通过。全量语料中个别直接引用文献的段落会被拒绝并计入 `format_or_leakage_rejected`，而不是输出带文献归属的答案。

## 4. 一段话一个 QA

- 导言和章节正文先按空行切段；每个有主旨的段落生成一个 QA。
- 长 section 不再合并成一个 QA；例如 review 页面由 5 个 section 级 QA 变为 12 个段落级 QA。
- 明显短小、仅起介绍/过渡作用、没有谓词的段落（`This article introduces ...`、`Further details ...`、列表标签等）跳过。
- 短但承载事实的段落保留（如 59 字符的 `Included in the OSPAR list ...`）；这是“短但无主要内容”与“短但有监管事实”的区别。
- 只有单个段落超过 `maxAnswerChars` 时才按句子/块拆 part，并附 `(part i/n)`；正常段落不拆。

## 5. 确定性检查字段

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
- 未通过的 QA 不进入输出；`manifest.json` 的 `qa_kinds`/`skip_reasons` 中保留统计。

## 6. 与 LLM prompts 的关系

- 生成规则采用相同的语义约束，但实现是**确定性模板 + 分类器 + 规则检查**，不是 LLM。
- 因此不产生 `thinking` / `thinkingPlan` / `reasoning`，也不需 API Key。
- 规则式检查无法覆盖所有语义改写；`scripts/selftest.js` 与 `scripts/regress-first10.js` 是对当前规则的可重复回归，人工审阅仍可使用 `overview*.md`。

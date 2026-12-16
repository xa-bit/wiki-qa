# wiki-qa 问答规则（对齐 chunk-q-factual / q-a-factual）

wiki-qa 当前提供两种生成方式，二者都执行同一套确定性门禁：
- **LLM 生成层（默认，配置模型后）**：按 `prompts.md` 生成单条自含 QA + `evidence_quotes`，再经格式/引用/泄漏/悬空指代/完整句/证据逐字校验；支持带反馈重试和可选 judge 复核。
- **确定性模板基线（`--no-llm` 或未配置模型）**：Definition 框/导言/章节/术语表按段落套用 en/nl/fr/zh 模板。

规则来源：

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

- 不复制答案中的长片段；`leakage` 会删除题目、标题、章节名等允许词后，检查问题与答案的最长连续词重叠；英文阈值 7 个连续词；中文因按字符计 token，阈值放宽为 18 个连续字。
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
- `evidence_quotes` 必须是目标段落或同章节上下文的逐字连续子串，且至少一条来自目标段落；
- `source.paragraph_index` 记录 QA 在源块内的段落号，供 overview 无需文本匹配即可着色。

## 4. 一段话一个 QA

- 导言和章节正文先按空行切段；每个有主旨的段落生成一个 QA。
- 连续列表行保持一个段落块（保留单换行）；以 `:` 结尾的导语与下一列表/条款块自动合并（如 `the following matters:` 与 `a)…f)`）；有序列表编号在 overview 中保留（`<li value="N">`）。
- 短词条（如 AMS Glossary）无定义框且无实质章节时，首段作为定义保留；中文阈值按字符缩放（×0.5）。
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

- `prompts.md` 的 `wiki_qa_generate` 参考了 `chunks-q-factual` 的自含/防来源导航/防答案泄漏/基本定义问规则，以及 `q-a-factual` 的 source/citation leakage 控制；同时要求解决指代（preceding paragraph / following matters / their sovereignty）并输出逐字 `evidence_quotes`。
- `wiki_qa_judge` 为可选复核提示词（`--verify` / `llm.verify`）。
- 生成与检查都不产生 `thinking` / `thinkingPlan` / `reasoning` 字段（LLM 若返回 `reasoning_content` 会被忽略，不作为 JSON 答案）。
- 规则式检查无法覆盖所有语义问题；`npm test`、`scripts/regress-first10.js`、`scripts/regress-collections.js` 与 `overview.md` 的被拒段落列表用于可重复回归与人工审阅。

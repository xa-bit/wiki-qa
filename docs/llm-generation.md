# LLM QA 生成层说明

## 配置

- 提示词：`prompts.md`（唯一来源，运行时读取；`wiki_qa_generate` / `wiki_qa_judge` 两节）。
- 模型：`server/state.json` 的 `settings.llm` 与 `settings.models.primary/judge`（OpenAI 兼容接口；API Key 仅本地，已 gitignore，不写 manifest/日志）。
- 参考配置：`provider: "deepseek"`、`endpoint: "https://api.deepseek.com/v1"`、`modelId: "deepseek-flash"`、`temperature: 0.3`、`maxTokens: 8192`、`reasoningId: ""`。
- CLI：默认读取本地 state 配置；`--no-llm` 强制确定性模板基线；`--verify` 启用 judge 复核；`--concurrency N` 调整并发生成。
- Web UI：可配置开关/供应商/endpoint/API Key/模型/温度/max tokens/并发/复核，并提供「测试模型」。

## 输入与输出

每个候选段落（`prepareArticle` 生成的 segment）包含：

- 页面标题、章节路径（`section`）、语言；
- 目标段落 `target`（清洗后，列表导语与条款块已合并）；
- 同章节上下文：前文约 1400 字符 + 后文约 500 字符（仅用于消解指代/术语，不扩展答案事实）。

模型返回 JSON：

```json
{
  "answerable": true,
  "question": "...",
  "answer": "...",
  "evidence_quotes": ["..."],
  "reason": ""
}
```

`answerable: false` 的段落（导航、元数据、纯教学目标、图注、过渡片段、无法自含等）记录到 `rejected_paragraphs`，不产出 QA。

## 确定性门禁（全部通过才写入）

1. JSON 可解析、`answerable === true`；question/answer 非空、长度范围、问题以 `?`/`？` 结尾。
2. `evidence_quotes`：1–3 条，每条 6–500 字符，是目标段落或上下文的逐字连续子串（空白归一化），至少一条来自目标段落。
3. 问题：`formatQuestion`（无来源/文档导航）、`checkResidue`（无悬空指代）。
4. 答案：`sanitizeAnswer` 清理作者-年份/编号/DOI/URL 后，`formatAnswer`（无来源引用）、`checkResidue`（无悬空指代）、`sentenceComplete`（完整句）。
5. `leakage`：去除标题/术语/章节等允许词后的最长连续词重叠；英文 <7 词，中文 <18 字。
6. 可选 judge：`faithful / self_contained / answerable` 不得为 false。
7. 不通过时带针对性的 `Correction required` 反馈重试一次；LLM 调用错误时可按 `fallbackToRules` 回退确定性模板（只在调用/解析错误时，不对 `answerable:false` 回退）。

## 元数据与可追溯

每条 QA 行增加：`evidence_quotes`、`source.paragraph_index`、`source.generator`（`llm` / `rules` / `rules-fallback`）、`source.model_id`、`residueCheck`、`sentenceCheck`、`evidenceCheck`。manifest 中记录脱敏后的 LLM 配置与逐条 `llm` 统计（calls、tokens、answerable、notAnswerable、rejected、fallback 等）。

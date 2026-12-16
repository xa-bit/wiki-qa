# 跨集合回归记录（Round 2 · LLM 生成层）

- 时间：2026-12-17
- 模型：DeepSeek Flash（`deepseek-flash`，OpenAI 兼容 endpoint，本地 `server/state.json` 配置）
- 命令：`node scripts/regress-collections.js --concurrency 4`
- 抽样：每个非空集合 2 条（`scripts/regress-collections.js` 默认表；空集合自动跳过）
- 聚合总览：`/Users/xsc/d/try/wiki/overview.md`（单文件，14 条目 / 93 QA，约 158 KB）
- 回归元数据：`/Users/xsc/d/try/wiki/regression-manifest.json`

## 统计

| 集合 | 条目 | QA | 被拒/跳过 | 备注 |
|---|---|---:|---:|---|
| AMS Glossary of Meteorology | mixing-potential；absolute-angular-momentum | 3 | 0 | 短词条首段定义、blockquote 清理生效 |
| COMET MetEd | 00111 - Gap Winds；00772 - Coastal Climate Change | 2 | 0 | 元数据/教学目标过滤，摘要可生成科学 QA |
| NOAA JetStream | Lightning；The Hydrologic Cycle | 16 | 4 | 图注/课程标题被 LLM 判 not answerable |
| NOAA Resource Collections | Ocean currents；Carbon cycle | 17 | 6 | 3 图注/标题 not answerable；1 leakage；1 invalid JSON（重试后仍失败）；1 图注 |
| Scholarpedia | Autoresonance in nonlinear systems；Backward differentiation formulas | 22 | 7 | 公式片段/表头/连接句 not answerable；1 leakage |
| costal wiki | A review of biodiversity-ecosystem function research；ACCOBAMS | 18 | 0 | 列表导语+条款合并；指代已消解（ACCOBAMS 6/6） |
| 中文维基百科 | 自由表面；副熱帶高氣壓帶 | 15 | 2 | 2 条图像说明 not answerable；中文问题/答案正常 |
| Encyclopedia of Atmospheric Sciences | 空集合 | — | — | 0 markdown |
| Encyclopedia of Ocean Sciences | 空集合 | — | — | 0 markdown |
| **合计** | **14 条** | **93** | **19** | |

## 校验

- 93/93 行 `source.generator = "llm"`，带 `source.model_id`、`source.paragraph_index`、`evidence_quotes`。
- 93/93 通过 `formatCheck` / `answerFormatCheck` / `leakageCheck`；93 个唯一 ID 与唯一问题。
- 各集合输出目录：`/Users/xsc/d/try/wiki/<集合>/qa/`（各自含 qa-all.jsonl、manifest.json、overview.md + overview1.md）。
- 首轮确定性基线归档：`/Users/xsc/d/try/wiki/costal wiki/qa-round1-rules/`。
- 回归过程中所有 manifest/JSONL 均未包含 API Key；`thinking` 字段不存在。

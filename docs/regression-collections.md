# 跨集合回归记录（Round 3 · 稳定性/领域清洗 + 5 条/集合回归）

- 时间：2026-12-17
- 历史记录：本轮为 2026-12-17 的 Round 3 抽样；当前配置（2026-12-18 起）为 OpenCode Go `deepseek-v4.1-flash`、generator 与 judge 同模型（`verify=true`）。最新全库审计/回归见 `docs/qa-audit-report.*`、`docs/top-overview-regression.*`。
- 当时模型：`deepseek-flash`（生成）→ OpenCode Go `deepseek-v4.1-flash`（后续切换）；judge 曾使用 `deepseek-chat`，现统一 `deepseek-v4.1-flash`。
- 抽样：`scripts/regress-collections.js` 默认每集合 5 条（可 `--select "集合=文件1|文件2"` 覆盖）；**Scholarpedia 已从任务列表显式排除**（`EXCLUDED_COLLECTIONS`），空集合自动跳过
- 抽样结果已合并进 `/Users/xsc/d/try/wiki/<集合>/qa/`（与全量结果重叠的条目以抽样实验结果直接覆盖；原 `qa-sample-5entries/` 目录已清理）。
- 回归记录：`/Users/xsc/d/try/wiki/regression-manifest.json`（旧一轮 14 条目记录）；新一轮全量执行记录见 `all-wikis-manifest.json`

## 统计（5 条/集合抽样，30 条目 / 267 QA）

| 集合 | 条目 | QA | 生成 | 拒绝原因 | 领域分布 | 标签（knowledge_type） |
|---|---|---:|---|---|---|---|
| AMS Glossary of Meteorology | 5 | 13 | llm 5/5 | `math_lost` 1 | 2:5 | definition 7, relation 3, classification 1, mechanism 2 |
| COMET MetEd | 5 | 5 | llm 5/5 | `llm_not_answerable` 2 | 3:5 | relation 2, mechanism 3 |
| NOAA JetStream | 5 | 73 | llm 5/5 | `llm_not_answerable` 2, `gate_other` 1 | 2:2, 3:3 | relation 19, definition 13, quantitative 13, classification 6, mechanism 20, other 2 |
| NOAA Resource Collections | 5 | 58 | llm 5/5 | `llm_not_answerable` 7, `gate_other` 2 | 3:5 | mechanism 14, relation 26, definition 5, quantitative 6, classification 4, history 1, other 2 |
| costal wiki | 5 | 37 | llm 5/5 | 无 | 3:3, 2:2 | relation 18, history 2, mechanism 2, other 1, definition 6, regulation 8 |
| 中文维基百科 | 5 | 81 | llm 5/5 | `llm_not_answerable` 3, `judge_trivial` 2, `math_lost` 1 | 3:4, 2:1 | definition 12, mechanism 17, relation 38, classification 8, other 1, quantitative 4, history 1 |
| **合计** | **30** | **267** | **llm 30/30** | — | 3:20, 2:10 | 全部 `time_sensitivity=stable` |

- 267/267 行 `source.generator=llm`、`source.model_id` 非空、`source.knowledge_type/time_sensitivity` 非空；ID 与问题全部唯一。
- 267 条 QA 均带 `evidence_quotes`、`block_id`、`paragraph_index`、`chunk_index/chunk_count`。
- 上表拒绝原因由 `manifest.json` 的 `rejection_reason_counts` 归一化统计；`regress-collections.js` 的 `CANONICAL_REASONS` 亦固定列出 `time_sensitivity`、`stability_*`、`judge_timeless`、`judge_trivial` 等类别（本轮为 0 也显式输出）。
- 首轮 10 条确定性基线已合并进 `/Users/xsc/d/try/wiki/costal wiki/qa/`（原 `qa-round1-rules/` 目录已清理）。

## 验收点核对

- Ocean currents / Carbon cycle 无机构/新闻/教育类 QA（仅保留稳定机制、定义、关系、定量）；Hydrologic Cycle 新增 transpiration 定义（多原子 QA）。
- ACCOBAMS `What is ACCOBAMS?` 答案以缩写 + 协定全称开头（`applyDefinitionAlias` 确定性保证 + 提示词要求）。
- 中文维基百科 `副熱帶高氣壓帶` 新增沙漠成因与气候类型 QA；无 2013 年份个案/1995 以来/相对时间 QA。
- AMS `absolute angular momentum` 因公式丢失整段跳过并记录 `math_lost`（0 QA）。
- Scholarpedia 不在任务列表、不处理、不进入聚合 overview。
- `Encyclopedia of Atmospheric Sciences` 与 `Encyclopedia of Ocean Sciences` 仍为空目录（0 文件），无数据可处理，自动跳过。

## 全量执行（已暂停并整理，续跑未完成）

- 执行命令：`node scripts/run-all-wikis.js --parallel --concurrency 4 --entry-concurrency 8`（续跑时 `--exclude "NOAA Resource Collections"` 或直接运行，已有非空 QA 文件会自动跳过）
- 模型：OpenCode Go `deepseek-v4.1-flash`（`reasoningId: "thinking:disabled"` 降低延迟）；judge 同模型、`maxItemsPerParagraph=3`、`minDomainScore=2`；`verify=true`。
- 可靠性：429/5xx 指数退避 + `Retry-After` 重试（`server/llm.js`）；条目级续跑（已有非空 `*-qa.jsonl` 跳过不重复调用 LLM）。
- 当前进度（已暂停；`all-wikis-manifest.json` 为整理后快照，`partial: true` 表示未跑完）：

| 集合 | 已处理/总条目 | QA 文件 | QA 条数 | 状态 |
|---|---:|---:|---:|---|
| AMS Glossary of Meteorology | 2381/2630 | 1818 | 3765 | ⏸ 部分完成 |
| COMET MetEd | 311/311 | 180 | 289 | ✅ 完成 |
| NOAA JetStream | 134/134 | 125 | 1945 | ✅ 完成 |
| NOAA Resource Collections | 28/28 | 27 | 384 | ✅ 完成 |
| costal wiki | 240/1829 | 195 | 2657 | ⏸ 部分完成 |
| 中文维基百科 | 215/714 | 168 | 2623 | ⏸ 部分完成 |
| **合计** | **3309/5646** | **2513** | **11663** | 待处理 2337 条目 |

- 整理命令：`node scripts/consolidate-outputs.js`（不调用 LLM，重建每集合 `qa-all.jsonl` / `manifest.json` / `overview*.md`，写出 `/Users/xsc/d/try/wiki/SUMMARY.md` 与 `all-wikis-manifest.json`）；金标抽样为可选命令 `npm run gold`，当前输出不保留 `gold-set/` 目录。
- 汇总总览：`/Users/xsc/d/try/wiki/overview.md` 由 `node scripts/export-top-overview.js` 从各集合现有结果抽取生成，每集合最多 15 个条目，条目标题带集合前缀；`Scholarpedia` 不参与。
- 旧一轮 14 条目回归归档：`/Users/xsc/d/try/wiki/overview-regression-round3.md` 与 `regression-manifest-round3.json`；每集合旧的 5 条抽样输出已合并进 `<集合>/qa/`。
- 所有已生成 QA 均为 `generator=llm`、`model_id=deepseek-v4.1-flash`、`time_sensitivity=stable`，无坏行、无规则回退。

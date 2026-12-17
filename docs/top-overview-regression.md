# 总览条目回归记录（2026-12-17）

## 范围

- 回归对象：`/Users/xsc/d/try/wiki/overview.md` 中的原始 90 个条目（每个 wiki 15 个）。
- 输出：重新生成这些条目的 `<条目>-qa.jsonl`，再按同一批条目重建总览；其它未在总览中的条目本轮未重跑。
- 最终完整问答回归使用包含以下逻辑的代码：同响应 item 不因单个 retryable 失败而丢弃、`how does X change as Y` 条件复述泄漏规则、MediaWiki math 清洗、以及 overview 生成时 KaTeX → MathML。之后仅补充 overview 数学渲染的边界处理（符号列表、货币区分、拒绝段落、尾部孤立反斜杠），不改变所选条目的 QA 数量。
- 模型：OpenCode Go `deepseek-v4.1-flash`（生成与 judge 同模型；`verify=true`，默认 `maxItemsPerParagraph=3`），并发 4 / 条目并发 4。
- 基线 / 回归明细：`docs/top-overview-regression.json`（逐条目前后 QA 数、删除/新增条目与 Tides / Detection 明细）。

## 结果汇总

| 集合 | 回归前 QA | 回归后 QA | 回归前有 QA 条目 | 回归后有 QA 条目 |
|---|---:|---:|---:|---:|
| AMS Glossary of Meteorology | 32 | 33 | 15 | 14 |
| COMET MetEd | 29 | 14 | 15 | 7 |
| NOAA JetStream | 195 | 249 | 15 | 15 |
| NOAA Resource Collections | 213 | 208 | 15 | 15 |
| costal wiki | 330 | 400 | 15 | 15 |
| 中文维基百科 | 232 | 273 | 15 | 15 |
| **合计** | **1031** | **1177** | **90** | **81** |

- 39 个条目 QA 数量增加，23 个条目数量减少（其中 9 个降至 0），整体净增 146 条 QA。
- 9 个降至 0 的条目：
  - 8 个来自 COMET MetEd，均为课程 / 模块 / 资源简介或说明型段落：`Feature Identification Exercises: Clouds, Snow, and Ice Using MODIS`、`Nearshore Wave Modeling`、`Bias Correction of NWP Model Data`、`Satellite Monitoring of Atmospheric Composition`、`Tropical Synoptic Meteorology Curriculum Package`、`Using NWP Lightning Products in Forecasting`、`NWP: Applications of Probabilistic Principles`、`NBM Precipitation Products`。
  - 1 个来自 AMS Glossary：`Regional Meteorological Center`。judge 判定该问答是机构 / 组织角色定义（Global Data Processing System 内的中心及其职责），不属于稳定科学知识。
- 最终总览：81 个条目 / 1177 QA（使用 `--selection` 固定同一批回归条目；每个 wiki ≤15 条）。

## 本次优化对应的验证

- 用户点名的 4 条问题 QA 均不再出现在回归输出中：
  - `What are the main functions of the U.S. tsunami warning centers?`
  - `What event led to the establishment of the Pacific Tsunami Warning Center in Hawaii?`
  - `Which regions does the National Tsunami Warning Center (NTWC) provide tsunami messages for?`
  - `What may tsunami messages include when a tsunami is suspected?`
- 对回归后全部 QA 扫描 `checkOrganizationActor` / `checkHistoricalEvent`（按问题文本）以及 `checkCourseMeta` / `checkQuestionStyle` / `checkStability`（按问答文本）：命中 0 条。
- 稳定性门禁共拦截 146 次：`organization_actor` 17 次、`specific_year` 81 次、`relative_time` 46 次、`time_sensitivity` 2 次。
- judge 拒收 104 条：`judge_not_timeless` 45、`judge_trivial` 43、`judge_not_scientific` 7、`judge_not_self_contained` 6、`judge_unnatural` 2、`judge_not_answerable` 1。
- 覆盖补全 pass：触发 33 次，补入 17 条 QA；90 个条目共 950 次 LLM 调用。
- `Tides`：16 → 31 条；包含主定义 `What are tides?`、`flood tide`、`ebb tide`、`diurnal tide`、`mixed tides` 等定义，以及引力、双潮汐隆起、月球距离 / 倾角、潮汐周期等机制与定量 QA。
  - 用户指出的“As the distance between two objects decreases...”段（lead paragraph 5）此前整段没有 QA：该段落生成的首条 item 因问题重复答案中的 7 词条件从句触发 `llm_leakage`（`as the distance between two objects decreases`），随后代码在遇到 retryable 失败时提前 `break`，把同响应中另外两条本可通过的 item 一并丢弃。
  - 已修复：单条 item 的 retryable 失败不再丢弃同响应后续 item；对 `how does X change/vary as Y` / 比较类问句，若答案提供新的定量或比较信息，则允许条件从句复述。该段现在生成 3 条 QA，包括 `How does the strength of gravitational pull change as the distance between two objects decreases?`、月球引力在近侧/远侧的变化、以及第二个潮汐隆起的成因。
  - 注：上述修改后 `Tides` 条目已在最终回归中重新生成，当前生产结果为 31 条 QA。
- `Detection, Warning, and Forecasting` 回归：28 → 19 条；机构职能 / 覆盖 / 成立历史类 QA 被移除，保留海啸探测、DART、预警消息、预报模型等稳定知识 QA。
- overview 数学预览：修正 `cleanInline` 中 MediaWiki `[math]` 与 `\[`/`\]` 的处理顺序，避免 `[math]` 被误转成 `$$math$$`；生成时用 vendored KaTeX 0.16.11 将 `$...$` 转原生 MathML。当前总览包含 297 个 `<math>`，`$$math$$` 残留 0、未渲染的 `$...$` 公式残留 0；货币 `$` 不误判为数学；符号列表（如 `$H, L$`）和尾部孤立反斜杠也已处理。
- `npm test`：157 passed, 0 failed, 0 skipped。

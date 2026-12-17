# 总览条目回归记录（2026-12-17）

## 范围

- 回归对象：`/Users/xsc/d/try/wiki/overview.md` 中的原始 90 个条目（每个 wiki 15 个）。
- 输出：重新生成这些条目的 `<条目>-qa.jsonl`，再按同一批条目重建总览；其它未在总览中的条目本轮未重跑。
- 模型：OpenCode Go `deepseek-v4.1-flash`（生成与 judge 同模型；`verify=true`，默认 `maxItemsPerParagraph=3`），并发 4 / 条目并发 4。
- 基线 / 回归明细：`docs/top-overview-regression.json`（逐条目前后 QA 数、删除/新增条目与 Tides / Detection 明细）。

## 结果汇总

| 集合 | 回归前 QA | 回归后 QA | 回归前有 QA 条目 | 回归后有 QA 条目 |
|---|---:|---:|---:|---:|
| AMS Glossary of Meteorology | 32 | 34 | 15 | 15 |
| COMET MetEd | 29 | 15 | 15 | 7 |
| NOAA JetStream | 195 | 248 | 15 | 15 |
| NOAA Resource Collections | 213 | 195 | 15 | 15 |
| costal wiki | 330 | 366 | 15 | 15 |
| 中文维基百科 | 232 | 263 | 15 | 15 |
| **合计** | **1031** | **1121** | **90** | **82** |

- 36 个条目 QA 数量增加，30 个条目数量减少（其中 8 个降至 0），整体净增 90 条 QA。
- 8 个降至 0 的条目全部来自 COMET MetEd，均为课程 / 模块 / 资源简介或说明型段落：`Feature Identification Exercises: Clouds, Snow, and Ice Using MODIS`、`Nearshore Wave Modeling`、`Bias Correction of NWP Model Data`、`Satellite Monitoring of Atmospheric Composition`、`Tropical Synoptic Meteorology Curriculum Package`、`Using NWP Lightning Products in Forecasting`、`NWP: Applications of Probabilistic Principles`、`NBM Precipitation Products`。
- 最终总览：82 个条目 / 1121 QA（使用 `--selection` 固定同一批回归条目；每个 wiki ≤15 条）。

## 本次优化对应的验证

- 用户点名的 4 条问题 QA 均不再出现在回归输出中：
  - `What are the main functions of the U.S. tsunami warning centers?`
  - `What event led to the establishment of the Pacific Tsunami Warning Center in Hawaii?`
  - `Which regions does the National Tsunami Warning Center (NTWC) provide tsunami messages for?`
  - `What may tsunami messages include when a tsunami is suspected?`
- 对回归后全部 QA 扫描 `checkOrganizationActor` / `checkHistoricalEvent` / `checkCourseMeta` / `checkQuestionStyle` / `checkStability`：命中 0 条。
- 稳定性门禁在 90 个条目上共拦截：`organization_actor` 23 次、`specific_year` 90 次、`relative_time` 39 次。
- judge 拒收 102 条（其中 `judge_not_timeless` 48、`judge_trivial` 40、`judge_not_scientific` 5、`judge_not_self_contained` 5、`judge_unfaithful` 2、`judge_unnatural` 2 等）。
- 覆盖补全 pass：触发 37 次，补入 18 条 QA；90 个条目共 1037 次 LLM 调用。
- `Tides` 回归：16 → 23 条；包含主定义 `What are tides?`、`flood tide`、`ebb tide`、`diurnal tide`、`mixed tides` 等定义，以及引力、双潮汐隆起、月球距离 / 倾角、潮汐周期等机制与定量 QA。
- `Detection, Warning, and Forecasting` 回归：28 → 21 条；机构职能 / 覆盖 / 成立历史类 QA 被移除，保留海啸探测、DART、预警消息、预报模型等稳定知识 QA。
- `npm test`：150 passed, 0 failed, 0 skipped。

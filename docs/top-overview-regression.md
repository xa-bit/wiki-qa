# 总览条目回归记录（2026-12-17）

## 范围

- 回归对象：`/Users/xsc/d/try/wiki/overview.md` 中的 90 个条目（每个 wiki 15 个）。
- 输出：重新生成这些条目的 `<条目>-qa.jsonl`，再按同一批条目重建总览；其它未在总览中的条目本轮未重跑。
- 模型：OpenCode Go `deepseek-v4.1-flash`（生成与 judge 同模型；`verify=true`，默认 `maxItemsPerParagraph=3`），并发 4 / 条目并发 4。
- 基线 / 回归明细：`docs/top-overview-regression.json`（逐条目前后 QA 数、删除/新增条目与 Tides / Detection 明细）。

## 结果汇总

| 集合 | 回归前 QA | 回归后 QA | 回归前有 QA 条目 | 回归后有 QA 条目 |
|---|---:|---:|---:|---:|
| AMS Glossary of Meteorology | 32 | 35 | 15 | 14 |
| COMET MetEd | 29 | 12 | 15 | 7 |
| NOAA JetStream | 195 | 252 | 15 | 15 |
| NOAA Resource Collections | 213 | 195 | 15 | 15 |
| costal wiki | 330 | 374 | 15 | 15 |
| 中文维基百科 | 232 | 260 | 15 | 15 |
| **合计** | **1031** | **1128** | **90** | **81** |

- 38 个条目 QA 数量增加，32 个条目数量减少（含 9 个降至 0），整体净增 97 条 QA。
- 9 个降至 0 的条目：AMS `cloud-chart`；COMET `Feature Identification Exercises: Clouds, Snow, and Ice Using MODIS`、`Nearshore Wave Modeling`、`Bias Correction of NWP Model Data`、`Satellite Monitoring of Atmospheric Composition`、`Tropical Synoptic Meteorology Curriculum Package`、`Quiz Analysis Testing`、`Using NWP Lightning Products in Forecasting`、`Satellite Analysis of Fog in Warm Water Areas`。这些条目均为课程/模块/资源简介或说明型段落，按新规则不再产出 QA。
- 最终总览：81 个条目 / 1128 QA（总览使用 `--selection` 固定同一批回归条目；每个 wiki ≤15 条）。

## 本次优化对应的验证

- 用户点名的 4 条问题 QA 均不再出现在回归输出中：
  - `What are the main functions of the U.S. tsunami warning centers?`
  - `What event led to the establishment of the Pacific Tsunami Warning Center in Hawaii?`
  - `Which regions does the National Tsunami Warning Center (NTWC) provide tsunami messages for?`
  - `What may tsunami messages include when a tsunami is suspected?`
- 对回归后全部 QA 扫描 `checkOrganizationActor` / `checkHistoricalEvent` / `checkCourseMeta` / `checkQuestionStyle` / `checkStability`：命中 0 条。
- 稳定性门禁在 90 个条目上共拦截：`organization_actor` 26 次、`specific_year` 80 次、`relative_time` 39 次。
- judge 拒收 111 条（其中 `judge_not_timeless` 54、`judge_trivial` 40、`judge_not_scientific` 7、`judge_not_self_contained` 6、`judge_unnatural` 3、`judge_answer_quality` 1）。
- 覆盖补全 pass：触发 36 次，补入 23 条 QA；90 个条目共 859 个候选段落、1039 次 LLM 调用。
- `Tides` 回归：16 → 24 条；新增 `semi-diurnal tide`、`flood tide`、`ebb tide`、`diurnal tide`、`mixed tides` 等定义，以及引力、双潮汐隆起、月球距离/倾角、潮汐周期等机制与定量 QA。
- `Detection, Warning, and Forecasting` 回归：28 → 17 条；机构职能/覆盖/成立历史类 QA 被移除，保留海啸探测、DART、预警消息、预报模型等稳定知识 QA。
- `npm test`：150 passed, 0 failed, 0 skipped。

# 总览条目回归记录（2026-12-18，最终版）

## 范围与配置

- 回归对象：原总览 90 个选择条目 + costal wiki 全部 197 个已生成 QA 条目，去重后共 **272** 个条目。
- 最终总览：仍以原 90 条选择固定非 costal 条目；costal 采用 **全部 121 个 eligible 条目**（`--max-per-collection "costal wiki=121"`；过滤后的 121 条 QA 文件全部进入总览）。最终总览 **178 条 / 2248 QA**，其中 costal **121 条 / 1671 QA**。
- 另保留一个 **45 条 costal 精选版**：`/Users/xsc/d/try/wiki/overview-costal45.md`（总 **102 条 / 1207 QA**，costal **45 条 / 630 QA**）；如需更严格的主定义覆盖/精选内容，可切换此版本。两个版本均使用 LEAC/NATURA 过滤后的语料。
- 模型（确认项 8）：`provider=opencode-go`，endpoint `https://opencode.ai/inference/go/openai/v1`，生成与 judge 均为 `deepseek-v4.1-flash`（同模型自审，`verify=true`），`maxQaPerArticle=40`，`language=en,zh`；API Key 未写入仓库/manifest。
- 原始基线：`/tmp/wiki-qa-final-regression/before-overview.md`、`before-audit.json`；回归日志在 `/tmp/wiki-qa-final-regression/`。

## 总览结果（前 → 后）

| 集合 | 前条目 | 前 QA | 后条目 | 后 QA |
|---|---:|---:|---:|---:|
| AMS Glossary of Meteorology | 14 | 33 | 12 | 27 |
| COMET MetEd | 7 | 14 | 5 | 7 |
| NOAA JetStream | 15 | 249 | 15 | 213 |
| NOAA Resource Collections | 15 | 208 | 11 | 157 |
| costal wiki | 15 | 400 | **121** | **1671** |
| 中文维基百科 | 15 | 273 | 14 | 173 |
| **合计** | **81** | **1177** | **178** | **2248** |

- costal 条目 **15→121（8.07×）**；costal QA **400→1671（4.18×）**；costal QA 占总量 **34.0%→74.3%**，条目占比 **18.5%→68.0%**。总 QA 为原来的 **1.91×**。
- 45 条精选版：costal 45/630（条目 3.0×，QA 1.58×）；总 102/1207。它更接近“每 wiki 15 条”的精选抽样；最终主版本为满足“costal 含量 3×”纳入全部 eligible 条目。
- costal 197 条中最终有 **121** 个 QA 文件；**76** 条未产出 QA：17 条语言、38 条页面类型（25 admin、10 policy、1 admin+policy、2 LEAC/NATURA）、9 条领域、12 条处理后 0 QA。
- 回归后 costal：122 条 QA 文件/1684 QA → 再剔除 LEAC（40 QA）与 NATURA 2000/Birds-Habitats Directive（13 QA）→ 121 条/1671 QA。

## Per-wiki overview 容量（确认项 9）

| 集合 | 前分部数 | 后分部数 | 容量 | 后 overview 总字节 |
|---|---:|---:|---|---:|
| AMS Glossary of Meteorology | 61 | 21 | 90/450K | 6,922,270 |
| COMET MetEd | 6 | 2 | 90/450K | 567,860 |
| NOAA JetStream | 8 | 3 | 90/450K | 2,773,368 |
| NOAA Resource Collections | 3 | 1 | 90/450K | 584,040 |
| costal wiki | 13 | 3 | 90/450K | 3,029,184 |
| 中文维基百科 | 6 | 2 | 90/450K | 3,757,496 |

- 单部容量/单文件长度上限 **30→90 条目、150K→450K 字符（3×）**；分部数大幅下降。由于内容过滤后 QA 总数下降，部分集合的总字节数并未增加；这是“容量 3×”与“过滤后数量下降”的权衡。

## 回归后的质量修复

- **布局（1/7）**：所有表 `table-layout:fixed` + `<colgroup>` 50/50 + 每格 `overflow-x:auto; max-width:100%` 包裹；最终总览 178 张表全部满足，3708 个 cell wrapper；独立审计 `all_tables_have_50_50_colgroup=true`。costal 词条预览同样生效。
- **语言（6）**：`language=en,zh`；全库 manifest 非 en/zh 条目 0、独立启发式非 en/zh 行 0；costal 17 条语言过滤；旧的非回归 AMS 西班牙语 QA 36 条全局清除。
- **页面类型（新增）**：在原有 quiz/数据资源/行政区域/政策治理/目录页基础上，新增 **LEAC/land & ecosystem accounts** 与 **Birds/Habitats Directive + NATURA 2000** 页面类型硬拒绝（共 53 QA 退出语料）；避免为凑 costal 3× 把纯政策/账户页面带入总览。ACCOBAMS/Barcelona Convention/Black Sea Convention 等条约页面仍按“条约+条款”保留；Ballast water、Hurricane Damage normalization、biomonitoring 等环境管理/科学内容保留并记为待确认边界。
- **站点/数据/公式/文献/插图/政策/产品/复合**：`server/qa-filters.js`、`server/page-types.js` 接入 `evaluateItem`；最终总览硬门禁类别（acronym/site/formula/literature/figure/org actor/relative time/non-en/Chinese script）均为 0；独立审计另见下方 41 条临界信号。
- **缩写（4）**：非歧义字典缩写首现补全；中文按文章主导字形选择全称；postprocess 阶段共展开 **102 条**答案（LEAC/NATURA 剔除后最终保留约 100 条）；最终总览独立审计 `acronym_unexpanded=0`。Argo 通用数据获取特征问答保留；WMO/GTS 细节问句不再生成。
- **中文简繁（P1）**：门禁按文章主导字形检查；`scripts/postprocess-qa.js` 对旧 QA 做确定性简繁转换；全库 166 个中文条目 599 行转换、0 行丢弃；最终审计 `chinese_script.mismatches=0`。
- **历史（你的决策）**：`knowledge_type=history`、组织/成立/首次历史事件、带月日年份的日期事件默认不导出；全局清理 **165** 条（159 history 类型 + 4 history event + 2 dated event）；机制/关系保留。全库 `knowledge_type_counts` 已无 `history`（0）；最终总览硬门禁无 history 导出（独立审计 `historical_event=1` 为方法学问句的误报）。**未建独立 case/history 归档流**；生成期被拒记录仍在 `case_history`/`rejected_paragraphs`。
- **去重/ID**：跨条目精确去重 48 组/57 行；重复 ID 38 组→0；最终总览问题/跨条目/跨集合/ID/近重复均 0；全库精确重复/ID 0，近重复 10 对仅存在于旧的非回归条目。
- **主定义**：顺序修复（`main_later=0`）；前缀/单复数/中文简繁匹配；缺失回填 review（全库 40 条）。最终总览：严格首条主定义 **97/178**、宽松 80、缺失 81（其中 40 条 review），其余约 41 条是 COMET/课程/纯章节条目（无 lead/definition target）。主定义 100% 未达成；45 条精选版此前为 63/102，全集版纳入更多章节页后降至 54.5%，这是“costal 3×”与主定义覆盖的直接权衡。
- **元数据（P0-3）**：本次回归/最终总览涉及的 **2248 条 QA 全部带完整 judgeCheck**（7 布尔 + 2 质量分，均有效）；最终总览 2248/2248。全库仍有 **8126 条旧 QA** 无逐条 judgeCheck（旧批次未落盘），需全量重跑补齐。`time_sensitivity` 全库 10374 条均 `stable`、0 缺失。`model_id`：10205 条 `deepseek-v4.1-flash`、169 条旧 `deepseek-flash`。
- **数据访问/站点实测（2/3）**：Papa 站海表温盐问答不再出现；Argo 2000 m 密度/浮标尺寸/体积等工程事实保留（按“站点实测 vs 稳定工程规格”的边界判断）。

## 独立审计（已入仓）

- 全库：`docs/qa-audit-report.md` / `docs/qa-audit-report.json`；最终总览：`docs/top-overview-audit.md` / `docs/top-overview-audit.json`。
- 最终总览 178 条/2248 QA：
  - 重复：问题/跨条目/跨集合/ID/近重复均 **0**；
  - 布局：178 表全部 50/50 colgroup + fixed；3708 cell wrapper；4,057,909 字节；
  - 语言：en 164 / zh 14；非 en/zh 0；中文简繁 mismatch 0；缩写未展开 0；
  - judge：2248/2248 有效；time_sensitivity 全 stable；模型全 `deepseek-v4.1-flash`；
  - 独立诊断信号：**product 1、data 4、admin 13、historical_event 1、year 7、compound 15**（类别可重叠）。人工 triage：admin 多为独立正则对 `population`/fishing 等的误报（真实政策页 LEAC/NATURA 已过滤；保留的 Ballast water/Hurricane Damage normalization/biomonitoring 为环境管理边界）；historical_event 1 是 field-observation 方法学问句的误报；year 7 为 AFS/Argus/Baltic/生物礁等条约或长期记录；compound 15 为中文同主题多成分/并列问句；data 4 为普通科学问句；product 1 为海啸预警决策信息（非产品格式）。
- 全库审计：2421 文件/10374 QA；精确重复/ID 0；近重复 10；主定义严格 1129/2421、宽松 1555、缺失 1270、review 40；judge 有效 2248/10374（8126 旧缺失）；model 10205 v4.1-flash + 169 old；残余诊断 816/10374 行（compound 550、site 16、admin 48、year 75、data 37、org 45、acronym 30、historical 7、literature 2、formula 15、product 19、relative 7），主要来自未重跑的旧 AMS/COMET/NOAA/中文条目；近重复 10 对也在旧条目。

## 仍需你确认/下一轮建议

1. **总览体量选择**：主版本为 costal 全部 121 条（总 178/2248，QA 4.18×）；`overview-costal45.md` 为 45 条精选版（总 102/1207，costal 45/630，条目 3×、QA 1.58×）。如要中间值，`--max-per-collection "costal wiki=90"` 可重导；需要我改回精选版请说。
2. **主定义 100%**：目前 40 条 review、约 41 条无 lead/definition target；是过滤这些条目（会降低 costal 覆盖）还是接受 review 标记？
3. **政策/管理边界**：LEAC/NATURA 已剔除；Ballast water（40 QA，环境管理/航运）、Barcelona/Black Sea Convention（条约）、Hurricane Damage normalization、biomonitoring 仍保留。若航运/经济归一化/条约也需剔除，请确认。
4. **历史 case 独立归档**：已默认不导出并清理 165 条，未建独立归档流；如需长期保留，建议生成阶段单独写桶。
5. **全库旧条目**：8126 条无 judgeCheck、169 条旧 `deepseek-flash`、旧分类残余 816 行；要做全库 0 需全量重跑或确定性内容过滤（后者无法补主定义/元数据）。是否安排？
6. **人工金标**：未做 100 条人工标注；`npm run gold` 可生成样本。独立审计/judge 不能替代人工 faithful≥95% 结论。
7. **非 en/zh 源文件物理删除**：仅在 QA 提取/导出层过滤，未删除 `/Users/xsc/d/wiki` 共享源文件；物理清理需另行授权。
8. **judge 同模型**：按第 8 项使用 OpenCode Go `deepseek-v4.1-flash` 生成与 judge 同模型；同模型自审风险仍在，建议金标/人工抽查或后续换独立 judge。

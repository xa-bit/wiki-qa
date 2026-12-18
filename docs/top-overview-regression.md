# 总览条目回归记录（2026-12-18）

## 范围与配置

- 回归对象：原总览的 90 个选择条目（`/tmp/wiki-qa-top-overview-regression/selection.json`） + costal wiki 下全部 197 个已生成 QA 条目，去重后共 **272** 个条目。
- 总览重建：仍用原 90 条选择 + `--max-per-collection "costal wiki=45"`；costal 原选中条目保留，不足 45 条时从其余 eligible 条目均匀补足。
- 代码基线：本报告的 QA 由包含以下修复的代码生成：overview 50/50 布局与 90/450K 容量、语言白名单 `en,zh`、页面类型硬拒绝、领域/通用方法/政策封顶、内容过滤器（数据访问/站点实测/公式/文献/插图/政策/产品/复合问句/通用方法域）、时间敏感性/judge 缺失 fail-closed、主定义顺序/重试、中文简繁一致、缩写展开（含字典回退）、ID 含集合、历史/date-event 清理、跨条目精确去重、中文简繁转换、非 en/zh 行清理。
- 模型（确认项 8）：`provider=opencode-go`，endpoint `https://opencode.ai/inference/go/openai/v1`，生成与 judge 均为 `deepseek-v4.1-flash`（同模型自审，`verify=true`），`maxParagraphItems=3`，`maxQaPerArticle=40`，`language=en,zh`。`manifest.llm` 已脱敏、不含 API Key；旧的 169 条已存在 QA 仍保留 `model_id=deepseek-flash`（历史遗留，未重跑）。
- 原始基线：`/tmp/wiki-qa-final-regression/before-overview.md`、`before-audit.json`；回归运行日志与临时输出在 `/tmp/wiki-qa-final-regression/`。

## 总览结果（前 → 后）

| 集合 | 前条目 | 前 QA | 后条目 | 后 QA | 后条目变化 |
|---|---:|---:|---:|---:|---|
| AMS Glossary of Meteorology | 14 | 33 | 12 | 27 | −2 |
| COMET MetEd | 7 | 14 | 5 | 7 | −2 |
| NOAA JetStream | 15 | 249 | 15 | 213 | 0 |
| NOAA Resource Collections | 15 | 208 | 11 | 157 | −4 |
| costal wiki | 15 | 400 | 45 | 648 | **+30（3.0×）** |
| 中文维基百科 | 15 | 273 | 14 | 173 | −1 |
| **合计** | **81** | **1177** | **102** | **1225** | **+21** |

- costal 条目 **15→45（3.0×）**；costal QA **400→648（1.62×）**。top overview 总 QA **1177→1225（+4.1%）**；非 costal QA 由 777 降到 577（过滤/去重），costal QA 占比由 34.0% 升到 52.9%。
- 解释：条目数按你的「含量翻三倍」目标做成 3×；QA 数没有到 3×，因为新门禁把题目/单篇 cap 40 收紧、过滤了 74 个 costal 条目（其中 17 语言、35 页面类型、10 政策等）。如按 QA 数也要 3×，把 `--max-per-collection "costal wiki=45"` 提高到约 80–85 可做到（无需重跑 LLM，只需重新导出总览），需你确认。
- 原 90 条选择中，本轮降至 0 或过滤的条目包括：Quiz Analysis Testing（quiz）、4 个 NOAA data resources（data_resource_catalog）、4 个 AMS 条目、2 个 COMET 条目、1 个中文 domain 过滤条目、以及 costal 原选中的 7 个风险条目（Bricqueville/Aegean/Boulogne/Cancale 等）。总览选择自动补入 costal 其他 eligible 条目。

## Per-wiki overview 容量（确认项 9）

| 集合 | 前分部数 | 后分部数 | 前容量 | 后容量 | 后 overview 总字节 |
|---|---:|---:|---|---|---:|
| AMS Glossary of Meteorology | 61 | 21 | 30/150K | 90/450K | 7,022,410 |
| COMET MetEd | 6 | 2 | 30/150K | 90/450K | 584,894 |
| NOAA JetStream | 8 | 3 | 30/150K | 90/450K | 2,791,321 |
| NOAA Resource Collections | 3 | 1 | 30/150K | 90/450K | 585,187 |
| costal wiki | 13 | 3 | 30/150K | 90/450K | 3,230,856 |
| 中文维基百科 | 6 | 2 | 30/150K | 90/450K | 3,005,741 |

- 单部容量/单文件长度上限 **30→90 条目、150K→450K 字符（3×）**；分部数大幅下降。因为内容过滤后 QA 总数下降，部分集合的总字节数并未增加；这是「容量 3×」与「过滤后数量下降」的权衡。

## 回归后的质量修复

- **布局（1/7）**：所有表 `table-layout:fixed` + `<colgroup>` 50/50 + 每格 `overflow-x:auto; max-width:100%` 包裹；总览 102 张表全部满足，2133 个 cell wrapper；costal 词条预览同样生效。独立审计 `overview_layout.all_tables_have_50_50_colgroup=true`。
- **语言（6）**：`language=en,zh`；costal 197 条中 62 条整条过滤（17 语言、36 页面类型：25 admin、10 policy、1 admin+policy、9 领域），剩余 123 条 QA 文件；旧的非回归 AMS 西班牙语 QA 36 条已全局清除；全库当前 manifest 非 en/zh 条目 0、独立启发式非 en/zh 行 0。
- **站点/数据/公式/文献/插图/政策/产品/复合**：新增 `server/qa-filters.js`、`server/page-types.js` 并接入 `evaluateItem`；top overview 硬门禁类独立审计为 0（acronym/site/history/formula/literature/figure/org actor/relative time 均 0）。
- **缩写（4）**：`server/acronyms.js` 采用非歧义字典回退，WMO/GTS/NWP/ENSO/MODIS/DART 等首现全称自动补全；中文按文章主导字形选择全称字形；全库共 102 条答案展开。top overview 独立审计 `acronym_unexpanded=0`（DART 单数、USGS/IPCC 中文全称在审计字典中也已识别）。Argo 的通用数据获取特征问答保留（"Argo模式在数据获取方面有哪些重要特征？"），原 WMO/GTS 细节问句不再生成。
- **中文简繁（P1）**：生成门禁改为按文章主导字形（而非单段）检查；`scripts/postprocess-qa.js` 对旧 QA 做确定性简繁转换；全库 166 个中文条目 599 行转换、0 行丢弃，独立审计 `chinese_script.mismatches=0`；top overview 14 个中文条目 0 mismatch。
- **历史（你的决策）**：`knowledge_type=history`、组织/成立/首次类历史事件、带月日年份的日期事件默认不导出；`scripts/postprocess-qa.js` 全局清理：159 条 history 类型 + 4 条 history event + 2 条 dated event = **165** 条；机制/关系类保留。全库 `knowledge_type_counts` 已无 `history`（0）；top overview `history_type/historical_event=0`。
  - 注：没有新建独立的 case/history QA 导出流；被拒的生成期 history 记录仍在 manifest 的 `case_history` 拒绝统计/rejected_paragraphs 中，本次确定性清理掉的旧 history QA 仅保留在清理报告中。若需独立归档，建议后续在生成阶段写入独立 case/history 桶。
- **去重/ID**：跨条目精确去重 48 组 / 57 行（全生产）；重复 ID 38 组 → 0；合并时已用含集合的 ID；`scripts/dedup-qa.js` 再次统一重算。top/full 审计 `question_groups=0`、`duplicate_id_groups=0`。
- **主定义**：顺序修复（`main_definition_later=0`）；前缀/单复数/中文简繁匹配增强；缺失主定义写入 `review_needed`（`scripts/backfill-review-needed.js`，全库 40 条、top overview 18 条）。top overview：严格首条主定义 63/102，宽松标题定义 46，严格缺失 39，其中 18 条已 review；其余约 21 条是 COMET/课程/纯章节条目（没有 lead/definition target），不强行伪造定义。主定义 100% 未达成，这是需要你决定是过滤这类条目还是接受 review 标记的点。
- **元数据（P0-3）**：本次回归/top overview 的 2301 条 QA 全部带完整 `judgeCheck`（7 布尔 + 2 质量分，均有效）；top overview 1225/1225。全库仍有 8126 条旧 QA 无逐条 judgeCheck（旧生成批次未落盘），需全量重跑补齐。`time_sensitivity` 全库 10427 条均 `stable`、0 缺失。`model_id`：10258 条 `deepseek-v4.1-flash`、169 条旧 `deepseek-flash`。
- **数据访问/站点实测聚焦（2/3）**：Papa 站海表温盐问答不再出现；Argo 2000 m 密度/浮标尺寸/体积等工程事实保留（按「站点实测」与「稳定工程事实」的临界判断）。若你认为这些 Argo 规格也应删除，可再加一条 Argo 浮标规格规则并重跑该条目。

## 独立审计（已入仓）

- 全库：`docs/qa-audit-report.md` / `docs/qa-audit-report.json`（`scripts/qa-audit.js`，独立结构/分类/语言/脚本/布局检查）。
- Top overview：`docs/top-overview-audit.md` / `docs/top-overview-audit.json`。
- Top overview 独立审计的 1225 条 QA：
  - 重复：问题/跨条目/跨集合/ID/近重复均 **0**；
  - 布局：102 表全部 50/50 colgroup + fixed；2133 cell wrapper；
  - 语言：en 88 / zh 14；非 en/zh 0；中文简繁 mismatch 0；缩写未展开 0；
  - judge：1225/1225 有效；time_sensitivity 全 stable；模型全 `deepseek-v4.1-flash`；
  - 硬门禁：history/site/formula/literature/figure/org actor/relative time/non-en 均 0；
  - 独立诊断信号 35 行（有重叠）：15 compound（中文同主题多成分/并列，人工抽查非两个独立目标）、8 year（AFS 公约名/LEAC-CORINE 数据年份/Baltic 长期记录/NAO 站记录）、7 admin/policy（4 LEAC 生态账户、2 biomonitoring 污染科学、1 飓风损失归一化）、5 data_access（均为普通科学问句的误报）、1 product（海啸预警决策信息，非产品格式）。人工判断为误报或临界；若你希望 LEAC/生态账户、飓风损失归一化、长期记录年份也严格剔除，需要再加页面类型/领域规则并重跑对应条目。
- 全库审计仍有旧非回归条目的残余诊断（831/10427 行；compound 550、site 16、admin 52、year 85、data 38、org 45、acronym 30 等），主要来自未重跑的旧 AMS/COMET/NOAA/中文条目；近重复 10 对也在旧非回归条目中。这些不是本次 272 条回归引入的。

## 仍需你确认/下一轮建议

1. **costal QA 体量**：条目已 3×；如要求 QA 数也 3×，把 `--max-per-collection "costal wiki=85"` 重新导出即可（约 1200 costal QA），无需重跑 LLM。
2. **LEAC/生态账户、飓风损失归一化、长期年份记录**：独立审计中 top overview 剩余的临界信号集中在这几类；如按「政策/行政/数据」严格剔除，请确认，我可加页面类型/QA 规则并重跑对应条目。
3. **主定义 100%**：目前 18 条有 review、约 21 条属于无 lead/definition 的课程/章节页；是过滤这些条目，还是接受 review 标记？
4. **历史 case 独立归档**：已默认不导出并全局清理，但未建独立归档流；如需要，请确认归档格式（生成阶段单独桶比事后从 rejected_paragraphs 恢复更可靠）。
5. **全库剩余旧条目**：8126 条无 judgeCheck、旧 `deepseek-flash` 169 条、旧分类残余（compound/site/data/...）；要做全库 0 需一次全量重跑（或确定性内容过滤，但主定义/元数据仍需重跑）。是否安排？
6. **人工金标**：未做 100 条人工标注；`npm run gold` 可生成样本。独立审计/judge 不能替代人工 faithful≥95% 结论。
7. **非 en/zh 源文件物理删除**：只在 QA 提取/导出层过滤，未删除 `/Users/xsc/d/wiki` 共享源文件；如需物理清理需另行授权。
8. **judge 同模型**：按你的第 8 项确认使用 OpenCode Go `deepseek-v4.1-flash` 生成与 judge 同模型；同模型自审风险仍在，建议对金标/人工抽查或后续换独立 judge 模型。

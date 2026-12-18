# QA 语料独立审计

- 生成时间：2026-12-18T01:30:42.779Z
- 审计范围：exporter-chosen-entries
- 输出根：`/Users/xsc/d/try/wiki`
- 集合：AMS Glossary of Meteorology、COMET MetEd、NOAA JetStream、NOAA Resource Collections、costal wiki、中文维基百科
- 条目：已处理 3313 / 待处理 2333；有 QA 的条目 178；QA 总计 2248

## 1. 集合统计

| 集合 | 条目 | 待处理 | 有 QA 条目 | QA 文件 | QA 条数 | 语言 | 页面类型 |
|---|---:|---:|---:|---:|---:|---|---|
| AMS Glossary of Meteorology | 2630 | 248 | 12 | 12 | 27 | {"en":12} | {"none":12} |
| COMET MetEd | 311 | 0 | 5 | 5 | 7 | {"en":5} | {"none":5} |
| NOAA JetStream | 134 | 0 | 15 | 15 | 213 | {"en":15} | {"none":14,"product_spec_page":1} |
| NOAA Resource Collections | 28 | 0 | 11 | 11 | 157 | {"en":11} | {"none":11} |
| costal wiki | 1829 | 1589 | 121 | 121 | 1671 | {"en":121} | {"none":121} |
| 中文维基百科 | 714 | 496 | 14 | 14 | 173 | {"zh":14} | {"none":14} |

## 2. 重复与 ID

- 规范问题完全重复组：**0**（冗余行 0）
- 跨条目完全重复组：**0**（冗余行 0）
- 跨集合完全重复组：**0**（冗余行 0）
- 同条目内完全重复组：0（冗余行 0）
- ID 冲突组：**0**（冗余行 0）
- 同条目内近重复对：0

## 3. 主定义顺序

- 有 QA 条目：178
- 严格首条为主定义：97；主定义后置：0；严格未找到主定义：81
- 宽松“首条即标题定义”：80；宽松首条非标题定义：72；带 missing_main_definition review：40
- 样例：
  - AMS Glossary of Meteorology|precipitation-area.md: first=`What is a precipitation area on a synoptic surface chart?`; main=`(none)`
  - COMET MetEd|00204 - Landfalling Fronts and Cyclones.md: first=`What effects can prefrontal conditions have on coastal flow and precipitation?`; main=`(none)`
  - COMET MetEd|01157 - NWP Essentials_ Precipitation and Clouds.md: first=`Why do convection and rainfall formation require parameterisation in numerical weather prediction mo`; main=`(none)`
  - COMET MetEd|01408 - Basic Satellite and NWP Integration.md: first=`Why must forecasters identify when NWP output diverges from observed conditions in the short-term ra`; main=`(none)`
  - COMET MetEd|10253 - Freezing Spray Science.md: first=`What is freezing spray?`; main=`(none)`
  - COMET MetEd|10328 - Satellite Analysis of Fog in Warm Water Areas.md: first=`What challenges are involved in identifying and monitoring fog over near-shore, offshore, and high s`; main=`(none)`
  - NOAA JetStream|Constant Pressure Charts_ 500 mb.md: first=`If meteorologists could examine only one upper air chart, which chart would be their top choice?`; main=`(none)`
  - NOAA JetStream|Detection, Warning, and Forecasting.md: first=`What information sources do tsunami warning center scientists depend on to detect and analyze earthq`; main=`(none)`

## 4. 独立分类信号（诊断）

> 独立正则/规则统计，用于发现残余风险，不等同于生成门禁，也不构成“类别为 0”的证明。

| 类别 | 命中行数 | 样例 |
|---|---:|---|
| compound_question | 15 | Argo计划: Argo剖面浮标测量的温度和电导率数据可用于计算哪些海水性质？；Argo计划: 典型Argo浮标的标体长度和顶部半球型帽子尺寸是多少？ |
| admin_policy_tourism_shipping | 13 | Hurricane Damage Potential: What does normalization of hurricane damage costs take into account?；Algae: What can a rapid increase in phytoplankton algae population lead to? |
| year_specific | 7 | Antifouling paints: What does the 2001 AFS Convention prohibit in self-polishing anti-fouling coatings?；Argus applications: What is the Eurotop (2018) overtopping manual based on? |
| data_access | 4 | Global Atmospheric Circulations: How does the uneven distribution of land and water affect air movement?；Tides: What factors add complexity to tidal patterns around the globe? |
| product_resource | 1 | Detection, Warning, and Forecasting: What information helps tsunami warning center scientists decide whether to adjust or cancel tsunami messages? |
| historical_event | 1 | A review of biodiversity-ecosystem function research: Why are field-observation studies limited in establishing biodiversity–ecosystem function relationships? |

## 5. 元数据 / Judge / 时间敏感性

- QA 行：2248；generator：{"llm":2248}
- model_id 分布：{"deepseek-v4.1-flash":2248}
- time_sensitivity：{"stable":2248}；缺失 0
- evidence 缺失：0；source.block_id 缺失：0
- LLM 行：2248；judgeCheck 存在：2248；缺失：0；七布尔+质量分均有效：2248
- judge 无效字段：{}；缺失质量分：0；质量分 <4：0

## 6. 语言 / 简繁 / 缩写

- 条目语言分布：{"en":164,"zh":14}；manifest 非 en/zh 条目 0
- 非 en/zh 文本信号行：0（独立停用词启发式；样例 ）
- 中文简繁检查：14 个中文条目，mismatch 0
- 缩写未展开信号：0

## 7. 被拒原因（manifest）

```json
{
  "judge_trivial": 135,
  "stability_organization_actor": 18,
  "raw:llm_judge_trivial": 116,
  "judge_timeless": 64,
  "gate_other": 47,
  "llm_not_answerable": 357,
  "judge_answerable": 4,
  "stability_relative_time": 54,
  "raw:llm_not_answerable": 174,
  "leakage": 40,
  "product_or_resource": 20,
  "math_lost": 14,
  "judge_self_contained": 5,
  "stability_specific_year": 84,
  "time_sensitivity": 38,
  "raw:llm_leakage": 40,
  "raw:llm_stability": 156,
  "raw:llm_product_or_resource": 20,
  "raw:math_lost": 13,
  "raw:llm_judge_not_timeless": 51,
  "raw:llm_judge_not_self_contained": 5,
  "raw:llm_judge_not_answerable": 2,
  "raw:llm_time_sensitivity": 37,
  "case_history": 29,
  "judge_other": 60,
  "raw:llm_case_history": 22,
  "raw:llm_judge_not_scientific": 38,
  "judge_unfaithful": 2,
  "evidence": 3,
  "policy_admin": 47,
  "data_access": 14,
  "compound_question": 2,
  "off_domain": 117,
  "tautology": 1,
  "invalid_json": 2,
  "sentence_incomplete": 5,
  "question_format": 1,
  "literature_credit": 3,
  "stability_other": 2,
  "raw:llm_judge_unfaithful": 2,
  "raw:llm_evidence": 3,
  "raw:llm_policy_admin": 21,
  "raw:llm_data_access": 14,
  "raw:llm_compound_question": 2,
  "raw:llm_off_domain": 117,
  "raw:llm_tautology": 1,
  "raw:llm_invalid_json": 2,
  "raw:llm_judge_unnatural": 1,
  "raw:llm_answer_sentence": 5,
  "raw:llm_question_format": 1,
  "raw:llm_literature_credit": 3,
  "site_observation": 1,
  "raw:llm_site_observation": 1,
  "raw:llm_judge_question_quality": 1
}
```

## 8. 模型配置（manifest 脱敏）

```json
[
  {
    "config": {
      "provider": "opencode-go",
      "endpoint": "https://opencode.ai/inference/go/openai/v1",
      "model_id": "deepseek-v4.1-flash",
      "judge_model_id": "deepseek-v4.1-flash",
      "verify": true
    },
    "manifests": 6
  }
]
```

## 9. Overview 布局静态检查

- 文件：`/Users/xsc/d/try/wiki/overview.md`（4057909 bytes）
- tables=178，50/50 colgroup=178，table-layout:fixed=178，cell wrappers=3708
- 所有表含 50/50 colgroup：true；所有表 fixed：true

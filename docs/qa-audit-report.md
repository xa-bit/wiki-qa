# QA 语料独立审计

- 生成时间：2026-12-18T01:30:43.970Z
- 审计范围：all
- 输出根：`/Users/xsc/d/try/wiki`
- 集合：AMS Glossary of Meteorology、COMET MetEd、NOAA JetStream、NOAA Resource Collections、costal wiki、中文维基百科
- 条目：已处理 3313 / 待处理 2333；有 QA 的条目 2421；QA 总计 10374

## 1. 集合统计

| 集合 | 条目 | 待处理 | 有 QA 条目 | QA 文件 | QA 条数 | 语言 | 页面类型 |
|---|---:|---:|---:|---:|---:|---|---|
| AMS Glossary of Meteorology | 2630 | 248 | 1812 | 1812 | 3699 | {"en":1812} | {"none":1812} |
| COMET MetEd | 311 | 0 | 171 | 171 | 268 | {"en":171} | {"none":171} |
| NOAA JetStream | 134 | 0 | 125 | 125 | 1911 | {"en":125} | {"none":124,"product_spec_page":1} |
| NOAA Resource Collections | 28 | 0 | 23 | 23 | 322 | {"en":23} | {"none":23} |
| costal wiki | 1829 | 1589 | 121 | 121 | 1671 | {"en":121} | {"none":121} |
| 中文维基百科 | 714 | 496 | 169 | 169 | 2503 | {"zh":166,"en":3} | {"none":169} |

## 2. 重复与 ID

- 规范问题完全重复组：**0**（冗余行 0）
- 跨条目完全重复组：**0**（冗余行 0）
- 跨集合完全重复组：**0**（冗余行 0）
- 同条目内完全重复组：0（冗余行 0）
- ID 冲突组：**0**（冗余行 0）
- 同条目内近重复对：10

## 3. 主定义顺序

- 有 QA 条目：2421
- 严格首条为主定义：1129；主定义后置：22；严格未找到主定义：1270
- 宽松“首条即标题定义”：1555；宽松首条非标题定义：797；带 missing_main_definition review：40
- 样例：
  - AMS Glossary of Meteorology|absolute-instability.md: first=`What is absolute instability in the atmosphere, as defined by a superadiabatic lapse rate?`; main=`(none)`
  - AMS Glossary of Meteorology|absolute-temperature-extremes.md: first=`What is a climatological record of temperature extremes?`; main=`(none)`
  - AMS Glossary of Meteorology|absolute-temperature-scale.md: first=`What is the absolute temperature scale also known as?`; main=`(none)`
  - AMS Glossary of Meteorology|accretion.md: first=`What is accretion in cloud physics?`; main=`(none)`
  - AMS Glossary of Meteorology|accumulated-temperature.md: first=`What is accumulated temperature, also called cumulative temperature, in Great Britain?`; main=`(none)`
  - AMS Glossary of Meteorology|actual-pressure.md: first=`What is actual pressure as measured at the level of the barometer?`; main=`(none)`
  - AMS Glossary of Meteorology|adiabatic-saturation-pressure.md: first=`What is adiabatic saturation pressure, also known as condensation pressure?`; main=`(none)`
  - AMS Glossary of Meteorology|advanced-microwave-sounding-unit.md: first=`What are the two components of the Advanced Microwave Sounding Unit (AMSU) instrument suite?`; main=`(none)`

## 4. 独立分类信号（诊断）

> 独立正则/规则统计，用于发现残余风险，不等同于生成门禁，也不构成“类别为 0”的证明。

| 类别 | 命中行数 | 样例 |
|---|---:|---|
| compound_question | 550 | absolute instability: What is mechanical instability, and what happens to air density in such a column?；acoustic pressure: What is the SI unit of acoustic pressure, and what other  |
| year_specific | 75 | African Easterly Wave: What are the period, horizontal wavelength, and amplitude location of African easterly waves?；air–earth conduction current: What is the magnitude of the air– |
| admin_policy_tourism_shipping | 48 | aerodrome meteorological minima: What are aerodrome meteorological minima?；all-weather airport: What is an all-weather airport? |
| organization_actor_definition | 45 | central forecasting office: What is a forecast office responsible for?；cloud etage: What are the cloud height ranges for the high, middle, and low etages in the WMO classification? |
| data_access | 37 | ball lightning: What is ball lightning, also called globe lightning?；natural synoptic season: What is a natural synoptic season? |
| acronym_unexpanded | 30 | conductivity–temperature–depth profiler: What is a conductivity–temperature–depth profiler (CTD)?；conductivity–temperature–depth profiler: What are the typical accuracies of a CTD  |
| product_resource | 19 | Detection, Warning, and Forecasting: What information helps tsunami warning center scientists decide whether to adjust or cancel tsunami messages?；Tsunami Preparedness and Mitigati |
| site_observation | 16 | actual pressure: Is actual pressure always the same as station pressure?；climatological station pressure: Why is climatological station pressure employed in climatic records? |
| formula_figure_reference | 15 | Constant Pressure Charts: 700 mb: What relative humidity values are represented by the contours on a 700 mb chart?；How radar works: How does Doppler radar indicate rotation in a st |
| historical_event | 7 | long wave: What angular wavenumber range is generally assigned to long waves?；lunitidal interval: What is the lunitidal interval, also called local establishment? |
| relative_time | 7 | 关于气候变化的科学共识: 科學界共識將近期全球暖化主要歸因於什麼？；北冰洋: 皮西亞斯所描述的零散海冰可能对应现今的什么？ |
| literature_credit | 2 | Taku wind: What is the Taku wind named after?；Basic Wave Patterns: Why are Omega blocks named after the Greek letter omega? |

## 5. 元数据 / Judge / 时间敏感性

- QA 行：10374；generator：{"llm":10374}
- model_id 分布：{"deepseek-v4.1-flash":10205,"deepseek-flash":169}
- time_sensitivity：{"stable":10374}；缺失 0
- evidence 缺失：0；source.block_id 缺失：0
- LLM 行：10374；judgeCheck 存在：2248；缺失：8126；七布尔+质量分均有效：2248
- judge 无效字段：{}；缺失质量分：0；质量分 <4：0

## 6. 语言 / 简繁 / 缩写

- 条目语言分布：{"en":2255,"zh":166}；manifest 非 en/zh 条目 0
- 非 en/zh 文本信号行：0（独立停用词启发式；样例 ）
- 中文简繁检查：166 个中文条目，mismatch 0
- 缩写未展开信号：30

## 7. 被拒原因（manifest）

```json
{
  "judge_trivial": 135,
  "stability_organization_actor": 18,
  "raw:llm_judge_trivial": 118,
  "judge_timeless": 64,
  "gate_other": 47,
  "llm_not_answerable": 357,
  "judge_answerable": 4,
  "stability_relative_time": 54,
  "raw:llm_not_answerable": 180,
  "leakage": 40,
  "product_or_resource": 20,
  "math_lost": 14,
  "judge_self_contained": 5,
  "stability_specific_year": 84,
  "time_sensitivity": 38,
  "raw:llm_leakage": 40,
  "raw:llm_stability": 156,
  "raw:llm_product_or_resource": 20,
  "raw:llm_gate_rejected": 1,
  "raw:math_lost": 14,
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

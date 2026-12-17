# 金标集（P2 评测）

## 目标

从跨集合回归输出中抽取约 100 条 QA，形成带人工标注字段的金标集，用于逐轮比较生成质量，而不再只看“全部通过格式门禁”。

## 抽样

```bash
cd "/Users/xsc/d/git project/wiki-qa"
npm run gold
# 等价于：node scripts/sample-gold-set.js
# 可选：--root /Users/xsc/d/try/wiki --out /Users/xsc/d/try/wiki/gold-set/gold-set.jsonl --target 100
```

- 数据来源：`/Users/xsc/d/try/wiki/<集合>/qa/qa-all.jsonl` 与同目录 `manifest.json`；优先读取 `all-wikis-manifest.json`（全量运行/整理汇总，Scholarpedia 已排除，空 Encyclopedia 自动跳过），无该文件时回退 `regression-manifest.json`。
- 当前输出不保留金标文件；如需人工标注，可运行 `npm run gold` 按需重新生成到 `/Users/xsc/d/try/wiki/gold-set/gold-set.jsonl`（100 条，6 个集合均衡分布：AMS 17 / COMET 17 / NOAA JetStream 17 / NOAA RC 17 / costal 16 / 中文 16）。
- 配额：先按集合均分基础份额，再把剩余配额按各集合可用 QA 数分配给仍有容量的集合（默认总数 100；QA 较少的集合全部纳入）。
- 选择：每个集合内按固定步长均匀抽样，确定性可复现。
- 重复运行时会按 `qa_id` 保留已填写的 `annotation` 字段。

输出字段（每行一个 JSON）：

| 字段 | 说明 |
|---|---|
| `gold_id` | `gold-001` 等金标序号 |
| `qa_id` | 原始 QA 行 `id` |
| `collection` / `title` | 所属 wiki 集合与条目标题 |
| `question` / `answer` | 待评 QA |
| `evidence_quotes` | 生成时记录的证据逐字片段 |
| `generator` / `model_id` / `judge_model_id` | 生成与复核模型 |
| `knowledge_type` / `time_sensitivity` | 生成标签 |
| `domain` / `aliases` | 条目领域打分与别名/全称 |
| `source` | 页面 URL、revid、section、block_id、paragraph_index、chunk 信息 |
| `annotation` | 人工标注字段（见下） |

## 标注字段

`annotation` 中 5 个布尔字段（初始为 `null`，标注时填 `true` / `false`）：

- `faithful`：答案的每个论断都能被给定原文/证据支持，无编造、无数字/单位/条件扭曲；
- `self_contained`：问题与答案脱离原文可独立理解，无悬空指代/未消解代词，答案以明确主体开头；
- `timeless`：测试稳定科学知识，不含新闻/机构行为/绑定年份的一次性事件/相对时间/现状表述；
- `non_trivial`：不是同义反复或零信息复述，提供定义、机制、关系、分类或定量知识；
- `domain_relevant`：属于海洋/海岸/气象/气候/水文等目标领域（对应条目领域打分 ≥2）。

辅助字段：`annotator`、`notes`、`annotated_at`。

## 统计

标注后运行：

```bash
node scripts/sample-gold-set.js --score
```

输出总条数、完成标注数、严格通过数（5 项全 true）、各字段通过/不通过计数与通过率。

## 验收口径

- 单轮回归不再以“formatCheck 全部通过”作为验收标准；
- 结合 `regression-manifest.json` 中各集合 `rejection_reason_counts`（含 `llm_not_answerable`、`time_sensitivity`、`stability_*`、`judge_timeless`、`judge_trivial`、`math_lost`、`skip_domain_filtered` 等）与金标集的字段通过率共同评估；
- 生成过程必须记录 `generator`、`model_id`、`knowledge_type`、`time_sensitivity`，便于按模型/标签分组比较。

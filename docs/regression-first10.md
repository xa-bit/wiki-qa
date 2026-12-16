# 前 10 条文件回归报告（Round 1：确定性基线）

> 本报告为 Round 1 确定性模板基线记录（51 QA），已归档于 `/Users/xsc/d/try/wiki/costal wiki/qa-round1-rules/`。Round 2 的 LLM 生成层与跨集合回归见 `docs/regression-collections.md` 与 `/Users/xsc/d/try/wiki/overview.md`。

Date: 2026-12-16
Source: `/Users/xsc/d/wiki/costal wiki`
Output: `/Users/xsc/d/try/wiki/costal wiki/qa`
Selection: filename ascending (code-point order), first 10 entries.

## 1. Before / after

| 指标 | 修改前 | 修改后 |
|---|---:|---:|
| 处理条目 | 10 | 10 |
| QA 文件 | 9 | 10 |
| 总 QA | 20 | 51 |
| 0 QA 条目 | 1（3,3'） | 0 |
| overview 部数 | 1（9 条目/20 QA） | 1（10 条目/51 QA，约 85 KB） |
| 问题是否含 `article/section` 模板 | 是 | 否 |
| 问题独立性/答案泄漏检查字段 | 无 | 全部有，51/51 通过 |
| 答案格式 | 若干 section 级超长答案 | 一段话一个答案（无空行） |
| 测试数 | 79 passed | 92 passed |

## 2. Per-file counts

| # | 条目 | 旧 QA | 新 QA | 变化 |
|---|---|---:|---:|---|
| 1 | 1,2-Dichloroethane | 2 | 5 | 定义 + 3 Notes 段 + 监管段 |
| 2 | 1,5,9 cyclododecatriene | 2 | 6 | 定义 + 4 Notes 段 + 监管段 |
| 3 | 2,4,6-Bromophenyl 1-2(2,3-dibromo-2-methylpropyl) | 2 | 3 | 定义 + Notes + 监管段 |
| 4 | 2,4,6-tri-tert-butylphenol | 2 | 5 | 定义 + 3 Notes 段 + 监管段 |
| 5 | 2-propenoic acid, (pentabromo)methyl ester | 2 | 4 | 定义 + 2 Notes 段 + 监管段 |
| 6 | 3,3'-(ureylenedimethylene)bis(3,5,5-trimethylcyclohexyl) diisocyanate | 0 | 1 | 监管事实短段保留 |
| 7 | 4-(dimethylbutylamino)diphenylamin | 2 | 6 | 定义 + 4 Notes 段 + 监管段 |
| 8 | A review of biodiversity-ecosystem function research | 5 | 12 | lead 2 段 + 章节 10 段 |
| 9 | ACCOBAMS | 2 | 7 | 定义 + 6 个 provision 段 |
| 10 | AE-941 | 1 | 2 | 荷兰语 lead 2 段 |
| | **合计** | **20** | **51** | |

## 3. Rule validation (same files)

- 51 QA rows, 51 unique IDs/questions.
- 51/51 `formatCheck.ok`, 51/51 `answerFormatCheck.ok`, 51/51 `leakageCheck.ok`.
- No question contains `article/passage/chapter/section/figure/table` source navigation.
- No answer contains `\n\n` (one paragraph per QA).
- Definition/lead/section source fields and `source.block_id` all present.
- `qa-all.jsonl` = 51 rows; 10 per-entry QA files.
- overview: 1 part (`overview1.md`, 10 entries, 51 QA); `overview.md` index; no 0-QA skip list.
- No LLM before/after; output still has no `thinking` field.

Representative questions after the change:

- `What is 4-(dimethylbutylamino)diphenylamine (6PPD)?`
- `What is the environmental fate and persistence of 1,2-dichloroethane?`
- `What criticisms were raised about laboratory experiments in biodiversity-ecosystem function research?`
- `What obligations does ACCOBAMS establish?`
- `Under what conditions may exceptions be granted under ACCOBAMS?`

## 4. Commands

```bash
cd "/Users/xsc/d/git project/wiki-qa"
npm test
node scripts/run-wiki-qa.js --input "/Users/xsc/d/wiki/costal wiki" --limit 10 --overwrite
node scripts/regress-first10.js --input "/Users/xsc/d/wiki/costal wiki" --limit 10
```

Final test record (including raw logs): `/Users/xsc/d/try/wiki/costal wiki/qa/test-record.md`.

## 5. Full-corpus dry run (for context)

- 1,829 files → 19,412 QA, 43 entries with no retained QA.
- 954 answer paragraphs rejected by the strict answer source/citation check (not included in QA).
- Overview dry run: 1,786 QA entries → 567 parts; max part file ~106 KB.

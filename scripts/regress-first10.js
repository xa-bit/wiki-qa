"use strict";

/**
 * 回归检查：对当前输出目录中的前 N 条（默认前 10 条）QA 做规则验收。
 * 用法：node scripts/regress-first10.js --input "/Users/xsc/d/wiki/costal wiki" [--output <qa目录>] [--limit 10]
 * 读取已有 manifest / QA 输出，不重新抽取。
 */

const fs = require("fs");
const path = require("path");
const pipeline = require("../server/pipeline");

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") args.help = true;
    else if (a.startsWith("--")) args[a.slice(2)] = argv[++i];
    else if (!args.input) args.input = a;
  }
  return args;
}

function main() {
  const a = parseArgs(process.argv.slice(2));
  if (a.help) {
    console.log("用法: node scripts/regress-first10.js --input <wiki集合> [--output <qa目录>] [--limit 10]");
    return;
  }
  if (!a.input) {
    console.error("缺少 --input <wiki集合>");
    process.exitCode = 1;
    return;
  }
  const input = pipeline.resolveInput(a.input);
  const outDir = a.output ? path.resolve(a.output) : pipeline.defaultOutputDir(input);
  const limit = a.limit != null ? Number(a.limit) || 10 : 10;
  const manifest = JSON.parse(fs.readFileSync(path.join(outDir, "manifest.json"), "utf8"));
  const all = pipeline.readJsonlIfExists(path.join(outDir, "qa-all.jsonl"));
  const problems = [];
  const check = (name, cond, detail) => {
    if (!cond) problems.push({ name, detail: detail || "" });
  };

  check("manifest processed", manifest.processed_files === limit, String(manifest.processed_files));
  check("manifest entries", manifest.entries.length === limit, String(manifest.entries.length));
  check("qa rows", all.length === manifest.qa_total, `${all.length} != ${manifest.qa_total}`);
  check("unique ids", new Set(all.map((r) => r.id)).size === all.length);
  check("unique questions", new Set(all.map((r) => String(r.question).toLowerCase())).size === all.length);
  check("no thinking", !all.some((r) => Object.keys(r).some((k) => /think/i.test(k))));
  check("question format", all.every((r) => r.formatCheck && r.formatCheck.ok), JSON.stringify(all.filter((r) => !r.formatCheck || !r.formatCheck.ok).slice(0, 2)));
  check("answer format", all.every((r) => r.answerFormatCheck && r.answerFormatCheck.ok), JSON.stringify(all.filter((r) => !r.answerFormatCheck || !r.answerFormatCheck.ok).slice(0, 2)));
  check("question leakage", all.every((r) => r.leakageCheck && r.leakageCheck.ok), JSON.stringify(all.filter((r) => !r.leakageCheck || !r.leakageCheck.ok).slice(0, 2)));
  check("one paragraph per answer", all.every((r) => !/\n\s*\n/.test(r.answer)), JSON.stringify(all.filter((r) => /\n\s*\n/.test(r.answer)).slice(0, 2)));
  check("no source-dependent question", !all.some((r) => /\b(?:according to|in|from)\s+the\s+(?:passage|text|article|chapter|section|figure|table)\b/i.test(r.question)));
  check("overview index exists", fs.existsSync(path.join(outDir, "overview.md")));
  check("overview part budget", manifest.overview && manifest.overview.max_entries <= 30 && manifest.overview.max_chars <= 150000, JSON.stringify(manifest.overview));

  console.log(`回归检查：${outDir}`);
  console.log(`条目 ${manifest.processed_files} · QA ${all.length} · QA 文件 ${manifest.qa_files} · overview ${manifest.overview ? manifest.overview.part_count : 0} 部`);
  console.log("");
  console.log("条目 | 语言 | QA | 跳过原因");
  for (const e of manifest.entries) {
    console.log(`- ${e.title} | ${e.language} | ${e.qa_count} | ${(e.skip_reasons || []).join(", ") || "-"}`);
  }
  if (problems.length) {
    console.error("\nFAIL:");
    for (const p of problems) console.error(`- ${p.name}${p.detail ? ": " + p.detail : ""}`);
    process.exitCode = 1;
  } else {
    console.log("\nPASS: 全部规则检查通过");
  }
}

main();

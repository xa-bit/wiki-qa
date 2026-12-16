"use strict";

/**
 * 重新生成 overview.md / overviewN.md（不重算 QA）。
 * 用法：node scripts/export-overview.js --input <wiki集合> [--output <qa目录>]
 * 或：  npm run overview -- --input "/Users/xsc/d/wiki/costal wiki"
 */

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

async function main() {
  const a = parseArgs(process.argv.slice(2));
  if (a.help) {
    console.log(`用法: node scripts/export-overview.js --input <wiki集合> [--output <qa目录>]`);
    return;
  }
  if (!a.input) {
    console.error("缺少 --input <wiki集合>");
    process.exitCode = 1;
    return;
  }
  try {
    const r = pipeline.generateOverviews({ inputRoot: a.input, outputDir: a.output || "" });
    console.log(`输出目录: ${r.outputDir}`);
    console.log(`overview: ${r.overview.index}（${r.overview.part_count} 部，${r.overview.qa_total} QA）`);
    console.log(`manifest: ${r.manifestPath}`);
  } catch (e) {
    console.error("失败: " + e.message);
    process.exitCode = 1;
  }
}

main();

"use strict";

/**
 * wiki-qa 文件扫描、默认输出目录与处理编排（零依赖、确定性）。
 *
 * 输入约定：一个 wiki 集合目录（如 /d/wiki/costal wiki），其下通常有
 *   markdown/   ← 需要处理的条目（*.md）
 *   manifest.json（可选：title/url/revid）
 *   wikitext/   （原始源，不处理）
 *
 * 默认输出：若源目录位于 <base>/wiki/<集合> 且 <base>/try 存在，镜像到
 *   <base>/try/wiki/<集合>/qa
 * 否则默认 <集合目录>/qa。显式 outputDir 优先。
 */

const fs = require("fs");
const path = require("path");

const { extractWikiQAs, buildQaRows, extractSourceBlocks } = require("./wiki");
const { extractWikiQAsLlm } = require("./llm-qa");
const { writeOverviews } = require("./overview");

function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function readJsonIfExists(p) {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return null;
  }
}

/**
 * 解析输入根目录。返回 {inputRoot, wikiRoot, markdownDir}。
 * 若传入 /d/wiki 且其中只有一个含 markdown/ 的集合，自动定位到该集合。
 */
function resolveInput(inputRoot) {
  const raw = String(inputRoot || "").trim();
  if (!raw) throw new Error("未提供 wiki 输入目录");
  let abs = path.resolve(raw);
  if (!isDir(abs)) throw new Error("输入目录不存在: " + abs);

  let wikiRoot = abs;
  let markdownDir = path.join(abs, "markdown");

  if (!isDir(markdownDir)) {
    // 输入本身就是 markdown 目录
    if (path.basename(abs).toLowerCase() === "markdown" && isDir(abs)) {
      markdownDir = abs;
      wikiRoot = path.dirname(abs);
    } else {
      // 自动在下一层寻找唯一集合
      let children = [];
      try {
        children = fs
          .readdirSync(abs, { withFileTypes: true })
          .filter((e) => e.isDirectory() && !e.name.startsWith(".") && e.name !== "node_modules")
          .map((e) => path.join(abs, e.name));
      } catch {
        children = [];
      }
      const withMarkdown = children.filter((c) => isDir(path.join(c, "markdown")));
      if (withMarkdown.length === 1) {
        wikiRoot = withMarkdown[0];
        markdownDir = path.join(wikiRoot, "markdown");
      } else if (withMarkdown.length > 1) {
        throw new Error(`输入目录下有 ${withMarkdown.length} 个 wiki 集合，请直接选择其中一个（例如 ${withMarkdown[0]}）`);
      } else if (fs.readdirSync(abs).some((f) => /\.md$/i.test(f))) {
        // 直接包含 md 的目录
        markdownDir = abs;
        wikiRoot = abs;
      } else {
        throw new Error("未找到 markdown/ 目录或 .md 文件: " + abs);
      }
    }
  }
  return { inputRoot: abs, wikiRoot, markdownDir };
}

/** 默认输出目录约定 */
function defaultOutputDir(input) {
  const wikiRoot = input && input.wikiRoot ? input.wikiRoot : path.resolve(String(input || ""));
  const parent = path.dirname(wikiRoot);
  const grand = path.dirname(parent);
  if (path.basename(parent) === "wiki" && isDir(path.join(grand, "try"))) {
    return path.join(grand, "try", "wiki", path.basename(wikiRoot), "qa");
  }
  return path.join(wikiRoot, "qa");
}

function loadManifest(input) {
  const candidates = [
    path.join(input.wikiRoot, "manifest.json"),
    path.join(path.dirname(input.wikiRoot), "manifest.json"),
    path.join(input.markdownDir, "manifest.json"),
  ];
  for (const p of candidates) {
    const m = readJsonIfExists(p);
    if (m && Array.isArray(m.entries)) return { path: p, data: m };
  }
  return { path: null, data: null };
}

function manifestMap(manifest, wikiRoot) {
  const map = new Map();
  if (!manifest || !manifest.data) return map;
  for (const e of manifest.data.entries || []) {
    const md = (e.files && e.files.markdown) || e.markdown;
    if (!md) continue;
    const abs = path.resolve(wikiRoot, md);
    map.set(abs, e);
    map.set(path.basename(md), e);
  }
  return map;
}

/** 按文件名码点序列出 markdown 条目（与 Node readdir 的自然排序一致） */
function listMarkdownFiles(input) {
  let names = [];
  try {
    names = fs.readdirSync(input.markdownDir).filter((f) => /\.md$/i.test(f));
  } catch (e) {
    throw new Error("无法读取 markdown 目录: " + e.message);
  }
  names.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return names;
}

function safeFileStem(name) {
  return String(name || "")
    .replace(/\.md$/i, "")
    .replace(/[\\/:*?"<>|]/g, "_")
    .trim();
}

async function extractArticle(md, opts, llmConfig) {
  if (llmConfig && llmConfig.enabled) {
    return extractWikiQAsLlm(md, opts, llmConfig);
  }
  return extractWikiQAs(md, opts);
}

function stripModelConfig(m) {
  if (!m) return null;
  return {
    name: m.name || "",
    provider: m.provider || "",
    endpoint: m.endpoint || "",
    modelId: m.modelId || "",
    modelName: m.modelName || "",
    temperature: m.temperature,
    maxTokens: m.maxTokens,
    reasoningId: m.reasoningId || "",
  };
}

function publicLlmConfig(llm) {
  if (!llm) return null;
  return {
    enabled: !!llm.enabled,
    reason: llm.reason || "",
    concurrency: llm.concurrency,
    verify: !!llm.verify,
    fallbackToRules: llm.fallbackToRules !== false,
    generator: stripModelConfig(llm.generator),
    judge: llm.verify ? stripModelConfig(llm.judge) : null,
  };
}

function defaultOptions() {
  return {
    language: "all",
    includeDefinitions: true,
    includeLead: true,
    includeSections: true,
    includeGlossary: true,
    minDefinitionChars: 10,
    minLeadChars: 200,
    minSectionChars: 80,
    minTermChars: 30,
    maxAnswerChars: 3000,
    maxQaPerArticle: 0,
    questionLanguage: "auto",
  };
}

function readEntry(input, fileName, manifestByPath, options) {
  const abs = path.join(input.markdownDir, fileName);
  const relFile = path.relative(input.wikiRoot, abs).split(path.sep).join("/");
  const md = fs.readFileSync(abs, "utf8");
  const manifestEntry = manifestByPath.get(abs) || manifestByPath.get(fileName) || null;
  const result = extractWikiQAs(md, {
    fileStem: fileName.replace(/\.md$/i, ""),
    relFile,
    fileAbs: abs,
    manifestEntry,
    options,
  });
  const rows = buildQaRows(result, { relFile });
  return {
    title: result.title,
    language: result.language,
    questionLanguage: result.questionLanguage,
    file: fileName,
    abs,
    relFile,
    bytes: Buffer.byteLength(md),
    qaCount: result.qas.length,
    qaKinds: result.stats,
    skipReasons: result.skipReasons,
    qas: result.qas,
    rows,
    blocks: extractSourceBlocks(md),
    source: result.source,
    stats: result.stats,
    rejected: result.rejectedParagraphs || [],
    llm: result.llm || null,
  };
}

async function readEntryAsync(input, fileName, manifestByPath, options, llmConfig) {
  const abs = path.join(input.markdownDir, fileName);
  const relFile = path.relative(input.wikiRoot, abs).split(path.sep).join("/");
  const md = fs.readFileSync(abs, "utf8");
  const manifestEntry = manifestByPath.get(abs) || manifestByPath.get(fileName) || null;
  const result = await extractArticle(
    md,
    {
      fileStem: fileName.replace(/\.md$/i, ""),
      relFile,
      fileAbs: abs,
      manifestEntry,
      options,
    },
    llmConfig
  );
  const rows = buildQaRows(result, { relFile });
  return {
    title: result.title,
    language: result.language,
    questionLanguage: result.questionLanguage,
    file: fileName,
    abs,
    relFile,
    bytes: Buffer.byteLength(md),
    qaCount: result.qas.length,
    qaKinds: result.stats,
    skipReasons: result.skipReasons,
    qas: result.qas,
    rows,
    blocks: extractSourceBlocks(md),
    source: result.source,
    stats: result.stats,
    rejected: result.rejectedParagraphs || [],
    llm: result.llm || null,
  };
}

function analyzeEntry(input, fileName, manifestByPath, options) {
  const e = readEntry(input, fileName, manifestByPath, options);
  return {
    title: e.title,
    language: e.language,
    questionLanguage: e.questionLanguage,
    file: e.file,
    relFile: e.relFile,
    bytes: e.bytes,
    qaCount: e.qaCount,
    qaKinds: e.stats,
    skipReasons: e.skipReasons,
    rejectedCount: (e.rejected || []).length,
  };
}

function scanInput({ inputRoot, options, limit = 0 } = {}) {
  const input = resolveInput(inputRoot);
  const manifest = loadManifest(input);
  const map = manifestMap(manifest, input.wikiRoot);
  const files = listMarkdownFiles(input);
  const chosen = limit > 0 ? files.slice(0, limit) : files;
  const entries = chosen.map((f) => analyzeEntry(input, f, map, { ...defaultOptions(), ...(options || {}) }));
  const outputDir = defaultOutputDir(input);
  return {
    inputRoot: input.inputRoot,
    wikiRoot: input.wikiRoot,
    markdownDir: input.markdownDir,
    manifestPath: manifest.path,
    outputDir,
    totalFiles: files.length,
    selectedFiles: chosen.length,
    entries,
    summary: {
      withQa: entries.filter((e) => e.qaCount > 0).length,
      skipped: entries.filter((e) => e.qaCount === 0).length,
      qaTotal: entries.reduce((n, e) => n + e.qaCount, 0),
    },
  };
}

async function previewEntry({ inputRoot, fileName, options, llm = null }) {
  const input = resolveInput(inputRoot);
  const manifest = loadManifest(input);
  const map = manifestMap(manifest, input.wikiRoot);
  const abs = path.join(input.markdownDir, fileName);
  if (!isFile(abs)) throw new Error("wiki 条目不存在: " + fileName);
  const e = await readEntryAsync(input, fileName, map, { ...defaultOptions(), ...(options || {}) }, llm);
  return {
    inputRoot: input.inputRoot,
    wikiRoot: input.wikiRoot,
    file: fileName,
    relFile: e.relFile,
    title: e.title,
    language: e.language,
    questionLanguage: e.questionLanguage,
    source: e.source,
    stats: e.stats,
    skipReasons: e.skipReasons,
    rejectedParagraphs: e.rejected,
    llm: e.llm,
    qas: e.qas,
  };
}

function writeJsonl(file, rows) {
  fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : ""), "utf8");
}

function readJsonlIfExists(file) {
  const rows = [];
  try {
    for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
      const t = line.trim();
      if (!t) continue;
      try {
        rows.push(JSON.parse(t));
      } catch {
        /* skip bad line */
      }
    }
  } catch {
    return [];
  }
  return rows;
}

/**
 * 处理一个 wiki 集合：逐条提取 QA，写出 <stem>-qa.jsonl，可选 qa-all.jsonl，并写 manifest.json。
 * @param {object} p {inputRoot, outputDir, options, limit, overwrite, writeCombined, log, onProgress}
 */
async function processInput({
  inputRoot,
  outputDir = "",
  options = {},
  limit = 0,
  overwrite = false,
  writeCombined = true,
  writeOverview = true,
  llm = null,
  files: selectedFiles = null,
  log = () => {},
  onProgress = () => {},
} = {}) {
  const input = resolveInput(inputRoot);
  const opts = { ...defaultOptions(), ...(options || {}) };
  const outDir = String(outputDir || "").trim() ? path.resolve(String(outputDir).trim()) : defaultOutputDir(input);
  fs.mkdirSync(outDir, { recursive: true });
  const manifest = loadManifest(input);
  const map = manifestMap(manifest, input.wikiRoot);
  const files = listMarkdownFiles(input);
  let chosen;
  if (Array.isArray(selectedFiles) && selectedFiles.length) {
    const lookup = new Map();
    for (const f of files) {
      lookup.set(f, f);
      lookup.set(f.replace(/\.md$/i, ""), f);
    }
    chosen = [];
    for (const want of selectedFiles) {
      const hit = lookup.get(String(want)) || lookup.get(String(want) + ".md");
      if (!hit) throw new Error(`指定的 wiki 条目不存在: ${want}`);
      if (!chosen.includes(hit)) chosen.push(hit);
    }
  } else {
    chosen = limit > 0 ? files.slice(0, limit) : files;
  }
  const startedAt = new Date().toISOString();
  const entries = [];
  const overviewEntries = [];
  const allRows = [];
  let qaFiles = 0;
  let qaTotal = 0;

  log(`输入集合: ${input.wikiRoot}`);
  log(`markdown 目录: ${input.markdownDir}`);
  log(`输出目录: ${outDir}`);
  if (llm && llm.enabled) {
    log(`生成方式: LLM（${(llm.generator && (llm.generator.modelId || llm.generator.modelName)) || "未命名模型"}，并发 ${llm.concurrency || 1}${llm.verify ? "，含复核" : ""}）`);
  } else {
    log(`生成方式: 确定性规则基线${llm && llm.reason ? `（LLM 未启用：${llm.reason}）` : ""}`);
  }
  log(`条目总数 ${files.length}，本次处理 ${chosen.length} 条${Array.isArray(selectedFiles) && selectedFiles.length ? "（按指定条目）" : limit > 0 ? `（前 ${limit} 条，按文件名排序）` : "（全部）"}`);

  for (let i = 0; i < chosen.length; i++) {
    const f = chosen[i];
    const stem = safeFileStem(f);
    const qaFile = path.join(outDir, stem + "-qa.jsonl");
    let item;
    try {
      item = await readEntryAsync(input, f, map, opts, llm);
    } catch (e) {
      entries.push({
        title: f.replace(/\.md$/i, ""),
        source_file: f,
        rel_file: path.relative(input.wikiRoot, path.join(input.markdownDir, f)).split(path.sep).join("/"),
        qa_file: null,
        qa_count: 0,
        language: "",
        skip_reasons: ["parse_error:" + e.message],
        error: e.message,
      });
      log(`✗ ${f}: ${e.message}`);
      onProgress({ i: i + 1, total: chosen.length, file: f, qaCount: 0 });
      await new Promise((r) => setImmediate(r));
      continue;
    }

    let rows = item.rows;
    let existed = isFile(qaFile);
    let skipExisting = false;
    if (rows.length && existed && !overwrite) {
      // 默认续跑：不覆盖已有结果；读取已有行用于合并/manifest。
      const existingRows = readJsonlIfExists(qaFile);
      if (existingRows.length) {
        rows = existingRows;
        skipExisting = true;
      }
    }
    if (rows.length) {
      if (!skipExisting) writeJsonl(qaFile, rows);
      qaFiles++;
      qaTotal += rows.length;
      allRows.push(...rows);
      log(`${skipExisting ? "↷" : "✔"} ${f} → ${rows.length} QA${skipExisting ? "（已存在，跳过覆盖）" : `：${path.basename(qaFile)}`}`);
    } else {
      // 0 QA：不写空文件；overwrite 且旧文件存在时清除陈旧产物
      if (existed && overwrite) {
        try {
          fs.unlinkSync(qaFile);
        } catch {
          /* ignore */
        }
      }
      log(`○ ${f} → 0 QA，跳过（${item.skipReasons.join(", ") || "no_extractable_content"}）`);
    }
    if ((item.rejected || []).length) {
      log(`↯ ${f}: ${item.rejected.length} 个段落被拒/跳过（见 overview 与 manifest）`);
    }

    entries.push({
      title: item.title,
      source_file: f,
      rel_file: item.relFile,
      qa_file: rows.length ? path.basename(qaFile) : null,
      qa_count: rows.length,
      language: item.language,
      question_language: item.questionLanguage,
      source_url: item.source.url || "",
      revid: item.source.revid || null,
      skip_reasons: item.skipReasons || [],
      qa_kinds: item.stats,
      generator: (rows[0] && rows[0].source && rows[0].source.generator) || (llm && llm.enabled ? "llm" : "rules"),
      rejected_count: (item.rejected || []).length,
      rejected_paragraphs: (item.rejected || []).map((r) => ({
        section: r.section || "",
        block_id: r.block_id || "",
        paragraph_index: r.paragraph_index != null ? r.paragraph_index : null,
        reason: r.reason || "",
        text: String(r.text || "").slice(0, 200),
      })),
      llm: item.llm || null,
    });
    overviewEntries.push({
      title: item.title,
      language: item.language,
      relFile: item.relFile,
      file: f,
      source: item.source,
      rows,
      blocks: item.blocks || [],
      skipReasons: item.skipReasons || [],
      rejected: item.rejected || [],
      stats: item.stats,
      llm: item.llm || null,
    });
    onProgress({ i: i + 1, total: chosen.length, file: f, qaCount: rows.length });
    await new Promise((r) => setImmediate(r));
  }

  let combinedPath = null;
  if (writeCombined) {
    combinedPath = path.join(outDir, "qa-all.jsonl");
    writeJsonl(combinedPath, allRows);
    log(`合并文件: ${combinedPath}（${allRows.length} QA）`);
  }

  let overview = null;
  if (writeOverview) {
    try {
      const collection = /costal|coastal/i.test(path.basename(input.wikiRoot)) ? "Coastal Wiki" : path.basename(input.wikiRoot);
      const ov = writeOverviews({
        entries: overviewEntries,
        outputDir: outDir,
        collection,
      });
      overview = {
        index: path.basename(ov.indexPath),
        parts: ov.partPaths.map((p) => path.basename(p)),
        part_count: ov.partCount,
        entries: ov.entries,
        qa_total: ov.qaTotal,
        max_entries: ov.maxEntries,
        max_chars: ov.maxChars,
      };
      log(`overview: ${ov.indexPath}（${ov.partCount} 部，每部 ≤${ov.maxEntries} 条目/≤${ov.maxChars} 字符）`);
    } catch (e) {
      overview = { error: e.message };
      log(`overview 生成失败: ${e.message}`);
    }
  }

  const manifestOut = {
    generator: "wiki-qa",
    schema: "wiki-qa/v1",
    generated_at: new Date().toISOString(),
    started_at: startedAt,
    input_root: input.inputRoot,
    wiki_root: input.wikiRoot,
    markdown_dir: input.markdownDir,
    source_manifest: manifest.path,
    output_dir: outDir,
    options: opts,
    limit: limit || 0,
    selected_files: Array.isArray(selectedFiles) && selectedFiles.length ? chosen : null,
    llm: publicLlmConfig(llm),
    total_files: files.length,
    processed_files: chosen.length,
    qa_files: qaFiles,
    qa_total: qaTotal,
    combined_file: combinedPath ? path.basename(combinedPath) : null,
    overview,
    entries,
  };
  const manifestPath = path.join(outDir, "manifest.json");
  fs.writeFileSync(manifestPath, JSON.stringify(manifestOut, null, 2) + "\n", "utf8");
  log(`manifest: ${manifestPath}`);

  return {
    ok: true,
    inputRoot: input.inputRoot,
    wikiRoot: input.wikiRoot,
    markdownDir: input.markdownDir,
    outputDir: outDir,
    processedFiles: chosen.length,
    totalFiles: files.length,
    qaFiles,
    qaTotal,
    combinedPath,
    manifestPath,
    overview,
    entries,
    overviewEntries,
    options: opts,
    llm: publicLlmConfig(llm),
  };
}


/**
 * 只重新生成 overview*.md（读取现有 manifest / QA 文件，不重新抽取 QA）。
 * 适用于手工编辑/清理 QA 后刷新审阅总览。
 */
function generateOverviews({ inputRoot, outputDir = "", log = () => {} } = {}) {
  const input = resolveInput(inputRoot);
  const outDir = String(outputDir || "").trim() ? path.resolve(String(outputDir).trim()) : defaultOutputDir(input);
  const manifestPath = path.join(outDir, "manifest.json");
  const manifest = readJsonIfExists(manifestPath);
  if (!manifest || !Array.isArray(manifest.entries)) {
    throw new Error("未找到可用的 manifest.json（请先运行抽取）: " + manifestPath);
  }
  const entries = manifest.entries.map((e) => {
    let rows = [];
    if (e.qa_file) {
      rows = readJsonlIfExists(path.join(outDir, e.qa_file));
    }
    let blocks = [];
    if (e.source_file) {
      const abs = path.join(input.markdownDir, e.source_file);
      if (isFile(abs)) blocks = extractSourceBlocks(fs.readFileSync(abs, "utf8"));
    }
    return {
      title: e.title || String(e.source_file || "").replace(/\.md$/i, ""),
      language: e.language || "",
      relFile: e.rel_file || (e.source_file ? "markdown/" + e.source_file : ""),
      file: e.source_file || "",
      source: { url: e.source_url || "", revid: e.revid || null },
      rows,
      blocks,
      skipReasons: e.skip_reasons || [],
      rejected: e.rejected_paragraphs || [],
      stats: e.qa_kinds || {},
      llm: e.llm || null,
    };
  });
  const collection = /costal|coastal/i.test(path.basename(input.wikiRoot)) ? "Coastal Wiki" : path.basename(input.wikiRoot);
  const ov = writeOverviews({ entries, outputDir: outDir, collection });
  const info = {
    index: path.basename(ov.indexPath),
    parts: ov.partPaths.map((p) => path.basename(p)),
    part_count: ov.partCount,
    entries: ov.entries,
    qa_total: ov.qaTotal,
    max_entries: ov.maxEntries,
    max_chars: ov.maxChars,
  };
  manifest.overview = info;
  manifest.overview_regenerated_at = new Date().toISOString();
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
  log(`overview 已重新生成：${ov.indexPath}（${ov.partCount} 部）`);
  return { outputDir: outDir, manifestPath, overview: info };
}

module.exports = {
  resolveInput,
  defaultOutputDir,
  loadManifest,
  manifestMap,
  listMarkdownFiles,
  safeFileStem,
  defaultOptions,
  readEntry,
  readEntryAsync,
  extractArticle,
  publicLlmConfig,
  analyzeEntry,
  scanInput,
  previewEntry,
  writeJsonl,
  readJsonlIfExists,
  processInput,
  generateOverviews,
};

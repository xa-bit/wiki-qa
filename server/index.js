"use strict";

/**
 * wiki-qa Web 服务（零依赖，仅 Node 内置模块），默认端口 3223。
 *
 * 单集合工作流：
 *   选择 wiki 集合（含 markdown/）→ 扫描条目 → 预览/处理 → 输出
 *   <集合>/qa/<条目>-qa.jsonl + qa-all.jsonl（可选）+ manifest.json
 *
 * 可选 LLM 生成层（llm-qa.js）+ 确定性门禁；--no-llm 使用确定性模板基线。
 * 不生成 thinking 字段。
 */

const http = require("http");
const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");

const { DEFAULT_SETTINGS, DEFAULT_OPTIONS, MODEL_PROVIDERS, loadState, saveState, sanitizeSettings, resolveLlmConfig } = require("./state");
const pipeline = require("./pipeline");
const llmClient = require("./llm");

const PORT = Number(process.env.PORT) || 3223;
const ROOT = path.resolve(__dirname, "..");
const WEB_DIR = path.join(ROOT, "web");

const state = loadState();
const jobs = new Map();
let jobSeq = 0;
let activeJobId = null;

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > 16 * 1024 * 1024) {
        reject(new Error("请求体过大"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new Error("请求体不是合法 JSON"));
      }
    });
    req.on("error", reject);
  });
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".jsonl": "application/x-ndjson; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function serveStatic(req, res, pathname) {
  const rel = pathname === "/" ? "index.html" : pathname.slice(1);
  const file = path.normalize(path.join(WEB_DIR, rel));
  if (file !== WEB_DIR && !file.startsWith(WEB_DIR + path.sep)) {
    res.writeHead(403);
    return res.end("Forbidden");
  }
  fs.readFile(file, (err, content) => {
    if (err) {
      res.writeHead(404);
      return res.end("Not Found");
    }
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
    res.end(content);
  });
}

function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function readJsonl(file) {
  const rows = [];
  let bad = 0;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    try {
      rows.push(JSON.parse(t));
    } catch {
      bad++;
    }
  }
  return { rows, bad };
}

function newJob(payload) {
  const id = String(++jobSeq) + "-" + Date.now().toString(36);
  const job = {
    id,
    running: true,
    startedAt: new Date().toISOString(),
    logs: [],
    progress: { current: 0, total: payload.limit || 0, file: "" },
    result: null,
    error: null,
  };
  jobs.set(id, job);
  while (jobs.size > 20) jobs.delete(jobs.keys().next().value);
  return job;
}

function jobLog(job, line) {
  const text = String(line == null ? "" : line).slice(0, 1000);
  job.logs.push(text);
  try {
    console.log("  [" + job.id + "] " + text);
  } catch {
    /* ignore */
  }
}

async function runJob(job, payload) {
  try {
    const result = await pipeline.processInput({
      inputRoot: payload.inputRoot,
      outputDir: payload.outputDir,
      options: payload.options,
      limit: payload.limit,
      overwrite: payload.overwrite,
      writeCombined: payload.writeCombined,
      writeOverview: payload.writeOverview,
      llm: payload.llm || null,
      files: payload.files || null,
      log: (line) => jobLog(job, line),
      onProgress: (p) => {
        job.progress = { current: p.i, total: p.total, file: p.file, qaCount: p.qaCount };
      },
    });
    job.running = false;
    job.result = result;
    jobLog(job, `完成：${result.processedFiles} 条已检查，${result.qaFiles} 个 QA 文件，共 ${result.qaTotal} 个 QA`);
    activeJobId = null;
  } catch (e) {
    job.running = false;
    job.error = e.message || String(e);
    jobLog(job, "失败：" + job.error);
    activeJobId = null;
  }
}

async function handleApi(req, res, pathname, body) {
  if (pathname === "/api/info") {
    return sendJson(res, 200, {
      ok: true,
      name: "wiki-qa",
      port: PORT,
      schema: "wiki-qa/v1",
      defaults: DEFAULT_SETTINGS,
      defaultOptions: DEFAULT_OPTIONS,
      providers: MODEL_PROVIDERS,
      note: "可选 LLM 生成层（OpenAI 兼容接口）+ 确定性门禁（evidence 逐字校验/自含性/格式/引用/泄漏）；--no-llm 为确定性模板基线；不生成 thinking 字段。",
    });
  }

  if (pathname === "/api/settings") {
    if (req.method === "GET") return sendJson(res, 200, { ok: true, settings: state.settings });
    const s = body.settings && typeof body.settings === "object" ? body.settings : null;
    if (!s) return sendJson(res, 400, { error: "缺少 settings" });
    // 前端目前只提交 primary 模型；保留本地已有 judge 配置（含 API Key）避免被默认值覆盖。
    const prev = state.settings || {};
    const prevModels = prev.models || {};
    const incomingModels = s.models || {};
    const merged = {
      ...prev,
      ...s,
      options: { ...(prev.options || {}), ...(s.options || {}) },
      llm: { ...(prev.llm || {}), ...(s.llm || {}) },
      models: {
        primary: { ...(prevModels.primary || {}), ...(incomingModels.primary || {}) },
        judge: incomingModels.judge ? { ...(prevModels.judge || {}), ...incomingModels.judge } : { ...(prevModels.judge || {}) },
      },
    };
    state.settings = sanitizeSettings(merged);
    saveState(state);
    return sendJson(res, 200, { ok: true, settings: state.settings });
  }

  // 目录选择器 / 文件夹浏览器
  if (pathname === "/api/list-dir") {
    let dir = String(body.dir || "").trim();
    if (!dir) dir = state.settings.inputRoot ? path.dirname(state.settings.inputRoot) : ROOT;
    dir = path.resolve(dir);
    if (fs.existsSync(dir) && !isDir(dir)) dir = path.dirname(dir);
    if (!isDir(dir)) return sendJson(res, 400, { ok: false, error: "目录不存在: " + dir });
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (e) {
      return sendJson(res, 400, { ok: false, error: "无法读取目录: " + e.message });
    }
    const dirs = entries
      .filter((e) => e.isDirectory() && !e.name.startsWith(".") && e.name !== "node_modules")
      .map((e) => e.name)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    let mdCount = 0;
    try {
      mdCount = fs.readdirSync(path.join(dir, "markdown")).filter((f) => /\.md$/i.test(f)).length;
    } catch {
      try {
        mdCount = fs.readdirSync(dir).filter((f) => /\.md$/i.test(f)).length;
      } catch {
        mdCount = 0;
      }
    }
    let collectionCount = 0;
    for (const d of dirs) {
      if (isDir(path.join(dir, d, "markdown"))) collectionCount++;
    }
    return sendJson(res, 200, {
      ok: true,
      dir,
      parent: path.dirname(dir) === dir ? null : path.dirname(dir),
      dirs,
      mdCount,
      collectionCount,
      isWikiRoot: isDir(path.join(dir, "markdown")) || mdCount > 0 || collectionCount === 1,
    });
  }

  // 扫描条目（只读预览；会计算每条 QA 数）
  if (pathname === "/api/scan") {
    try {
      const settings = sanitizeSettings({ ...state.settings, ...(body.settings || {}) });
      if (body.inputRoot !== undefined) settings.inputRoot = String(body.inputRoot || "").trim();
      const inputRoot = settings.inputRoot;
      if (!inputRoot) return sendJson(res, 400, { ok: false, error: "请先选择 wiki 集合目录" });
      const scan = pipeline.scanInput({
        inputRoot,
        options: settings.options,
        limit: settings.limit,
      });
      return sendJson(res, 200, { ok: true, ...scan });
    } catch (e) {
      return sendJson(res, 400, { ok: false, error: e.message });
    }
  }

  // 单条提取预览
  if (pathname === "/api/preview") {
    try {
      const settings = sanitizeSettings({ ...state.settings, ...(body.settings || {}) });
      const inputRoot = String(body.inputRoot || settings.inputRoot || "").trim();
      const file = String(body.file || "").trim();
      if (!inputRoot) return sendJson(res, 400, { ok: false, error: "请先选择 wiki 集合目录" });
      if (!file) return sendJson(res, 400, { ok: false, error: "请选择条目" });
      const r = await pipeline.previewEntry({
        inputRoot,
        fileName: file,
        options: settings.options,
        llm: resolveLlmConfig(settings),
      });
      return sendJson(res, 200, { ok: true, ...r });
    } catch (e) {
      return sendJson(res, 400, { ok: false, error: e.message });
    }
  }

  // 开始处理（异步任务）
  if (pathname === "/api/process") {
    try {
      const settings = sanitizeSettings({ ...state.settings, ...(body.settings || {}) });
      if (body.inputRoot !== undefined) settings.inputRoot = String(body.inputRoot || "").trim();
      if (body.outputDir !== undefined) settings.outputDir = String(body.outputDir || "").trim();
      if (body.limit !== undefined) settings.limit = Math.max(0, Number(body.limit) || 0);
      if (body.overwrite !== undefined) settings.overwrite = !!body.overwrite;
      if (body.writeCombined !== undefined) settings.writeCombined = body.writeCombined !== false;
      if (body.writeOverview !== undefined) settings.writeOverview = body.writeOverview !== false;
      if (!settings.inputRoot) return sendJson(res, 400, { ok: false, error: "请先选择 wiki 集合目录" });
      // 提前解析输入，给出明确错误（不等待任务）
      pipeline.resolveInput(settings.inputRoot);
      if (activeJobId) return sendJson(res, 409, { ok: false, error: "已有处理任务在运行，请等待完成" });
      const job = newJob({ limit: settings.limit });
      activeJobId = job.id;
      const files = Array.isArray(body.files) && body.files.length ? body.files : null;
      runJob(job, {
        inputRoot: settings.inputRoot,
        outputDir: settings.outputDir,
        options: settings.options,
        limit: settings.limit,
        overwrite: settings.overwrite,
        writeCombined: settings.writeCombined,
        writeOverview: settings.writeOverview,
        llm: resolveLlmConfig(settings),
        files,
      });
      return sendJson(res, 200, { ok: true, jobId: job.id });
    } catch (e) {
      return sendJson(res, 400, { ok: false, error: e.message });
    }
  }

  if (pathname === "/api/models") {
    try {
      const settings = sanitizeSettings({ ...state.settings, ...(body.settings || {}) });
      const provider = (settings.models && settings.models.primary && settings.models.primary.provider) || "";
      const entry = MODEL_PROVIDERS.find((p) => p.id === provider) || null;
      const base = {
        ...(entry || {}),
        endpoint: (settings.models && settings.models.primary && settings.models.primary.endpoint) || (entry && entry.endpoint) || "",
        provider,
      };
      const tmpCfg = { ...settings, models: { ...settings.models, primary: { ...settings.models.primary, ...base } } };
      const cfg = resolveLlmConfig(tmpCfg);
      const list = await llmClient.listModels(cfg.generator);
      const opencode = /opencode/i.test(provider) || llmClient.isOpenCodeEndpoint(cfg.generator.endpoint);
      const details = list.details || [];
      const deepseek = opencode ? llmClient.selectLatestDeepSeekModel(details) : { ok: false, modelId: "", candidates: [] };
      return sendJson(res, 200, {
        ok: list.ok,
        provider,
        models: opencode ? (list.models || []).filter((x) => /deepseek/i.test(x)) : list.models || [],
        details: details.filter((d) => !opencode || /deepseek/i.test(`${d.id} ${d.name} ${d.family}`)),
        latest_deepseek: deepseek.modelId || "",
        deepseek_candidates: deepseek.candidates || [],
        detail: list.detail,
        deepseek_only: opencode,
      });
    } catch (e) {
      return sendJson(res, 400, { ok: false, error: e.message });
    }
  }

  if (pathname === "/api/llm-test") {
    try {
      const settings = sanitizeSettings({ ...state.settings, ...(body.settings || {}) });
      const cfg = resolveLlmConfig(settings);
      if (!cfg.generator || !cfg.generator.endpoint) return sendJson(res, 400, { ok: false, error: "未配置模型接口地址" });
      const models = await llmClient.listModels(cfg.generator);
      const test = await llmClient.testModel(cfg.generator);
      const opencode = /opencode/i.test(String(cfg.generator.provider || "")) || llmClient.isOpenCodeEndpoint(cfg.generator.endpoint);
      const deepseek = opencode ? llmClient.selectLatestDeepSeekModel(models.details || models.models || []) : { ok: false, modelId: "", candidates: [] };
      const filtered = opencode ? (models.models || []).filter((x) => /deepseek/i.test(x)) : models.models || [];
      return sendJson(res, 200, {
        ok: true,
        test,
        models: filtered,
        models_detail: models.detail,
        deepseek: deepseek.modelId ? deepseek : null,
      });
    } catch (e) {
      return sendJson(res, 400, { ok: false, error: e.message });
    }
  }

  if (pathname === "/api/job") {
    const job = jobs.get(String(body.id || ""));
    if (!job) return sendJson(res, 404, { ok: false, error: "任务不存在或已过期" });
    return sendJson(res, 200, { ok: true, job });
  }

  // 读取输出 JSONL 供浏览器查看
  if (pathname === "/api/read-qa") {
    const file = String(body.file || "").trim();
    if (!file) return sendJson(res, 400, { ok: false, error: "缺少 file" });
    const abs = path.resolve(file);
    if (!/\.jsonl$/i.test(abs) || !fs.existsSync(abs)) return sendJson(res, 400, { ok: false, error: "文件不存在或不是 JSONL: " + abs });
    try {
      const r = readJsonl(abs);
      return sendJson(res, 200, { ok: true, file: abs, rows: r.rows, badLines: r.bad });
    } catch (e) {
      return sendJson(res, 400, { ok: false, error: "读取失败: " + e.message });
    }
  }

  if (pathname === "/api/open-dir") {
    const dir = String(body.dir || "").trim();
    if (!dir) return sendJson(res, 400, { error: "缺少目录" });
    const abs = path.resolve(dir);
    if (!isDir(abs)) return sendJson(res, 400, { error: "目录不存在: " + abs });
    const opener =
      process.platform === "win32"
        ? { cmd: "cmd", args: ["/c", "start", "", abs] }
        : process.platform === "darwin"
          ? { cmd: "open", args: [abs] }
          : { cmd: "xdg-open", args: [abs] };
    try {
      execFile(opener.cmd, opener.args, () => {});
    } catch {
      /* 打不开时仍返回路径 */
    }
    return sendJson(res, 200, { ok: true, path: abs });
  }

  return sendJson(res, 404, { error: "未知 API" });
}

function main() {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    try {
      if (req.method === "GET" && ["/api/info", "/api/settings"].includes(url.pathname)) {
        return await handleApi(req, res, url.pathname, {});
      }
      if (req.method === "POST" && url.pathname.startsWith("/api/")) {
        const body = await readBody(req);
        return await handleApi(req, res, url.pathname, body);
      }
      if (req.method === "GET") return serveStatic(req, res, url.pathname);
      return sendJson(res, 405, { error: "Method Not Allowed" });
    } catch (e) {
      return sendJson(res, 500, { error: e.message || "服务器内部错误" });
    }
  });
  server.on("error", (err) => {
    if (err.code === "EADDRINUSE") {
      console.error(`✗ 端口 ${PORT} 已被占用；可用 PORT=xxxx npm start 更换。`);
      process.exit(1);
    }
    throw err;
  });
  server.listen(PORT, () => {
    console.log("");
    console.log("  wiki-qa —— Wiki Markdown → 自含 QA（LLM 生成 + 确定性门禁 / --no-llm 基线）");
    console.log("");
    console.log(`  ➜  本地访问:  http://localhost:${PORT}`);
    console.log(`  ➜  网络访问:  http://<本机IP>:${PORT}`);
    console.log("");
    console.log("  LLM 生成层可选（设置页配置模型 / --no-llm 使用确定性基线）；不生成 thinking 字段");
    console.log("");
  });
}

if (require.main === module) main();

module.exports = { server: null };

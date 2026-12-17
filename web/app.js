"use strict";

/**
 * wiki-qa 前端：选择 wiki 集合 → 扫描（前 N 条 / 全部）→ 单条预览 → 异步处理 → 输出文件浏览。
 * 设置自动保存到 server/state.json。
 */

const $ = (id) => document.getElementById(id);

let settings = null;
let scanData = null;
let currentEntry = "";
let currentJob = null;
let pollTimer = null;
let saveTimer = null;
let busy = false;
let pickMode = "input";
let pickDir = "";
let initialized = false;
let lastOutputDir = "";

function escapeHtml(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function fmtBytes(n) {
  const v = Number(n) || 0;
  if (v < 1024) return v + " B";
  if (v < 1024 * 1024) return (v / 1024).toFixed(1) + " KB";
  return (v / (1024 * 1024)).toFixed(2) + " MB";
}

async function api(pathname, body, method) {
  const opt = { method: method || (body === undefined ? "GET" : "POST"), headers: {} };
  if (body !== undefined && opt.method === "POST") {
    opt.headers["Content-Type"] = "application/json";
    opt.body = JSON.stringify(body);
  }
  const res = await fetch(pathname, opt);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

const OPTION_IDS = {
  language: "language",
  questionLanguage: "question-language",
  includeDefinitions: "include-definitions",
  includeLead: "include-lead",
  includeSections: "include-sections",
  includeGlossary: "include-glossary",
  minDefinitionChars: "min-def",
  minLeadChars: "min-lead",
  minSectionChars: "min-section",
  minTermChars: "min-term",
  maxAnswerChars: "max-answer",
  maxQaPerArticle: "max-qa",
};

function collectSettings() {
  return {
    inputRoot: $("input-root").value.trim(),
    outputDir: $("output-dir").value.trim(),
    limit: Number($("limit").value) || 0,
    overwrite: $("overwrite").checked,
    writeCombined: $("write-combined").checked,
    writeOverview: $("write-overview").checked,
    options: {
      language: $("language").value,
      questionLanguage: $("question-language").value,
      includeDefinitions: $("include-definitions").checked,
      includeLead: $("include-lead").checked,
      includeSections: $("include-sections").checked,
      includeGlossary: $("include-glossary").checked,
      minDefinitionChars: Number($("min-def").value) || 0,
      minLeadChars: Number($("min-lead").value) || 0,
      minSectionChars: Number($("min-section").value) || 0,
      minTermChars: Number($("min-term").value) || 0,
      maxAnswerChars: Number($("max-answer").value) || 0,
      maxQaPerArticle: Number($("max-qa").value) || 0,
    },
    llm: {
      enabled: $("llm-enabled").checked,
      concurrency: Number($("llm-concurrency").value) || 4,
      verify: $("llm-verify").checked,
      fallbackToRules: $("llm-fallback").checked,
    },
    models: {
      primary: {
        provider: $("llm-provider").value,
        endpoint: $("llm-endpoint").value.trim(),
        apiKey: $("llm-apikey").value.trim(),
        modelId: $("llm-model").value.trim(),
        modelName: $("llm-model").value.trim(),
        temperature: Number($("llm-temp").value) || 0,
        maxTokens: Number($("llm-maxtokens").value) || 8192,
      },
    },
  };
}

function applySettings(s) {
  if (!s) s = {};
  $("input-root").value = s.inputRoot || "";
  $("output-dir").value = s.outputDir || "";
  $("limit").value = s.limit != null ? s.limit : 0;
  $("overwrite").checked = !!s.overwrite;
  $("write-combined").checked = s.writeCombined !== false;
  $("write-overview").checked = s.writeOverview !== false;
  const o = s.options || {};
  $("language").value = o.language || "all";
  $("question-language").value = o.questionLanguage || "auto";
  $("include-definitions").checked = o.includeDefinitions !== false;
  $("include-lead").checked = o.includeLead !== false;
  $("include-sections").checked = o.includeSections !== false;
  $("include-glossary").checked = o.includeGlossary !== false;
  $("min-def").value = o.minDefinitionChars != null ? o.minDefinitionChars : 10;
  $("min-lead").value = o.minLeadChars != null ? o.minLeadChars : 200;
  $("min-section").value = o.minSectionChars != null ? o.minSectionChars : 80;
  $("min-term").value = o.minTermChars != null ? o.minTermChars : 30;
  $("max-answer").value = o.maxAnswerChars != null ? o.maxAnswerChars : 3000;
  $("max-qa").value = o.maxQaPerArticle != null ? o.maxQaPerArticle : 0;
  const l = s.llm || {};
  $("llm-enabled").checked = l.enabled !== false;
  $("llm-verify").checked = !!l.verify;
  $("llm-fallback").checked = l.fallbackToRules !== false;
  $("llm-concurrency").value = l.concurrency != null ? l.concurrency : 4;
  const m = (s.models && s.models.primary) || {};
  const provider = m.provider || "deepseek";
  $("llm-provider").value = provider;
  $("llm-endpoint").value = m.endpoint || "";
  $("llm-apikey").value = m.apiKey || "";
  $("llm-model").value = m.modelId || m.modelName || "";
  $("llm-temp").value = m.temperature != null ? m.temperature : 0.3;
  $("llm-maxtokens").value = m.maxTokens != null ? m.maxTokens : 8192;
}

function scheduleSave() {
  if (!initialized) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    api("/api/settings", { settings: collectSettings() }).catch(() => {});
  }, 600);
}

function setBusy(v) {
  busy = v;
  $("scan-btn").disabled = v;
  $("process-btn").disabled = v;
}

function setOutputHint(text) {
  $("output-hint").textContent = text;
}

function renderEntries() {
  const body = $("entries-body");
  body.innerHTML = "";
  const entries = (scanData && scanData.entries) || [];
  $("entries-empty").classList.toggle("hidden", entries.length > 0);
  $("entries-wrap").classList.toggle("hidden", entries.length === 0);
  if (!entries.length) {
    $("scan-summary").textContent = "";
    $("entries-hint").textContent = "";
    return;
  }
  for (const e of entries) {
    const tr = document.createElement("tr");
    tr.className = "entry-row" + (e.qaCount ? "" : " empty");
    tr.title = "点击预览该条目的 QA";
    const tdTitle = document.createElement("td");
    tdTitle.innerHTML = `<div class="entry-title">${escapeHtml(e.title)}</div><div class="entry-file">${escapeHtml(e.file)}</div>`;
    const tdLang = document.createElement("td");
    tdLang.textContent = e.language || "—";
    const tdBytes = document.createElement("td");
    tdBytes.textContent = fmtBytes(e.bytes);
    const tdQa = document.createElement("td");
    tdQa.innerHTML = `<span class="badge ${e.qaCount ? "ok" : "muted-badge"}">${e.qaCount}</span>`;
    const tdSkip = document.createElement("td");
    tdSkip.className = "skip-cell";
    tdSkip.textContent = (e.skipReasons || []).join(", ");
    tr.appendChild(tdTitle);
    tr.appendChild(tdLang);
    tr.appendChild(tdBytes);
    tr.appendChild(tdQa);
    tr.appendChild(tdSkip);
    tr.addEventListener("click", () => previewEntry(e.file));
    body.appendChild(tr);
  }
  $("scan-summary").textContent = `共 ${scanData.totalFiles} 条；本次选中 ${scanData.selectedFiles} 条；有 QA ${scanData.summary.withQa} 条；跳过 ${scanData.summary.skipped} 条；QA 总数 ${scanData.summary.qaTotal}`;
  $("entries-hint").textContent = `按文件名升序选择前 ${scanData.selectedFiles} 条（最多处理 ${scanData.limit || 0} 条，0=全部）。点击行可预览；黄色/灰色 0 QA 行会被跳过。`;
}

function qaCard(q, index) {
  const wrap = document.createElement("div");
  wrap.className = "qa-card";
  const head = document.createElement("div");
  head.className = "qa-head";
  const kind = q.kind || q.label || "section";
  const section = q.section || (q.source && q.source.section) || "";
  head.innerHTML = `<span class="badge">${escapeHtml(kind)}</span><span class="qa-idx">#${index + 1}</span>` +
    (section ? `<span class="qa-section">${escapeHtml(section)}</span>` : "");
  const qEl = document.createElement("div");
  qEl.className = "qa-question";
  qEl.textContent = q.question || "";
  const aEl = document.createElement("pre");
  aEl.className = "qa-answer";
  aEl.textContent = q.answer || "";
  wrap.appendChild(head);
  wrap.appendChild(qEl);
  wrap.appendChild(aEl);
  return wrap;
}

function renderQaList({ title, subtitle, qas, skipReasons, stats, source, rejected }) {
  const box = $("preview-box");
  box.innerHTML = "";
  const head = document.createElement("div");
  head.className = "preview-head";
  const st = document.createElement("div");
  st.className = "preview-title";
  st.textContent = title || "(无标题)";
  head.appendChild(st);
  if (subtitle) {
    const sub = document.createElement("div");
    sub.className = "preview-sub";
    sub.textContent = subtitle;
    head.appendChild(sub);
  }
  box.appendChild(head);
  if (source && source.page_url) {
    const meta = document.createElement("div");
    meta.className = "preview-meta";
    meta.textContent = `${source.site || source.wiki || ""} · revid ${source.revid || "—"} · ${source.markdown_file || ""}`;
    box.appendChild(meta);
  }
  if (stats) {
    const sum = document.createElement("div");
    sum.className = "summary";
    sum.textContent = `定义 ${stats.definitions || 0} · 导言 ${stats.lead || 0} · 章节 ${stats.sections || 0} · 术语 ${stats.terms || 0} · 跳过章节 ${stats.skippedSections || 0}`;
    box.appendChild(sum);
  }
  if (rejected && rejected.length) {
    const rej = document.createElement("details");
    rej.className = "summary";
    const sum = document.createElement("summary");
    sum.textContent = `被拒 / 跳过段落及原因（${rejected.length}）`;
    rej.appendChild(sum);
    const ul = document.createElement("ul");
    for (const r of rejected.slice(0, 80)) {
      const li = document.createElement("li");
      li.textContent = `[${r.reason || "rejected"}] ${String(r.text || "").slice(0, 180)}`;
      ul.appendChild(li);
    }
    rej.appendChild(ul);
    box.appendChild(rej);
  }
  if (!qas || !qas.length) {
    const empty = document.createElement("div");
    empty.className = "empty-preview";
    empty.textContent = "没有提取到 QA。" + (skipReasons && skipReasons.length ? `（${skipReasons.join(", ")}）` : "");
    box.appendChild(empty);
    return;
  }
  const list = document.createElement("div");
  list.className = "qa-list";
  const max = 300;
  qas.slice(0, max).forEach((q, i) => list.appendChild(qaCard(q, i)));
  if (qas.length > max) {
    const more = document.createElement("div");
    more.className = "summary";
    more.textContent = `仅显示前 ${max} 条，共 ${qas.length} 条。`;
    list.appendChild(more);
  }
  box.appendChild(list);
}

async function previewEntry(file) {
  if (!scanData) return;
  currentEntry = file;
  $("preview-box").innerHTML = '<div class="summary">读取条目 QA 中…</div>';
  try {
    const r = await api("/api/preview", { inputRoot: $("input-root").value.trim(), file, settings: collectSettings() });
    renderQaList({
      title: r.title,
      subtitle: `${r.language} · ${r.questionLanguage} · ${r.relFile}`,
      qas: r.qas,
      skipReasons: r.skipReasons,
      stats: r.stats,
      source: r.source,
      rejected: r.rejectedParagraphs,
    });
  } catch (e) {
    $("preview-box").innerHTML = `<div class="error">预览失败：${escapeHtml(e.message)}</div>`;
  }
}

async function scan() {
  if (busy) return;
  const s = collectSettings();
  if (!s.inputRoot) return alert("请先选择 wiki 集合目录。");
  setBusy(true);
  $("scan-summary").textContent = "扫描中…";
  try {
    const r = await api("/api/scan", { inputRoot: s.inputRoot, settings: s });
    scanData = r;
    scanData.limit = s.limit;
    applyScanMeta(r);
    renderEntries();
    if ($("output-dir").value.trim()) {
      setOutputHint(`输出目录（手动指定）：${$("output-dir").value.trim()}`);
    } else {
      setOutputHint(`默认输出目录：${r.outputDir}`);
    }
    $("open-output-btn").disabled = false;
    lastOutputDir = r.outputDir;
  } catch (e) {
    scanData = null;
    $("entries-empty").classList.remove("hidden");
    $("entries-wrap").classList.add("hidden");
    $("scan-summary").textContent = "扫描失败";
    $("entries-hint").textContent = e.message;
    $("preview-box").innerHTML = `<div class="error">扫描失败：${escapeHtml(e.message)}</div>`;
  } finally {
    setBusy(false);
  }
}

function applyScanMeta(r) {
  // 输入根目录若被服务器自动定位（如选了 /d/wiki），把有效 wiki root 显示出来
  if (r.wikiRoot && r.wikiRoot !== r.inputRoot) {
    $("input-root").value = r.wikiRoot;
    scheduleSave();
  }
  if (r.inputRoot) {
    $("input-root").title = `${r.inputRoot}\nmarkdown: ${r.markdownDir}`;
  }
}

async function processAll() {
  if (busy) return;
  const s = collectSettings();
  if (!s.inputRoot) return alert("请先选择 wiki 集合目录。");
  if (!scanData) {
    // 未扫描也可直接处理
  }
  setBusy(true);
  currentJob = null;
  $("process-log").innerHTML = "";
  $("result-box").classList.add("hidden");
  $("progress-bar").style.width = "0%";
  $("progress-label").textContent = "任务启动中…";
  $("open-output-btn").disabled = true;
  try {
    const r = await api("/api/process", { inputRoot: s.inputRoot, settings: s });
    currentJob = r.jobId;
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(pollJob, 600);
    pollJob();
  } catch (e) {
    setBusy(false);
    $("progress-label").textContent = "启动失败";
    addLog("✗ " + e.message, "fail");
    $("result-box").classList.remove("hidden");
    $("result-box").textContent = "启动失败：" + e.message;
  }
}

function addLog(text, kind) {
  const li = document.createElement("li");
  if (kind) li.className = kind;
  li.textContent = text;
  $("process-log").appendChild(li);
  $("process-log").scrollTop = $("process-log").scrollHeight;
}

async function pollJob() {
  if (!currentJob) return;
  try {
    const r = await api("/api/job", { id: currentJob });
    const job = r.job;
    $("process-log").innerHTML = "";
    for (const line of job.logs || []) addLog(line);
    const p = job.progress || {};
    const pct = p.total ? Math.min(100, Math.round((Number(p.current) || 0) / p.total * 100)) : (job.running ? 0 : 100);
    $("progress-bar").style.width = pct + "%";
    $("progress-label").textContent = job.running
      ? `处理中 ${p.current || 0}/${p.total || 0}${p.file ? " · " + p.file : ""}`
      : job.error ? "失败" : "完成";
    if (!job.running) {
      clearInterval(pollTimer);
      pollTimer = null;
      setBusy(false);
      if (job.error) {
        $("result-box").classList.remove("hidden");
        $("result-box").textContent = "处理失败：" + job.error;
      } else {
        renderResult(job.result);
      }
    }
  } catch (e) {
    clearInterval(pollTimer);
    pollTimer = null;
    setBusy(false);
    $("progress-label").textContent = "轮询失败";
    addLog("✗ " + e.message, "fail");
  }
}

function renderResult(result) {
  if (!result) return;
  lastOutputDir = result.outputDir;
  $("open-output-btn").disabled = false;
  const box = $("result-box");
  box.classList.remove("hidden");
  box.innerHTML = "";
  const title = document.createElement("div");
  title.className = "result-title";
  title.textContent = "处理完成";
  box.appendChild(title);
  const summary = document.createElement("div");
  summary.className = "summary";
  summary.textContent = `检查 ${result.processedFiles} 条，生成 ${result.qaFiles} 个 QA 文件，共 ${result.qaTotal} 个 QA；输出目录：${result.outputDir}`;
  box.appendChild(summary);
  if (result.overview && result.overview.index) {
    const ov = document.createElement("div");
    ov.className = "summary";
    ov.textContent = `审阅总览：${result.overview.index}（${result.overview.part_count} 部，每部 ≤${result.overview.max_entries} 条目 / ≤${result.overview.max_chars} 字符）`;
    box.appendChild(ov);
  }
  const paths = document.createElement("ul");
  paths.className = "result-paths";
  if (result.combinedPath) {
    const li = document.createElement("li");
    li.textContent = "合并文件：" + result.combinedPath;
    paths.appendChild(li);
  }
  if (result.manifestPath) {
    const li = document.createElement("li");
    li.textContent = "manifest：" + result.manifestPath;
    paths.appendChild(li);
  }
  box.appendChild(paths);

  const table = document.createElement("table");
  table.className = "entries-table result-table";
  table.innerHTML = "<thead><tr><th>标题</th><th>语言</th><th>QA</th><th>输出文件</th></tr></thead>";
  const tbody = document.createElement("tbody");
  for (const e of result.entries || []) {
    const tr = document.createElement("tr");
    tr.className = "entry-row";
    tr.title = "点击读取 QA 文件";
    const t1 = document.createElement("td");
    t1.textContent = e.title;
    const t2 = document.createElement("td");
    t2.textContent = e.language || "—";
    const t3 = document.createElement("td");
    t3.innerHTML = `<span class="badge ${e.qa_count ? "ok" : "muted-badge"}">${e.qa_count || 0}</span>`;
    const t4 = document.createElement("td");
    t4.textContent = e.qa_file || (e.skip_reasons || []).join(", ") || "—";
    tr.append(t1, t2, t3, t4);
    if (e.qa_file) {
      tr.addEventListener("click", async () => {
        try {
          const r = await api("/api/read-qa", { file: result.outputDir + "/" + e.qa_file });
          renderQaList({ title: e.title, subtitle: e.qa_file, qas: r.rows, stats: null, source: null, rejected: e.rejected_paragraphs || [] });
          $("preview-box").scrollIntoView({ behavior: "smooth", block: "start" });
        } catch (err) {
          alert("读取失败：" + err.message);
        }
      });
    }
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  box.appendChild(table);
}

// ---------------------------------------------------------------------------
// 目录选择
// ---------------------------------------------------------------------------

function openPicker(mode) {
  pickMode = mode;
  $("pick-title").textContent = mode === "input" ? "选择 wiki 集合目录 / markdown 目录" : "选择输出目录";
  $("pick-modal").classList.remove("hidden");
  let start = mode === "input" ? $("input-root").value.trim() : $("output-dir").value.trim();
  if (!start) start = mode === "input" ? (scanData && scanData.wikiRoot) || "" : lastOutputDir || (scanData && scanData.outputDir) || "";
  loadPickDir(start).catch(() => {});
}

async function loadPickDir(dir) {
  $("pick-list").innerHTML = "<li class='pick-item muted'>读取中…</li>";
  try {
    const r = await api("/api/list-dir", { dir: dir || "" });
    pickDir = r.dir;
    $("pick-path").value = r.dir;
    $("pick-meta").textContent = r.isWikiRoot
      ? `当前目录含 ${r.mdCount} 个 markdown 条目${r.isWikiRoot && r.mdCount ? "（可直接选择）" : ""}`
      : "当前目录未直接包含 markdown 条目；可继续进入子目录。";
    const list = $("pick-list");
    list.innerHTML = "";
    if (r.parent) {
      const li = document.createElement("li");
      li.className = "pick-item";
      li.innerHTML = "<span class='pick-icon'>⬆</span><span>上级目录</span>";
      li.addEventListener("click", () => loadPickDir(r.parent));
      list.appendChild(li);
    }
    for (const d of r.dirs) {
      const li = document.createElement("li");
      li.className = "pick-item";
      li.innerHTML = "<span class='pick-icon'>📁</span><span>" + escapeHtml(d) + "</span>";
      li.addEventListener("click", () => loadPickDir(r.dir + "/" + d));
      list.appendChild(li);
    }
    if (!r.dirs.length && !r.parent) list.innerHTML = "<li class='pick-item muted'>（空目录）</li>";
  } catch (e) {
    $("pick-list").innerHTML = "<li class='pick-item muted'>" + escapeHtml(e.message) + "</li>";
  }
}

function closePicker() {
  $("pick-modal").classList.add("hidden");
}

function chooseCurrentDir() {
  if (pickMode === "input") {
    $("input-root").value = pickDir;
    $("input-root").title = pickDir;
    scanData = null;
    $("entries-wrap").classList.add("hidden");
    $("entries-empty").classList.remove("hidden");
    $("scan-summary").textContent = "";
  } else {
    $("output-dir").value = pickDir;
    lastOutputDir = pickDir;
    setOutputHint("输出目录：" + pickDir);
  }
  closePicker();
  scheduleSave();
}

// ---------------------------------------------------------------------------
// 事件
// ---------------------------------------------------------------------------

function bindEvents() {
  $("pick-input-btn").addEventListener("click", () => openPicker("input"));
  $("pick-output-btn").addEventListener("click", () => openPicker("output"));
  $("pick-close-btn").addEventListener("click", closePicker);
  $("pick-choose-btn").addEventListener("click", chooseCurrentDir);
  $("pick-go-btn").addEventListener("click", () => loadPickDir($("pick-path").value.trim()));
  $("pick-up-btn").addEventListener("click", () => {
    if (!pickDir) return;
    const parent = pickDir.replace(/\/[^/]+\/?$/, "");
    loadPickDir(parent || pickDir);
  });
  $("pick-path").addEventListener("keydown", (e) => {
    if (e.key === "Enter") loadPickDir($("pick-path").value.trim());
  });
  $("pick-modal").addEventListener("click", (e) => {
    if (e.target === $("pick-modal")) closePicker();
  });

  $("scan-btn").addEventListener("click", scan);
  $("process-btn").addEventListener("click", processAll);
  $("clear-log-btn").addEventListener("click", () => ($("process-log").innerHTML = ""));
  $("open-output-btn").addEventListener("click", async () => {
    const dir = $("output-dir").value.trim() || lastOutputDir || (scanData && scanData.outputDir);
    if (!dir) return;
    try {
      await api("/api/open-dir", { dir });
    } catch (e) {
      alert("无法打开目录：" + e.message);
    }
  });

  const PROVIDER_ENDPOINTS = {
    deepseek: "https://api.deepseek.com/v1",
    "opencode-go": "https://opencode.ai/inference/go/openai/v1",
    openai: "https://api.openai.com/v1",
    siliconflow: "https://api.siliconflow.cn/v1",
    zhipu: "https://open.bigmodel.cn/api/paas/v4",
    moonshot: "https://api.moonshot.cn/v1",
    openrouter: "https://openrouter.ai/api/v1",
    modelscope: "https://api-inference.modelscope.cn/v1",
    local: "http://127.0.0.1:8080/v1",
    custom: "",
  };
  $("llm-provider").addEventListener("change", () => {
    const p = $("llm-provider").value;
    const ep = PROVIDER_ENDPOINTS[p];
    if (ep) $("llm-endpoint").value = ep;
    if (p === "opencode-go" && !/deepseek/i.test($("llm-model").value.trim())) {
      $("llm-model").value = "deepseek-v4.1-flash";
    }
    scheduleSave();
  });
  function isOpenCodeProvider() {
    const p = $("llm-provider").value;
    if (p === "opencode-go") return true;
    const ep = $("llm-endpoint").value.trim();
    return /opencode\.ai/i.test(ep);
  }
  async function scanModels(applyLatest) {
    const hint = $("llm-models-hint");
    hint.textContent = "扫描模型…";
    try {
      const r = await api("/api/models", { settings: collectSettings() });
      if (!r.ok) {
        hint.textContent = "✗ 扫描失败：" + (r.detail || r.error || "");
        return r;
      }
      if (isOpenCodeProvider()) {
        const latest = r.latest_deepseek || "";
        if (applyLatest && latest) {
          $("llm-model").value = latest;
          scheduleSave();
        }
        const names = (r.models || []).join(", ");
        hint.textContent = `OpenCode Go 可用 DeepSeek：${names || "（未发现）"} · 最新 ${latest || "n/a"}`;
      } else {
        hint.textContent = `可用模型：${(r.models || []).slice(0, 8).join(", ")}${(r.models || []).length > 8 ? " …" : ""}`;
      }
      return r;
    } catch (e) {
      hint.textContent = "✗ " + e.message;
      return null;
    }
  }
  $("llm-scan-btn").addEventListener("click", async () => {
    await scanModels(true);
  });
  $("llm-test-btn").addEventListener("click", async () => {
    const out = $("llm-test-result");
    out.textContent = "测试中…";
    try {
      const r = await api("/api/llm-test", { settings: collectSettings() });
      if (r.deepseek && r.deepseek.modelId && isOpenCodeProvider() && !/deepseek/i.test($("llm-model").value.trim())) {
        $("llm-model").value = r.deepseek.modelId;
        scheduleSave();
      }
      const ok = r.test && r.test.ok;
      out.textContent = `${ok ? "✔ 可用" : "✗ 不可用"}：${(r.test && r.test.detail) || ""}${r.models && r.models.length ? ` · 模型 ${r.models.slice(0, 6).join(", ")}` : ""}`;
    } catch (e) {
      out.textContent = "✗ " + e.message;
    }
  });

  $("input-root").addEventListener("change", () => {
    scanData = null;
    $("entries-wrap").classList.add("hidden");
    $("entries-empty").classList.remove("hidden");
    $("scan-summary").textContent = "";
    scheduleSave();
  });
  $("output-dir").addEventListener("change", () => {
    lastOutputDir = $("output-dir").value.trim();
    setOutputHint($("output-dir").value.trim() ? "输出目录（手动指定）：" + $("output-dir").value.trim() : "输出目录留空，将在扫描后显示默认位置。");
    scheduleSave();
  });
  document.querySelectorAll("input, select").forEach((el) => {
    if (["input-root", "output-dir", "pick-path"].includes(el.id)) return;
    el.addEventListener("change", scheduleSave);
  });
}

async function init() {
  try {
    const info = await api("/api/info");
    window.__WIKI_QA_INFO__ = info;
  } catch {
    /* ignore */
  }
  try {
    const r = await api("/api/settings");
    if (r.settings) {
      settings = r.settings;
      applySettings(settings);
    }
  } catch {
    /* ignore */
  }
  bindEvents();
  initialized = true;
  if ($("input-root").value.trim()) setOutputHint("已保存输入目录；点击「扫描条目」以载入清单与默认输出路径。");
  else setOutputHint("尚未扫描。默认输出目录会在扫描后显示。");
  $("open-output-btn").disabled = !$("output-dir").value.trim();
}

init();

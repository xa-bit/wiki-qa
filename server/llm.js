"use strict";

/**
 * Minimal OpenAI-compatible chat client (zero dependencies, uses global fetch).
 * Adapted from chunks-q-factual / q-a-factual server/llm.js: endpoint fallback
 * (/chat/completions and /v1/chat/completions), optional reasoning parameters,
 * usage extraction, and explicit failure on truncated / empty content.
 */

function normalizeEndpoint(endpoint) {
  return String(endpoint || "").replace(/:\/\/0\.0\.0\.0(:\d+)?/, "://127.0.0.1$1");
}

/** OpenCode Go (https://opencode.ai) is OpenAI-compatible but requires an x-opencode-session header. */
const OPENCODE_SESSION_ID = "ses_wikiqa_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 10);
function isOpenCodeEndpoint(endpoint) {
  try {
    return /(^|\.)opencode\.ai$/i.test(new URL(String(endpoint || "")).hostname);
  } catch {
    return false;
  }
}
function openCodeHeaders(endpoint, headers) {
  if (isOpenCodeEndpoint(endpoint) && !headers["x-opencode-session"]) {
    headers["x-opencode-session"] = OPENCODE_SESSION_ID;
  }
  return headers;
}

function chatUrls(endpoint) {
  const base = normalizeEndpoint(endpoint).replace(/\/+$/, "");
  const urls = [`${base}/chat/completions`];
  if (!/\/v\d$/.test(base)) urls.push(`${base}/v1/chat/completions`);
  return urls;
}

function modelsUrls(endpoint) {
  const base = normalizeEndpoint(endpoint).replace(/\/+$/, "");
  const urls = [`${base}/models`];
  if (!/\/v\d$/.test(base)) urls.push(`${base}/v1/models`);
  return urls;
}

const REASONING_PROBES = [
  { id: "effort:minimal", body: { reasoning_effort: "minimal" } },
  { id: "effort:low", body: { reasoning_effort: "low" } },
  { id: "effort:medium", body: { reasoning_effort: "medium" } },
  { id: "effort:high", body: { reasoning_effort: "high" } },
  { id: "thinking:enabled", body: { thinking: { type: "enabled" } } },
  { id: "thinking:disabled", body: { thinking: { type: "disabled" } } },
  { id: "qwen:on", body: { chat_template_kwargs: { enable_thinking: true } } },
  { id: "qwen:off", body: { chat_template_kwargs: { enable_thinking: false } } },
];

function reasoningBodyFor(id) {
  const hit = REASONING_PROBES.find((p) => p.id === id);
  return hit ? hit.body : null;
}

function clip(s, n = 180) {
  const t = String(s == null ? "" : s).replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n) + "…" : t;
}

async function requestJson(url, { method = "GET", headers = {}, body, timeoutMs = 120000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, ok: res.ok, text, json, headers: res.headers };
  } finally {
    clearTimeout(timer);
  }
}

/** Retry-After seconds from a response, or 0. */
function retryAfterMs(res) {
  try {
    const h = res && res.headers && typeof res.headers.get === "function" ? res.headers.get("retry-after") : null;
    if (!h) return 0;
    const n = Number(h);
    return Number.isFinite(n) && n > 0 ? Math.min(60000, n * 1000) : 0;
  } catch {
    return 0;
  }
}

function extractContent(json) {
  const msg = json && json.choices && json.choices[0] && json.choices[0].message;
  if (!msg) return "";
  // Only final answer content — never treat reasoning_content as structured output.
  return String(msg.content || "").trim();
}

function extractReasoning(json) {
  const msg = json && json.choices && json.choices[0] && json.choices[0].message;
  if (!msg) return "";
  return String(msg.reasoning_content || msg.reasoning || "").trim();
}

function extractFinishReason(json) {
  const ch = json && json.choices && json.choices[0];
  const fr = ch && (ch.finish_reason ?? ch.finishReason);
  return fr ? String(fr) : null;
}

function extractUsage(json) {
  const u = json && json.usage;
  if (!u) return null;
  const promptTokens = Number(u.prompt_tokens) || 0;
  const completionTokens = Number(u.completion_tokens) || 0;
  return {
    promptTokens,
    completionTokens,
    totalTokens: Number(u.total_tokens) || promptTokens + completionTokens,
  };
}

/**
 * Single-turn chat completion.
 * @param {object} cfg {endpoint, apiKey, modelId|modelName, temperature, maxTokens, reasoningId}
 * @param {string} prompt
 * @param {object} opts {timeoutMs, retries, system, onUsage, onReasoning, onFinishReason}
 */
async function chatCompletion(
  cfg,
  prompt,
  { timeoutMs = 180000, retries = 1, system, onUsage, onReasoning, onFinishReason } = {}
) {
  if (!cfg || !cfg.endpoint) throw new Error("模型未配置接口地址 (endpoint)");
  if (!(cfg.modelId || cfg.modelName)) throw new Error("模型未配置 modelId");
  const urls = chatUrls(cfg.endpoint);
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    for (const url of urls) {
      try {
        const headers = openCodeHeaders(cfg.endpoint, { "content-type": "application/json" });
        if (cfg.apiKey) headers.authorization = `Bearer ${cfg.apiKey}`;
        const body = {
          model: cfg.modelId || cfg.modelName,
          messages: system
            ? [{ role: "system", content: system }, { role: "user", content: prompt }]
            : [{ role: "user", content: prompt }],
          temperature: cfg.temperature != null ? cfg.temperature : 0.3,
          max_tokens: cfg.maxTokens != null ? cfg.maxTokens : 8192,
          stream: false,
        };
        const reasoning = reasoningBodyFor(cfg.reasoningId);
        if (reasoning) Object.assign(body, reasoning);
        const res = await requestJson(url, { method: "POST", headers, body, timeoutMs });
        if (res.status === 404 || res.status === 405) continue;
        if (!res.ok) {
          const err = new Error(`HTTP ${res.status}: ${clip(res.text, 160)}`);
          err.status = res.status;
          err.retryable = res.status === 429 || res.status >= 500;
          err.retryAfterMs = retryAfterMs(res);
          throw err;
        }
        const fr = extractFinishReason(res.json);
        const content = extractContent(res.json);
        if (onUsage) {
          try {
            onUsage(extractUsage(res.json), fr);
          } catch {
            /* ignore */
          }
        }
        if (onReasoning) {
          try {
            onReasoning(extractReasoning(res.json));
          } catch {
            /* ignore */
          }
        }
        if (onFinishReason) {
          try {
            onFinishReason(fr);
          } catch {
            /* ignore */
          }
        }
        if (fr === "length" && !content) {
          throw new Error(`模型输出被 max_tokens 截断（finish_reason=length, max_tokens=${body.max_tokens}）`);
        }
        if (!content) throw new Error(`空响应: ${clip(res.text, 160)}`);
        return content;
      } catch (e) {
        lastErr = e;
        if (e && e.retryable) break; // retryable error: go straight to backoff
        if (e && e.status && e.status !== 429 && e.status < 500) break;
      }
    }
    if (attempt < retries) {
      const base = lastErr && lastErr.retryAfterMs ? lastErr.retryAfterMs : Math.min(15000, 1500 * Math.pow(2, attempt));
      const wait = Math.min(60000, base + Math.floor(Math.random() * 500));
      await new Promise((r) => setTimeout(r, wait));
    }
  }
  throw new Error(`LLM 调用失败 (${cfg.modelId || cfg.endpoint}): ${lastErr ? lastErr.message : "unknown"}`);
}

async function listModels(cfg) {
  const base = String((cfg && cfg.endpoint) || "").trim();
  if (!base) return { ok: false, models: [], detail: "未填写接口地址" };
  const headers = openCodeHeaders(base, {});
  if (cfg.apiKey) headers.authorization = `Bearer ${cfg.apiKey}`;
  let lastErr = null;
  for (const url of modelsUrls(base)) {
    try {
      const res = await requestJson(url, { method: "GET", headers, timeoutMs: 15000 });
      if (res.status === 404 || res.status === 405) {
        lastErr = new Error(`HTTP ${res.status}`);
        continue;
      }
      if (!res.ok) {
        lastErr = new Error(`HTTP ${res.status}: ${clip(res.text, 120)}`);
        continue;
      }
      const arr = Array.isArray(res.json)
        ? res.json
        : res.json && Array.isArray(res.json.data)
          ? res.json.data
          : res.json && Array.isArray(res.json.models)
            ? res.json.models
            : null;
      if (!arr) {
        lastErr = new Error(`无法识别的响应: ${clip(res.text, 120)}`);
        continue;
      }
      const models = [];
      const details = [];
      for (const m of arr) {
        const id = String(typeof m === "string" ? m : (m && (m.id || m.model || m.name)) || "").trim();
        if (!id) continue;
        if (!models.includes(id)) models.push(id);
        const obj = typeof m === "string" ? { id } : m;
        details.push({
          id,
          name: String(obj.name || ""),
          canonical_id: String(obj.canonical_id || ""),
          family: String(obj.family || ""),
          release_date: String(obj.release_date || ""),
          last_updated: String(obj.last_updated || ""),
          type: String(obj.type || ""),
        });
      }
      return { ok: true, models, details, detail: `${models.length} 个模型` };
    } catch (e) {
      lastErr = e;
    }
  }
  return { ok: false, models: [], detail: (lastErr && lastErr.message) || "连接失败" };
}

function dateScore(s) {
  const m = String(s || "").match(/(\d{4})-(\d{2})-(\d{2})/);
  return m ? Number(m[1]) * 10000 + Number(m[2]) * 100 + Number(m[3]) : 0;
}

function versionScore(id) {
  const m = String(id || "").match(/v(\d+)(?:\.(\d+))?/i);
  return m ? Number(m[1]) * 1000 + Number(m[2] || 0) : 0;
}

/** Pick the newest DeepSeek model from /models details (fallback: version number in id). */
function selectLatestDeepSeekModel(modelsOrDetails) {
  const arr = Array.isArray(modelsOrDetails) ? modelsOrDetails : [];
  const candidates = arr
    .map((m) => (typeof m === "string" ? { id: m } : m || {}))
    .filter((m) => /deepseek/i.test(`${m.id || ""} ${m.name || ""} ${m.canonical_id || ""} ${m.family || ""}`));
  if (!candidates.length) return { ok: false, modelId: "", candidates: [] };
  candidates.sort((a, b) => {
    const da = Math.max(dateScore(a.last_updated), dateScore(a.release_date));
    const db = Math.max(dateScore(b.last_updated), dateScore(b.release_date));
    if (da !== db) return db - da;
    const va = versionScore(a.id);
    const vb = versionScore(b.id);
    if (va !== vb) return vb - va;
    return String(b.id || "").localeCompare(String(a.id || ""));
  });
  const best = candidates[0];
  return { ok: true, modelId: String(best.id || ""), candidates: candidates.map((x) => x.id) };
}

async function testModel(cfg) {
  try {
    const out = await chatCompletion({ ...cfg, maxTokens: 1024 }, "Reply with exactly: OK", { timeoutMs: 60000, retries: 0 });
    return { ok: /ok/i.test(out) || out.length > 0, detail: clip(out, 80) };
  } catch (e) {
    return { ok: false, detail: e.message };
  }
}

module.exports = {
  chatCompletion,
  testModel,
  listModels,
  selectLatestDeepSeekModel,
  isOpenCodeEndpoint,
  chatUrls,
  modelsUrls,
  normalizeEndpoint,
  extractContent,
  extractReasoning,
  extractFinishReason,
  extractUsage,
  REASONING_PROBES,
  reasoningBodyFor,
};

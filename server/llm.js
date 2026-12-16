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
    return { status: res.status, ok: res.ok, text, json };
  } finally {
    clearTimeout(timer);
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
        const headers = { "content-type": "application/json" };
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
        if (!res.ok) throw new Error(`HTTP ${res.status}: ${clip(res.text, 160)}`);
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
      }
    }
    if (attempt < retries) await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
  }
  throw new Error(`LLM 调用失败 (${cfg.modelId || cfg.endpoint}): ${lastErr ? lastErr.message : "unknown"}`);
}

async function listModels(cfg) {
  const base = String((cfg && cfg.endpoint) || "").trim();
  if (!base) return { ok: false, models: [], detail: "未填写接口地址" };
  const headers = {};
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
      for (const m of arr) {
        const id = String(typeof m === "string" ? m : (m && (m.id || m.model || m.name)) || "").trim();
        if (id && !models.includes(id)) models.push(id);
      }
      return { ok: true, models, detail: `${models.length} 个模型` };
    } catch (e) {
      lastErr = e;
    }
  }
  return { ok: false, models: [], detail: (lastErr && lastErr.message) || "连接失败" };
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

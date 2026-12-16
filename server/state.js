"use strict";

/**
 * wiki-qa 设置（server/state.json 运行时生成，已在 .gitignore 中忽略）。
 * 包含提取选项与可选的 LLM 生成层配置（OpenAI 兼容 endpoint/model/apiKey）。
 * API Key 只保存在本地 state.json 或环境变量中，不进入仓库与 manifest。
 */

const fs = require("fs");
const path = require("path");

const STATE_PATH = path.join(__dirname, "state.json");

/** 模型供应商注册表（与 q-a-factual / chunks-q-factual 约定一致） */
const MODEL_PROVIDERS = [
  { id: "custom", label: "自定义 / 本地（OpenAI 兼容）", endpoint: "" },
  { id: "local", label: "本地 llama-server", endpoint: "http://127.0.0.1:8080/v1" },
  { id: "deepseek", label: "DeepSeek", endpoint: "https://api.deepseek.com/v1" },
  { id: "openai", label: "OpenAI", endpoint: "https://api.openai.com/v1" },
  { id: "siliconflow", label: "SiliconFlow 硅基流动", endpoint: "https://api.siliconflow.cn/v1" },
  { id: "zhipu", label: "智谱 GLM", endpoint: "https://open.bigmodel.cn/api/paas/v4" },
  { id: "moonshot", label: "Moonshot Kimi", endpoint: "https://api.moonshot.cn/v1" },
  { id: "openrouter", label: "OpenRouter", endpoint: "https://openrouter.ai/api/v1" },
  { id: "modelscope", label: "ModelScope", endpoint: "https://api-inference.modelscope.cn/v1" },
];

const DEFAULT_MODEL = {
  name: "DeepSeek Flash（wiki QA 生成）",
  provider: "deepseek",
  endpoint: "https://api.deepseek.com/v1",
  apiKey: "",
  modelId: "deepseek-flash",
  modelName: "deepseek-flash",
  temperature: 0.3,
  maxTokens: 8192,
  reasoningId: "",
};

const DEFAULT_OPTIONS = {
  language: "all", // all | en | nl | fr | zh
  includeDefinitions: true,
  includeLead: true,
  includeSections: true,
  includeGlossary: true,
  minDefinitionChars: 10,
  minLeadChars: 200,
  minSectionChars: 80,
  minTermChars: 30,
  maxAnswerChars: 3000, // 0 = 不拆分
  maxQaPerArticle: 0, // 0 = 不限制
  questionLanguage: "auto", // auto | en | nl | fr | zh
};

const DEFAULT_SETTINGS = {
  inputRoot: "",
  outputDir: "", // 空 = 按约定推导（见 README）
  limit: 0, // 0 = 全部；测试时设为 10
  overwrite: false,
  writeCombined: true,
  writeOverview: true,
  options: { ...DEFAULT_OPTIONS },
  llm: {
    enabled: true, // 配置了模型/Key 时使用 LLM；--no-llm 或界面上关闭则用确定性基线
    concurrency: 4,
    verify: false, // 生成后再用 judge 模型做一次质量复核
    fallbackToRules: true, // 仅在 LLM 调用错误/解析失败时回退到确定性模板
  },
  models: {
    primary: { ...DEFAULT_MODEL },
    judge: {
      name: "DeepSeek Flash（QA 复核）",
      provider: "deepseek",
      endpoint: "https://api.deepseek.com/v1",
      apiKey: "",
      modelId: "deepseek-flash",
      modelName: "deepseek-flash",
      temperature: 0.1,
      maxTokens: 4096,
      reasoningId: "",
    },
  },
};

const LANGS = ["all", "en", "nl", "fr", "zh"];
const QUESTION_LANGS = ["auto", "en", "nl", "fr", "zh"];

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function mergeInto(base, incoming) {
  if (!isPlainObject(incoming)) return base;
  for (const [k, v] of Object.entries(incoming)) {
    if (!(k in base)) continue;
    if (isPlainObject(base[k]) && isPlainObject(v)) mergeInto(base[k], v);
    else if (typeof base[k] === typeof v) base[k] = v;
    else if (typeof base[k] === "number" && typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) base[k] = Number(v);
  }
  return base;
}

function sanitizeSettings(incoming) {
  const s = structuredClone(DEFAULT_SETTINGS);
  mergeInto(s, incoming || {});
  s.limit = Math.max(0, Math.floor(Number(s.limit) || 0));
  s.writeCombined = s.writeCombined !== false;
  s.writeOverview = s.writeOverview !== false;
  s.overwrite = !!s.overwrite;
  s.inputRoot = String(s.inputRoot || "").trim();
  s.outputDir = String(s.outputDir || "").trim();
  if (!LANGS.includes(String(s.options.language || "").toLowerCase())) s.options.language = "all";
  s.options.language = String(s.options.language).toLowerCase();
  if (!QUESTION_LANGS.includes(String(s.options.questionLanguage || "").toLowerCase())) s.options.questionLanguage = "auto";
  s.options.questionLanguage = String(s.options.questionLanguage).toLowerCase();
  for (const k of ["minDefinitionChars", "minLeadChars", "minSectionChars", "minTermChars"]) {
    s.options[k] = Math.max(0, Math.floor(Number(s.options[k]) || 0));
  }
  s.options.maxAnswerChars = Math.max(0, Math.floor(Number(s.options.maxAnswerChars) || 0));
  s.options.maxQaPerArticle = Math.max(0, Math.floor(Number(s.options.maxQaPerArticle) || 0));
  for (const k of ["includeDefinitions", "includeLead", "includeSections", "includeGlossary"]) s.options[k] = s.options[k] !== false;
  s.llm.enabled = s.llm.enabled !== false;
  s.llm.concurrency = Math.max(1, Math.min(16, Math.floor(Number(s.llm.concurrency) || 4)));
  s.llm.verify = !!s.llm.verify;
  s.llm.fallbackToRules = s.llm.fallbackToRules !== false;
  for (const key of ["primary", "judge"]) {
    const m = s.models[key];
    m.temperature = Math.max(0, Number(m.temperature) || 0);
    m.maxTokens = Math.max(256, Math.floor(Number(m.maxTokens) || 8192));
    m.endpoint = String(m.endpoint || "").trim();
    m.apiKey = String(m.apiKey || "").trim();
    m.modelId = String(m.modelId || "").trim();
    m.modelName = String(m.modelName || "").trim();
    m.reasoningId = String(m.reasoningId || "").trim();
  }
  return s;
}

function isLocalEndpoint(endpoint) {
  try {
    const host = new URL(String(endpoint || "")).hostname;
    return /^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/.test(host);
  } catch {
    return false;
  }
}

/** 从 settings 解析 LLM 生成层配置；未配置 Key/模型时返回 enabled=false 与原因。 */
function resolveLlmConfig(settings) {
  const s = sanitizeSettings(settings || {});
  const llm = s.llm;
  const primary = { ...s.models.primary };
  const judge = { ...s.models.judge };
  let enabled = llm.enabled !== false;
  let reason = "";
  if (!primary.endpoint || !(primary.modelId || primary.modelName)) {
    enabled = false;
    reason = "未配置模型接口地址或模型 ID";
  } else if (!primary.apiKey && !isLocalEndpoint(primary.endpoint)) {
    enabled = false;
    reason = "未配置 API Key";
  }
  return {
    enabled,
    reason,
    concurrency: llm.concurrency,
    verify: llm.verify,
    fallbackToRules: llm.fallbackToRules,
    generator: primary,
    judge: judge.endpoint && (judge.modelId || judge.modelName) ? judge : null,
  };
}

/** 写入 manifest 的脱敏模型配置（绝不包含 apiKey）。 */
function publicLlmConfig(cfg) {
  if (!cfg) return null;
  const strip = (m) =>
    m
      ? {
          name: m.name || "",
          provider: m.provider || "",
          endpoint: m.endpoint || "",
          modelId: m.modelId || "",
          modelName: m.modelName || "",
          temperature: m.temperature,
          maxTokens: m.maxTokens,
          reasoningId: m.reasoningId || "",
        }
      : null;
  return {
    enabled: !!cfg.enabled,
    reason: cfg.reason || "",
    concurrency: cfg.concurrency,
    verify: !!cfg.verify,
    fallbackToRules: cfg.fallbackToRules !== false,
    generator: strip(cfg.generator),
    judge: cfg.verify ? strip(cfg.judge) : null,
  };
}

function loadState() {
  let saved = {};
  try {
    saved = JSON.parse(fs.readFileSync(STATE_PATH, "utf8"));
  } catch {
    /* 首次运行 */
  }
  return { settings: sanitizeSettings(saved.settings || saved) };
}

function saveState(state) {
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2) + "\n", "utf8");
}

module.exports = {
  STATE_PATH,
  MODEL_PROVIDERS,
  DEFAULT_MODEL,
  DEFAULT_OPTIONS,
  DEFAULT_SETTINGS,
  sanitizeSettings,
  resolveLlmConfig,
  publicLlmConfig,
  loadState,
  saveState,
};

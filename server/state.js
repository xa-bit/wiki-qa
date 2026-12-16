"use strict";

/**
 * wiki-qa 设置（server/state.json 运行时生成）。
 * 本项目是纯确定性提取：没有 LLM / API Key / 提示词设置。
 */

const fs = require("fs");
const path = require("path");

const STATE_PATH = path.join(__dirname, "state.json");

const DEFAULT_OPTIONS = {
  language: "all", // all | en | nl | fr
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
  questionLanguage: "auto", // auto | en | nl | fr
};

const DEFAULT_SETTINGS = {
  inputRoot: "",
  outputDir: "", // 空 = 按约定推导（见 README）
  limit: 0, // 0 = 全部；测试时设为 10
  overwrite: false,
  writeCombined: true,
  writeOverview: true,
  options: { ...DEFAULT_OPTIONS },
};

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
  if (!["all", "en", "nl", "fr"].includes(String(s.options.language || "").toLowerCase())) s.options.language = "all";
  s.options.language = String(s.options.language).toLowerCase();
  if (!["auto", "en", "nl", "fr"].includes(String(s.options.questionLanguage || "").toLowerCase())) s.options.questionLanguage = "auto";
  s.options.questionLanguage = String(s.options.questionLanguage).toLowerCase();
  for (const k of ["minDefinitionChars", "minLeadChars", "minSectionChars", "minTermChars"]) {
    s.options[k] = Math.max(0, Math.floor(Number(s.options[k]) || 0));
  }
  s.options.maxAnswerChars = Math.max(0, Math.floor(Number(s.options.maxAnswerChars) || 0));
  s.options.maxQaPerArticle = Math.max(0, Math.floor(Number(s.options.maxQaPerArticle) || 0));
  for (const k of ["includeDefinitions", "includeLead", "includeSections", "includeGlossary"]) s.options[k] = s.options[k] !== false;
  return s;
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

module.exports = { STATE_PATH, DEFAULT_OPTIONS, DEFAULT_SETTINGS, sanitizeSettings, loadState, saveState };

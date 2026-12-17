"use strict";

/**
 * wiki-qa 提示词加载器。唯一来源是项目根目录 prompts.md（每次调用重新读盘）。
 * 分节以 <!-- prompt: <name> | language: <lang> --> 标记；占位符缺失即抛错。
 */

const fs = require("fs");
const path = require("path");

const PROMPTS_MD_PATH = path.join(__dirname, "..", "prompts.md");
const SECTION_RE = /<!--\s*prompt:\s*([a-zA-Z0-9_-]+)\s*\|\s*language:\s*([a-zA-Z-]+)\s*-->/g;

const GENERATE_PLACEHOLDERS = ["{{title}}", "{{aliases}}", "{{section}}", "{{language}}", "{{target}}", "{{context}}"];
const JUDGE_PLACEHOLDERS = ["{{title}}", "{{section}}", "{{target}}", "{{context}}", "{{question}}", "{{answer}}"];
const COVERAGE_PLACEHOLDERS = ["{{existing}}", "{{remaining}}"];

function parsePromptsMd(raw) {
  const text = String(raw || "");
  const marks = [...text.matchAll(SECTION_RE)];
  if (!marks.length) throw new Error("提示词文件中没有分节标记: " + PROMPTS_MD_PATH);
  const sections = {};
  for (let i = 0; i < marks.length; i++) {
    const [, kind, lang] = marks[i];
    const start = marks[i].index + marks[i][0].length;
    const end = i + 1 < marks.length ? marks[i + 1].index : text.length;
    const key = `${kind}|${lang}`;
    if (sections[key]) throw new Error(`提示词文件存在重复分节: ${kind}/${lang}`);
    sections[key] = text.slice(start, end).trim();
  }
  return sections;
}

function assertPlaceholders(tpl, placeholders, label) {
  for (const ph of placeholders) {
    if (!String(tpl || "").includes(ph)) throw new Error(`prompts.md 的 ${label} 分节缺少占位符 ${ph}`);
  }
}

function getPromptSection(kind, lang, placeholders) {
  let raw;
  try {
    raw = fs.readFileSync(PROMPTS_MD_PATH, "utf8");
  } catch (e) {
    throw new Error(`提示词文件不可读: ${PROMPTS_MD_PATH}（${e.message}）`);
  }
  const sections = parsePromptsMd(raw);
  const label = `${kind}/${lang}`;
  const tpl = sections[`${kind}|${lang}`] || sections[`${kind}|en`];
  if (!tpl) throw new Error(`提示词文件缺少分节 ${label}`);
  assertPlaceholders(tpl, placeholders, label);
  return tpl;
}

function getGenerateTemplate() {
  return getPromptSection("wiki_qa_generate", "en", GENERATE_PLACEHOLDERS);
}

function getJudgeTemplate() {
  return getPromptSection("wiki_qa_judge", "en", JUDGE_PLACEHOLDERS);
}

function getCoverageTemplate() {
  return getPromptSection("wiki_qa_coverage", "en", COVERAGE_PLACEHOLDERS);
}

function fillTemplate(template, params) {
  let out = String(template || "");
  for (const [k, v] of Object.entries(params || {})) {
    out = out.split(`{{${k}}}`).join(String(v == null ? "" : v));
  }
  return out;
}

function extractJson(text) {
  let t = String(text || "").trim();
  if (!t) return null;
  // Strip common reasoning tags / markdown fences.
  t = t.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  t = t.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  const tryParse = (s) => {
    try {
      const v = JSON.parse(s);
      return v && typeof v === "object" ? v : null;
    } catch {
      return null;
    }
  };
  let v = tryParse(t);
  if (v) return v;
  const start = t.indexOf("{");
  const end = t.lastIndexOf("}");
  if (start >= 0 && end > start) {
    v = tryParse(t.slice(start, end + 1));
    if (v) return v;
  }
  return null;
}

module.exports = {
  PROMPTS_MD_PATH,
  GENERATE_PLACEHOLDERS,
  JUDGE_PLACEHOLDERS,
  COVERAGE_PLACEHOLDERS,
  parsePromptsMd,
  getPromptSection,
  getGenerateTemplate,
  getJudgeTemplate,
  getCoverageTemplate,
  fillTemplate,
  extractJson,
};

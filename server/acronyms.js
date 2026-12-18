"use strict";

/**
 * Acronym expansion for self-contained QAs.
 *
 * Contract:
 *   expandAcronymsFromSource(answer, sourceText, language) -> string
 *   checkAcronymsExpanded(question, answer, sourceText, language)
 *       -> { ok: boolean, hits: string[] }  (hits = unexpanded acronyms)
 *
 * Rules:
 *   - Ambiguous acronyms (DO, SAR, GIS, pH, CO2, DVL) are expanded only when
 *     the source/context actually contains the full name or an explicit
 *     acronym definition.  Non-ambiguous curated acronyms (WMO, GTS, NWP,
 *     ENSO, MODIS, DART, NOAA, ...) may be expanded from the dictionary even
 *     when the local target/context does not repeat the full name.
 *   - Only the FIRST occurrence of each acronym in the answer is expanded;
 *     later occurrences stay as the acronym.
 *   - Already expanded forms are left untouched: "Full Name (ABC)",
 *     "ABC (Full Name)", "全称（ABC）", "ABC（全称）", or a full name that
 *     already appears earlier in the answer.  No duplicate expansion.
 *   - Chinese answers use the Chinese full name: "全称（ABC）";
 *     English (and other non-Chinese) answers use the English full name:
 *     "Full Name (ABC)".
 *   - Acronyms not in the dictionary are ignored.
 *
 * `language` may be "zh"/"zh-CN"/"中文" for Chinese, "en"/"en-US" for English,
 * or omitted (inferred from the answer script).  Other languages (nl/fr/...)
 * fall back to English full names.
 *
 * `checkAcronymsExpanded` inspects the QA:
 *   - every source-defined acronym used in the ANSWER must be expanded
 *     somewhere in the QA (or locally annotated in the answer);
 *   - an acronym that appears ONLY in the question must be expanded when the
 *     question is a definition/abbreviation question about that acronym
 *     (e.g. "What is GTS?" / "GTS是什么？"); otherwise the question's acronym
 *     is not required to be expanded (the answer is the expansion target).
 *   - unknown acronyms and acronyms the source does not define are ignored.
 *
 * `sourceText` may be a string, an array of strings, or an object with
 * `.text` / `.sourceText` / `.content` (convenience for callers passing a
 * segment/context object).
 */

const wiki = require("./wiki");
const CJK_RE = /[\u3400-\u9fff]/;

function asText(value) {
  return String(value == null ? "" : value);
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/* -------------------------------------------------------------------------- *
 * Dictionary
 * -------------------------------------------------------------------------- */

/**
 * Each entry:
 *   acronym        canonical acronym (uppercase, except pH)
 *   en             English full-name variants (first = canonical output)
 *   zh             Chinese full-name variants (first = canonical output)
 *   caseSensitive  default false; true for short/ambiguous acronyms (DO, pH, ...)
 *   ambiguous      true when the acronym alone is too ambiguous; the source
 *                  must then contain an explicit acronym+full-name definition
 *                  (within a local window) before we expand it.
 */
const ACRONYMS = [
  {
    acronym: "WMO",
    en: ["World Meteorological Organization", "World Meteorological Organisation"],
    zh: ["世界气象组织", "世界氣象組織"],
  },
  {
    acronym: "GTS",
    en: ["Global Telecommunication System", "Global Telecommunications System"],
    zh: ["全球通信系统", "全球電信系統", "全球通信系統"],
  },
  {
    acronym: "GDAC",
    en: ["Global Data Assembly Center", "Global Data Assembly Centre", "Global Data Assembly Centers"],
    zh: ["全球Argo资料中心", "全球Argo資料中心", "全球Argo数据中心", "全球Argo數據中心"],
  },
  {
    acronym: "NOAA",
    en: ["National Oceanic and Atmospheric Administration"],
    zh: ["美国国家海洋和大气管理局", "美国国家海洋与大气管理局", "美国国家海洋大气管理局", "美國國家海洋和大氣管理局"],
  },
  {
    acronym: "NWS",
    en: ["National Weather Service"],
    zh: ["美国国家气象局", "国家气象局", "美國國家氣象局"],
  },
  {
    acronym: "NHC",
    en: ["National Hurricane Center", "National Hurricane Centre"],
    zh: ["美国国家飓风中心", "国家飓风中心", "美國國家颶風中心"],
  },
  {
    acronym: "NCEP",
    en: ["National Centers for Environmental Prediction", "National Centre for Environmental Prediction"],
    zh: ["美国国家环境预测中心", "国家环境预测中心", "美國國家環境預測中心"],
  },
  {
    acronym: "NCEI",
    en: ["National Centers for Environmental Information", "National Centre for Environmental Information"],
    zh: ["美国国家环境信息中心", "国家环境信息中心", "美國國家環境信息中心"],
  },
  {
    acronym: "DART",
    en: ["Deep-ocean Assessment and Reporting of Tsunamis", "Deep Ocean Assessment and Reporting of Tsunamis", "Deep-ocean Assessment and Reporting of Tsunami"],
    zh: ["深海海啸评估与报告系统", "深海海啸评估与通报系统", "深海评估与报告海啸系统", "深海海啸评估和报告系统", "深海海嘯評估與報告系統"],
    caseSensitive: true,
  },
  {
    acronym: "MODIS",
    en: ["Moderate Resolution Imaging Spectroradiometer"],
    zh: ["中分辨率成像光谱仪", "中分辨率成像分光辐射计", "中分辨率成像光譜儀"],
  },
  {
    acronym: "SAR",
    en: ["Synthetic Aperture Radar"],
    zh: ["合成孔径雷达", "合成孔徑雷達"],
    caseSensitive: true,
    ambiguous: true,
  },
  {
    acronym: "CTD",
    en: ["Conductivity, Temperature, Depth", "Conductivity Temperature Depth"],
    zh: ["温盐深仪", "温盐深剖面仪", "电导率-温度-深度仪", "温盐深", "溫鹽深儀"],
  },
  {
    acronym: "ADCP",
    en: ["Acoustic Doppler Current Profiler"],
    zh: ["声学多普勒流速剖面仪", "声学多普勒海流剖面仪", "声学多普勒流速剖面儀", "聲學多普勒流速剖面儀"],
  },
  {
    acronym: "DO",
    en: ["Dissolved Oxygen"],
    zh: ["溶解氧"],
    caseSensitive: true,
    ambiguous: true,
  },
  {
    acronym: "CO2",
    en: ["Carbon Dioxide"],
    zh: ["二氧化碳"],
    ambiguous: true,
    aliases: ["CO₂"],
  },
  {
    acronym: "pH",
    en: ["potential of hydrogen", "power of hydrogen"],
    zh: ["酸碱度", "氢离子浓度指数", "氢离子活度指数", "酸鹼度"],
    caseSensitive: true,
    ambiguous: true,
  },
  {
    acronym: "ROV",
    en: ["Remotely Operated Vehicle", "Remotely Operated Vehicles"],
    zh: ["遥控潜水器", "遥控水下机器人", "有缆遥控潜水器", "遙控潛水器"],
  },
  {
    acronym: "AUV",
    en: ["Autonomous Underwater Vehicle", "Autonomous Underwater Vehicles"],
    zh: ["自主水下航行器", "水下自主航行器", "水下自主载具", "自主水下载具", "自主水下載具", "水下自主載具"],
  },
  {
    acronym: "GIS",
    en: ["Geographic Information System", "Geographical Information System", "Geographic Information Systems"],
    zh: ["地理信息系统", "地理資訊系統"],
    caseSensitive: true,
    ambiguous: true,
  },
  {
    acronym: "DVL",
    en: ["Doppler Velocity Log"],
    zh: ["多普勒测速仪", "多普勒计程仪", "多普勒計程儀"],
    ambiguous: true,
  },
  {
    acronym: "IOC",
    en: ["Intergovernmental Oceanographic Commission"],
    zh: ["政府间海洋学委员会", "政府間海洋學委員會"],
  },
  {
    acronym: "GOOS",
    en: ["Global Ocean Observing System"],
    zh: ["全球海洋观测系统", "全球海洋觀測系統"],
  },
  {
    acronym: "GLOSS",
    en: ["Global Sea Level Observing System"],
    zh: ["全球海平面观测系统", "全球海平面觀測系統"],
  },
  {
    acronym: "UNESCO",
    en: ["United Nations Educational, Scientific and Cultural Organization", "United Nations Educational, Scientific and Cultural Organisation"],
    zh: ["联合国教科文组织", "聯合國教科文組織", "联合国教育、科学及文化组织"],
  },
  {
    acronym: "NASA",
    en: ["National Aeronautics and Space Administration"],
    zh: ["美国国家航空航天局", "美国国家航空和航天局", "美国宇航局", "美國國家航空航天局"],
  },
  {
    acronym: "USGS",
    en: ["United States Geological Survey", "U.S. Geological Survey"],
    zh: ["美国地质调查局", "美國地質調查局"],
  },
  {
    acronym: "EPA",
    en: ["Environmental Protection Agency", "United States Environmental Protection Agency"],
    zh: ["美国环境保护署", "美国环境保护局", "美國環境保護署"],
  },
  {
    acronym: "NWP",
    en: ["Numerical Weather Prediction"],
    zh: ["数值天气预报", "數值天氣預報"],
  },
  {
    acronym: "ENSO",
    en: ["El Niño–Southern Oscillation", "El Nino Southern Oscillation", "El Niño Southern Oscillation"],
    zh: ["厄尔尼诺-南方涛动", "厄爾尼諾-南方濤動", "厄尔尼诺与南方涛动", "厄爾尼諾與南方濤動"],
  },
  {
    acronym: "ITCZ",
    en: ["Intertropical Convergence Zone", "Inter-Tropical Convergence Zone"],
    zh: ["热带辐合带", "赤道辐合带", "熱帶輻合帶"],
  },
  {
    acronym: "SST",
    en: ["Sea Surface Temperature"],
    zh: ["海表温度", "海面温度", "海表溫度", "海面溫度"],
  },
  {
    acronym: "IPCC",
    en: ["Intergovernmental Panel on Climate Change"],
    zh: ["政府间气候变化专门委员会", "政府間氣候變化專門委員會"],
  },
  {
    acronym: "ICES",
    en: ["International Council for the Exploration of the Sea"],
    zh: ["国际海洋考察理事会", "國際海洋考察理事會"],
  },
  {
    acronym: "JCOMM",
    en: ["Joint Technical Commission for Oceanography and Marine Meteorology"],
    zh: ["海洋学和海洋气象学联合技术委员会", "海洋學和海洋氣象學聯合技術委員會"],
  },
];

/* -------------------------------------------------------------------------- *
 * Matching helpers
 * -------------------------------------------------------------------------- */

function normalizeText(value) {
  return asText(value)
    .replace(/₂/g, "2")
    .replace(/[’']/g, "")
    .replace(/[^A-Za-z0-9\u3400-\u9fff]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function acronymForms(entry) {
  const forms = [entry.acronym, ...(Array.isArray(entry.aliases) ? entry.aliases : [])];
  return forms.filter(Boolean);
}

function acronymPattern(entry) {
  const forms = acronymForms(entry).map((f) =>
    escapeRegExp(f).replace(/2/g, "(?:2|₂)")
  );
  const flags = entry.caseSensitive ? "" : "i";
  return new RegExp(`(?<![A-Za-z0-9])(?:${forms.join("|")})(?![A-Za-z0-9])`, flags);
}

function fullVariants(entry) {
  return [...entry.en, ...entry.zh].filter(Boolean);
}

function fullPresentInText(text, entry) {
  const hay = normalizeText(text);
  if (!hay) return false;
  return fullVariants(entry).some((variant) => {
    const needle = normalizeText(variant);
    return needle.length >= 2 && hay.includes(needle);
  });
}

/**
 * Explicit source definition: acronym and one of its full names occur within a
 * local window (e.g. "GTS（全球通信系统）", "World Meteorological Organization
 * (WMO)", "全球Argo资料中心（GDAC）").
 */
function definitionPresentInText(text, entry) {
  const src = asText(text);
  if (!src) return false;
  const re = acronymPattern(entry);
  const globalRe = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
  const fulls = fullVariants(entry).map((v) => normalizeText(v)).filter((v) => v.length >= 2);
  let m;
  while ((m = globalRe.exec(src))) {
    const start = Math.max(0, m.index - 100);
    const end = Math.min(src.length, m.index + m[0].length + 100);
    const windowNorm = normalizeText(src.slice(start, end));
    if (fulls.some((f) => windowNorm.includes(f))) return true;
    if (globalRe.lastIndex === m.index) globalRe.lastIndex++;
  }
  return false;
}

function sourceDefines(entry, sourceText) {
  const src = asText(sourceText);
  // Non-ambiguous dictionary acronyms (WMO, GTS, NWP, ENSO, MODIS, ...) may be
  // expanded even when the immediate target/context does not repeat the full
  // name; the dictionary is curated and the user requires first-use expansion.
  // Ambiguous acronyms (DO, SAR, GIS, pH, CO2, DVL) still require local evidence.
  if (!entry.ambiguous) return true;
  if (!src) return false;
  const hasFull = fullPresentInText(src, entry);
  const hasAcronym = acronymPattern(entry).test(src);
  if (definitionPresentInText(src, entry)) return true;
  if (hasFull && hasAcronym) return true;
  if (hasFull && !entry.ambiguous) return true;
  return false;
}

function normalizeLanguage(language, text) {
  const l = asText(language).trim().toLowerCase();
  if (/^(?:zh|zh-|zh_|chinese|中文|cmn|yue|zho)/.test(l)) return "zh";
  if (/^(?:en|en-|en_|eng|english|nl|dutch|fr|french|de|german|es|spanish|it|italian|pt|portuguese)/.test(l)) return "en";
  return CJK_RE.test(asText(text)) ? "zh" : "en";
}

function chooseZhVariant(entry, text) {
  const variants = Array.isArray(entry.zh) ? entry.zh.filter(Boolean) : [];
  if (!variants.length) return "";
  if (variants.length === 1) return variants[0];
  const target = wiki.detectChineseScript(String(text || "")).script;
  if (target === "Hant" || target === "Hans") {
    const matched = variants.find((v) => wiki.detectChineseScript(v).script === target);
    if (matched) return matched;
  }
  return variants[0];
}

function fullNameFor(entry, language, text = "") {
  if (language === "zh") return chooseZhVariant(entry, text) || entry.en[0] || "";
  return entry.en[0] || entry.zh[0] || "";
}

/**
 * Local "already annotated" guard: an acronym may already be parenthetically
 * translated/expanded with wording that is not one of our dictionary variants
 * (e.g. "水下自主载具（AUV）").  Do not expand inside/after such annotations.
 */
function locallyAnnotated(text, entry, match) {
  if (!match || match.index == null) return false;
  const before = text.slice(Math.max(0, match.index - 48), match.index);
  const after = text.slice(match.index + match[0].length, Math.min(text.length, match.index + match[0].length + 100));
  // "some phrase（ABC）" or "some phrase (ABC)"
  if (/[A-Za-z\u3400-\u9fff][A-Za-z\u3400-\u9fff\s-]{0,40}[（(]\s*$/.test(before) && /^\s*[）)]/.test(after)) return true;
  // "ABC（some full name）" / "ABC (some full name)"
  const paren = after.match(/^\s*[（(]\s*([^（）()]{2,80}?)\s*[）)]/);
  if (paren) {
    const inside = paren[1];
    if (fullPresentInText(inside, entry)) return true;
    if (/[\u3400-\u9fff]{2,}/.test(inside) || /[A-Za-z]{3,}(?:\s+[A-Za-z]{2,}){1,}/.test(inside)) return true;
  }
  return false;
}

function toSourceText(sourceText) {
  if (typeof sourceText === "string") return sourceText;
  if (Array.isArray(sourceText)) return sourceText.filter((x) => x != null).map(String).join("\n");
  if (sourceText && typeof sourceText === "object") {
    for (const key of ["sourceText", "text", "content", "context", "source"]) {
      if (typeof sourceText[key] === "string") return sourceText[key];
    }
  }
  return "";
}

/* -------------------------------------------------------------------------- *
 * Public API
 * -------------------------------------------------------------------------- */

/**
 * Expand the FIRST occurrence of each source-defined acronym in `answer`.
 * Returns a new string; the input is not mutated.
 */
function expandAcronymsFromSource(answer, sourceText, language) {
  const src = toSourceText(sourceText);
  let out = asText(answer);
  if (!src || !out) return out;
  const lang = normalizeLanguage(language, out);
  // Longest acronyms first (e.g. ADCP before any shorter alternatives).
  const entries = ACRONYMS.slice().sort((a, b) => b.acronym.length - a.acronym.length);

  for (const entry of entries) {
    if (!sourceDefines(entry, src)) continue;
    let full = fullNameFor(entry, lang, out + "\n" + src);
    if (!full) continue;
    if (fullPresentInText(out, entry)) continue;
    const match = out.match(acronymPattern(entry));
    if (!match || match.index == null) continue;
    if (locallyAnnotated(out, entry, match)) continue;

    const matched = match[0];
    if (match.index === 0 && /^[a-z]/.test(full)) {
      full = full.charAt(0).toUpperCase() + full.slice(1);
    }
    const after = out.slice(match.index + matched.length);
    let replacement;
    let consumed = 0;
    if (lang === "en" && /^['’]s\b/.test(after)) {
      // "WMO's" -> "World Meteorological Organization's (WMO)"
      const possessive = after[0] === "’" ? "’s" : "'s";
      replacement = `${full}${possessive} (${matched})`;
      consumed = 2;
    } else if (lang === "zh") {
      // Chinese full-width parentheses: "全称（缩写）"
      replacement = `${full}（${matched}）`;
    } else {
      replacement = `${full} (${matched})`;
    }
    out = out.slice(0, match.index) + replacement + after.slice(consumed);
  }
  return out;
}

const ACRONYM_DEF_ZH_RE = /(?:是什么|是什麼|是指什么|是指什麼|什么意思|什麼意思|代表什么|代表什麼|全称是什么|全稱是什麼|含义是什么|含義是什麼|的定义|的定義|如何定义|如何定義|缩写|縮寫)/;

function isDefinitionQuestionAboutAcronym(question, entry) {
  const q = asText(question);
  const re = acronymPattern(entry);
  const m = q.match(re);
  if (!m) return false;
  // Strip the acronym and a few generic words; the remaining question should
  // be short/definitional.
  const stripped = q.replace(re, " ").replace(/\s+/g, " ").trim();
  const zh = CJK_RE.test(q);
  if (zh) return ACRONYM_DEF_ZH_RE.test(q);
  if (/\b(?:mean|means|stand\s+for|stands\s+for|refer\s+to|refers\s+to|full\s+name|abbreviation|abbreviate[ds]?|acronym|definition|define[ds]?)\b/i.test(q)) return true;
  // "What is GTS?" / "Which system is GTS?" — starts with a question word and
  // has a very short remainder after removing the acronym.
  if (/^(?:what|which)\s+(?:is|are|was|were)\b/i.test(q) && stripped.length <= 60) return true;
  return false;
}

/**
 * Check that source-defined acronyms used in the QA are expanded.
 * Returns { ok, hits } where hits contains unexpanded acronyms.
 */
function checkAcronymsExpanded(question, answer, sourceText, language) {
  const src = toSourceText(sourceText);
  if (!src) return { ok: true, hits: [] };
  const q = asText(question);
  const a = asText(answer);
  const combined = q + "\n" + a;
  const hitsWithPos = [];

  for (const entry of ACRONYMS) {
    if (!sourceDefines(entry, src)) continue;
    const re = acronymPattern(entry);
    const qm = q.match(re);
    const am = a.match(re);
    if (!qm && !am) continue;

    const expanded =
      fullPresentInText(combined, entry) ||
      definitionPresentInText(combined, entry) ||
      (am && locallyAnnotated(a, entry, am)) ||
      (qm && locallyAnnotated(q, entry, qm));
    if (expanded) continue;

    // An acronym used only in the question is only required to be expanded
    // when the question itself asks for its definition (e.g. "What is GTS?").
    if (!am && qm && !isDefinitionQuestionAboutAcronym(q, entry)) continue;

    const m = combined.match(re);
    hitsWithPos.push({ acronym: entry.acronym, pos: m && m.index != null ? m.index : Number.MAX_SAFE_INTEGER });
  }

  hitsWithPos.sort((x, y) => x.pos - y.pos);
  const hits = hitsWithPos.map((x) => x.acronym);
  return { ok: hits.length === 0, hits };
}

/** Convenience helper for callers/tests. */
function getAcronymFullName(acronym, language) {
  const entry = ACRONYMS.find((e) => e.acronym === acronym || (Array.isArray(e.aliases) && e.aliases.includes(acronym)));
  if (!entry) return "";
  const lang = normalizeLanguage(language, "");
  return fullNameFor(entry, lang);
}

module.exports = {
  ACRONYMS,
  expandAcronymsFromSource,
  checkAcronymsExpanded,
  getAcronymFullName,
  // exported for diagnostics / tests
  sourceDefines,
  fullPresentInText,
  definitionPresentInText,
  acronymPattern,
};

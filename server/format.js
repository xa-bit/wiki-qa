"use strict";

/**
 * Deterministic QA format / leakage checks.
 *
 * Ports the rule-based parts of chunks-q-factual's generation + format-check prompts:
 *   - the question must stand on its own; no source/document/reference dependence;
 *   - no figure/table/chapter/section navigation;
 *   - no answer leakage in the question stem;
 *   - answers must not contain residual source-document references, URLs or citations.
 *
 * This project is deterministic: it uses these rules as a hard gate, not as an LLM judge.
 */

const SOURCE_REFERENCE_PATTERNS = [
  {
    re: /\b(in|from|according to|based on)\s+the\s+(passage|text|textbook|book|chapter|section|paragraph|excerpt|fragment|article|paper|document|source|material|website)\b/i,
    label: "in/from the passage·text 等来源指向",
  },
  {
    re: /\bwhat\s+does\s+the\s+(?:article|passage|text|source|document|paper|study|textbook)\b/i,
    label: "what does the article say 类表述",
  },
  {
    re: /\b(this|that|above|following)\s+(passage|text|textbook|book|chapter|section|paragraph|excerpt|fragment)\b/i,
    label: "this/the passage·text 等来源指向",
  },
  {
    re: /\bthe\s+(passage|text|fragment|excerpt|article)\s+(state|states|describe|describes|mention|mentions|define|defines|explain|explains|say|says|note|notes|claim|claims|argue|argues|discuss|discusses|provide|provides|give|gives|indicate|indicates)\b/i,
    label: "the passage states 类表述",
  },
  {
    re: /\b(the|this|that)\s+passage\s+(characteriz\w*|portray\w*|summariz\w*|outlin\w*|present\w*|describ\w*|discuss\w*|explain\w*|state\w*|show\w*|indicat\w*|suggest\w*)\b/i,
    label: "the passage characterize/summarize 等文档指代",
  },
  { re: /\bsynthesiz\w*\s+(the|this|that)\s+passage\b/i, label: "synthesizing the passage" },
  {
    re: /\b(mentioned|described|stated|shown|discussed|defined)\s+(above|in the text|in the passage|earlier|previously)\b/i,
    label: "described above 类表述",
  },
  {
    re: /\b(according to|in)\s+(the\s+)?(author|authors|writer|paper|article|study|book|textbook)\b/i,
    label: "according to the paper/author 类表述",
  },
  {
    re: /\b(?:what|which)\s+(?:information|facts|details)\s+(?:is|are)\s+(?:provided|reported|listed|shown|mentioned|described)\b/i,
    label: "what information is provided 类表述",
  },
  {
    re: /\b(figure|fig\.?|table|equation|eq\.?|section|chapter)\s*\d+([\-.]\d+)?\b/i,
    label: "图表/公式/章节编号引用",
  },
  {
    re: /(文中|原文|本段|该段|这段文字|这段文本|如上所述|上述内容|上述文本|如前所述|下述|本书|本教材|教材中|本章|本节|该节|该章|章节中|图\s*\d|表\s*\d)/,
    label: "文中/本段/本章 等来源指向",
  },
  // Dutch source/document navigation
  {
    re: /\b(?:in|volgens|uit)\s+(?:de|het)\s+(?:tekst|artikel|bron|document|hoofdstuk|sectie|paragraaf|passage)\b/i,
    label: "NL in/volgens de tekst 来源指向",
  },
  {
    re: /\b(?:dit|dat|deze|die)\s+(?:artikel|tekst|hoofdstuk|sectie|paragraaf|passage)\b/i,
    label: "NL dit artikel/deze sectie 来源指向",
  },
  {
    re: /\b(?:figuur|tabel|vergelijking|hoofdstuk|sectie|paragraaf)\s*\d+\b/i,
    label: "NL figuur/tabel/hoofdstuk 编号引用",
  },
  // French source/document navigation
  {
    re: /\b(?:dans|selon|d'après)\s+(?:le|la|ce|l')\s*(?:texte|article|source|document|chapitre|section|paragraphe|passage)\b/i,
    label: "FR dans/selon le texte 来源指向",
  },
  {
    re: /\b(?:cet|ce|cette)\s+(?:article|texte|chapitre|section|paragraphe|passage)\b/i,
    label: "FR cet article/cette section 来源指向",
  },
  {
    re: /\b(?:figure|tableau|équation|chapitre|section|paragraphe)\s*\d+\b/i,
    label: "FR figure/tableau/chapitre 编号引用",
  },
];

const CITATION_PATTERNS = [
  {
    re: /\([A-Z][A-Za-z'’\-]+(?:\s+(?:et al\.|and\s+[A-Z][A-Za-z'’\-]+))?,?\s*(?:19|20)\d{2}[a-z]?(?:;\s*[^()]*?)?\)/,
    label: "author-year 括号引用",
  },
  {
    re: /\b[A-Z][A-Za-z'’\-]+\s+et\s+al\.\s*\((?:19|20)\d{2}[a-z]?\)/,
    label: "et al. 文献引用",
  },
  {
    re: /\b(?:doi\s*:\s*\S+|https?:\/\/\S+)/i,
    label: "DOI/URL 文献信息",
  },
  {
    re: /\[\d+(?:\s*[,;–—-]\s*\d+)*\]/,
    label: "编号引用标记",
  },
];

function formatQuestion(question) {
  const text = String(question || "");
  const hits = SOURCE_REFERENCE_PATTERNS.filter((p) => p.re.test(text)).map((p) => p.label);
  return { ok: hits.length === 0, hits };
}

function formatAnswer(answer) {
  const text = String(answer || "");
  const hits = [];
  for (const p of SOURCE_REFERENCE_PATTERNS) {
    if (p.re.test(text)) hits.push(p.label);
  }
  for (const p of CITATION_PATTERNS) {
    if (p.re.test(text)) hits.push(p.label);
  }
  return { ok: hits.length === 0, hits: [...new Set(hits)] };
}

/** Remove residual bibliographic citations / URLs from an answer instead of dropping the paragraph. */
function sanitizeAnswer(answer) {
  let s = String(answer || "");
  s = s.replace(/\bhttps?:\/\/\S+/gi, (m) => (m.match(/[.,;:!?]+$/) || [""])[0]);
  s = s.replace(/\bdoi\s*:\s*\S+/gi, "");
  // author-year parenthetical citations (English/Western author names)
  s = s.replace(/\([A-Z][A-Za-z'’\-]+(?:\s+(?:et al\.|and\s+[A-Z][A-Za-z'’\-]+))?,?\s*(?:19|20)\d{2}[a-z]?(?:;\s*[^()]*?)?\)/g, "");
  s = s.replace(/\b[A-Z][A-Za-z'’\-]+\s+et\s+al\.\s*\((?:19|20)\d{2}[a-z]?\)\s*/g, "");
  s = s.replace(/\b[A-Z][A-Za-z'’\-]+\s+et\s+al\.\s*(?:19|20)\d{2}[a-z]?\s*/g, "");
  s = s.replace(/\[\d+(?:\s*[,;\u2013\u2014-]\s*\d+)*\]/g, "");
  // markdown links/empty links
  s = s.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
  s = s.replace(/[ \t]+([,.;:!?])/g, "$1");
  s = s.replace(/\([ \t]*\)/g, "").replace(/\[[ \t]*\]/g, "");
  s = s
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .trim();
  return s;
}

/**
 * Source-internal / dangling references that make an answer non-self-contained
 * (the preceding paragraph, the following matters, described above ...).
 */
const RESIDUE_PATTERNS = [
  { re: /\b(?:the\s+)?(?:preceding|previous|foregoing|aforementioned)\s+(?:paragraph|section|article|sentence|clause|provision|list|statement|text)\b/i, label: "preceding/previous paragraph 等悬空指代" },
  { re: /\b(?:set\s+out|described|mentioned|stated|prescribed|defined|detailed|listed|discussed)\s+(?:above|below|earlier|previously)\b/i, label: "described above/below 等悬空指代" },
  { re: /\bthe\s+(?:following|above|preceding)\s+(?:matters|points|provisions|requirements|items|measures|conditions|factors|topics)\b/i, label: "the following matters 等悬空指代" },
  { re: /\b(?:in|under|from|to)\s+the\s+(?:preceding|previous|above|following)\s+(?:paragraph|section|article|provision|annex)\b/i, label: "in the preceding paragraph 等悬空指代" },
  { re: /(?:上述|前述|上一段|前一段|前款|本段|该段|上文|下文|以下(?:事项|各点|内容|措施))/, label: "中文悬空指代（上述/上一段/以下事项）" },
];

function checkResidue(text) {
  const t = String(text || "");
  const hits = RESIDUE_PATTERNS.filter((p) => p.re.test(t)).map((p) => p.label);
  return { ok: hits.length === 0, hits: [...new Set(hits)] };
}

/**
 * LLM answers must be complete sentences, not fragments such as
 * "high volumes of ... are used" or "Included in ...".
 */
function sentenceComplete(answer) {
  const t = String(answer || "").trim();
  if (!t) return { ok: false, reason: "empty" };
  if (!/^(?:[A-ZÀ-Ý]|[\u3400-\u9fff]|[0-9]|["'\u201c\u2018(\[$])/.test(t)) {
    return { ok: false, reason: "answer_lowercase_fragment" };
  }
  if (!/[.!?\u3002\uff01\uff1f][)"'\u201d\u2019\]\u300d\u300f]*\s*$/.test(t)) {
    return { ok: false, reason: "answer_not_complete_sentence" };
  }
  return { ok: true, reason: "" };
}

/** Normalize math delimiters to a single style: \(...\) -> $...$, \[...\] -> $$...$$. */
function normalizeMathDelimiters(text) {
  let t = String(text || "");
  t = t.replace(/\\\[([\s\S]*?)\\\]/g, (_m, c) => "$$" + String(c).trim() + "$$");
  t = t.replace(/\\\(([\s\S]*?)\\\)/g, (_m, c) => "$" + String(c).trim() + "$");
  return t;
}

/**
 * Answers must open with an explicit grammatical subject, not an unresolved
 * pronoun ("It enhances ...", "它会增强 ...", "This means ...").
 */
function explicitSubject(answer) {
  const t = String(answer || "").trim();
  if (!t) return { ok: false, reason: "empty" };
  const enPronounVerb = /^(?:It|They|He|She|We|You|I|Its|Their|His|Her|Them|This|These|Those|That|Such)\s+(?:is|are|was|were|has|have|had|can|could|will|would|may|might|must|should|does|do|did|be|becomes?|became|helps?|causes?|produces?|means?|refers?|allows?|requires?|makes?|shows?|indicates?|leads?|increases?|decreases?|represents?|serves?|provides?|affects?|influences?|occurs?|differs?|depends?|controls?|determines?|results?|creates?|forms?|enables?|contains?|includes?|uses?|gives?|carries?|keeps?|brings?|supports?|drives?|moves?|transfers?|stores?|releases?|absorbs?|enhances?|strengthens?|weakens?|reduces?|keeps?|fuels?|drives?)\b/i;
  if (enPronounVerb.test(t)) return { ok: false, reason: "answer_pronoun_start" };
  if (/^(?:它|它们|他|他们|她|她们|其)/.test(t)) return { ok: false, reason: "answer_pronoun_start" };
  return { ok: true, reason: "" };
}

const STABILITY_PATTERNS = [
  {
    re: /\b(?:in\s+the\s+(?:last|past)|over\s+the\s+(?:last|past))\s+\d+\s+(?:years?|decades?|centur(?:y|ies))\b/i,
    label: "relative_time",
  },
  {
    re: /\bsince\s+(?:1[89]|20)\d{2}\b|\bas\s+of\s+(?:1[89]|20)\d{2}\b/i,
    label: "relative_time",
  },
  {
    re: /\b(?:currently|at\s+present|nowadays|recently|recent\s+(?:research|study|report|findings?)|new\s+research|annual\s+report|projected\s+to|is\s+expected\s+to|are\s+expected\s+to)\b/i,
    label: "relative_time",
  },
  {
    re: /(?:目前|当前|當前|近年来|近年來|最近|过去\s*\d+\s*年|過去\s*\d+\s*年|近\s*\d+\s*年|自\s*(?:19|20)\d{2}\s*年|至今|最新研究|年度报告|年度報告|正在[^，。]{0,8}(?:上升|增加|减少|下降|变化|變化))/,
    label: "relative_time",
  },
  {
    re: /(?:^|[^0-9])(?:1[89]|20)\d{2}\s*年/,
    label: "specific_year",
  },
  {
    re: /\b(?:in|since|from|by|until|during|between|through)\s+(?:1[89]|20)\d{2}\b(?!\s*(?:m|km|mm|cm|ft|feet|met(?:er|re)s?|years?|yrs?|ka|ma|kg|g\b|%|°))|\b(?:1[89]|20)\d{2}s\b/i,
    label: "specific_year",
  },
  {
    re: /^(?:which|what)\s+(?:organization|organisation|agency|institution|company|report|study)\b/i,
    label: "organization_actor",
  },
  {
    re: /\b(?:NOAA|NASA|IPCC|Global\s+Carbon\s+Project)\s+(?:collects?|uses?|monitors?|studies?|reports?|projects?|dispatches?|researchers?|scientists?|scholar)\b/i,
    label: "organization_actor",
  },
  {
    re: /\b(?:a\s+new\s+(?:study|research|report)|new\s+study|study\s+(?:finds?|shows?|suggests?)|researchers?\s+(?:found|show|report)|according\s+to\s+(?:a\s+)?(?:report|study))\b/i,
    label: "news_or_report",
  },
  {
    re: /(?:education\s+connection|learning\s+lesson|take\s+it\s+to\s+the\s+max)/i,
    label: "education_or_lesson",
  },
];

/**
 * Deterministic stability guard: time-bound / relative-time / year-specific
 * event / organization-actor / news / education patterns must not be exported
 * as stable knowledge.
 */
function checkStability(text) {
  const t = String(text || "");
  const hits = [];
  for (const p of STABILITY_PATTERNS) {
    if (p.re.test(t)) hits.push(p.label);
  }
  return { ok: hits.length === 0, hits: [...new Set(hits)] };
}

function wordTokens(s) {
  return (String(s || "").toLowerCase().match(/[a-z0-9à-ÿ]+|[\u3400-\u9fff]/g) || []);
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Longest run of consecutive words shared by question and answer after removing
 * allowed subject/title/heading phrases. Detects verbatim answer leakage into the stem.
 */
function leakage(question, answer, allowedPhrases = []) {
  let q = String(question || "");
  let a = String(answer || "");
  for (const p of allowedPhrases || []) {
    const s = String(p || "").trim();
    if (!s || s.length < 3) continue;
    const re = new RegExp(escapeRegExp(s), "gi");
    q = q.replace(re, " ");
    a = a.replace(re, " ");
  }
  const qw = wordTokens(q);
  const aw = wordTokens(a);
  let longest = 0;
  if (qw.length && aw.length) {
    let prev = new Array(aw.length + 1).fill(0);
    let cur = new Array(aw.length + 1).fill(0);
    for (let i = 1; i <= qw.length; i++) {
      cur.fill(0);
      for (let j = 1; j <= aw.length; j++) {
        if (qw[i - 1] === aw[j - 1]) {
          cur[j] = prev[j - 1] + 1;
          if (cur[j] > longest) longest = cur[j];
        }
      }
      [prev, cur] = [cur, prev];
    }
  }
  // CJK characters are individual tokens in wordTokens(); 7 characters is much
  // shorter than 7 English words, so use a higher threshold for CJK text.
  const hasCjk = /[\u3400-\u9fff]/.test(q + a);
  const threshold = hasCjk ? 18 : 7;
  return { ok: longest < threshold, longest, threshold };
}

module.exports = {
  SOURCE_REFERENCE_PATTERNS,
  CITATION_PATTERNS,
  RESIDUE_PATTERNS,
  STABILITY_PATTERNS,
  formatQuestion,
  formatAnswer,
  sanitizeAnswer,
  normalizeMathDelimiters,
  explicitSubject,
  checkStability,
  checkResidue,
  sentenceComplete,
  leakage,
};

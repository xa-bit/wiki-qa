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

function wordTokens(s) {
  return (String(s || "").toLowerCase().match(/[a-z0-9à-ÿ]+/g) || []);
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
  return { ok: longest < 7, longest };
}

module.exports = {
  SOURCE_REFERENCE_PATTERNS,
  CITATION_PATTERNS,
  formatQuestion,
  formatAnswer,
  leakage,
};

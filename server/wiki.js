"use strict";

/**
 * wiki-qa: deterministic QA extraction from Coastal Wiki / MediaWiki markdown.
 *
 * 输入是 wiki 下载器生成的 markdown：首行 HTML 注释记录来源页/链接/revid，
 * 正文通常有：
 *   - 标题（# Title）
 *   - Definition / Definitie van / Définition de 定义框（表格）
 *   - 导言（首个章节标题之前）
 *   - ## / ### 章节（Notes、Environmental standards、Distribution …）
 *   - 术语表页面（Definitions of coastal terms 等，### 词条）
 *   - 作者框 / reviewer 框 / 参考文献 / See also / Related articles / 图片说明 / 公式表
 *
 * 本模块做确定性解析、清洗、段落切分与确定性模板基线（--no-llm）；
 * 可选 LLM 生成层在 server/llm-qa.js 中复用 prepareArticle/segments。不生成 thinking。
 * 杂乱内容（作者框、参考表、链接区、图片、纯公式框、空章节）在清洗阶段丢弃。
 */

const crypto = require("crypto");
const questions = require("./questions");
const { formatQuestion, formatAnswer, leakage, sanitizeAnswer, checkStability, explicitSubject } = require("./format");
const { splitParagraphs, shouldKeepParagraph } = require("./paragraphs");
const { scoreDomain } = require("./domain");

const MIN_DEF = 10;
const MIN_LEAD = 200;
const MIN_SECTION = 80;
const MIN_TERM = 30;
const MAX_ANSWER = 3000;

// ---------------------------------------------------------------------------
// 语言识别与问题模板
// ---------------------------------------------------------------------------

const STOPWORDS = {
  en: new Set(
    "the of and to in is are that for with as by on this from be or an which it not at was were has have had can will may also such between within these those their its into over under more most other some any all we you they he she our".split(" ")
  ),
  nl: new Set(
    "de het een en van in is dat voor met als op te zijn niet aan door om ook wordt worden werd werden heeft hebben had kan kunnen zal zullen deze die dit bij uit naar over onder tussen voor na maar of meer".split(" ")
  ),
  fr: new Set(
    "le la les de des du et en un une pour dans est sur par avec que qui ne pas au aux ce cette ces sont être avoir plus ou mais son sa ses leur leurs il elle nous vous ils".split(" ")
  ),
  zh: new Set(
    "的 了 和 是 在 有 与 及 或 而 但 被 将 为 对 中 上 下 不 也 可 以 及其 一个 一种 这个 那个 这些 那些 以及 因为 所以".split(" ")
  ),
};

function wordTokens(s) {
  return String(s || "")
    .toLowerCase()
    .match(/[a-zà-ÿ]+/g) || [];
}

/** 粗略语言判定：en / nl / fr，无法判定时返回 en */
function detectLanguage(text) {
  const sample = String(text || "").slice(0, 8000);
  const cjk = (sample.match(/[\u3400-\u9fff]/g) || []).length;
  const latin = (sample.match(/[A-Za-z]/g) || []).length;
  if (cjk >= 20 && cjk > latin * 0.5) return "zh";
  const words = wordTokens(sample);
  if (!words.length) return "en";
  const scores = {};
  for (const lang of ["en", "nl", "fr"]) {
    let n = 0;
    for (const w of words) if (STOPWORDS[lang].has(w)) n++;
    scores[lang] = n;
  }
  const best = Object.entries(scores).sort((a, b) => b[1] - a[1])[0];
  if (!best || best[1] < 4) return "en";
  return best[1] / words.length >= 0.05 ? best[0] : "en";
}

/** 定义框标签语言（Definitie van / Définition de 优先于正文语言） */
function languageOfDefinitionLabel(label) {
  if (/^(?:Definitie van)/i.test(label)) return "nl";
  if (/^(?:Définition de)/i.test(label)) return "fr";
  return "en";
}

// ---------------------------------------------------------------------------
// 通用清洗
// ---------------------------------------------------------------------------

function decodeEntities(s) {
  return String(s || "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, "&")
    .replace(/&#x([0-9a-f]+);/gi, (_m, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_m, d) => String.fromCharCode(Number(d)));
}

function stripHtmlTags(s) {
  return String(s || "")
    .replace(/<ref\b[^>]*>[\s\S]*?<\/ref>/gi, "")
    .replace(/<\/?[a-zA-Z][^>]*>/g, "");
}

/** wiki 链接：保留显示文字；File/Image/Category 移除 */
function stripWikiLinks(s) {
  return String(s || "").replace(/\[\[([^\[\]]+)\]\]/g, (_m, inner) => {
    const parts = String(inner).split("|");
    const target = parts[0].trim();
    if (/^(?:File|Image|Category|Bestand|Afbeelding):/i.test(target)) return "";
    return (parts.length > 1 ? parts.slice(1).join("|") : target).trim();
  });
}

/** 去除模板调用（{{...}}），最多嵌套两层；作者框等表格通常已先被移除 */
function stripTemplates(s) {
  let t = String(s || "");
  for (let i = 0; i < 3; i++) {
    const before = t;
    t = t.replace(/\{\{[^{}]*\}\}/g, "");
    if (t === before) break;
  }
  return t;
}

const TOKEN_OPEN = "\u0001M";
const TOKEN_CLOSE = "\u0001";
const TOKEN_RE = /\u0001M(\d+)\u0001/g;

/**
 * 屏蔽 wiki 数学块并转成 $...$。
 * 原始 markdown 有两种写法：[math]…[/math] 与 [\[math\]…\[/math\]]（后者带 markdown 转义）。
 */
function maskMath(s) {
  let t = String(s || "");
  // markdown 转义的反斜杠/括号：先归一化，避免 [\[math\]...] 漏匹配
  t = t.replace(/\\\[/g, "[").replace(/\\\]/g, "]").replace(/\\\\/g, "\\");
  const store = [];
  const push = (m, content) => {
    let c = String(content || "").trim();
    // MediaWiki-to-markdown exports often escape math punctuation (e.g. \_,
    // \^, \<, \[), the ellipsis as \...., and a leading tilde as \~.  Undo
    // those markdown escapes so the formula is valid LaTeX for previews.
    c = c
      .replace(/\\\^/g, "^")
      .replace(/\\_/g, "_")
      .replace(/\\\*/g, "*")
      .replace(/\\</g, "<")
      .replace(/\\>/g, ">")
      .replace(/\\\[/g, "[")
      .replace(/\\\]/g, "]")
      .replace(/\\'/g, "'")
      .replace(/\\\.{2,}/g, "\\ldots ")
      .replace(/\\~/g, "\\sim ");
    // A trailing "\ " spacing command loses its space when the tag content is
    // trimmed, leaving a lone backslash that breaks KaTeX. Drop it.
    c = c.replace(/(^|[^\\])\\$/, "$1");
    store.push(c);
    return TOKEN_OPEN + (store.length - 1) + TOKEN_CLOSE;
  };
  const patterns = [
    /\[\[math\]\\displaystyle\s*\{([\s\S]*?)\}\[\/math\]\]/gi,
    /\[\[math\]([\s\S]*?)\[\/math\]\]/gi,
    /\[math\]\\displaystyle\s*\{([\s\S]*?)\}\[\/math\]/gi,
    /\[math\]([\s\S]*?)\[\/math\]/gi,
  ];
  for (const re of patterns) t = t.replace(re, push);
  // 仍残留的 math 标记（如嵌套/截断）
  t = t.replace(/\[\[?\/?math\]?\]/gi, " ");
  return {
    text: t,
    restore: (out) => out.replace(TOKEN_RE, (m, i) => (store[Number(i)] !== undefined ? "$" + store[Number(i)] + "$" : m)),
  };
}

const SUB_MAP = { "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄", "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉", "+": "₊", "-": "₋" };
const SUP_MAP = { "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "+": "⁺", "-": "⁻" };

function mapScript(content, map) {
  const s = String(content || "");
  if (!s) return null;
  let out = "";
  for (const ch of s) {
    if (!map[ch]) return null;
    out += map[ch];
  }
  return out;
}

/** Convert LaTeX delimiters used by Scholarpedia (\(...\), \\[...\\]) to $...$. */
function normalizeLatexDelimiters(text) {
  let t = String(text || "");
  const toMath = (inner) =>
    String(inner || "")
      .replace(/\\tag\{[^}]*\}/g, "")
      .replace(/\\displaystyle\s*/g, "")
      .trim();
  t = t.replace(/\\\\\(([\s\S]*?)\\\\\)/g, (_m, c) => (toMath(c) ? "$" + toMath(c) + "$" : ""));
  t = t.replace(/\\\(([\s\S]*?)\\\)/g, (_m, c) => (toMath(c) ? "$" + toMath(c) + "$" : ""));
  t = t.replace(/\\\\\[([\s\S]*?)\\\\\]/g, (_m, c) => (toMath(c) ? "$$" + toMath(c) + "$$" : ""));
  t = t.replace(/\\\[([\s\S]*?)\\\]/g, (_m, c) => (toMath(c) ? "$$" + toMath(c) + "$$" : ""));
  return t;
}

/** 清洗一行/一段 wiki 文本（保留数学为 $…$） */
function cleanInline(text) {
  // Mask MediaWiki [math] blocks before normalizing LaTeX delimiters: escaped
  // variants like "[\math]..." contain "\[" / "\]" that would otherwise be
  // mistaken for display-math delimiters and mangled into "$$".
  const math = maskMath(text);
  let s = normalizeLatexDelimiters(math.text);
  s = decodeEntities(s);
  s = stripHtmlTags(s);
  s = stripWikiLinks(s);
  s = stripTemplates(s);
  // markdown images / links → display text; empty links removed
  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, "");
  s = s.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
  s = s.replace(/\bhttps?:\/\/[^\s)）」]+/gi, "");
  // markdown emphasis (bold / italic underscore)
  s = s.replace(/\*\*([^*]+)\*\*/g, "$1");
  s = s.replace(/__([^_]+)__/g, "$1");
  s = s.replace(/(^|[\s(])_([^_\s][^_]*?)_(?=\s|[.,;:!?)]|$)/g, "$1$2");
  // 图表/公式/章节引用与 See also 交叉引用（答案不依赖论文/维基来源结构）
  s = s.replace(/\([^()]*(?:\b(?:Figures?|Fig\.?|Tables?|Equations?|Eq\.?|Sections?|Chapters?)\s*\d+[^()]*)\)/gi, "");
  s = s.replace(/\b(?:Figure|Fig\.?|Table|Equation|Eq\.?)\s*\d+[a-z]?(?:\s*[,\-–—]\s*\d+[a-z]?)*\b/gi, "");
  s = s.replace(/\b(?:Section|Chapter)\s+\d+(?:\.\d+)*\b/gi, "");
  s = s.replace(/\b(?:See also|Zie ook|Voir aussi)\s*:\s*[^.\n]*\.?/gi, "");
  // 页面/网站元信息不作为答案内容
  s = s.replace(/\bFurther details\b[^\n]*/gi, "");
  s = s.replace(/\b(?:available|found|see)\s+(?:on|at)?\s*the\s+(?:web\s*site|website)[^.]*?(?:\.|$)/gi, "");
  s = s.replace(/\b(?:web\s*site|website)\b[^.]*?(?:\.|$)/gi, "");
  // 文献/作者-年份引用（题名来源仍保留在 source 中）
  s = s.replace(/\([A-Z][A-Za-z'’\-]+(?:\s+(?:et al\.|and\s+[A-Z][A-Za-z'’\-]+))?,?\s*(?:19|20)\d{2}[a-z]?(?:;\s*[^()]*?)?\)/g, "");
  s = s.replace(/\b[A-Z][A-Za-z'’\-]+\s+et\s+al\.\s*\((?:19|20)\d{2}[a-z]?\)\s*/g, "");
  // 引用/脚注标记
  s = s.replace(/\^\[[^\]]+\]\^/g, "");
  s = s.replace(/\^(?:\[[^\]]+\])+\^/g, "");
  s = s.replace(/\[\d+(?:\s*[,;–—-]\s*\d+)*\]/g, "");
  // 别名/强调的 markdown 转义
  s = s.replace(/\\(['"\\\[\]{}_*.,;:!?()])/g, "$1");
  // 上下标（~sub~ / ^sup^）；只转换能安全映射的简单内容
  s = s.replace(/~([A-Za-z0-9+\-]+)~/g, (m, c) => mapScript(c, SUB_MAP) || c);
  s = s.replace(/\^([0-9+\-]+)\^/g, (m, c) => mapScript(c, SUP_MAP) || c);
  // 去掉残余的 wiki 标记
  s = s.replace(/<\/?[^>]+>/g, " ");
  s = s.replace(/\s+([,.;:!?])/g, "$1");
  s = s.replace(/,\s*\./g, ".");
  s = s.replace(/\(\s*\)/g, "").replace(/\[\s*\]/g, "");
  s = s.replace(/\.{2,}$/g, ".");
  s = s.replace(/\s+/g, " ").trim();
  return math.restore(s);
}

/** 章节标题清洗（不保留链接/粗体标记） */
function cleanHeading(text) {
  let s = cleanInline(text);
  s = s.replace(/^\s*#{1,6}\s*/, "");
  s = s.replace(/^\*\*/g, "").replace(/\*\*$/g, "").replace(/^\[|\]$/g, "").trim();
  return s.replace(/\s+/g, " ");
}

// ---------------------------------------------------------------------------
// 文档结构解析
// ---------------------------------------------------------------------------

function parseSourceHeader(text, manifestEntry, sourceFile) {
  const raw = String(text || "");
  const commentMatch = raw.match(/^<!--([\s\S]*?)-->/);
  const comment = commentMatch ? commentMatch[1] : "";
  let wiki = "";
  let url = "";
  let revid = null;
  let captured = "";
  const labelMatch = comment.match(/(?:来源|來源|source)\s*[:：]\s*([^·]+)/i);
  if (labelMatch) wiki = labelMatch[1].trim();
  const urlMatch = comment.match(/https?:\/\/[^\s·]+/i);
  if (urlMatch) url = urlMatch[0].replace(/[.,;]$/, "");
  const revMatch = comment.match(/(?:revid|revision|修订|修訂|版本)\s*[:：]?\s*(\d+)/i);
  if (revMatch) revid = Number(revMatch[1]);
  const capMatch = comment.match(/(?:抓取|retrievedAt|retrieved|采集时间|採集時間)\s*[:：]?\s*([^·]+)/i);
  if (capMatch) captured = capMatch[1].trim();
  const updatedMatch = comment.match(/(?:修订时间|修訂時間|revisionTimestamp|updated)\s*[:：]?\s*([^·]+)/i);
  const updated = updatedMatch ? updatedMatch[1].trim() : "";
  if (manifestEntry) {
    if (!url && manifestEntry.url) url = manifestEntry.url;
    if (revid == null && manifestEntry.revid != null) revid = manifestEntry.revid;
    if (!wiki && manifestEntry.title) wiki = manifestEntry.title;
  }
  if (!url) {
    const u = raw.match(/(https?:\/\/[^\s<>"]+)/);
    if (u) url = u[1].replace(/[.,;]$/, "");
  }
  let site = "";
  try {
    if (url) site = new URL(url).host.replace(/^www\./, "");
  } catch {
    site = "";
  }
  return {
    source_label: wiki,
    url,
    revid,
    captured,
    updated,
    site,
    markdown_file: sourceFile || (manifestEntry && ((manifestEntry.files && manifestEntry.files.markdown) || manifestEntry.markdown)) || "",
  };
}

function isHeadingLine(line) {
  return /^\s*#{1,6}\s+/.test(line);
}

function headingInfo(line) {
  const m = String(line || "").match(/^\s*(#{1,6})\s+(.+?)\s*$/);
  return m ? { level: m[1].length, text: cleanHeading(m[2]) } : null;
}

/**
 * 解析一篇文章：标题、导言、章节（含父级路径）、定义框。
 * 代码围栏、HTML 注释与表格内的 # 不当作标题。
 */
function parseDocument(text) {
  const rawLines = String(text || "").replace(/\r\n?/g, "\n").split("\n");
  let inFence = false;
  let inComment = false;
  const lines = [];
  const headingIdx = [];
  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      lines.push(line);
      continue;
    }
    if (inFence) {
      lines.push(line);
      continue;
    }
    if (inComment) {
      lines.push(line);
      if (/-->/.test(line)) inComment = false;
      continue;
    }
    if (/<!--/.test(line)) {
      lines.push(line);
      if (!/-->/.test(line)) inComment = true;
      continue;
    }
    lines.push(line);
    const h = headingInfo(line);
    if (h) headingIdx.push({ i, level: h.level, text: h.text });
  }

  // 首个标题是页面标题；其后的标题都作为章节（MediaWiki 转 markdown 有时用 # 作为章节）
  const titleHead = headingIdx[0] || null;
  const title = titleHead ? titleHead.text : "";
  const titleLine = titleHead ? titleHead.i : -1;
  const sections = [];
  const stack = [];
  const afterTitle = headingIdx.slice(titleHead ? 1 : 0);
  for (let k = 0; k < afterTitle.length; k++) {
    const h = afterTitle[k];
    while (stack.length && stack[stack.length - 1].level >= h.level) stack.pop();
    const path = stack.map((x) => x.text).concat(h.text);
    const end = k + 1 < afterTitle.length ? afterTitle[k + 1].i : lines.length;
    sections.push({
      level: h.level,
      heading: h.text,
      path,
      start: h.i,
      end,
      bodyLines: lines.slice(h.i + 1, end),
    });
    stack.push({ level: h.level, text: h.text });
  }
  const leadStart = titleLine >= 0 ? titleLine + 1 : 0;
  const leadEnd = afterTitle.length ? afterTitle[0].i : lines.length;
  const leadLines = lines.slice(leadStart, leadEnd);
  return { title, titleLine, lines, sections, leadLines };
}

// ---------------------------------------------------------------------------
// Definition / Definitie 框解析
// ---------------------------------------------------------------------------

const DEF_LABEL_RE = /\*\*\s*(Definition of|Definitie van|Définition de)\s+(.+?)\s*:\s*\*\*/i;
const DEF_FOOTER_RE = /^(?:This is the common definition|Dit is de algemene definitie|Ceci est la définition commune|©\s*VLIZ|Deze definities|This definition)/i;

function cleanTerm(s) {
  return cleanInline(String(s || ""))
    .replace(/^\[|\]$/g, "")
    .replace(/[*_`]/g, "")
    .replace(/\s*:\s*$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * 提取定义框。返回 [{term, text, labelType, language, line, endLine}]
 */
function extractDefinitionBoxes(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!/\*\*\s*(?:Definition of|Definitie van|Définition de)\s+/i.test(line)) continue;
    const m = line.match(DEF_LABEL_RE);
    if (!m) continue;
    const labelType = m[1];
    const term = cleanTerm(m[2]);
    if (!term) continue;
    const body = [];
    let endLine = i;
    for (let j = i + 1; j < lines.length; j++) {
      const raw = lines[j];
      const t = raw.trim();
      if (/^\+[-+]+\+?$/.test(t)) {
        endLine = j;
        break;
      }
      if (!/^\|/.test(t)) break;
      const cell = t.replace(/^\|/, "").replace(/\|$/, "").trim();
      if (!cell) {
        endLine = j;
        continue;
      }
      if (DEF_FOOTER_RE.test(cell)) {
        endLine = j;
        break;
      }
      body.push(cell);
      endLine = j;
    }
    const text = cleanInline(body.join(" ")).trim();
    if (text && text.length >= MIN_DEF) {
      out.push({
        term,
        text,
        labelType,
        language: languageOfDefinitionLabel(labelType),
        line: i,
        endLine,
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// 章节过滤与问答构造
// ---------------------------------------------------------------------------

const NOISE_HEADING_RE =
  /^(?:references?|referenties?|bibliography|bibliografie|bibliographie|literature cited|works cited|sources|bronnen|geraadpleegde bronnen|(?:les\s+)?r[ée]f[ée]rences?|notes\s+et\s+r[ée]f[ée]rences?|sources cit[ée]es|see also|see also:|related articles?|articles? (?:li[ée]s|associ[ée]s|connexes)|external links?|liens externes|externe links?|internal links?|links internes|interne links?|further reading|suggested reading|meer weten|pour en savoir plus|lectures? suppl[ée]mentaires?|disclaimer|avertissement|acknowledg(?:e)?ments?|dankwoord|remerciements|about the authors?|over de auteurs?|à propos des auteurs?|how to cite|hoe verwijzen naar deze pagina|citer cette page|cite this page|citation|categories?|cat[ée]gories?|categorie(?:n|ën)?|licen[cs]e|copyright|auteursrecht|author contributions?|contributors?|wetenschappelijke naam|scientific name|gallery|galerie|afbeeldingen|photos?|article reviewed by|zie ook|voir aussi|contents?|table of contents)\b/i;
const NOISE_HEADING_ZH_RE =
  /^(?:参考文献|參考文獻|参考资料|參考資料|参见|參見|參考|参考|另见|另見|外部链接|外部連結|外部連接|分类|分類|扩展阅读|延伸阅读|延伸閱讀|注释|註釋|脚注|註腳|相关条目|相關條目|目录|目錄|维基百科|維基百科|教学目标|教學目標|学习目标|學習目標|更新说明|更新說明|访问方式|訪問方式|适用对象|適用對象|先修知识|先修知識)(?:\s|$)/i;

const NOISE_LINE_RES = [
  /^The main author of this article/i,
  /^Please note that others may also have edited/i,
  /^Citation\s*:/i,
  /^For other articles by this author/i,
  /^For an overview of contributions/i,
  /^Article reviewed by\b/i,
  /See the discussion page/i,
  /^This article should be read in conjunction/i,
  /^\[\[(?:File|Image|Category|Bestand|Afbeelding):/i,
  /^(?:File|Fichier|Bestand|Image)\s*:/i,
  /^\+\s*-{3,}\s*\+/,
  /^Fig(?:ure)?\.?\s*\d+[a-z]?\s*[:.]/i,
  /^Figure\s+\d+[a-z]?\s*:/i,
  /^(?:Photo|Image|Figure|Diagram|Map)\s+credit\b/i,
  /^(?:Source|Credit)\s*[:：]/i,
  /^:::/,
  /^```\s*\{=html\}/,
  /^(?:--\s*)+$/,
  /^(?:__TOC__|__NOTOC__)$/,
  /^See also\s*[:：]/i,
  /^Zie ook\s*[:：]/i,
  /^Voir aussi\s*[:：]/i,
  /^Related articles?\s*[:：]/i,
  /^References?\s*[:：]\s*$/i,
  /^_See_\s+/i,
  /^See\s+\S+\s*[,.]?$/i,
  /^[-*]\s*(?:来源|來源|模块\s*ID|模块ID|主題|主题|类型|类型|语言|語言|发布时间|發佈時間|时长|時長|关键词|關鍵詞|原站路径|原站路徑|全文状态|全文狀態)\s*[:：]/i,
  /^[-*]\s*(?:Source|Module ID|Topic|Type|Language|Published|Duration|Keywords|Original path|Full text)\s*:/i,
  /^Dr\.\s+.*\bwas invited on\b/i,
  /^_(?:See|See also|Compare)_\s+/i,
  /^-{3,}$/,
  /^\*{3,}$/,
  /^\*?\[(?:查|论|論|编|編|參|参|閱|阅)\]\s*[:：]/,
  /^\*\[(?:查|论|論|编|編)\]/,
];

function isNoiseHeading(h) {
  const heading = String(h || "").trim();
  return NOISE_HEADING_RE.test(heading) || NOISE_HEADING_ZH_RE.test(heading);
}

function isNoiseLine(line) {
  const t = String(line || "").trim();
  if (!t) return false;
  return NOISE_LINE_RES.some((re) => re.test(t));
}

/** 判断是否术语表页面；用于把 ### 词条转成 "What is <term>?" */
function isGlossaryPage(title) {
  return /\b(?:definitions? of|definitions?|glossary|terminology|glossaire|lexique|begrippen|woordenlijst)\b/i.test(String(title || ""));
}

/** 去掉 ::: 图占位块（连同其后缩进的粗体图注）；这些是图片/图注转换残留 */
function stripPlaceholderBlocks(lines) {
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const raw = lines[i];
    const t = String(raw || "").trim();
    if (/^(?:[-*+]\s*)?:::\s*$/.test(t)) {
      i++;
      while (i < lines.length) {
        const x = lines[i];
        const xt = String(x || "").trim();
        if (!xt) {
          i++;
          continue;
        }
        if (/^\s{2,}/.test(x) || /^\*\*[^*]+\*\*\s*$/.test(xt)) {
          i++;
          continue;
        }
        break;
      }
      continue;
    }
    out.push(String(raw || "").replace(/\s*:::\s*/g, " "));
    i++;
  }
  return out;
}

/** 去掉导言开头连续的短导航行（如 MediaWiki 页面导航列表），至少 3 个短块才处理 */
function stripLeadingShortBlocks(text) {
  const paras = String(text || "").split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  let i = 0;
  while (i < paras.length) {
    const p = paras[i];
    if (p.length <= 100 && !/[.!?。！？]/.test(p)) i++;
    else break;
  }
  if (i >= 3 && i < paras.length) return paras.slice(i).join("\n\n");
  return String(text || "").trim();
}

/** 去掉由长横线界定的公式/信息框（MinerU/wikitext 转换后的伪表格） */
function stripDashBlocks(lines) {
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const t = String(lines[i] || "").trim();
    if (/^-{10,}$/.test(t)) {
      let j = i + 1;
      while (j < lines.length && !/^-{10,}$/.test(String(lines[j] || "").trim())) j++;
      if (j < lines.length) {
        const inner = lines.slice(i + 1, j).map((x) => String(x || "").trim()).filter(Boolean);
        // 含 Formula / Scientific name / Taxonomy 的块是信息框，整块丢弃；
        // 其他横线只是分隔符，去掉横线本身，正文保留。
        const isInfo = inner.some((x) => /^(?:Formula|Chemical formula|Molecular formula|Scientific name|Taxonomy|Taxonomie)\b/i.test(x));
        if (isInfo) {
          i = j + 1;
          continue;
        }
      }
      i++;
      continue;
    }
    out.push(lines[i]);
    i++;
  }
  return out;
}

/** 判断是否公式/表格碎片行（非散文，不应进入段落） */
function isFormulaFragment(t) {
  const s = String(t || "").trim();
  if (!s) return false;
  if (s.length > 140) return false;
  if (/[。.!?！？]\s*$/.test(s)) return false;
  if (/[=≈→←∑∫∂√]/.test(s) && (/\b(?:alpha|beta|gamma|delta|rho|nu|tau|phi|psi|omega)\b/i.test(s) || /[A-Za-zΑ-ω]\s*=/.test(s) || /[−\-+]?[A-Za-z0-9]+\s*[=→]/.test(s))) return true;
  if (/^(?:[A-Za-zΑ-ω]\s*[=→]|.*\b(?:frac|partial|sqrt|sum|int)\b|.*[∂∇])/.test(s) && !/\s{3,}/.test(s)) return true;
  if (/\|\s*.*\s*\|/.test(s) && /\s\|\s/.test(s) && !/[。.!?！？]$/.test(s) && s.length <= 100) return true;
  return false;
}

/** 中文图注/图片说明行 */
function isCaptionLine(t, site) {
  const s = String(t || "").trim();
  if (!s) return false;
  const hasCjk = /[\u3400-\u9fff]/.test(s);
  if (hasCjk && s.length <= 220) {
    if (/(?:图|圖|图表|圖表|示意图|示意圖|卫星图|衛星圖|卫星图像|衛星圖像|水汽|照片|动画|動畫|影像|插图|插圖|图片|圖片|示意图|分布图|分布圖)/.test(s) && !/[？?]$/.test(s)) {
      // Avoid dropping real prose that merely mentions a figure inline with a full sentence about the topic.
      if (/^(?:在这张|在這張|上[图圖]|如[图圖]|图\s*\d|圖\s*\d|左[图圖]|右[图圖]|北半球|南半球|地球|卫星|衛星|自|从|從)/.test(s) || s.length <= 120 || /(?:的|是|为|為)?(?:图表|圖表|示意图|示意圖|照片|动画|動畫|影像|插图|插圖|卫星图像|衛星圖像)\s*$/.test(s)) {
        return true;
      }
      if (/(?:上空|左上|右上|中间|中間|左侧|左側|右侧|右側|显示|顯示|表示|拍摄|拍攝|观察|觀察|拍摄于|源|来源)/.test(s) && s.length <= 160) return true;
    }
    if (/^(?:自|从|從).{0,30}(?:观察|觀察|拍摄|拍攝|看去|看)/.test(s)) return true;
  }
  if (!hasCjk) {
    if (/^(?:Figure|Fig\.?|Photo|Image|Caption|Diagram|Map|Chart)\b\s*\d*/i.test(s)) return true;
    if (/\b(?:infographic|photo credit|image credit|download image)\b/i.test(s) && s.length <= 120) return true;
    if (/^\([^)]*\b(?:photo|image|figure|fig\.?|credit|©)\b[^)]*\)$/i.test(s)) return true;
  }
  return false;
}

/** 卡片/标题式单独行：短、无句末标点、非列表/公式/冒号导语 */
function isStandaloneTitleLine(t, lines) {
  const s = String(t || "").trim();
  if (!s) return false;
  if (/^(?:[-*+•]\s|\d+[.)]\s|[a-zA-Z][.)]\s)/.test(s)) return false;
  if (/[:：]\s*$/.test(s)) return false;
  if (/[.!?。！？]\s*$/.test(s)) return false;
  if (isFormulaFragment(s)) return false;
  if (isCaptionLine(s)) return true;
  if (lines && lines.length > 1) return false;
  const hasCjk = /[\u3400-\u9fff]/.test(s);
  const limit = hasCjk ? 70 : 130;
  if (s.length > limit) return false;
  if (hasCjk) return !/[，,；;]/.test(s);
  // Sentence-like single line (even without terminal punctuation), e.g. regulation clauses.
  if (/\b(?:is|are|was|were|be|been|being|has|have|had|can|could|will|would|may|might|must|should|include|includes|included|require|requires|required|contain|contains|describe|describes|consist|consists|provide|provides|use|uses|used|allow|allows|refer|refers|mean|means|occur|occurs|form|forms|result|results)\b/i.test(s)) {
    return false;
  }
  return s.split(/\s+/).length <= 10;
}

/** 段落级噪声（站点适配，如 NOAA Education 的新闻/实习/课程提示） */
const SITE_NOISE_PARAGRAPH_RES = [
  /^(?:Learning Lesson:|Take it to the MAX!|\*\*Learning Lesson:\*\*|\*\*Take it to the MAX!\*\*)/i,
  /^(?:Download Image|Skip to main content|Follow us)\b/i,
  /\boffsite link\b/i,
];
const NOAA_TEASER_RES = [
  /^(?:NOAA|NOAA['’]s|NASA)\b/,
  /^(?:This new tool|New research|A recent report|A NOAA-funded study|Global carbon emissions|In the 1970s,|Alison Novara|Equipped with a suite|Learn how|The team successfully|Thousands of amateur|Fries depend on|Hi! I['’]m|In 2004,|When oil or chemicals)/,
  /^(?:Educators can use|Whether humans live|ENSO provides teachers|The resources in this collection|Take a bite of dinner|Ocean acidification is a problem that impacts the ocean ecosystem as well as commercial)/,
  /\b(?:internship|Hollings scholar|EPP\/MSI Scholar|NOAA['’]s)\b/i,
];

const COURSE_DESCRIPTION_START_RE =
  /^(?:This|The)\s+(?:[A-Za-z0-9.'-]+\s+){0,6}(?:lesson|module|webcast|presentation|training|tutorial|workshop|briefing|lecture)\b/i;
const COURSE_DESCRIPTION_COURSE_RE = /^(?:This|The|Our)\s+(?:[A-Za-z0-9.'-]+\s+){0,3}course\b(?!\s+of\b)/i;
const COURSE_DESCRIPTION_ACTIVITY_RE = /^This\s+(?:exercise|activity)\b/i;
const COURSE_DESCRIPTION_LEAD_RE =
  /^(?:(?:By|At)\s+the\s+end\s+of\s+this\s+(?:lesson|module|course)|(?:The|This)\s+(?:goal|purpose|aim|objective|intent)\s+of\s+(?:this|the)\s+(?:training\s+)?(?:lesson|module|course|webcast|presentation|exercise|series)|(?:In|During)\s+this\s+(?:lesson|module|course|webcast|presentation|training|exercise)|This\s+(?:is\s+)?(?:part\s+of|a\s+recreation|based\s+on|a\s+shorter\s+companion|the\s+(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|latest|new|\d+(?:st|nd|rd|th)?)\s+(?:in\s+a\s+series|lesson|module|course)))\b/i;

/** Course / module / lesson description paragraphs are not scientific knowledge. */
function isCourseDescriptionParagraph(text) {
  const t = String(text || "").trim();
  if (!t) return false;
  return (
    COURSE_DESCRIPTION_START_RE.test(t) ||
    COURSE_DESCRIPTION_COURSE_RE.test(t) ||
    COURSE_DESCRIPTION_ACTIVITY_RE.test(t) ||
    COURSE_DESCRIPTION_LEAD_RE.test(t)
  );
}

function isTeaserParagraph(p, site) {
  const t = String(p || "").trim();
  if (!t) return false;
  if (SITE_NOISE_PARAGRAPH_RES.some((re) => re.test(t))) return true;
  if (/noaa\.gov/i.test(String(site || "")) && NOAA_TEASER_RES.some((re) => re.test(t))) return true;
  if (isCourseDescriptionParagraph(t)) return true;
  return false;
}

/** Split over-long paragraphs at sentence boundaries; returns [{text, chunkIndex, chunkCount}] */
function splitLongParagraph(text, maxChars = 1000) {
  const t = String(text || "").trim();
  const max = Math.max(300, Number(maxChars) || 1000);
  if (t.length <= max) return [{ text: t, chunkIndex: 0, chunkCount: 1 }];
  const sentences = t.match(/[^.!?。！？]+[.!?。！？]+[)"'”’\]】]*|[^.!?。！？]+$/g) || [t];
  const chunks = [];
  let buf = "";
  for (const sRaw of sentences) {
    const sentence = sRaw.trim();
    if (!sentence) continue;
    if (buf && buf.length + 1 + sentence.length > max) {
      chunks.push(buf.trim());
      buf = sentence;
    } else {
      buf = buf ? buf + " " + sentence : sentence;
    }
  }
  if (buf.trim()) chunks.push(buf.trim());
  const result = [];
  for (const c of chunks) {
    if (c.length <= max * 1.6) {
      result.push(c);
      continue;
    }
    // Very long sentence: split on punctuation/commas.
    let rest = c;
    while (rest.length > max) {
      let cut = rest.lastIndexOf("; ", max);
      if (cut < max * 0.5) cut = rest.lastIndexOf(", ", max);
      if (cut < max * 0.5) cut = max;
      result.push(rest.slice(0, cut + 1).trim());
      rest = rest.slice(cut + 1).trim();
    }
    if (rest) result.push(rest);
  }
  return result.map((text, i) => ({ text, chunkIndex: i, chunkCount: result.length }));
}

/** 抽取条目标题别名/全称（用于 "What is X?" 与 ACCOBAMS 协定全称等稳定事实） */
function extractAliases(title, doc, source) {
  const t = String(title || "").trim();
  const aliases = [];
  const add = (x) => {
    const v = String(x || "").replace(/\s+/g, " ").trim();
    if (!v || v.length < 3 || v.length > 220) return;
    if (v.toLowerCase() === t.toLowerCase()) return;
    // Reject descriptive fragments such as "and the resulting thunder" captured from prose parentheses.
    if (/^(?:and|or|but|which|that|who|where|when|while|because|if|as|with|from|to|of)\b/i.test(v)) return;
    if (/^[a-z]/.test(v)) return;
    if (!aliases.some((a) => a.toLowerCase() === v.toLowerCase())) aliases.push(v);
  };
  const allText = String(doc ? doc.lines.join("\n") : "");
  // Explicit patterns: "**Term** (Full Name)" / "Term (Full Name)" / "Full Name (ACRONYM)"
  const esc = t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (t) {
    const re1 = new RegExp(esc + "\\s*[（(]\\s*([^()（）]{4,160})\\s*[)）]", "i");
    const m1 = allText.match(re1);
    if (m1) {
      const inner = m1[1].split(/[，,;；]/).map((x) => x.trim()).filter((x) => x.length >= 4 && /[A-Za-z\u3400-\u9fff]/.test(x));
      inner.slice(0, 2).forEach(add);
    }
    const re2 = new RegExp("([A-Z][A-Za-z'’\\- ]{4,120})\\s*[（(]\\s*" + esc + "\\s*[)）]", "i");
    const m2 = allText.match(re2);
    if (m2) add(m2[1]);
  }
  // ACROBAMS-style: uppercase acronym title + long non-question heading as full name.
  const isAcronym = /^[A-Z][A-Z0-9-]{2,11}$/.test(t);
  if (isAcronym && doc && Array.isArray(doc.sections)) {
    for (const sec of doc.sections) {
      const h = String(sec.heading || "").trim();
      if (h.length >= 22 && h.split(/\s+/).length >= 4 && !/[?？]/.test(h) && !isNoiseHeading(h)) {
        add(h);
        break;
      }
    }
  }
  // Reverse: long title with parenthesized acronym/alias in first heading or lead.
  if (doc && Array.isArray(doc.sections)) {
    for (const sec of doc.sections) {
      const m = String(sec.heading || "").match(/^(.{8,160}?)\s*[（(]([^()（）]{2,60})[)）]\s*$/);
      if (m) {
        add(m[1]);
        add(m[2]);
      }
    }
  }
  return aliases.slice(0, 4);
}

/**
 * For acronym-titled articles with a known full name, ensure a definition question
 * ("What is ACCOBAMS?") includes the full name in the answer.
 */
function applyDefinitionAlias(question, answer, title, aliases) {
  const t = String(title || "").trim();
  const a = String(answer || "");
  if (!t || !a || !Array.isArray(aliases) || !aliases.length) return a;
  if (!/^[A-Z][A-Z0-9-]{2,11}$/.test(t)) return a;
  const full = aliases.find((x) => typeof x === "string" && x.length >= 15 && /\s+/.test(x) && /^[A-Z]/.test(x));
  if (!full) return a;
  if (a.toLowerCase().includes(full.toLowerCase())) return a;
  const q = String(question || "").trim();
  const escT = t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const isDefQ =
    new RegExp("^(?:what|who)\\s+(?:is|are|was|were)\\s+(?:the\\s+)?" + escT + "\\s*[?？]?$", "i").test(q) ||
    new RegExp("^(?:什么是|什麼是|何谓|何謂)\\s*" + escT + "\\s*[?？]?$").test(q);
  if (!isDefQ) return a;
  const start = new RegExp("^(" + escT + ")\\b");
  if (start.test(a)) return a.replace(start, `$1 (${full})`);
  return a;
}

/** Detect paragraphs whose math formula is missing and leaving a broken sentence. */
function looksLikeMathLost(text) {
  const t = String(text || "").trim();
  if (!t) return false;
  // A complete math display already present: not lost.
  if (/\$[^$\n]{1,200}\$/.test(t)) return false;
  // Explicit math introduction with no closing sentence / no displayed result.
  const intro = /\b(?:is\s+(?:equal\s+to|given\s+by|defined\s+as|expressed\s+as|approximated\s+by|written\s+as|described\s+by)|are\s+(?:given\s+by|defined\s+as|expressed\s+as|described\s+by)|can\s+be\s+(?:written|expressed|approximated)\s+(?:as|by)|as\s+follows\s*:)\s*$/i;
  if (intro.test(t)) return true;
  // Ends with a dangling connective/preposition and has no terminal sentence punctuation.
  if (!/[.!?。！？]["'”’)\]]*\s*$/.test(t)) {
    if (/(?:\b(?:by|as|from|with|of|to|is|are|equals?)\s*$|[:：]\s*$|[=≈→]\s*$)/i.test(t) && t.length >= 45) return true;
    if (/其中|如下[：:]?$|等于$|表示为$|表示为[：:]$|近似为$/.test(t)) return true;
  }
  // Broken connective stem with no predicate: "where the coefficients ... are"
  if (/^\s*(?:where|in\s+which|for\s+which|such\s+that)\b/i.test(t) && !/[.!?。！？]\s*$/.test(t)) return true;
  if (/^\s*where\s+\$?/.test(t) && t.length < 300 && !/[.!?]\s*$/.test(t)) return true;
  return false;
}

/**
 * 清洗一段 wiki 行（章节正文/导言）。
 * 去掉表格（定义框/作者框/公式框）、作者/reviewer 框、图注、链接区、HTML 块等。
 */
function cleanWikiLines(lines, options = {}) {
  const sourceLines = stripDashBlocks(stripPlaceholderBlocks(lines || []));
  const out = [];
  let inFence = false;
  let inComment = false;
  let inKeywords = false;
  const META_BULLET_RE =
    /^[-*]\s*(来源|來源|模块\s*ID|模块ID|主題|主题|类型|類型|语言|語言|发布时间|發佈時間|时长|時長|关键词|關鍵詞|原站路径|原站路徑|全文状态|全文狀態|Source|Module ID|Topic|Type|Language|Published|Duration|Keywords|Original path|Full text)\s*[:：]/i;
  for (let i = 0; i < sourceLines.length; i++) {
    const raw = sourceLines[i];
    const t = raw.trim();
    if (/^\s*```/.test(raw)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (inComment) {
      if (/-->/.test(raw)) inComment = false;
      continue;
    }
    if (/<!--/.test(raw)) {
      if (!/-->/.test(raw)) inComment = true;
      continue;
    }
    const metaMatch = t.match(META_BULLET_RE);
    if (metaMatch) {
      inKeywords = /^(?:关键词|關鍵詞|Keywords)$/i.test(metaMatch[1].replace(/\s+/g, ""));
      continue;
    }
    if (inKeywords) {
      // COMET keyword lists may be split across blank lines without bullets.
      if (!t) continue;
      if (!/[.!?。！？]/.test(t)) continue;
      inKeywords = false;
    }
    if (!t) {
      out.push("");
      continue;
    }
    if (/^\|/.test(t)) continue;
    if (/^\+[-+]+\+?$/.test(t)) continue;
    const lineText = t.replace(/^>\s?/, "");
    if (isNoiseLine(raw) || isNoiseLine(lineText)) continue;
    // 纯图片/图注/占位块
    if (/^\[!.*\]$/.test(t)) continue;
    if (/^\[image\b/i.test(t)) continue;
    if (/^(?:--|\s*--\s*--)\s*$/.test(t)) continue;
    const cleaned = cleanInline(lineText);
    if (!cleaned) continue;
    // 清洗后仍可能残留的作者/图注行
    if (isNoiseLine(cleaned)) continue;
    if (/^See\s+[A-Za-z][\w-]+(?:\s+balance)?\s*[,.]?$/i.test(cleaned)) continue;
    out.push(cleaned);
  }
  // Block-level filtering: drop standalone title/caption lines, formula fragments,
  // teaser paragraphs, and site-specific card noise; repair missing spaces after sentence punctuation.
  const rawBlocks = [];
  let curBlock = [];
  for (const line of out) {
    if (!line) {
      if (curBlock.length) {
        rawBlocks.push(curBlock);
        curBlock = [];
      }
      continue;
    }
    curBlock.push(line);
  }
  if (curBlock.length) rawBlocks.push(curBlock);
  const kept = [];
  let skipNextTeaser = false;
  for (const block of rawBlocks) {
    if (block.length === 1) {
      const line = block[0];
      const joined = line.trim();
      if (isFormulaFragment(joined)) continue;
      if (isCaptionLine(joined, options.site)) continue;
      if (isStandaloneTitleLine(joined, block)) {
        skipNextTeaser = /noaa\.gov/i.test(String(options.site || ""));
        continue;
      }
      if (/[?？]$/.test(joined) && joined.length <= 90) continue; // rhetorical caption / card prompt
    }
    const text = block.join(" \n").trim();
    if (isTeaserParagraph(text, options.site)) continue;
    if (skipNextTeaser) {
      skipNextTeaser = false;
      if (text.length <= 520) continue; // card teaser paragraph following a card title
    }
    const fixed = block
      .map((l) => l.replace(/([a-z0-9])([.!?])(?=[A-Z][a-z])/g, "$1$2 ").replace(/([\u3400-\u9fff])([。！？])(?=[\u3400-\u9fff])/g, "$1$2"))
      .join("\n");
    kept.push(fixed);
  }
  return kept.join("\n\n").replace(/^\n+/, "").replace(/\n+$/, "");
}

function wordCount(s) {
  return (String(s || "").match(/[A-Za-zÀ-ÿ0-9]+|[\u3400-\u9fff]/g) || []).length;
}

function meaningful(text, minChars, minWords) {
  const t = String(text || "").trim();
  if (t.length < minChars) return false;
  if (wordCount(t) < minWords) return false;
  return true;
}

/** 将长答案按段落/句子拆成 <= maxChars 的块；不截断内容 */
function splitAnswer(text, maxChars) {
  const t = String(text || "").trim();
  if (!t) return [];
  const max = Math.max(400, Number(maxChars) || MAX_ANSWER);
  if (t.length <= max) return [t];
  const paras = t.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const parts = [];
  let buf = "";
  const flush = () => {
    if (buf.trim()) parts.push(buf.trim());
    buf = "";
  };
  const addChunk = (chunk) => {
    if (!buf) {
      buf = chunk;
      return;
    }
    if (buf.length + 2 + chunk.length <= max) {
      buf += "\n\n" + chunk;
    } else {
      flush();
      buf = chunk;
    }
  };
  for (const p of paras) {
    if (p.length <= max) {
      addChunk(p);
      continue;
    }
    // 超长单段：按句子切分
    const sentences = p.split(/(?<=[.!?。！？])\s+/);
    for (const s of sentences) {
      if (s.length <= max) {
        addChunk(s);
        continue;
      }
      for (let k = 0; k < s.length; k += max) {
        const piece = s.slice(k, k + max).trim();
        if (piece) {
          flush();
          parts.push(piece);
        }
      }
    }
  }
  flush();
  return parts.length ? parts : [t];
}

/** 章节标题本身就是问句时，去掉 "Theme 2:" 这类编号前缀 */
function questionHeadingText(h) {
  const t = String(h || "").trim();
  const m = t.match(/^(?:Theme|Topic|Part|Chapter|Section|Phase|Theme)\s+[0-9IVXLC]+[.):\-–—]\s*(.+)$/i);
  return m && /\?$/.test(m[1].trim()) ? m[1].trim() : t;
}

function normalizeQuestion(q) {
  return String(q || "")
    .toLowerCase()
    .replace(/[“”"«»]/g, "")
    .replace(/\s+/g, " ")
    .replace(/[?.!]+$/g, "")
    .trim();
}

function normalizeAnswer(a) {
  return String(a || "").replace(/\s+/g, " ").trim();
}

function slugify(s) {
  return (
    String(s || "")
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .toLowerCase()
      .slice(0, 80) || "wiki"
  );
}

function shortHash(s) {
  return crypto.createHash("sha1").update(String(s || "")).digest("hex").slice(0, 6);
}

/**
 * 构建 overview 用的“清理后源条目”块，按文档顺序：
 *   Lead → 定义框 → 章节（噪声章节/References 等不进入）
 * 块的 id 与 extractWikiQAs 的 source.block_id 对齐，供 overview 高亮映射。
 * 每个块带 paragraphs（与提取阶段使用同一 splitParagraphs 分组），供 QA 按 paragraph_index 定位。
 */
function extractSourceBlocks(md) {
  const doc = parseDocument(md);
  const defs = extractDefinitionBoxes(doc.lines);
  const lead = stripLeadingShortBlocks(cleanWikiLines(doc.leadLines));
  const sections = doc.sections.map((sec) => ({
    ...sec,
    noise: isNoiseHeading(sec.heading),
    body: cleanWikiLines(sec.bodyLines),
  }));
  const blocks = [];
  const pushDef = (d) => {
    blocks.push({
      id: "definition:" + d.line,
      kind: "definition",
      heading: "Definition of " + d.term,
      term: d.term,
      text: d.text,
      paragraphs: [d.text],
      line: d.line,
    });
  };
  if (lead) {
    blocks.push({ id: "lead", kind: "lead", heading: "Lead", text: lead, paragraphs: splitParagraphs(lead), line: 0 });
  }
  const assigned = new Set();
  const takeDefs = (from, to, include) => {
    for (const d of defs) {
      if (assigned.has(d) || d.line < from || d.line >= to) continue;
      assigned.add(d);
      if (include) pushDef(d);
    }
  };
  const firstStart = sections.length ? sections[0].start : Infinity;
  takeDefs(0, firstStart, true);
  for (const sec of sections) {
    const inside = defs.filter((d) => !assigned.has(d) && d.line >= sec.start && d.line < sec.end);
    if (sec.noise) {
      // 噪声章节不进入左栏；其中的定义框也丢弃，避免把 references 当正文。
      for (const d of inside) assigned.add(d);
      continue;
    }
    takeDefs(sec.start, sec.end, true);
    if (sec.body || inside.length) {
      blocks.push({
        id: "section:" + sec.start,
        kind: "section",
        heading: sec.heading,
        level: sec.level,
        path: sec.path,
        text: sec.body,
        paragraphs: splitParagraphs(sec.body),
        line: sec.start,
      });
    }
  }
  // 未归属的定义框（例如位于噪声章节之外但无对应 section 范围）
  takeDefs(0, Infinity, true);
  return blocks;
}

/** 中文段落按字符长度更短地判断阈值（200 个中文字符已是长段落）。 */
function effectiveMinChars(lang, base) {
  const n = Math.max(0, Number(base) || 0);
  if (String(lang || "").toLowerCase() === "zh") return Math.max(20, Math.round(n * 0.5));
  return n;
}

/** 取同章节相邻段落作为指代消解上下文（前文优先，限长）。 */
function neighborContext(paras, idx, beforeMax = 1400, afterMax = 500) {
  const before = [];
  let used = 0;
  for (let k = idx - 1; k >= 0 && used < beforeMax; k--) {
    const t = String(paras[k] || "");
    if (!t) continue;
    const remain = beforeMax - used;
    if (t.length > remain) {
      before.unshift(t.slice(t.length - remain));
      used = beforeMax;
      break;
    }
    before.unshift(t);
    used += t.length + 2;
  }
  const after = [];
  used = 0;
  for (let k = idx + 1; k < paras.length && used < afterMax; k++) {
    const t = String(paras[k] || "");
    if (!t) continue;
    const remain = afterMax - used;
    if (t.length > remain) {
      after.push(t.slice(0, remain));
      break;
    }
    after.push(t);
    used += t.length + 2;
  }
  return { before: before.join("\n\n"), after: after.join("\n\n") };
}

function zeroStats() {
  return {
    definitions: 0,
    lead: 0,
    sections: 0,
    terms: 0,
    skippedSections: 0,
    skippedParagraphs: 0,
    formatRejected: 0,
    answerFormatRejected: 0,
    leakageRejected: 0,
    qas: 0,
  };
}

function incrementStats(stats, seg) {
  if (!stats || !seg) return;
  if (seg.sourceField === "definition" || seg.kind === "definition") stats.definitions++;
  else if (seg.sourceField === "lead") stats.lead++;
  else if (seg.sourceField === "term") stats.terms++;
  else stats.sections++;
}

/**
 * 把文章解析为待生成 QA 的段落段（segments）。
 * 同一份解析既供确定性模板（--no-llm 基线）使用，也供 LLM 生成层使用；
 * segment 带 blockId / paragraphIndex / 同章节上下文，保证 overview 可定位。
 */
function prepareArticle(md, opts = {}) {
  const o = opts.options || {};
  const minDef = Number(o.minDefinitionChars) || MIN_DEF;
  const minLead = Number(o.minLeadChars) || MIN_LEAD;
  const minSection = Number(o.minSectionChars) || MIN_SECTION;
  const minTerm = Number(o.minTermChars) || MIN_TERM;
  const maxParagraph = Math.max(300, Number(o.maxParagraphChars) || 1000);
  const minDomain = Math.max(0, Number(o.minDomainScore) || 0);
  const deadline = String(o.deadline || "").trim();
  const includeDefs = o.includeDefinitions !== false;
  const includeLead = o.includeLead !== false;
  const includeSections = o.includeSections !== false;
  const includeGlossary = o.includeGlossary !== false;
  const langFilter = String(o.language || "all").toLowerCase();

  const doc = parseDocument(md);
  const title = doc.title || String(opts.fileStem || "wiki").replace(/\.md$/i, "");
  const language = detectLanguage(title + "\n" + String(md || "").slice(0, 8000));
  const source = parseSourceHeader(md, opts.manifestEntry, opts.relFile);
  const domain = scoreDomain(title, String(md || ""));
  const aliases = extractAliases(title, doc, source);
  const baseOpts = { ...o, maxAnswerChars: Number(o.maxAnswerChars) || MAX_ANSWER };
  if (langFilter && langFilter !== "all" && language !== langFilter) {
    return {
      filtered: true,
      title,
      language,
      questionLanguage: language,
      source,
      subject: title,
      aliases,
      domain,
      glossary: false,
      segments: [],
      stats: zeroStats(),
      skipReasons: ["language_filtered"],
      rejectedParagraphs: [],
      opts: baseOpts,
    };
  }
  if (deadline && source.updated && String(source.updated).slice(0, 10) < deadline) {
    return {
      filtered: true,
      title,
      language,
      questionLanguage: language,
      source,
      subject: title,
      aliases,
      domain,
      glossary: false,
      segments: [],
      stats: zeroStats(),
      skipReasons: ["stale_source:updated_" + String(source.updated).slice(0, 10)],
      rejectedParagraphs: [],
      opts: baseOpts,
    };
  }
  if (minDomain > 0 && domain.score < minDomain) {
    return {
      filtered: true,
      title,
      language,
      questionLanguage: language,
      source,
      subject: title,
      aliases,
      domain,
      glossary: false,
      segments: [],
      stats: zeroStats(),
      skipReasons: ["domain_filtered:score_" + domain.score + "_below_" + minDomain],
      rejectedParagraphs: [],
      opts: baseOpts,
    };
  }
  const qLang = questions.questionLanguageFor(language, o.questionLanguage);
  const glossary = isGlossaryPage(title);
  const allDefs = extractDefinitionBoxes(doc.lines);
  const defs = includeDefs ? allDefs : [];
  const subject =
    allDefs.length === 1
      ? allDefs[0].term || questions.normalizeTitleSubject(title)
      : questions.normalizeTitleSubject(title);
  const stats = zeroStats();
  const segments = [];
  const rejected = [];

  // 1) Definition boxes
  for (const d of defs) {
    if (!meaningful(d.text, minDef, 2)) continue;
    if (looksLikeMathLost(d.text)) {
      rejected.push({ section: "Definition", block_id: "definition:" + d.line, paragraph_index: 0, reason: "math_lost", text: d.text.slice(0, 260) });
      continue;
    }
    segments.push({
      kind: "definition",
      sourceField: "definition",
      section: "Definition",
      sectionLevel: null,
      blockId: "definition:" + d.line,
      paragraphIndex: 0,
      subject: d.term || subject,
      term: d.term || subject,
      text: d.text,
      questionKind: "definition",
      category: "definition",
      heading: "Definition",
      headingType: "generic",
      headingTopic: "definition",
      domain: "definition",
      questionHeading: "",
      contextBefore: "",
      contextAfter: "",
      keepDeterministic: true,
      llmCandidate: true,
    });
  }

  // 2) Lead — short glossary/encyclopedia entries (AMS etc.) keep the first
  //    substantive lead paragraph as a definition even when < minLeadChars.
  const lead = includeLead ? stripLeadingShortBlocks(cleanWikiLines(doc.leadLines, { ...o, site: source.site })) : "";
  const leadParas = splitParagraphs(lead);
  const substantiveSection = doc.sections.some(
    (sec) => !isNoiseHeading(sec.heading) && cleanWikiLines(sec.bodyLines, { ...o, site: source.site }).trim().length > 0
  );
  const shortEntry = !allDefs.length && !substantiveSection;
  const leadMinNormal = effectiveMinChars(language, minLead);
  const leadMin = shortEntry ? Math.min(leadMinNormal, 60) : leadMinNormal;
  let keptLead = false;
  leadParas.forEach((p, idx) => {
    if (looksLikeMathLost(p)) {
      rejected.push({ section: "Lead", block_id: "lead", paragraph_index: idx, reason: "math_lost", text: p.slice(0, 260) });
      stats.skippedParagraphs++;
      return;
    }
    const transition = questions.isTransitionParagraph(p);
    const category = questions.classifyParagraph(p, { kind: "lead", title, heading: "Lead", headingType: "generic", domain: "lead" });
    const shortDef = !keptLead && !allDefs.length && shortEntry && p.length >= 30 && !/[:：]\s*$/.test(p) && /[.!?。！？]/.test(p);
    let keep = false;
    if (!transition) {
      if (shortDef) keep = meaningful(p, 20, 1);
      else keep = shouldKeepParagraph(p, { kind: "lead", category, minChars: leadMin });
    }
    if (!keep) stats.skippedParagraphs++;
    const llmCandidate = !transition && p.trim().length >= 30;
    if (keep) keptLead = true;
    if (!keep && !llmCandidate) return;
    const nb = neighborContext(leadParas, idx);
    const chunks = splitLongParagraph(p, maxParagraph);
    chunks.forEach((ch) => {
      segments.push({
        kind: keep ? (shortDef ? "definition" : "lead") : "lead",
        sourceField: "lead",
        section: "Lead",
        sectionLevel: null,
        blockId: "lead",
        paragraphIndex: idx,
        chunkIndex: ch.chunkIndex,
        chunkCount: ch.chunkCount,
        subject,
        term: subject,
        text: ch.text,
        questionKind: shortDef ? "definition" : "lead",
        category: shortDef ? "definition" : category,
        heading: "Lead",
        headingType: "generic",
        headingTopic: "lead",
        domain: "lead",
        questionHeading: "",
        contextBefore: nb.before,
        contextAfter: nb.after,
        keepDeterministic: keep,
        llmCandidate,
      });
    });
  });

  // 3) Sections / glossary terms
  if (includeSections || (includeGlossary && glossary)) {
    for (const sec of doc.sections) {
      if (isNoiseHeading(sec.heading)) {
        stats.skippedSections++;
        continue;
      }
      const pathText = sec.path.join(" — ");
      const termSection = includeGlossary && glossary && sec.level >= 3;
      if (!termSection && !includeSections) {
        stats.skippedSections++;
        continue;
      }
      const body = cleanWikiLines(sec.bodyLines, { ...o, site: source.site });
      if (!body) {
        stats.skippedSections++;
        continue;
      }
      const headingType = questions.headingTypeOf(sec.heading);
      const domain = questions.detectDomain(title, sec.heading);
      const headingTopic = questions.normalizeHeadingTopic(sec.heading);
      const paras = splitParagraphs(body);
      let sectionKept = false;
      paras.forEach((p, idx) => {
        if (looksLikeMathLost(p)) {
          rejected.push({ section: pathText || sec.heading, block_id: "section:" + sec.start, paragraph_index: idx, reason: "math_lost", text: p.slice(0, 260) });
          stats.skippedParagraphs++;
          return;
        }
        let questionKind = "section";
        let label = "section";
        let category = "general";
        let qSubject = subject;
        let filterKind = "section";
        let minChars = effectiveMinChars(language, minSection);
        let isTerm = false;

        if (termSection) {
          isTerm = true;
          questionKind = "term";
          label = "term";
          category = "general";
          qSubject = sec.heading;
          filterKind = "term";
          minChars = effectiveMinChars(language, minTerm);
        } else if (/^\?/.test(sec.heading.trim()) || /\?$/.test(sec.heading.trim())) {
          questionKind = "question";
          label = "section";
          category = "general";
        } else if (headingType === "introduction") {
          questionKind = "lead";
          label = "introduction";
          category = questions.classifyLead(p);
          filterKind = "lead";
          minChars = effectiveMinChars(language, minLead);
        } else if (/^(?:definition|definitie|définition|definitions?)$/i.test(sec.heading)) {
          questionKind = "definition";
          label = "definition";
          category = "definition";
        } else {
          category = questions.classifyParagraph(p, {
            kind: "section",
            title,
            heading: sec.heading,
            headingType,
            domain,
          });
        }

        let keep = false;
        if (termSection) keep = meaningful(p, minChars, 3);
        else keep = shouldKeepParagraph(p, { kind: filterKind, category, minChars });
        if (!keep) stats.skippedParagraphs++;

        if (
          keep &&
          category === "general" &&
          questionKind === "section" &&
          headingType === "topic" &&
          headingTopic &&
          headingTopic.length >= 3 &&
          domain !== "chemical"
        ) {
          category = "heading_general";
        }
        const llmCandidate = !questions.isTransitionParagraph(p) && p.trim().length >= 30;
        if (!keep && !llmCandidate) return;
        if (keep) sectionKept = true;
        const nb = neighborContext(paras, idx);
        const chunks = splitLongParagraph(p, maxParagraph);
        chunks.forEach((ch) => {
          segments.push({
            kind: keep ? label : "section",
            sourceField: isTerm ? "term" : "section",
            section: pathText || sec.heading,
            sectionLevel: sec.level,
            blockId: "section:" + sec.start,
            paragraphIndex: idx,
            chunkIndex: ch.chunkIndex,
            chunkCount: ch.chunkCount,
            subject: qSubject,
            term: termSection ? sec.heading : qSubject,
            text: ch.text,
            questionKind,
            category,
            heading: sec.heading,
            headingType,
            headingTopic,
            domain,
            questionHeading: questionKind === "question" ? questionHeadingText(sec.heading) : "",
            contextBefore: nb.before,
            contextAfter: nb.after,
            keepDeterministic: keep,
            llmCandidate,
          });
        });
      });
      if (!sectionKept) stats.skippedSections++;
    }
  }

  return {
    filtered: false,
    title,
    language,
    questionLanguage: qLang,
    source,
    subject,
    aliases,
    domain,
    glossary,
    doc,
    allDefs,
    segments,
    stats,
    rejectedParagraphs: rejected,
    opts: baseOpts,
    skipReasons: [],
  };
}

function segmentSpec(prep, seg) {
  return {
    language: prep.questionLanguage,
    kind: seg.questionKind,
    category: seg.category,
    title: prep.title,
    subject: seg.subject,
    heading: seg.heading,
    headingTopic: seg.headingTopic,
    term: seg.term,
    questionHeading: seg.questionHeading,
  };
}

function allowedPhrasesFor(prep, seg) {
  return [prep.title, prep.subject, seg.subject, seg.term, seg.section, seg.heading].filter(Boolean);
}

function pushRejected(rejected, seg, reason, text) {
  if (!Array.isArray(rejected)) return;
  rejected.push({
    section: seg.section || "",
    block_id: seg.blockId || "",
    paragraph_index: seg.paragraphIndex != null ? seg.paragraphIndex : null,
    reason,
    text: String(text || "").slice(0, 260),
  });
}

/** Shared QA gate + entry builder (used by deterministic baseline and LLM layer). */
function gateAndBuildQa({ qas, baseQuestion, answer, seg, prep, stats, rejected, generator = "rules", modelId = "", evidenceQuotes = [], strict = false, extraChecks = null }) {
  if (!baseQuestion || !String(answer || "").trim()) return 0;
  const maxAnswer = Number(prep.opts.maxAnswerChars) || MAX_ANSWER;
  const parts = splitAnswer(answer, maxAnswer);
  const allowed = allowedPhrasesFor(prep, seg);
  let added = 0;
  parts.forEach((rawPart, idx) => {
    const q = parts.length > 1 ? `${baseQuestion} (part ${idx + 1}/${parts.length})` : baseQuestion;
    const part = sanitizeAnswer(rawPart);
    if (!part) return;
    const qf = formatQuestion(q);
    const af = formatAnswer(part);
    const lk = leakage(q, part, allowed);
    if (!qf.ok) {
      stats.formatRejected++;
      pushRejected(rejected, seg, "formatCheck: " + qf.hits.join("；"), part);
      return;
    }
    if (!af.ok) {
      stats.answerFormatRejected++;
      pushRejected(rejected, seg, "answerFormatCheck: " + af.hits.join("；"), part);
      return;
    }
    if (!lk.ok) {
      stats.leakageRejected++;
      pushRejected(rejected, seg, "leakageCheck: longest=" + lk.longest, part);
      return;
    }
    qas.push({
      id: "",
      kind: seg.kind,
      question: q,
      answer: part,
      section: seg.section || "",
      part: parts.length > 1 ? idx + 1 : null,
      parts: parts.length > 1 ? parts.length : null,
      sourceField: seg.sourceField || seg.kind,
      sectionLevel: seg.sectionLevel || null,
      blockId: seg.blockId || "",
      paragraphIndex: seg.paragraphIndex != null ? seg.paragraphIndex : null,
      evidenceQuotes: evidenceQuotes || [],
      generator,
      modelId: modelId || "",
      formatCheck: { ok: true, hits: [] },
      answerFormatCheck: { ok: true, hits: [] },
      leakageCheck: { ok: true, longest: lk.longest },
      ...(extraChecks || {}),
    });
    incrementStats(stats, seg);
    added++;
  });
  return added;
}

function qaTokens(s) {
  return (String(s || "").toLowerCase().match(/[a-z0-9à-ÿ]+|[\u3400-\u9fff]/g) || []).filter((t) => t.length > 1);
}

function jaccard(a, b) {
  const A = new Set(a);
  const B = new Set(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}

/** String-approximation semantic duplicate check (question and answer both near-identical). */
function isNearDuplicateQa(a, b) {
  const qSim = jaccard(qaTokens(a.question), qaTokens(b.question));
  const aSim = jaccard(qaTokens(a.answer), qaTokens(b.answer));
  if (qSim >= 0.8 && aSim >= 0.6) return true;
  if (aSim >= 0.88 && Math.abs(String(a.answer || "").length - String(b.answer || "").length) <= 40) return true;
  return false;
}

function finalizeArticle(prep, qas, rejected = [], opts = {}, extra = {}) {
  const stats = prep.stats;
  // Deduplicate: same question → keep longest answer; same normalized answer → keep first.
  const seenQ = new Map();
  const seenA = new Set();
  const deduped = [];
  for (const qRaw of qas) {
    const q = {
      ...qRaw,
      answer: applyDefinitionAlias(qRaw.question, qRaw.answer, prep.title, prep.aliases || []),
    };
    const qKey = normalizeQuestion(q.question);
    const aKey = normalizeAnswer(q.answer);
    if (seenA.has(aKey)) continue;
    const prevIdx = seenQ.get(qKey);
    if (prevIdx != null) {
      if (deduped[prevIdx] && deduped[prevIdx].answer.length < q.answer.length) deduped[prevIdx] = q;
      continue;
    }
    const nearIdx = deduped.findIndex((x) => isNearDuplicateQa(x, q));
    if (nearIdx >= 0) continue;
    seenA.add(aKey);
    seenQ.set(qKey, deduped.length);
    deduped.push(q);
  }

  let finalQas = deduped;
  const maxQa = Number(prep.opts.maxQaPerArticle) || 0;
  const skipReasons = [];
  if (maxQa > 0 && finalQas.length > maxQa) {
    finalQas = finalQas.slice(0, maxQa);
    skipReasons.push("max_qa_per_article_capped");
  }

  const fileKey = String(opts.relFile || opts.fileStem || prep.title);
  const idBase = `${slugify(opts.fileStem || prep.title)}-${shortHash(fileKey)}`;
  finalQas = finalQas.map((q, idx) => ({ ...q, id: `${idBase}-q${idx + 1}` }));

  stats.qas = finalQas.length;
  if (!finalQas.length && !skipReasons.length) {
    if (extra && extra.llm) {
      const firstReject = String((rejected[0] && rejected[0].reason) || "");
      skipReasons.push(rejected.length ? (/^math_lost/.test(firstReject) ? "math_lost" : "llm_no_accepted_qa") : "no_extractable_content");
    } else if (stats.formatRejected + stats.answerFormatRejected + stats.leakageRejected > 0 || rejected.length > 0) {
      skipReasons.push("format_or_leakage_rejected");
    } else {
      skipReasons.push("no_extractable_content");
    }
  }
  const out = {
    title: prep.title,
    language: prep.language,
    questionLanguage: prep.questionLanguage,
    source: prep.source,
    aliases: prep.aliases || [],
    domain: prep.domain || null,
    qas: finalQas,
    skipReasons,
    stats,
    rejectedParagraphs: rejected.slice(),
  };
  if (extra && extra.llm) {
    out.llm = extra.llm;
    out.stats.llm = extra.llm;
  }
  return out;
}

/** 核心提取（确定性模板基线，--no-llm）。 */
function extractWikiQAs(md, opts = {}) {
  const prep = prepareArticle(md, opts);
  if (prep.filtered) {
    return {
      title: prep.title,
      language: prep.language,
      questionLanguage: prep.questionLanguage,
      source: prep.source,
      aliases: prep.aliases || [],
      domain: prep.domain || null,
      qas: [],
      skipReasons: prep.skipReasons && prep.skipReasons.length ? prep.skipReasons : ["language_filtered"],
      stats: prep.stats,
      rejectedParagraphs: prep.rejectedParagraphs || [],
    };
  }
  const qas = [];
  const rejected = (prep.rejectedParagraphs || []).slice();
  const usedQuestions = new Set();
  for (const seg of prep.segments) {
    if (!seg.keepDeterministic) continue;
    const q = questions.pickQuestion(segmentSpec(prep, seg), usedQuestions, seg.text);
    if (!q) continue;
    gateAndBuildQa({
      qas,
      baseQuestion: q,
      answer: seg.text,
      seg,
      prep,
      stats: prep.stats,
      rejected,
      generator: "rules",
      strict: false,
    });
  }
  return finalizeArticle(prep, qas, rejected, opts);
}

/** 将提取结果组装为 qa-r / q-a-factual 兼容的 JSONL 行（不含 thinking / model 调用） */
function buildQaRows(article, opts = {}) {
  return article.qas.map((q) => ({
    id: q.id,
    question: q.question,
    answer: q.answer,
    label: q.kind,
    gaPair: "",
    track: "wiki",
    chunkIndex: 0,
    chunkName: article.title,
    source: {
      wiki: article.source.site || "",
      page_title: article.title,
      page_url: article.source.url || "",
      revid: article.source.revid || null,
      markdown_file: article.source.markdown_file || opts.relFile || "",
      wikitext_file: article.source.source_label || "",
      captured: article.source.captured || "",
      section: q.section || "",
      source_field: q.sourceField || q.kind,
      section_level: q.sectionLevel || null,
      part: q.part || null,
      parts: q.parts || null,
      block_id: q.blockId || "",
      paragraph_index: q.paragraphIndex != null ? q.paragraphIndex : null,
      chunk_index: q.chunkIndex != null ? q.chunkIndex : null,
      chunk_count: q.chunkCount != null ? q.chunkCount : null,
      generator: q.generator || "rules",
      model_id: q.modelId || "",
      knowledge_type: q.knowledgeType || "",
      time_sensitivity: q.timeSensitivity || "",
      subject: q.subject || "",
      evidence_quotes: q.evidenceQuotes || [],
    },
    evidence_quotes: q.evidenceQuotes || [],
    formatCheck: q.formatCheck || { ok: true, hits: [] },
    answerFormatCheck: q.answerFormatCheck || { ok: true, hits: [] },
    leakageCheck: q.leakageCheck || { ok: true, longest: 0 },
    ...(q.residueCheck ? { residueCheck: q.residueCheck } : {}),
    ...(q.evidenceCheck ? { evidenceCheck: q.evidenceCheck } : {}),
    ...(q.sentenceCheck ? { sentenceCheck: q.sentenceCheck } : {}),
  }));
}

module.exports = {
  MIN_DEF,
  MIN_LEAD,
  MIN_SECTION,
  MIN_TERM,
  MAX_ANSWER,
  TEMPLATES: questions.TEMPLATES,
  detectLanguage,
  parseSourceHeader,
  parseDocument,
  extractDefinitionBoxes,
  cleanWikiLines,
  cleanInline,
  cleanHeading,
  isGlossaryPage,
  questionHeadingText,
  stripDashBlocks,
  stripPlaceholderBlocks,
  stripLeadingShortBlocks,
  splitAnswer,
  slugify,
  shortHash,
  prepareArticle,
  extractAliases,
  applyDefinitionAlias,
  splitLongParagraph,
  isNearDuplicateQa,
  isFormulaFragment,
  isCaptionLine,
  isCourseDescriptionParagraph,
  looksLikeMathLost,
  segmentSpec,
  allowedPhrasesFor,
  gateAndBuildQa,
  pushRejected,
  incrementStats,
  finalizeArticle,
  extractWikiQAs,
  extractSourceBlocks,
  buildQaRows,
};

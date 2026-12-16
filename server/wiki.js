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
 * 本模块只做确定性解析，不调用 LLM，不生成 thinking。
 * 杂乱内容（作者框、参考表、链接区、图片、纯公式框、空章节）在清洗阶段丢弃。
 */

const crypto = require("crypto");
const questions = require("./questions");
const { formatQuestion, formatAnswer, leakage } = require("./format");
const { splitParagraphs, shouldKeepParagraph } = require("./paragraphs");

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
};

function wordTokens(s) {
  return String(s || "")
    .toLowerCase()
    .match(/[a-zà-ÿ]+/g) || [];
}

/** 粗略语言判定：en / nl / fr，无法判定时返回 en */
function detectLanguage(text) {
  const words = wordTokens(String(text || "").slice(0, 8000));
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
    store.push(String(content || "").trim());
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

/** 清洗一行/一段 wiki 文本（保留数学为 $…$） */
function cleanInline(text) {
  const math = maskMath(String(text || ""));
  let s = math.text;
  s = decodeEntities(s);
  s = stripHtmlTags(s);
  s = stripWikiLinks(s);
  s = stripTemplates(s);
  // markdown 链接 → 显示文字；裸 URL 不作为答案内容（来源链接保留在 source.page_url）
  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  s = s.replace(/\bhttps?:\/\/[^\s)）」]+/gi, "");
  // 图表/公式/章节引用与 See also 交叉引用（答案不依赖论文/维基来源结构）
  s = s.replace(/\([^()]*(?:\b(?:Figures?|Fig\.?|Tables?|Equations?|Eq\.?|Sections?|Chapters?)\s*\d+[^()]*)\)/gi, "");
  s = s.replace(/\b(?:Figure|Fig\.?|Table|Equation|Eq\.?)\s*\d+[a-z]?(?:\s*[,\-–—]\s*\d+[a-z]?)*\b/gi, "");
  s = s.replace(/\b(?:Section|Chapter)\s+\d+(?:\.\d+)*\b/gi, "");
  s = s.replace(/\b(?:See also|Zie ook|Voir aussi)\s*:\s*[^.\n]*\.?/gi, "");
  // 页面/网站元信息不作为答案内容
  s = s.replace(/\bFurther details[^.]*?(?:\.|$)/gi, "");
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
  const m = raw.match(/^<!--\s*来源:\s*(.*?)\s*·\s*(https?:\/\/\S+)\s*·\s*revid\s*(\d+)\s*·\s*抓取\s*([^>]+?)\s*-->/m);
  let wiki = "";
  let url = "";
  let revid = null;
  let captured = "";
  if (m) {
    wiki = m[1].trim();
    url = m[2].trim();
    revid = Number(m[3]);
    captured = m[4].trim();
  }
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
    site,
    markdown_file: sourceFile || (manifestEntry && manifestEntry.files && manifestEntry.files.markdown) || "",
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
  /^(?:references?|referenties?|bibliography|bibliografie|bibliographie|literature cited|works cited|sources|bronnen|geraadpleegde bronnen|(?:les\s+)?r[ée]f[ée]rences?|notes\s+et\s+r[ée]f[ée]rences?|sources cit[ée]es|see also|see also:|related articles?|articles? (?:li[ée]s|associ[ée]s|connexes)|external links?|liens externes|externe links?|internal links?|links internes|interne links?|further reading|suggested reading|meer weten|pour en savoir plus|lectures? suppl[ée]mentaires?|disclaimer|avertissement|acknowledg(?:e)?ments?|dankwoord|remerciements|about the authors?|over de auteurs?|à propos des auteurs?|how to cite|hoe verwijzen naar deze pagina|citer cette page|cite this page|citation|categories?|cat[ée]gories?|categorie(?:n|ën)?|licen[cs]e|copyright|auteursrecht|author contributions?|contributors?|wetenschappelijke naam|scientific name|gallery|galerie|afbeeldingen|photos?|article reviewed by|zie ook|voir aussi)\b/i;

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
];

function isNoiseHeading(h) {
  return NOISE_HEADING_RE.test(String(h || "").trim());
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

/**
 * 清洗一段 wiki 行（章节正文/导言）。
 * 去掉表格（定义框/作者框/公式框）、作者/reviewer 框、图注、链接区、HTML 块等。
 */
function cleanWikiLines(lines, options = {}) {
  const sourceLines = stripDashBlocks(stripPlaceholderBlocks(lines || []));
  const out = [];
  let inFence = false;
  let inComment = false;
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
    if (!t) {
      out.push("");
      continue;
    }
    if (/^\|/.test(t)) continue;
    if (/^\+[-+]+\+?$/.test(t)) continue;
    if (isNoiseLine(raw)) continue;
    // 纯图片/图注/占位块
    if (/^\[!.*\]$/.test(t)) continue;
    if (/^\[image\b/i.test(t)) continue;
    if (/^(?:--|\s*--\s*--)\s*$/.test(t)) continue;
    const cleaned = cleanInline(t);
    if (!cleaned) continue;
    // 清洗后仍可能残留的作者/图注行
    if (isNoiseLine(cleaned)) continue;
    out.push(cleaned);
  }
  // 合并空行，去掉首尾空白
  const text = out.join("\n").replace(/\n{3,}/g, "\n\n").replace(/^\n+/, "").replace(/\n+$/, "");
  return text;
}

function wordCount(s) {
  return (String(s || "").match(/[A-Za-zÀ-ÿ0-9\u4e00-\u9fff]+/g) || []).length;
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
      line: d.line,
    });
  };
  if (lead) {
    blocks.push({ id: "lead", kind: "lead", heading: "Lead", text: lead, line: 0 });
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
        line: sec.start,
      });
    }
  }
  // 未归属的定义框（例如位于噪声章节之外但无对应 section 范围）
  takeDefs(0, Infinity, true);
  return blocks;
}

/**
 * 核心提取。
 * @param {string} md
 * @param {object} opts {fileStem, relFile, wikiRoot?, manifestEntry?, options?}
 * @returns {object}
 */
function extractWikiQAs(md, opts = {}) {
  const o = opts.options || {};
  const minDef = Number(o.minDefinitionChars) || MIN_DEF;
  const minLead = Number(o.minLeadChars) || MIN_LEAD;
  const minSection = Number(o.minSectionChars) || MIN_SECTION;
  const minTerm = Number(o.minTermChars) || MIN_TERM;
  const maxAnswer = Number(o.maxAnswerChars) || MAX_ANSWER;
  const maxQa = Number(o.maxQaPerArticle) || 0;
  const includeDefs = o.includeDefinitions !== false;
  const includeLead = o.includeLead !== false;
  const includeSections = o.includeSections !== false;
  const includeGlossary = o.includeGlossary !== false;
  const langFilter = String(o.language || "all").toLowerCase();

  const doc = parseDocument(md);
  const title = doc.title || String(opts.fileStem || "wiki").replace(/\.md$/i, "");
  const language = detectLanguage(title + "\n" + String(md || "").slice(0, 8000));
  if (langFilter && langFilter !== "all" && language !== langFilter) {
    return {
      title,
      language,
      questionLanguage: language,
      source: parseSourceHeader(md, opts.manifestEntry, opts.relFile),
      qas: [],
      skipReasons: ["language_filtered"],
      stats: {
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
      },
    };
  }
  const qLang = questions.questionLanguageFor(language, o.questionLanguage);
  const glossary = isGlossaryPage(title);
  const allDefs = extractDefinitionBoxes(doc.lines);
  const defs = includeDefs ? allDefs : [];
  // Prefer the page's single definition term as the scientific subject; this keeps
  // abbreviations such as "6PPD" / "CDDT" and corrects download-title truncations.
  const subject = allDefs.length === 1 ? allDefs[0].term || questions.normalizeTitleSubject(title) : questions.normalizeTitleSubject(title);
  const qas = [];
  const skipReasons = [];
  const usedQuestions = new Set();
  const stats = {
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

  const pick = (spec, answer) => questions.pickQuestion(spec, usedQuestions, answer);

  const addQas = (baseQuestion, answer, meta) => {
    if (!baseQuestion || !String(answer || "").trim()) return 0;
    const parts = splitAnswer(answer, maxAnswer);
    const allowed = [title, subject, meta.subject, meta.term, meta.section].filter(Boolean);
    let added = 0;
    parts.forEach((part, idx) => {
      const q = parts.length > 1 ? `${baseQuestion} (part ${idx + 1}/${parts.length})` : baseQuestion;
      const qf = formatQuestion(q);
      const af = formatAnswer(part);
      const lk = leakage(q, part, allowed);
      if (!qf.ok) {
        stats.formatRejected++;
        return;
      }
      if (!af.ok) {
        stats.answerFormatRejected++;
        return;
      }
      if (!lk.ok) {
        stats.leakageRejected++;
        return;
      }
      qas.push({
        id: "",
        kind: meta.kind,
        question: q,
        answer: part,
        section: meta.section || "",
        part: parts.length > 1 ? idx + 1 : null,
        parts: parts.length > 1 ? parts.length : null,
        sourceField: meta.sourceField || meta.kind,
        sectionLevel: meta.sectionLevel || null,
        blockId: meta.blockId || "",
        formatCheck: { ok: qf.ok, hits: qf.hits },
        answerFormatCheck: { ok: af.ok, hits: af.hits },
        leakageCheck: { ok: lk.ok, longest: lk.longest },
      });
      added++;
    });
    return added;
  };

  // 1) Definition boxes (all boxes, wherever they appear) — one paragraph each.
  for (const d of defs) {
    if (!meaningful(d.text, minDef, 2)) continue;
    const q = pick(
      {
        language: qLang,
        kind: "definition",
        category: "definition",
        title,
        subject: d.term || subject,
        heading: "Definition",
        headingTopic: "definition",
        term: d.term || subject,
      },
      d.text
    );
    if (!q) continue;
    const n = addQas(q, d.text, {
      kind: "definition",
      section: "Definition",
      sourceField: "definition",
      blockId: "definition:" + d.line,
      subject: d.term || subject,
      term: d.term || subject,
    });
    stats.definitions += n;
  }

  // 2) Lead — one QA per substantive paragraph; short intro/transition paragraphs skipped.
  if (includeLead) {
    const lead = stripLeadingShortBlocks(cleanWikiLines(doc.leadLines, o));
    for (const p of splitParagraphs(lead)) {
      const category = questions.classifyParagraph(p, { kind: "lead", title, heading: "Lead", headingType: "generic", domain: "lead" });
      if (!shouldKeepParagraph(p, { kind: "lead", category, minChars: minLead })) {
        stats.skippedParagraphs++;
        continue;
      }
      const q = pick(
        {
          language: qLang,
          kind: "lead",
          category,
          title,
          subject,
          heading: "Lead",
          headingTopic: "lead",
          term: subject,
        },
        p
      );
      if (!q) continue;
      const n = addQas(q, p, {
        kind: "lead",
        section: "Lead",
        sourceField: "lead",
        blockId: "lead",
        subject,
        term: subject,
      });
      stats.lead += n;
    }
  }

  // 3) Sections / glossary terms — one QA per substantive paragraph.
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
      const body = cleanWikiLines(sec.bodyLines, o);
      if (!body) {
        stats.skippedSections++;
        continue;
      }
      const headingType = questions.headingTypeOf(sec.heading);
      const domain = questions.detectDomain(title, sec.heading);
      const headingTopic = questions.normalizeHeadingTopic(sec.heading);
      let sectionAdded = 0;
      let sectionTerms = 0;
      for (const p of splitParagraphs(body)) {
        let questionKind = "section";
        let label = "section";
        let category = "general";
        let qSubject = subject;
        let filterKind = "section";
        let minChars = minSection;

        if (termSection) {
          questionKind = "term";
          label = "term";
          category = "general";
          qSubject = sec.heading;
          filterKind = "term";
          minChars = minTerm;
        } else if (/^\?/.test(sec.heading.trim()) || /\?$/.test(sec.heading.trim())) {
          questionKind = "question";
          label = "section";
          category = "general";
        } else if (headingType === "introduction") {
          questionKind = "lead";
          label = "introduction";
          category = questions.classifyLead(p);
          filterKind = "lead";
          minChars = minLead;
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

        if (termSection) {
          if (!meaningful(p, minTerm, 3)) {
            stats.skippedParagraphs++;
            continue;
          }
        } else if (!shouldKeepParagraph(p, { kind: filterKind, category, minChars })) {
          stats.skippedParagraphs++;
          continue;
        }

        const q = pick(
          {
            language: qLang,
            kind: questionKind,
            category,
            title,
            subject: qSubject,
            heading: sec.heading,
            headingTopic,
            term: termSection ? sec.heading : qSubject,
            questionHeading: questionKind === "question" ? questionHeadingText(sec.heading) : "",
          },
          p
        );
        if (!q) continue;
        const n = addQas(q, p, {
          kind: label,
          section: pathText || sec.heading,
          sourceField: termSection ? "term" : "section",
          sectionLevel: sec.level,
          blockId: "section:" + sec.start,
          subject: qSubject,
          term: termSection ? sec.heading : qSubject,
        });
        sectionAdded += n;
        if (label === "term") sectionTerms += n;
      }
      if (sectionAdded) {
        stats.sections += sectionAdded - sectionTerms;
        stats.terms += sectionTerms;
      } else {
        stats.skippedSections++;
      }
    }
  }

  // 4) Deduplicate: same question → keep longest answer; same normalized answer → keep first.
  const seenQ = new Map();
  const seenA = new Set();
  const deduped = [];
  for (const q of qas) {
    const qKey = normalizeQuestion(q.question);
    const aKey = normalizeAnswer(q.answer);
    if (seenA.has(aKey)) continue;
    const prevIdx = seenQ.get(qKey);
    if (prevIdx != null) {
      if (deduped[prevIdx] && deduped[prevIdx].answer.length < q.answer.length) deduped[prevIdx] = q;
      continue;
    }
    seenA.add(aKey);
    seenQ.set(qKey, deduped.length);
    deduped.push(q);
  }

  // 5) Cap per article (0 = unlimited); keep definition/lead first, then document order.
  let finalQas = deduped;
  if (maxQa > 0 && finalQas.length > maxQa) {
    finalQas = finalQas.slice(0, maxQa);
    skipReasons.push("max_qa_per_article_capped");
  }

  // 6) IDs: stable per source file, readable slug + short path hash; no thinking fields.
  const fileKey = String(opts.relFile || opts.fileStem || title);
  const idBase = `${slugify(opts.fileStem || title)}-${shortHash(fileKey)}`;
  finalQas = finalQas.map((q, idx) => ({
    ...q,
    id: `${idBase}-q${idx + 1}`,
  }));

  stats.qas = finalQas.length;
  if (!finalQas.length && !skipReasons.length) {
    if (stats.formatRejected + stats.answerFormatRejected + stats.leakageRejected > 0) {
      skipReasons.push("format_or_leakage_rejected");
    } else {
      skipReasons.push("no_extractable_content");
    }
  }

  return {
    title,
    language,
    questionLanguage: qLang,
    source: parseSourceHeader(md, opts.manifestEntry, opts.relFile),
    qas: finalQas,
    skipReasons,
    stats,
  };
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
    },
    formatCheck: q.formatCheck || { ok: true, hits: [] },
    answerFormatCheck: q.answerFormatCheck || { ok: true, hits: [] },
    leakageCheck: q.leakageCheck || { ok: true, longest: 0 },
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
  extractWikiQAs,
  extractSourceBlocks,
  buildQaRows,
};

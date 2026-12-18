"use strict";

/**
 * Page-type detection for wiki entries.
 *
 * Usage:
 *   const { detectPageTypes } = require("./page-types");
 *   const result = detectPageTypes({ title, lead, body, filename });
 *   // => { types: ["admin_regional_case", ...], hardReject: true, reasons: ["..."] }
 *
 * Hard-reject types (low-value / off-topic page shapes for an oceanography QA corpus):
 *   quiz_test, data_resource_catalog, admin_regional_case,
 *   policy_management_case, directory_link_list
 *
 * Soft marker types (kept, used by downstream QA filters):
 *   product_spec_page, org_definition_page
 *
 * Notes / assumptions:
 *   - `lead` and `body` may be raw markdown or already-cleaned text; leading HTML
 *     comments are ignored. `body` is expected to contain the article body (the
 *     title/lead may also be repeated inside it without harm).
 *   - Directory heuristics work on list/link/short-line ratios so prose pages whose
 *     title merely contains "resources"/"index" (e.g. "Ocean resources",
 *     "Breaker index", "Which resource limits ...") are not flagged.
 *   - Policy/management detection is intentionally narrower than "page mentions a
 *     treaty": pure convention/treaty/directive pages (Barcelona Convention,
 *     UNCLOS, Kyoto Protocol, Birds Directive ...) are not hard-rejected, so
 *     QA-level article filtering can keep their legal-article questions.
 *   - Soft types are never hard-rejected.
 */

const HARD_REJECT_TYPES = [
  "quiz_test",
  "data_resource_catalog",
  "admin_regional_case",
  "policy_management_case",
  "directory_link_list",
];
const SOFT_TYPES = ["product_spec_page", "org_definition_page"];
const ALL_TYPES = [...HARD_REJECT_TYPES, ...SOFT_TYPES];

// ---------------------------------------------------------------------------
// Input normalisation and helpers
// ---------------------------------------------------------------------------

function basename(p) {
  return String(p || "").replace(/\\/g, "/").split("/").filter(Boolean).pop() || "";
}

function stripComments(s) {
  return String(s || "").replace(/<!--[\s\S]*?-->/g, " ");
}

function normalizeInput(input) {
  const o = typeof input === "string" ? { body: input } : (input || {});
  const filename = String(o.filename || "");
  const fileTitle = basename(filename).replace(/\.md$/i, "").replace(/[_]+/g, " ").trim();
  const title = String(o.title || fileTitle || "").replace(/\s+/g, " ").trim();
  const lead = stripComments(String(o.lead || ""));
  const body = stripComments(String(o.body || ""));
  const text = [title, lead, body].filter(Boolean).join("\n");
  const leadBody = [lead, body].filter(Boolean).join("\n");
  return { title, lead, body, filename, fileTitle, text, leadBody };
}

function lineMetrics(text) {
  const lines = String(text || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const n = lines.length;
  let list = 0;
  let link = 0;
  let table = 0;
  let heading = 0;
  let short = 0;
  let nonTableN = 0;
  let nonTableList = 0;
  let nonTableLink = 0;
  let proseLines = 0;
  let proseChars = 0;
  for (const line of lines) {
    const isHeading = /^#{1,6}\s+/.test(line);
    const isList = /^(?:[-*+•]\s+|\d+[.)]\s+)/.test(line);
    const isTable = /^[|+]/.test(line);
    const isLink = /\[[^\]]*\]\([^)]+\)/.test(line) || /https?:\/\//.test(line) || /\[https?:\/\//.test(line);
    if (isHeading) heading++;
    if (isList) list++;
    if (isTable) table++;
    if (isLink) link++;
    if (line.length <= 200) short++;
    if (!isTable) {
      nonTableN++;
      if (isList) nonTableList++;
      if (isLink) nonTableLink++;
      if (!isList && !isHeading) {
        proseLines++;
        proseChars += line.length;
      }
    }
  }
  const safe = (x) => x / Math.max(1, n);
  return {
    n,
    list,
    link,
    table,
    heading,
    short,
    listRatio: safe(list),
    linkRatio: safe(link),
    shortRatio: safe(short),
    nonTableN,
    nonTableListRatio: nonTableList / Math.max(1, nonTableN),
    nonTableLinkRatio: nonTableLink / Math.max(1, nonTableN),
    nonTableLinkCount: nonTableLink,
    proseLines,
    proseChars,
  };
}

function capitalizeTokens(title) {
  return (String(title || "").match(/[A-Z][A-Za-z0-9.&'-]{1,}|[A-Z]{2,}/g) || []).filter(
    (w) => !/^(?:The|A|An|And|Of|For|In|On|At|To|By|From|With|As|Its|Is|Are|Was|Were)$/.test(w)
  );
}

// ---------------------------------------------------------------------------
// quiz_test
// ---------------------------------------------------------------------------

const QUIZ_TITLE_RE = /\bquiz\b|\banalysis\s+testing\b|\btesting\s+analysis\b|^(?:test|tester|testing|dummy)(?:\s+(?:page|data|content))?$/i;

function detectQuizTest(p) {
  const hay = p.title + "\n" + p.fileTitle;
  if (QUIZ_TITLE_RE.test(p.title) || QUIZ_TITLE_RE.test(p.fileTitle)) {
    return "title/filename indicates a quiz or test placeholder page";
  }
  if (/\bquiz\b/i.test(hay) || /\banalysis[ _-]?testing\b/i.test(p.fileTitle)) {
    return "title/filename indicates a quiz/test page";
  }
  if (/\byyyyy+x+\b/i.test(p.text) || /\bxxxx+test\b/i.test(p.text) || /\btest\s+test\b/i.test(p.text)) {
    return "placeholder/test strings in content";
  }
  if (/これは日本人です|テスト|測驗分析|测验分析/.test(p.text)) {
    return "test/quiz metadata markers in content";
  }
  if (/\bMozart(?:us)?\b/i.test(p.text) && /\b(?:baptizatus|Theophilus|Amadeus|solebat|nominis|erat)\b/i.test(p.text)) {
    return "Latin/Mozart placeholder text (test module)";
  }
  return null;
}

// ---------------------------------------------------------------------------
// data_resource_catalog
// ---------------------------------------------------------------------------

const DATA_RESOURCE_TITLE_RE = /\bdata\s+(?:resources?|tutorials?|collections?)\b/i;

function detectDataResourceCatalog(p) {
  if (DATA_RESOURCE_TITLE_RE.test(p.title) || DATA_RESOURCE_TITLE_RE.test(p.fileTitle)) {
    return "title names a data resources/tutorials resource catalog";
  }
  // Directory of data portals / tools (e.g. "Marine data portals and tools"):
  // title + body enumerating data portals/repositories.
  if (/\b(?:marine\s+)?data\s+portals?\b|\bportals?\s+(?:and|&)\s+tools\b/i.test(p.title + " " + p.fileTitle)) {
    const portalTerms = (p.text.match(/\b(?:data\s+portals?|portals?|data\s+cent(?:er|re)s?|data\s+repositor(?:y|ies)|data\s+sets?|datasets?|repository|repositories)\b/gi) || []).length;
    if (portalTerms >= 3 || p.text.length > 1500) {
      return "title/body enumerate a directory of data portals/repositories";
    }
  }
  if (/\b(?:weather and atmosphere|climate|ocean and freshwater|classroom-ready|historical|real-time)\s+data\s+resources?\b/i.test(p.text)) {
    return "content names a NOAA data resources collection";
  }
  return null;
}

// ---------------------------------------------------------------------------
// admin_regional_case
// ---------------------------------------------------------------------------

const ADMIN_META_RE = /(?:^|\n|\s)(?:\*\*)?(?:Administrative\s+Port|County|Population)(?:\*\*)?\s*[:：]\s*\S/gi;
const ADMIN_PLACE_RE = /\b(?:French community|commune|municipality|village|town|city|port town|seaside resort|county|department|region|province)\b/i;

function detectAdminRegionalCase(p) {
  const text = p.text;
  if (/\bAdministrative\s+Port\b/i.test(text)) {
    return "administrative place metadata (Administrative Port/County/Population/Fishing Fleet)";
  }
  if ((text.match(ADMIN_META_RE) || []).length >= 2) {
    return "settlement metadata (Administrative Port/County/Population labels)";
  }
  if (/\bCASE description\b/i.test(text) || /\bICZM phase\b/i.test(text)) {
    return "regional CASE description / ICZM phase template";
  }
  if (/\bMunicipalities\b/i.test(text) && /\bCommunes\b/i.test(text) && /\bpopulation\b/i.test(text)) {
    return "Municipalities/Communes/population regional case";
  }
  if (
    /\binhabited by\s+[\d.,]+\s+(?:people|inhabitants)\b/i.test(text) &&
    ADMIN_PLACE_RE.test(text)
  ) {
    return "settlement population statement (inhabited by N people/inhabitants)";
  }
  if (/\bfirst fishing port\b/i.test(text)) {
    return "place description: first fishing port / tourist resort";
  }
  if (/(?:classified|known|regarded|famous)\s+as\s+(?:a|an|the)?\s*["']?(?:tourist|seaside)\s+resort/i.test(text)) {
    return "place description: classified tourist/seaside resort";
  }
  // Place-lead heuristic: "<X> is a (small) town/village/commune/city in ..., <county/region> ...
  // population ..." (covers settlements whose Administrative Port template was stripped).
  const lead = p.lead || p.text.slice(0, 1800);
  const placeLead = /\b(?:is|was)\s+(?:a|an|the)\s+(?:small\s+|large\s+|coastal\s+|seaside\s+|historic\s+|former\s+)?(?:town|village|commune|community|city|municipality|port|resort|cove|bay|island|peninsula|headland)\b[^.]{0,160}\b(?:county|department|region|province|district|England|France|Belgium|Netherlands|Germany|Spain|Italy|Greece|Portugal|Ireland|Denmark|Sweden|Norway|Poland|Estonia|Latvia|Lithuania|Wales|Scotland|Cornwall|Dorset|Devon|Essex|Kent|Sussex|Suffolk|Norfolk)\b/i;
  const hasPopulation = /\b(?:population|inhabited by)\b[^.]{0,80}\d/i.test(text);
  if (placeLead.test(lead) && hasPopulation) {
    return "settlement lead with population figure";
  }
  // Cleaned settlement pages may lose the Administrative Port/Population
  // template but still open with "<Place> is a (small) town/village/... in
  // <county/country>" and carry place/fishing/tourism tables in the body.
  const firstPara = String(p.lead || p.body || "").trim().split(/\n{2,}/)[0] || "";
  const subject = p.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const subjectLead = new RegExp("^" + subject + "\\s+(?:is|was)\\s+(?:a|an|the)\\s+(?:[^.]{0,80})?\\b(?:town|village|commune|community|city|municipality|port|resort|cove|bay|island|peninsula|headland)\\b", "i");
  const placeTraits = /\b(?:population|inhabitants|inhabited by|census|Fishing Fleet|Landings|tourist|fishing|harbour|harbor|port|seaside|resort|beach|county|parish|railway|station|marina|yacht|lifeboat|regatta)\b/i.test(text);
  if (subjectLead.test(firstPara) && placeTraits) {
    return "settlement lead (place is a town/village/...) with place/fishing/tourism details";
  }
  return null;
}

// ---------------------------------------------------------------------------
// policy_management_case
// ---------------------------------------------------------------------------

const POLICY_TITLE_RE =
  /\b(?:ICZM|GIZC)\b|integrated\s+coastal\s+zone\s+management|gestion\s+intégrée\s+des\s+zones\s+côtières|\bcapacity\s+(?:assessment|building|development)\b|\bcoastal\s+(?:zone\s+)?management\b|\bshoreline\s+management\b|\bmarine\s+spatial\s+planning\b|\bcoastal\s+(?:zone\s+)?(?:policy|policies|strategy|strategies|plan|plans|programme|program|governance)\b|\bmaritime\s+policy\b|\bEU\s+legislation\b|\bcoastal\s+zone\s+policy\b/i;

const POLICY_MGMT_RE =
  /\b(?:ICZM|GIZC)\b|integrated\s+coastal\s+zone\s+management|gestion\s+intégrée\s+des\s+zones\s+côtières|\bcapacity\s+assessment\b|\bcoastal\s+(?:zone\s+)?management\b|\bshoreline\s+management\b|\bmarine\s+spatial\s+planning\b|\bpublic\s+participation\b|\bcapacity\s+building\b/i;

const POLICY_INSTRUMENT_RE =
  /\bArticles?\s+(?:\d+|[IVXLC]+)\b|\bArticles?\s+\d+\s*(?:,|and|to)\s*\d+|\bProtocols?\b|\bDirectives?\b|\bimplement(?:ation|ing|ed)\b|\bRecommendation\s*(?:2002|\(2002\)|2002\/413\/EC)|2002\/413\/EC/i;
// Stricter instrument set for body/lead-only policy detection: mere "implementation"
// is common in scientific/technical articles and must not trigger hard reject.
const POLICY_LEGAL_INSTRUMENT_RE =
  /\bArticles?\s+(?:\d+|[IVXLC]+)\b|\bArticles?\s+\d+\s*(?:,|and|to)\s*\d+|\bProtocols?\b/;
const POLICY_LEGAL_PROTOCOL_RE =
  /\b(?:ICZM|Integrated Coastal Zone Management|Barcelona|Kyoto|Montreal|Cartagena|Gothenburg)\s+[Pp]rotocol\b/i;

const POLICY_GENERIC_TITLE_RE =
  /\b(?:policy|policies|legislation|governance|participation|stakeholder|strategy|strategies|planning|management)\b/i;

const RECOMMENDATION_2002_RE = /2002\/413\/EC|Recommendation\s*(?:\(?2002\)?\s*\/?\s*413)/i;
const TREATY_TITLE_RE = /\b(?:convention|treaty|protocol|directive|agreement|law of the sea|charter|accord|act)\b/i;

function detectPolicyManagementCase(p) {
  const titleHay = p.title + " " + p.fileTitle;
  if (/\b(?:land\s+and\s+ecosystem\s+accounts?|ecosystem\s+accounts?|\bLEAC\b)\b/i.test(titleHay)) {
    return "title names a land/ecosystem accounts (LEAC) policy-accounting topic";
  }
  if (/\b(?:Birds\s+Directive|Habitats?\s+Directive|NATURA\s*2000|Special\s+Protection\s+Areas?|Special\s+Areas?\s+of\s+Conservation)\b/i.test(titleHay)) {
    return "title names an EU conservation directive / NATURA 2000 policy-designation topic";
  }
  if (POLICY_TITLE_RE.test(titleHay)) {
    return "title names an ICZM/Capacity Assessment/coastal management policy topic";
  }
  if (RECOMMENDATION_2002_RE.test(p.text)) {
    return "references Recommendation 2002/413/EC (EU ICZM Recommendation)";
  }
  if (
    POLICY_GENERIC_TITLE_RE.test(p.title) &&
    POLICY_MGMT_RE.test(p.text) &&
    POLICY_INSTRUMENT_RE.test(p.text)
  ) {
    return "policy/management title with ICZM/capacity vocabulary and policy instruments (Article/Protocol/Directive/implementation)";
  }
  if (
    !TREATY_TITLE_RE.test(p.title) &&
    POLICY_MGMT_RE.test(p.lead) &&
    (POLICY_LEGAL_INSTRUMENT_RE.test(p.text) || POLICY_LEGAL_PROTOCOL_RE.test(p.text))
  ) {
    return "lead introduces an ICZM/capacity policy/management case with policy instruments";
  }
  return null;
}

// ---------------------------------------------------------------------------
// directory_link_list
// ---------------------------------------------------------------------------

const DIR_TITLE_RE =
  /\b(?:links?|resources?|directory|directories|index|data\s+sources?|geoportals?|portals?|catalog(?:ue)?s?|downloads?|species\s+lists?|appendi(?:x|ces)|glossary|acronyms|topic\s+matrix|learning\s+lessons)\b/i;

function detectDirectoryLinkList(p) {
  const m = lineMetrics(p.body);
  const highLink =
    m.n >= 12 &&
    m.nonTableListRatio >= 0.75 &&
    m.nonTableLinkRatio >= 0.65 &&
    m.shortRatio >= 0.85;
  if (highLink) {
    return "body is overwhelmingly a navigation/link list (high list+link density)";
  }
  // Cleaned bodies drop URLs; a page that is still almost entirely short bullet
  // lines (navigation/index/glossary lists) is a directory even without links.
  const NAVBOX_RE = /系列之一|系列條目|系列条目|查论编|查論編|Navbox|navbar|展开|展開/;
  // Require nearly zero prose: Chinese Wikipedia articles often carry large
  // navigation-box bullet lists around real article text, and those are NOT
  // directory pages. Pure list/index pages (NOAA Appendix/Glossary, "Articles
  // from the USA", ...) have no prose beyond a short "Share:" line.
  const highBulletList =
    m.n >= 12 &&
    m.nonTableListRatio >= 0.9 &&
    m.shortRatio >= 0.9 &&
    m.proseChars <= 100 &&
    !NAVBOX_RE.test(p.body);
  if (highBulletList) {
    return "body is an almost pure short bullet list (navigation/index/glossary page)";
  }
  const titleHay = p.title + " " + p.fileTitle;
  const titleMatch = DIR_TITLE_RE.test(titleHay);
  if (!titleMatch) return null;
  // COMET-style course metadata pages: bullet lists are learning objectives, not links.
  const courseLike = /\b(?:module|lesson)\s+id\b|教学目标|學習目標|学习目标|访问方式|全文状态|在线课程|在线課程|\bCOMET\b|\bMetEd\b/i.test(p.text);
  if (/\blinks?\b/i.test(titleHay) && !courseLike && m.list >= 8 && (m.shortRatio >= 0.4 || m.listRatio >= 0.25)) {
    return "title says links; body is a bulleted list of link entries";
  }
  if (courseLike) return null;
  const shortListDominated = m.proseChars <= Math.max(1200, m.list * 100);
  const listish =
    shortListDominated &&
    ((m.listRatio >= 0.5 && m.shortRatio >= 0.7) ||
      (m.listRatio + m.linkRatio >= 0.55 && m.shortRatio >= 0.8) ||
      (m.list >= 10 && m.listRatio >= 0.35 && m.shortRatio >= 0.85));
  if (listish) {
    return "title names a directory/resource/index/list page and body is mostly short list entries";
  }
  // Portal/catalogue pages laid out as many short headed entries.
  if (
    /\b(?:portals?|catalog(?:ue)?s?)\b/i.test(titleHay) &&
    m.n >= 20 &&
    m.shortRatio >= 0.6 &&
    m.heading >= 8 &&
    m.listRatio + m.linkRatio >= 0.4
  ) {
    return "portal/catalogue directory with many short entries";
  }
  return null;
}

// ---------------------------------------------------------------------------
// product_spec_page (soft)
// ---------------------------------------------------------------------------

const ORG_END_RE =
  /\b(?:agency|administration|cent(?:er|re)s?|offices?|services?|institutes?|organizations?|organisations?|commission|committees?|program(?:me)?s?|councils?|departments?|bureaus?|associations?|networks?|panels?|authorities|boards?|units?)\b(?:\s*\([A-Z0-9]{2,}\))?\s*$/i;

const PRODUCT_TITLE_RE =
  /\bforecast\s*\/?\s*advisory\b|\b(?:tropical\s+cyclone|hurricane|tsunami|storm|weather|hydrologic|river|flood)\s+(?:forecast|advisory|warning|watch|outlook|bulletin|statement|discussion|product|message)\b|\b(?:forecast|advisory|warning|watch|outlook|bulletin|statement|product)\s+(?:product|message|format|chart|discussion)\b|\b(?:NWS|NOAA|NHC|NCEP|WPC|SPC)\b[^.]{0,40}\b(?:chart|product|advisory|warning|watch|outlook|bulletin|statement)\b/i;

const PRODUCT_FORMAT_RE =
  /\b(?:is|are)\s+issued\b|\bissued\s+(?:when|every|at|for|until|on)\b|\bthis\s+product\b|\bsample\s+(?:tropical\s+cyclone\s+)?(?:forecast|advisory|product|message)\b|\bthe\s+(?:title|format|content)\s+of\s+the\s+product\b/i;

function detectProductSpecPage(p) {
  const title = p.title;
  const orgTitle = ORG_END_RE.test(title);
  const productWords = /\b(?:forecast\s*\/\s*advisory|advisory|warning|watch|outlook|bulletin|statement|product|chart)\b/i.test(title);
  if (PRODUCT_TITLE_RE.test(title) && (!orgTitle || /forecast\s*\/\s*advisory|\b(?:advisory|warning|watch|outlook|bulletin|statement|product|chart)\b/i.test(title))) {
    return "title names a forecast/advisory/product specification";
  }
  if (
    productWords &&
    !orgTitle &&
    PRODUCT_FORMAT_RE.test(p.text) &&
    /\b(?:product|message|format|content|sample)\b/i.test(p.text) &&
    p.text.length > 500
  ) {
    return "product described via issuance/format/content cues";
  }
  return null;
}

// ---------------------------------------------------------------------------
// org_definition_page (soft)
// ---------------------------------------------------------------------------

const ORG_CENTERS_FOR_RE = /\bcent(?:er|re)s?\s+for\s+[A-Z]/i;
const ORG_ROLE_NOUN_RE =
  /\b(?:agency|administration|cent(?:er|re)|office|service|institute|organization|organisation|commission|committee|program(?:me)?|council|department|bureau|association|network|panel|authority|board|body|unit|partnership)s?\b/i;

function detectOrgDefinitionPage(p) {
  const title = p.title;
  const endsOrg = ORG_END_RE.test(title) || ORG_CENTERS_FOR_RE.test(title);
  if (!endsOrg) return null;
  // Require a proper-noun style title (>=2 capitalised tokens) so generic
  // lowercase glossary terms ("meteorological office", "pressure center") and
  // meteorological phenomena are not treated as organization articles.
  if (capitalizeTokens(title).length < 2) return null;
  if (/\b(?:pressure|pressure-fall|pressure-rise|storm|thermal|heat|cold|warm|ridge|trough|cloud|precipitation|convection|radiation)\s+cent(?:er|re)s?\b/i.test(title)) {
    return null;
  }
  // Don't treat a product page as an org page when its head is a product.
  if (PRODUCT_TITLE_RE.test(title) && /forecast\s*\/\s*advisory|\b(?:advisory|warning|watch|outlook|bulletin|statement|product|chart)\b/i.test(title) && !ORG_END_RE.test(title)) {
    return null;
  }
  const scope = p.leadBody || p.text;
  const definitionCue =
    /\b(?:is|are|was|were)\s+(?:a|an|the)?\s*(?:[A-Z][A-Za-z0-9.&'’-]*\s+){0,6}(?:agency|administration|cent(?:er|re)|office|service|institute|organization|organisation|commission|committee|program(?:me)?|council|department|bureau|association|network|panel|authority|board|body|unit|partnership)\b/i.test(scope) ||
    /\b(?:is|are)\s+(?:comprised|composed)\s+of\b|\bconsists?\s+of\b|\bcomprises?\b/i.test(scope) ||
    /\b(?:its|their)\s+(?:mission|mandate|role|goal|purpose)\b|\bresponsible\s+for\b/i.test(scope);
  const roleVerb =
    /\b(?:provides?|issues?|serves?|monitors?|forecasts?|warns?|predicts?|tracks?|operates?|manages?|maintains?|collects?|reports?|publishes?|prepares?|coordinates?|disseminates?|oversees?|administers?|supports?|delivers?|develops?|conducts?|works?\s+to)\b/i.test(scope);
  if (!definitionCue && !roleVerb) return null;
  // Organization name/acronym should be mentioned in the body.
  const tokens = capitalizeTokens(title).filter((t) => t.length >= 3);
  const acronyms = (title.match(/\b[A-Z]{2,}[A-Za-z0-9]*\b/g) || []).map((a) => a.toLowerCase());
  const bodyLower = scope.toLowerCase();
  const mentioned =
    acronyms.some((a) => bodyLower.includes(a)) ||
    tokens.some((t) => bodyLower.includes(t.toLowerCase()));
  if (!mentioned) return null;
  return "organization/office title with a role/mission definition";
}

// ---------------------------------------------------------------------------
// Main entry
// ---------------------------------------------------------------------------

function detectPageTypes(input) {
  const p = normalizeInput(input);
  const found = [];
  const add = (type, reason) => {
    if (reason && !found.some((f) => f.type === type)) found.push({ type, reason });
  };

  add("quiz_test", detectQuizTest(p));
  add("data_resource_catalog", detectDataResourceCatalog(p));
  add("admin_regional_case", detectAdminRegionalCase(p));
  add("policy_management_case", detectPolicyManagementCase(p));
  add("directory_link_list", detectDirectoryLinkList(p));
  add("product_spec_page", detectProductSpecPage(p));
  add("org_definition_page", detectOrgDefinitionPage(p));

  // Stable ordering: hard-reject types in declared order, then soft types.
  found.sort((a, b) => ALL_TYPES.indexOf(a.type) - ALL_TYPES.indexOf(b.type));
  const types = found.map((f) => f.type);
  const hardReject = types.some((t) => HARD_REJECT_TYPES.includes(t));
  const reasons = found.map((f) => `${f.type}: ${f.reason}`);
  return { types, hardReject, reasons };
}

module.exports = {
  detectPageTypes,
  HARD_REJECT_TYPES,
  SOFT_TYPES,
  PAGE_TYPES: ALL_TYPES,
};

#!/usr/bin/env node
"use strict";

/**
 * Independent QA corpus audit.
 *
 * This script is deliberately separate from the generation gates: it re-reads
 * manifests/QA JSONL and applies its own structural, duplicate, metadata and
 * language checks. Category counts are diagnostic (they use independent
 * patterns, not qa-filters.js), so they should be read as audit signals and
 * residual-risk indicators rather than as proof that a category is absent.
 *
 * Usage:
 *   node scripts/qa-audit.js [--root /Users/xsc/d/try/wiki]
 *       [--wiki-root /Users/xsc/d/wiki]
 *       [--scope-export /tmp/top-overview-export.json]  # audit exporter chosen_entries
 *       [--collections "costal wiki,AMS Glossary of Meteorology"]
 *       [--overview-file /Users/xsc/d/try/wiki/overview.md]
 *       [--out-json docs/qa-audit-report.json]
 *       [--out-md docs/qa-audit-report.md]
 */

const fs = require("fs");
const path = require("path");
const wiki = require("../server/wiki");

const EXCLUDED = new Set(["scholarpedia"]);

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) args[a.slice(2)] = argv[++i];
  }
  return args;
}
function readJsonl(file) {
  const rows = [];
  if (!fs.existsSync(file)) return rows;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    try { rows.push(JSON.parse(t)); } catch { /* ignore damaged line */ }
  }
  return rows;
}
function isPending(e) {
  return !!(e && (e.pending === true || (Array.isArray(e.skip_reasons) && e.skip_reasons.includes("pending_not_processed"))));
}
function inc(obj, key, n = 1) { obj[key] = (obj[key] || 0) + n; }
function uniq(arr) { return [...new Set(arr)]; }

// --- independent diagnostic patterns --------------------------------------
const YEAR_RE = /\b(?:18|19|20|21|22|23)\d{2}\b/g;
const YEAR_UNIT_RE = /^(?:\s*(?:m|km|mm|cm|ft|feet|met(?:er|re)s?|years?|yrs?|ka|ma|kg|g|%|°|°c|km2|km²|m2|m²|s|pa|hpa|mb|bar|w|kw|mw|gw|j|cal|days?|hours?|hr|minutes?|seconds?|tons?|t|m\/s|km\/h|knots?|kt|m3|m³|km3|km³|million|billion|trillion)\b|\s*(?:米|公里|千米|厘米|毫米|公尺|公分|公裏|裡|浬|节|節|吨|噸|摄氏度|攝氏度))/i;
function yearHits(text) {
  const s = String(text || "");
  const hits = [];
  for (const m of s.matchAll(YEAR_RE)) {
    const after = s.slice(m.index + m[0].length);
    if (YEAR_UNIT_RE.test(after)) continue;
    hits.push(m[0]);
  }
  return hits;
}
const RELATIVE_RE = /\b(?:over\s+the\s+(?:last|past)\s+\d+\s+(?:years?|decades?|centur(?:y|ies))|in\s+the\s+(?:last|past)\s+\d+\s+(?:years?|decades?)|since\s+(?:18|19|20)\d{2}|as\s+of\s+(?:18|19|20)\d{2}|currently|at\s+present|nowadays|recently|recent\s+(?:research|study|report|findings?)|new\s+research|annual\s+report|projected\s+to|is\s+expected\s+to|are\s+expected\s+to)\b|(?:目前|当前|當前|近年来|近年來|最近|过去\s*\d+\s*年|過去\s*\d+\s*年|近\s*\d+\s*年|自\s*(?:18|19|20|21|22|23)\d{2}\s*年|至今|如今|現今|现今|现阶段|現階段|近期|最新研究|年度报告|年度報告)/i;
const FUTURE_RE = /\b(?:RCP|SSP)\s*\d(?:\.\d)?\b|\bby\s+2100\b|\b2100\s+scenario\b|\b2100\b|\b2300\b|到\s*2100\s*年|2100\s*年(?:情景|情境)|2300\s*年/i;
const HISTORY_EVENT_RE = /\b(?:founding|establishing|establishment|first\s+name|assigned\s+to|placed\s+under|housed|transferred\s+to|what\s+event\s+led\s+to|led\s+to\s+the\s+(?:establishment|creation|founding|formation)|was\s+established\s+(?:in|on|after|following)|was\s+founded\s+(?:in|on|after|following))\b|(?:成立|建立|创建|創建|设立|設立).{0,20}(?:事件|导致|導致|引发|引發|促成)|(?:什么|哪次).{0,10}(?:事件|地震|海啸|海嘯|风暴|風暴|台风|颱風|飓风|颶風).{0,20}(?:导致|導致|引发|引發)|(?:first|original|initial)\s+(?:name|director|head|chief)\b|首次.{0,10}(?:观测|觀測|记录|記錄|发现|發現|提出|建立|命名)/i;
const SITE_RE = /\b(?:Ocean\s+Station|Weather\s+Station|Buoy|Station|Mooring|Tide\s+Gauge|NDBC|NOAA\s+buoy|Papa)\b|(?:海洋站|浮标站|浮標站|观测站|觀測站|观象台|觀象台|测站|測站|观测点|觀測點|验潮站|驗潮站|监测站|監測站|水文站|气象站|氣象站)/i;
const MEASURE_RE = /\b(?:temperature|salinity|density|conductivity|wind\s+speed|wind\s+velocity|wave\s+height|current\s+speed|water\s+level|sea\s+level|pressure|humidity|precipitation|dissolved\s+oxygen|chlorophyll|measured|recorded|observed|reading|value)\b|温度|溫度|盐度|鹽度|密度|电导率|電導率|风速|風速|波高|浪高|流速|水位|气压|氣壓|湿度|濕度|降水|溶解氧|叶绿素|葉綠素|实测|實測|观测|觀測|测得|測得|读数|讀數/i;
const DATA_RE = /\b(?:GDAC|GTS|NetCDF|Ocean\s*Data\s*View|ODV|MATLAB|Python|Fortran|cygwin|FTP|WWW|Gerris|GfsView|multi-?profile|file\s*format|file\s*naming|filename|data\s+portal|data\s+resources?|data\s+catalog(?:ue)?|data\s+repository|SOS\s*Explorer|SOSx|NOAA\s*View|GLOBE|NCEI\s+archive|Climate\s+Data\s+Online|Local\s+Climatological\s+Data|DART\s+(?:buoy|array|network|distribution)|download|upload|数据获取|數據獲取|多剖面|文件格式|文件命名|下载|下載|上传|上傳|数据门户|數據門戶|数据平台|數據平台|数据资源|數據資源|数据目录|數據目錄)/i;
const DATA_OVERVIEW_RE = /(?:数据获取(?:方面|方式)?|data\s+(?:acquisition|access|availability))[^?？]{0,40}(?:重要特征|主要特征|关键特征|特征|特点|概述|overview|important\s+(?:feature|characteristic))|(?:重要特征|主要特征|关键特征|特点|概述|overview)[^?？]{0,40}(?:数据获取|data\s+(?:acquisition|access))/i;
const FORMULA_RE = /(?:式|公式|方程|等式)\s*[（(]?\s*\d+(?:\.\d+)?\s*[）)]?|\b(?:Eq\.?|Equation|Formula|Fig\.?|Figure|Table|Section|Chapter)\s*\(?\s*\d+(?:\.\d+)?\)?\b|(?:图|圖|表)\s*\d+|(?:shown\s+in|colou?red|shaded)\s+(?:red|blue|green|yellow|orange|purple|light\s+green|dark\s+green)|(?:light|dark)\s+green\s+shading|(?:colou?r|shading|legend)\b[^?]{0,30}(?:indicate|represent|show|mean)|图中|圖中|图上|圖上|亮白色|深蓝色|深藍色/i;
const LITERATURE_RE = /\bwho\s+is\s+credited\b|\bcredited\s+with\b|\bnamed\s+after\b|\bfirst\s+(?:proposed|introduced|described|discovered|reported|used)\s+by\b|\baccording\s+to\s+[A-Z][A-Za-z'’-]+\s*\((?:19|20)\d{2}\)|\b[A-Z][A-Za-z'’-]+\s+et\s+al\.\s*\((?:19|20)\d{2}\)|\b[A-Z][A-Za-z'’-]+\s*\((?:19|20)\d{2}\)\s*(?:found|showed|proposed|reported|estimated|derived|developed|introduced|described|used|formulated|established|defined|measured|predicted|calculated|computed|obtained|presented|trap|method|formula|model|equation|coefficient|curve|diagram|index)\b/i;
const ADMIN_RE = /\b(?:population|inhabitants?|residents?|communes?|municipalit(?:y|ies)|prefectures?|land\s+area|island\s+area|fishing\s+fleet|fishing\s+port|landings?|vessel\s+type|touris(?:m|t)|tourist|holiday|ICZM|GIZC|Recommendation\s+2002\/413|sovereignty|territorial\s+claims?|maritime\s+boundar(?:y|ies)|shipping\s+routes?|voyages?|northwest\s+passage|indigenous\s+hunt|Inuit|hunting\s+seals?)\b|人口|居民|市镇|市鎮|市镇|行政区|行政區|陆地面积|陸地面積|岛屿面积|島嶼面積|渔港|漁港|渔船|漁船|船队|船隊|渔获|漁獲|旅游|旅遊|游客|遊客|ICZM|GIZC|主权|主權|领土|領土|领海|領海|海洋边界|海洋邊界|航道|航运|航運|原住民|因纽特|因紐特|捕捞量|捕撈量/i;
const TREATY_TITLE_RE = /\b(?:agreement|convention|protocol|treaty|directive|regulation|acts?)\b|(?:公约|公約|协定|協定|协议|協議|条约|條約|条例|條例|指令|法规|法規|法案)/i;
const CLAUSE_RE = /\b(?:article|annex|paragraph|clause|provision|provisions|parties|party|obligations?|requirements?|must|prohibit|prohibited|permit|allowed|exception|exceptions|measures?|apply|applies|scope|aim|aims|purpose|objectives?|report|reporting|implement(?:ation|ing)?|transpos(?:e|ition)|arrangements?|cooperat(?:e|ion)|scientific\s+committee|bureau|secretariat|jurisdiction)\b|第\s*\d+\s*条|条款|條款|缔约国|締約國|缔约方|締約方|义务|義務|措施|附件/i;
const PRODUCT_RE = /\b(?:Forecast\s*[\/‑–-]?\s*Advisory|special\s+advis(?:ory|ories)|heads[- ]up|wind\s+radii|forecast\s+hours?|forecast\s+time\s+periods?|alert\s+levels?|tsunami\s+messages?|data\s+resources?|SOS\s*Explorer|SOSx|NOAA\s*View|GLOBE\s+Program|NCEI\s+(?:archive|data|dataset)|Climate\s+Data\s+Online|Local\s+Climatological\s+Data|National\s+Digital\s+Forecast\s+Database|DART\s+(?:buoy|array|network|distribution))\b|特别警报|特別警報|风圈半径|風圈半徑|预报时效|預報時效|海啸消息|海嘯消息|警报级别|警報級別|警报等级|警報等級|海啸预警消息|海嘯預警消息/i;
const ORG_REF_RE = /\b(?:NOAA|NASA|NWS|NHC|NCEP|NCEI|NTWC|PTWC|WMO|IPCC|USGS|FEMA|National\s+Weather\s+Service|National\s+Hurricane\s+Center|Weather\s+Forecast\s+Office|WFOs?|Regional\s+Meteorological\s+Center|warning\s+cent(?:er|re)s?|forecast\s+office|river\s+forecast\s+cent(?:er|re)|center\s+weather\s+service\s+unit|national\s+cent(?:er|re)s?\s+for\s+environmental\s+prediction)\b/i;
const ORG_ROLE_RE = /\b(?:functions?|roles?|responsibilities|duties|tasks?|missions?|services?|activities?|operations?|coverage|regions?\s+served|provide|provides|issues?|forecasts?|warns?|monitors?|collects?|operates?|manages?|maintains?|coordinates?|disseminates?|housed|assigned|placed\s+under|founding|first\s+name|established|created|formed|history|officer|manager|meteorologist|technician|analyst|assistant|hydrologist|forecaster|program\s+leader|specialist|supervisor|director|chief|coordinator|administrator|official|secretary)\b/i;
const COMPOUND_EN_RE = /\b(?:and|or)\s+(?:how|what|why|when|where|which|who)\b/i;
const COMPOUND_ZH_RE = /(?:以及|并且|並|并|分别|分別|和)[^？?]{0,30}(?:什么|什麼|如何|为什么|為什麼|为何|為何|哪些|多少|怎样|怎樣|怎么|怎麼|哪个|哪個|哪里|哪裡)|[？?].*[？?]/;
const ACRONYM_MAP = {
  WMO: "World Meteorological Organization",
  GTS: "Global Telecommunication System",
  GDAC: "Global Data Assembly Centre",
  ADCP: "Acoustic Doppler Current Profiler",
  CTD: "Conductivity Temperature Depth",
  SAR: "Synthetic Aperture Radar",
  MODIS: "Moderate Resolution Imaging Spectroradiometer",
  NHC: "National Hurricane Center",
  NWS: "National Weather Service",
  NOAA: "National Oceanic and Atmospheric Administration",
  NCEP: "National Centers for Environmental Prediction",
  NCEI: "National Centers for Environmental Information",
  DART: ["Deep-ocean Assessment and Reporting of Tsunamis", "Deep-ocean Assessment and Reporting of Tsunami"],
  ENSO: "El Niño–Southern Oscillation",
  ITCZ: "Intertropical Convergence Zone",
  SST: "sea surface temperature",
  IPCC: ["Intergovernmental Panel on Climate Change", "政府間氣候變化專門委員會", "政府间气候变化专门委员会"],
  ICES: "International Council for the Exploration of the Sea",
  JCOMM: "Joint Technical Commission for Oceanography and Marine Meteorology",
  NWP: "numerical weather prediction",
  ROV: "remotely operated vehicle",
  AUV: "autonomous underwater vehicle",
  GIS: "geographic information system",
  IOC: "Intergovernmental Oceanographic Commission",
  GOOS: "Global Ocean Observing System",
  GLOSS: "Global Sea Level Observing System",
  UNESCO: "United Nations Educational, Scientific and Cultural Organization",
  NASA: "National Aeronautics and Space Administration",
  USGS: ["United States Geological Survey", "美國地質調查局", "美国地质调查局"],
};

function normText(s) { return String(s || "").replace(/\s+/g, " ").trim(); }
function isDataOverview(q) { return DATA_OVERVIEW_RE.test(q); }
function isTreatyEntry(entry) {
  const hay = [entry.title, ...(entry.aliases || [])].filter(Boolean).join(" ");
  return TREATY_TITLE_RE.test(hay);
}
function hasYearSpecific(q, a) {
  const hits = [...yearHits(q), ...yearHits(a)];
  return hits.length > 0 || FUTURE_RE.test(q + " " + a);
}
const EN_STOPWORDS = new Set(
  (
    "the a an and or of to in is are was were that this with for on by from as at be been has have had not but which it its they their we you can may also more than into over between during after before under about such these those there here when where while because if then so no do does did one two first second new used using use known called based due each other both all any some most many much only same very well high low large small often usually generally however therefore am die son plus per con non come est met van door"
  ).split(" ")
);
const NON_EN_STOPWORDS = {
  es: "el la los las de en y del que por para una un es son se su sus como más sobre entre desde hasta cuando donde porque también pero muy lo al este esta estos estas fue fueron han hay según durante mediante puede pueden debe deben tiene tienen siendo otro otra otros otras todo toda todos todas así aunque mientras través dentro fuera bajo ante tras contra hacia con le".split(" "),
  fr: "le la les de des du et en est sont une un pour par avec dans sur au aux ce cette ces qui que dont comme plus entre depuis jusqu mais ou où à être était étaient leur leurs nous vous ils elles peut peuvent doit doivent selon pendant ainsi aussi très autre autres tout tous toute toutes même mêmes chaque plusieurs vers chez sans sous avant après alors donc car ni soit tant tel telle".split(" "),
  nl: "de het een en van in op te dat die dit deze voor met aan bij uit naar om als ook maar of wordt worden is zijn heeft hebben niet meer tussen door werd werden kan kunnen moet moeten volgens tijdens omdat echter zeer ander andere veel vele zoals zowel geen alleen reeds altijd nooit soms vaak hier daar waar wanneer terwijl hoewel want dus dan toch wel".split(" "),
  de: "der die das und von zu den dem des ein eine einen einem einer ist sind mit auf für im am an als auch werden wird wurde wurden nicht oder aber bei aus nach über zwischen durch kann können muss müssen sehr mehr nur noch schon bereits jedoch sondern sowie sowohl während wegen gegen ohne unter vor hinter neben innerhalb außerhalb aufgrund bezüglich hinsichtlich".split(" "),
  it: "il lo la i gli le di del della dei delle e ed con per tra fra su che non sono è un una uno come più anche ma o da al alla nel nella essere stato stati ha hanno viene vengono secondo durante può possono deve devono altro altra altri altre tutto tutta tutti tutte stesso stessa ogni alcuni alcune molto molta molti molte sempre mai spesso qui qua dove quando mentre perché poiché affinché sebbene nonostante tuttavia inoltre quindi dunque cosicché attraverso verso contro senza sopra sotto davanti dietro vicino lontano".split(" "),
  pt: "o a os as de do da dos das e em no na nos nas por para com que não são é um uma como mais também mas ou entre desde até sobre ser foi foram tem têm pode podem deve devem segundo durante outro outra outros outras todo toda todos todas mesmo mesma cada alguns algumas muito muita muitos muitas sempre nunca aqui ali onde quando enquanto porque pois embora entretanto portanto através contra sem acima abaixo diante atrás perto longe".split(" "),
};
function countStopwordSet(text, set) {
  const t = String(text || "").toLowerCase();
  const seen = new Set();
  for (const w of t.match(/[a-zà-ÿ]+/g) || []) {
    if (set.has(w)) seen.add(w);
  }
  return seen.size;
}
function nonEnStopwordHits(text) {
  const t = String(text || "");
  const cjk = (t.match(/[\u3400-\u9fff]/g) || []).length;
  if (cjk > t.length * 0.3) return {};
  const en = countStopwordSet(t, EN_STOPWORDS);
  let best = null;
  for (const [lang, words] of Object.entries(NON_EN_STOPWORDS)) {
    const n = countStopwordSet(t, new Set(words));
    if (n >= 5 && n > en * 1.1 && (!best || n > best.n)) best = { lang, n };
  }
  return best ? { [best.lang]: best.n } : {};
}
function escapeRe(s) {
  return String(s || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
/** Looser title-definition check (wordy glossary definitions count). */
function isLooseTitleDefinition(question, names) {
  const q = String(question || "").trim();
  for (const name of names || []) {
    const n = String(name || "").trim();
    if (!n) continue;
    const en = new RegExp(`^(?:what|which)\\s+(?:is|are|was|were)\\s+(?:a\\s+|an\\s+|the\\s+)?${escapeRe(n)}\\b`, "i");
    if (en.test(q)) return true;
    const zh = new RegExp(`^(?:什么是|什麼是|何為|何为|何谓|何謂)\\s*${escapeRe(n)}`, "i");
    if (zh.test(q)) return true;
    const zh2 = new RegExp(`^${escapeRe(n)}\\s*(?:是什么|是什麼|是指什么|是指什麼|的含义是什么|的含義是什麼)`, "i");
    if (zh2.test(q)) return true;
  }
  return false;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const root = path.resolve(args.root || "/Users/xsc/d/try/wiki");
  const wikiRoot = path.resolve(args["wiki-root"] || "/Users/xsc/d/wiki");
  const scopeExportPath = args["scope-export"] ? path.resolve(args["scope-export"]) : "";
  const overviewFile = args["overview-file"] ? path.resolve(args["overview-file"]) : "";
  const collectionFilter = args.collections ? new Set(String(args.collections).split(",").map((s) => s.trim()).filter(Boolean)) : null;
  const outJson = args["out-json"] ? path.resolve(args["out-json"]) : "";
  const outMd = args["out-md"] ? path.resolve(args["out-md"]) : "";
  let scope = null;
  if (scopeExportPath) {
    const exp = JSON.parse(fs.readFileSync(scopeExportPath, "utf8"));
    scope = {};
    for (const c of exp.collections || []) {
      scope[c.collection] = new Set((c.chosen_entries || []).map((e) => e.file));
    }
  }

  const collections = fs
    .readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !EXCLUDED.has(d.name.toLowerCase()))
    .map((d) => d.name)
    .filter((name) => fs.existsSync(path.join(root, name, "qa", "manifest.json")))
    .filter((name) => !collectionFilter || collectionFilter.has(name))
    .sort();

  const records = [];
  const entriesWithQa = [];
  const perCollection = {};
  const manifestLlm = new Map();
  const rejectionTotals = {};
  let manifestCount = 0;
  let pendingEntries = 0;
  let processedEntries = 0;
  let totalFiles = 0;

  for (const collection of collections) {
    const qaDir = path.join(root, collection, "qa");
    const manifest = JSON.parse(fs.readFileSync(path.join(qaDir, "manifest.json"), "utf8"));
    manifestCount++;
    totalFiles += manifest.total_files || 0;
    const llm = manifest.llm || null;
    if (llm) {
      const gen = llm.generator || {};
      const judge = llm.judge || {};
      const key = JSON.stringify({
        provider: gen.provider || "",
        endpoint: gen.endpoint || "",
        model_id: gen.modelId || gen.modelName || llm.model_id || "",
        judge_model_id: judge.modelId || judge.modelName || llm.judge_model_id || "",
        verify: llm.verify,
      });
      manifestLlm.set(key, (manifestLlm.get(key) || 0) + 1);
    }
    if (manifest.rejection_reason_counts) {
      for (const [k, v] of Object.entries(manifest.rejection_reason_counts)) inc(rejectionTotals, k, v);
    }
    const pc = { entries: 0, qa_entries: 0, qa_files: 0, qa_total: 0, pending: 0, language: {}, page_types: {} };
    perCollection[collection] = pc;
    const entries = manifest.entries || [];
    for (const entry of entries) {
      pc.entries++;
      if (isPending(entry)) { pc.pending++; pendingEntries++; }
      else processedEntries++;
      if (!entry.qa_file) continue;
      if (scope && (!scope[collection] || !scope[collection].has(entry.source_file))) continue;
      const file = path.join(qaDir, entry.qa_file);
      if (!fs.existsSync(file)) continue;
      const rows = readJsonl(file);
      if (!rows.length) continue;
      pc.qa_entries++;
      pc.qa_files++;
      pc.qa_total += rows.length;
      inc(pc.language, entry.language || "unknown");
      const pt = ((entry.page_types && entry.page_types.types) || []).join("+") || "none";
      inc(pc.page_types, pt);
      const entryKey = `${collection}|${entry.source_file}`;
      entriesWithQa.push({ collection, entry, rows, qaDir, entryKey });
      for (const row of rows) {
        records.push({ collection, entry, row, entryKey });
      }
      for (const r of entry.rejected_paragraphs || []) {
        if (r && r.reason) inc(rejectionTotals, "raw:" + String(r.reason).split(":")[0], 1);
      }
    }
  }

  // Duplicates / IDs
  const byQuestion = new Map();
  const byId = new Map();
  for (const rec of records) {
    const key = wiki.normalizeQuestion(rec.row.question);
    if (key) {
      const list = byQuestion.get(key) || [];
      list.push(rec);
      byQuestion.set(key, list);
    }
    if (rec.row.id) {
      const list = byId.get(rec.row.id) || [];
      list.push(rec);
      byId.set(rec.row.id, list);
    }
  }
  const questionGroups = [...byQuestion.entries()].filter(([, list]) => list.length > 1);
  const crossEntryGroups = questionGroups.filter(([, list]) => new Set(list.map((r) => r.entryKey)).size > 1);
  const crossCollectionGroups = questionGroups.filter(([, list]) => new Set(list.map((r) => r.collection)).size > 1);
  const withinEntryGroups = questionGroups.filter(([, list]) => new Set(list.map((r) => r.entryKey)).size === 1);
  const idGroups = [...byId.entries()].filter(([, list]) => list.length > 1);
  const nearPairs = [];
  for (const e of entriesWithQa) {
    for (let i = 0; i < e.rows.length; i++) {
      for (let j = i + 1; j < e.rows.length; j++) {
        if (wiki.isNearDuplicateQa(e.rows[i], e.rows[j])) nearPairs.push({ entry: e.entryKey, q1: e.rows[i].question, q2: e.rows[j].question });
      }
    }
  }

  // Categories
  const categories = {};
  const categorySamples = {};
  let anyCategoryRows = 0;
  const nonEnRows = [];
  for (const rec of records) {
    const { entry, row, collection } = rec;
    const q = String(row.question || "");
    const a = String(row.answer || "");
    const both = q + "\n" + a;
    const treaty = isTreatyEntry(entry);
    const clause = CLAUSE_RE.test(q);
    const mainDef = wiki.isMainDefinitionQuestion(q, [entry.title, ...(entry.aliases || [])]);
    const hits = [];
    if (row.source && row.source.knowledge_type === "history") hits.push("history_type");
    if (hasYearSpecific(q, a)) hits.push("year_specific");
    if (RELATIVE_RE.test(both)) hits.push("relative_time");
    if (HISTORY_EVENT_RE.test(q)) hits.push("historical_event");
    if (!mainDef && SITE_RE.test(q) && MEASURE_RE.test(both) && !isDataOverview(q)) hits.push("site_observation");
    if (DATA_RE.test(both) && !isDataOverview(q)) hits.push("data_access");
    if (FORMULA_RE.test(both)) hits.push("formula_figure_reference");
    if (LITERATURE_RE.test(q)) hits.push("literature_credit");
    if (ADMIN_RE.test(both) && !(treaty && clause)) hits.push("admin_policy_tourism_shipping");
    if (PRODUCT_RE.test(both)) hits.push("product_resource");
    if (ORG_REF_RE.test(q) && (ORG_ROLE_RE.test(q) || /^\s*(?:what|which|who)\s+(?:is|are|was|were)\b/i.test(q)) && !(treaty && clause)) hits.push("organization_actor_definition");
    if (COMPOUND_EN_RE.test(q) || COMPOUND_ZH_RE.test(q)) hits.push("compound_question");
    const nonEn = nonEnStopwordHits(both);
    if (Object.keys(nonEn).length) {
      hits.push("non_en_zh_text");
      nonEnRows.push({ collection, entry: entry.title, question: q.slice(0, 120), langs: nonEn });
    }
    // Acronyms
    for (const [ac, full] of Object.entries(ACRONYM_MAP)) {
      const re = new RegExp(`\\b${ac.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g");
      const fulls = Array.isArray(full) ? full : [full];
      if (re.test(a) && !fulls.some((f) => both.toLowerCase().includes(String(f).toLowerCase()))) {
        hits.push("acronym_unexpanded");
        break;
      }
    }
    const uniqHits = uniq(hits);
    if (uniqHits.length) anyCategoryRows++;
    for (const h of uniqHits) {
      inc(categories, h);
      if (!categorySamples[h]) categorySamples[h] = [];
      if (categorySamples[h].length < 8) categorySamples[h].push({ collection, entry: entry.title, question: q.slice(0, 140) });
    }
  }

  // Main definition per entry
  const mainDef = {
    entries_with_qa: 0,
    first_is_main: 0,
    first_is_title_definition_loose: 0,
    main_later: 0,
    missing: 0,
    missing_loose: 0,
    review_missing: 0,
    samples_missing: [],
  };
  for (const e of entriesWithQa) {
    mainDef.entries_with_qa++;
    const names = [e.entry.title, ...(e.entry.aliases || [])].filter(Boolean);
    const idx = e.rows.findIndex((r) => wiki.isMainDefinitionQuestion(r.question, names));
    const loose = isLooseTitleDefinition(e.rows[0] && e.rows[0].question, names);
    if (loose) mainDef.first_is_title_definition_loose++;
    const review = (e.entry.review_needed || []).some((x) => x && /missing_main_definition/.test(String(x.type || x.reason || x)));
    if (review) mainDef.review_missing++;
    if (idx === 0) mainDef.first_is_main++;
    else if (idx > 0) {
      mainDef.main_later++;
      if (mainDef.samples_missing.length < 8) mainDef.samples_missing.push({ entry: e.entryKey, first: e.rows[0].question, main: e.rows[idx].question });
    } else {
      mainDef.missing++;
      if (mainDef.samples_missing.length < 8) mainDef.samples_missing.push({ entry: e.entryKey, first: e.rows[0].question, main: "(none)" });
    }
    if (idx !== 0 && !loose) mainDef.missing_loose++;
  }

  // Metadata / judge / time sensitivity
  const meta = {
    rows: records.length,
    generator: {},
    model_id: {},
    knowledge_type: {},
    time_sensitivity: {},
    missing_time_sensitivity: 0,
    missing_evidence: 0,
    judge_required: 0,
    judge_present: 0,
    judge_missing: 0,
    judge_valid: 0,
    judge_invalid_fields: {},
    judge_missing_quality: 0,
    judge_quality_invalid: 0,
    source_block_id: 0,
    missing_source_block_id: 0,
    source_model_other: [],
  };
  const JUDGE_BOOLS = ["faithful", "self_contained", "answerable", "timeless", "non_trivial", "scientific_knowledge", "natural_language"];
  for (const rec of records) {
    const { row, entry } = rec;
    const src = row.source || {};
    inc(meta.generator, src.generator || "missing");
    inc(meta.model_id, src.model_id || "missing");
    inc(meta.knowledge_type, src.knowledge_type || "missing");
    inc(meta.time_sensitivity, src.time_sensitivity || "missing");
    if (!src.time_sensitivity) meta.missing_time_sensitivity++;
    const ev = row.evidence_quotes || (src && src.evidence_quotes) || [];
    if (!Array.isArray(ev) || !ev.length) meta.missing_evidence++;
    if (src.block_id) meta.source_block_id++;
    else meta.missing_source_block_id++;
    if (src.generator === "llm") {
      meta.judge_required++;
      const jc = row.judgeCheck;
      if (jc) {
        meta.judge_present++;
        let ok = true;
        for (const k of JUDGE_BOOLS) {
          if (typeof jc[k] !== "boolean") { ok = false; inc(meta.judge_invalid_fields, "missing_" + k); }
          else if (jc[k] !== true) { ok = false; inc(meta.judge_invalid_fields, k + "_false"); }
        }
        const qq = Number(jc.question_quality);
        const aq = Number(jc.answer_quality);
        if (!Number.isFinite(qq) || !Number.isFinite(aq)) { ok = false; meta.judge_missing_quality++; }
        else if (qq < 4 || aq < 4) { ok = false; meta.judge_quality_invalid++; }
        if (ok) meta.judge_valid++;
      } else meta.judge_missing++;
    }
    if (src.model_id && !/deepseek-v4\.1-flash|deepseek-flash|deepseek-chat/.test(src.model_id) && meta.source_model_other.length < 20) {
      meta.source_model_other.push({ collection: rec.collection, entry: entry.title, model_id: src.model_id });
    }
  }

  // Chinese script check
  const scriptAudit = { entries_checked: 0, mismatches: 0, samples: [] };
  for (const e of entriesWithQa) {
    if ((e.entry.language || "") !== "zh") continue;
    const mdDir = e.entry.rel_file
      ? path.join(wikiRoot, e.collection, "markdown")
      : null;
    const sourcePath = mdDir ? path.join(mdDir, e.entry.source_file) : "";
    if (!sourcePath || !fs.existsSync(sourcePath)) continue;
    const srcText = fs.readFileSync(sourcePath, "utf8");
    const script = wiki.detectChineseScript(e.entry.title + "\n" + srcText.slice(0, 200000));
    if (script.script === "unknown") continue;
    scriptAudit.entries_checked++;
    for (const row of e.rows) {
      if (!/[\u3400-\u9fff]/.test(row.question + row.answer)) continue;
      const r = wiki.checkChineseScript(row.question + "\n" + row.answer, script);
      if (!r.ok) {
        scriptAudit.mismatches++;
        if (scriptAudit.samples.length < 8) scriptAudit.samples.push({ collection: e.collection, entry: e.entry.title, question: row.question.slice(0, 140), script: script.script, hits: r.hits });
      }
    }
  }

  // Overview layout static audit
  let overview = null;
  if (overviewFile && fs.existsSync(overviewFile)) {
    const html = fs.readFileSync(overviewFile, "utf8");
    const tables = (html.match(/<table\b/g) || []).length;
    const colgroups = (html.match(/<colgroup>/g) || []).length;
    const colgroups50 = (html.match(/<colgroup><col style="width:50%;"><col style="width:50%;"><\/colgroup>/g) || []).length;
    const fixed = (html.match(/table-layout:fixed/g) || []).length;
    const wrappers = (html.match(/overflow-x:auto; max-width:100%;/g) || []).length;
    overview = {
      file: overviewFile,
      bytes: Buffer.byteLength(html),
      tables,
      colgroups,
      colgroups_50_50: colgroups50,
      table_layout_fixed: fixed,
      cell_wrappers: wrappers,
      all_tables_have_50_50_colgroup: tables > 0 && tables === colgroups50,
      all_tables_fixed: tables > 0 && tables === fixed,
    };
  }

  const totalQa = records.length;
  const langByEntry = collections.reduce((acc, c) => {
    for (const [k, v] of Object.entries(perCollection[c].language || {})) inc(acc, k, v);
    return acc;
  }, {});
  const manifestNonEnZh = Object.entries(langByEntry)
    .filter(([k]) => !["en", "zh"].includes(k))
    .reduce((n, [, v]) => n + v, 0);
  const result = {
    generated_at: new Date().toISOString(),
    audit: "independent-qa-audit/v1",
    root,
    scope: scope ? "exporter-chosen-entries" : collectionFilter ? "collections:" + [...collectionFilter].join(",") : "all",
    collections,
    totals: {
      manifests: manifestCount,
      total_files: totalFiles,
      processed_entries: processedEntries,
      pending_entries: pendingEntries,
      entries_with_qa: entriesWithQa.length,
      qa_total: totalQa,
    },
    per_collection: perCollection,
    duplicates: {
      question_groups: questionGroups.length,
      duplicate_question_rows: questionGroups.reduce((n, [, list]) => n + list.length - 1, 0),
      cross_entry_groups: crossEntryGroups.length,
      cross_entry_rows: crossEntryGroups.reduce((n, [, list]) => n + list.length - 1, 0),
      cross_collection_groups: crossCollectionGroups.length,
      cross_collection_rows: crossCollectionGroups.reduce((n, [, list]) => n + list.length - 1, 0),
      within_entry_groups: withinEntryGroups.length,
      within_entry_rows: withinEntryGroups.reduce((n, [, list]) => n + list.length - 1, 0),
      duplicate_id_groups: idGroups.length,
      duplicate_id_rows: idGroups.reduce((n, [, list]) => n + list.length - 1, 0),
      near_duplicate_pairs_within_entry: nearPairs.length,
      near_duplicate_samples: nearPairs.slice(0, 12),
    },
    main_definition: mainDef,
    categories: {
      rows_with_any: anyCategoryRows,
      counts: categories,
      samples: categorySamples,
      disclaimer: "Independent diagnostic patterns; not proof of absence. Allowed treaty/definition exceptions are approximated.",
    },
    metadata: meta,
    language: {
      by_entry: langByEntry,
      manifest_non_en_zh_entries: manifestNonEnZh,
      non_en_zh_rows: nonEnRows.length,
      non_en_zh_samples: nonEnRows.slice(0, 12),
      chinese_script: scriptAudit,
    },
    rejections: rejectionTotals,
    manifest_llm: [...manifestLlm.entries()].map(([k, n]) => ({ config: JSON.parse(k), manifests: n })),
    overview_layout: overview,
  };

  if (outJson) {
    fs.mkdirSync(path.dirname(outJson), { recursive: true });
    fs.writeFileSync(outJson, JSON.stringify(result, null, 2) + "\n", "utf8");
  }

  const lines = [];
  lines.push("# QA 语料独立审计", "");
  lines.push(`- 生成时间：${result.generated_at}`);
  lines.push(`- 审计范围：${result.scope}`);
  lines.push(`- 输出根：\`${result.root}\``);
  lines.push(`- 集合：${collections.join("、") || "无"}`);
  lines.push(`- 条目：已处理 ${processedEntries} / 待处理 ${pendingEntries}；有 QA 的条目 ${entriesWithQa.length}；QA 总计 ${totalQa}`);
  lines.push("");
  lines.push("## 1. 集合统计", "");
  lines.push("| 集合 | 条目 | 待处理 | 有 QA 条目 | QA 文件 | QA 条数 | 语言 | 页面类型 |");
  lines.push("|---|---:|---:|---:|---:|---:|---|---|");
  for (const c of collections) {
    const pc = perCollection[c];
    lines.push(`| ${c} | ${pc.entries} | ${pc.pending} | ${pc.qa_entries} | ${pc.qa_files} | ${pc.qa_total} | ${JSON.stringify(pc.language)} | ${JSON.stringify(pc.page_types)} |`);
  }
  lines.push("");
  lines.push("## 2. 重复与 ID", "");
  lines.push(`- 规范问题完全重复组：**${result.duplicates.question_groups}**（冗余行 ${result.duplicates.duplicate_question_rows}）`);
  lines.push(`- 跨条目完全重复组：**${result.duplicates.cross_entry_groups}**（冗余行 ${result.duplicates.cross_entry_rows}）`);
  lines.push(`- 跨集合完全重复组：**${result.duplicates.cross_collection_groups}**（冗余行 ${result.duplicates.cross_collection_rows}）`);
  lines.push(`- 同条目内完全重复组：${result.duplicates.within_entry_groups}（冗余行 ${result.duplicates.within_entry_rows}）`);
  lines.push(`- ID 冲突组：**${result.duplicates.duplicate_id_groups}**（冗余行 ${result.duplicates.duplicate_id_rows}）`);
  lines.push(`- 同条目内近重复对：${result.duplicates.near_duplicate_pairs_within_entry}`);
  lines.push("");
  lines.push("## 3. 主定义顺序", "");
  lines.push(`- 有 QA 条目：${mainDef.entries_with_qa}`);
  lines.push(`- 严格首条为主定义：${mainDef.first_is_main}；主定义后置：${mainDef.main_later}；严格未找到主定义：${mainDef.missing}`);
  lines.push(`- 宽松“首条即标题定义”：${mainDef.first_is_title_definition_loose}；宽松首条非标题定义：${mainDef.missing_loose}；带 missing_main_definition review：${mainDef.review_missing}`);
  if (mainDef.samples_missing.length) {
    lines.push("- 样例：");
    for (const s of mainDef.samples_missing) lines.push(`  - ${s.entry}: first=\`${String(s.first).slice(0, 100)}\`; main=\`${String(s.main).slice(0, 100)}\``);
  }
  lines.push("");
  lines.push("## 4. 独立分类信号（诊断）", "");
  lines.push("> 独立正则/规则统计，用于发现残余风险，不等同于生成门禁，也不构成“类别为 0”的证明。");
  lines.push("");
  lines.push("| 类别 | 命中行数 | 样例 |");
  lines.push("|---|---:|---|");
  for (const [k, v] of Object.entries(categories).sort((a, b) => b[1] - a[1])) {
    const s = (categorySamples[k] || []).slice(0, 2).map((x) => `${x.entry}: ${x.question}`).join("；");
    lines.push(`| ${k} | ${v} | ${String(s).replace(/\|/g, "\\|").slice(0, 180)} |`);
  }
  lines.push("");
  lines.push("## 5. 元数据 / Judge / 时间敏感性", "");
  lines.push(`- QA 行：${meta.rows}；generator：${JSON.stringify(meta.generator)}`);
  lines.push(`- model_id 分布：${JSON.stringify(meta.model_id)}`);
  lines.push(`- time_sensitivity：${JSON.stringify(meta.time_sensitivity)}；缺失 ${meta.missing_time_sensitivity}`);
  lines.push(`- evidence 缺失：${meta.missing_evidence}；source.block_id 缺失：${meta.missing_source_block_id}`);
  lines.push(`- LLM 行：${meta.judge_required}；judgeCheck 存在：${meta.judge_present}；缺失：${meta.judge_missing}；七布尔+质量分均有效：${meta.judge_valid}`);
  lines.push(`- judge 无效字段：${JSON.stringify(meta.judge_invalid_fields)}；缺失质量分：${meta.judge_missing_quality}；质量分 <4：${meta.judge_quality_invalid}`);
  lines.push("");
  lines.push("## 6. 语言 / 简繁 / 缩写", "");
  lines.push(`- 条目语言分布：${JSON.stringify(langByEntry)}；manifest 非 en/zh 条目 ${manifestNonEnZh}`);
  lines.push(`- 非 en/zh 文本信号行：${nonEnRows.length}（独立停用词启发式；样例 ${nonEnRows.slice(0, 3).map((x) => x.entry + ":" + Object.keys(x.langs).join("/")).join("；")}）`);
  lines.push(`- 中文简繁检查：${scriptAudit.entries_checked} 个中文条目，mismatch ${scriptAudit.mismatches}`);
  lines.push(`- 缩写未展开信号：${categories.acronym_unexpanded || 0}`);
  lines.push("");
  lines.push("## 7. 被拒原因（manifest）", "");
  lines.push("```json");
  lines.push(JSON.stringify(rejectionTotals, null, 2));
  lines.push("```");
  lines.push("");
  lines.push("## 8. 模型配置（manifest 脱敏）", "");
  lines.push("```json");
  lines.push(JSON.stringify(result.manifest_llm, null, 2));
  lines.push("```");
  if (overview) {
    lines.push("");
    lines.push("## 9. Overview 布局静态检查", "");
    lines.push(`- 文件：\`${overview.file}\`（${overview.bytes} bytes）`);
    lines.push(`- tables=${overview.tables}，50/50 colgroup=${overview.colgroups_50_50}，table-layout:fixed=${overview.table_layout_fixed}，cell wrappers=${overview.cell_wrappers}`);
    lines.push(`- 所有表含 50/50 colgroup：${overview.all_tables_have_50_50_colgroup}；所有表 fixed：${overview.all_tables_fixed}`);
  }
  if (outMd) {
    fs.mkdirSync(path.dirname(outMd), { recursive: true });
    fs.writeFileSync(outMd, lines.join("\n") + "\n", "utf8");
  }
  console.log(JSON.stringify({ totals: result.totals, duplicates: result.duplicates, main_definition: result.main_definition, metadata: result.metadata, categories: result.categories.counts, language: { non_en_zh_rows: result.language.non_en_zh_rows, chinese_script: result.language.chinese_script }, overview_layout: result.overview_layout }, null, 2));
}

if (require.main === module) main();
module.exports = { main };

"use strict";

/**
 * Deterministic QA topic / content filters for the LLM QA gate.
 *
 * Every exported check has the same contract:
 *   checkX(question, answer, ctx?) -> { ok: boolean, hits: string[] }
 *
 * `hits` is a de-duplicated list of human-readable labels containing the
 * matched cue (Chinese or English).  A non-empty `hits` means the QA should be
 * rejected by evaluateItem.  All checks are pure, synchronous and deterministic.
 *
 * `ctx` is optional.  The only fields that influence decisions are:
 *   - ctx.title / ctx.aliases : article title and aliases (used for the
 *     treaty/regulation clause exemption in checkPolicyAdminTopic, and for the
 *     "main definition" detection in checkGeneralMethodRelevance)
 *   - ctx.domain.general_method (or ctx.general_method) : number/topic domain
 *     hint from domain.js; when true the QA must carry an ocean/coastal or
 *     applied context unless it is the article's main definition.
 *   - ctx.isMainDefinition / ctx.mainDefinition / ctx.qaIndex === 0 /
 *     ctx.index === 0 / ctx.isLead / ctx.kind === "lead" : optional hints for
 *     the main-definition exemption in checkGeneralMethodRelevance.
 *
 * Design goals (from the corpus audit):
 *   - reject data-access / file-format / software / daily-file-count QAs, but
 *     keep overview statements such as Argo Q15 ("数据获取方面的重要特征");
 *   - reject station/buoy measurement QAs (e.g. Ocean Station Papa T/S), but
 *     keep regional/global facts and general salinity/temperature definitions;
 *   - reject numbered formula/equation/figure/table references, but keep
 *     unnumbered concepts such as "continuity equation" / "公式";
 *   - reject literature-credit / priority questions and author-year attributed
 *     findings, but keep ordinary science questions that happen to contain a
 *     parenthesised year (e.g. "Hurricane Wilma (2005)");
 *   - reject answers that depend on a specific figure/legend/colour, but keep
 *     definitions/uses of diagrams (e.g. "What is a T–S diagram?");
 *   - reject policy/admin/tourism/population/ICZM-clause QAs, while preserving
 *     clause questions on treaty/regulation pages when ctx names the treaty;
 *   - reject forecast/advisory product specs and named data resources, while
 *     preserving general meteorological definitions (tropical depression wind
 *     scale, knots conversions, 64 kt in a hurricane definition);
 *   - reject only genuinely two-target compound questions, never parallel
 *     subjects such as "What are perigee and apogee?";
 *   - for general-method pages (ML/math), keep only the main definition and
 *     QAs that contain ocean/coastal/application context.
 */

function asText(value) {
  return String(value == null ? "" : value);
}

function clip(value, max = 80) {
  const t = asText(value).replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max) + "…" : t;
}

function uniq(list) {
  return [...new Set(list.filter(Boolean))];
}

function makeResult(hits) {
  const cleaned = uniq(hits);
  return { ok: cleaned.length === 0, hits: cleaned };
}

function firstMatch(text, re) {
  const m = asText(text).match(re);
  return m ? m[0] : "";
}

/** Collect one hit per matching pattern entry ({re,label}); first match is kept. */
function collectHits(text, entries) {
  const t = asText(text);
  const hits = [];
  for (const entry of entries) {
    const m = t.match(entry.re);
    if (!m) continue;
    hits.push(entry.label ? `${entry.label}: ${clip(m[0], 60)}` : clip(m[0], 60));
  }
  return hits;
}

function ctxText(ctx, field) {
  if (!ctx) return "";
  const value = ctx[field];
  if (Array.isArray(value)) return value.filter(Boolean).map(String).join(" ");
  return value == null ? "" : String(value);
}

function titleHay(ctx) {
  return [ctxText(ctx, "title"), ctxText(ctx, "aliases")].filter(Boolean).join(" ");
}

/* ========================================================================== *
 * 1. Data access / file formats / software / GTS-GDAC file management
 * ========================================================================== */

/**
 * A general overview of "data acquisition characteristics" is allowed even
 * though it may mention GTS/WMO in passing (Argo Q15).  It must be phrased as
 * an overview/feature/advantage question, not as a "how do I download / which
 * files / what software" question.
 */
const DATA_OVERVIEW_DATA_RE = /(?:数据获取(?:方面|方式|机制|模式)?|数据可获取性|数据共享|数据开放|数据政策|数据提供|data\s+(?:acquisition|access|availability|sharing|policy|provision))/i;
const DATA_OVERVIEW_CUE_RE = /(?:重要特征|主要特征|关键特征|基本特征|总体特征|特点|特征|优势|优点|原则|概述|概况|overview|important\s+(?:feature|characteristic)|key\s+(?:feature|characteristic)|main\s+(?:feature|characteristic)|major\s+feature|advantages?|principles?)/i;

function isDataAccessOverview(question) {
  const q = asText(question);
  return DATA_OVERVIEW_DATA_RE.test(q) && DATA_OVERVIEW_CUE_RE.test(q);
}

const DATA_ACCESS_STRONG_Q_PATTERNS = [
  {
    label: "data_access",
    re: /\b(?:netcdf|ocean\s*data\s*view|odv|matlab|python|fortran|cygwin)\b|\.nc\b|(?:netcdf|多剖面|multi-?profile)\s*(?:格式|文件|format|file)/i,
  },
  {
    label: "data_access",
    re: /多剖面文件|multi-?profile\s+files?|(?:profile|剖面)\s*文件|合并剖面|merged\s+profile/i,
  },
  {
    label: "data_access",
    re: /文件格式|file\s*format|data\s*format|文件命名|命名规则|命名方式|naming\s+convention|file\s*naming|filename|file\s*name|文件名/i,
  },
  {
    label: "data_access",
    re: /(?<!向)上传|(?<!水)下载|读取|search.*download|搜索.*下载|免费获取|免费下载|免费提供|免费获得|免费、?无限制提供|free\s+(?:access|download|obtain|availability|of\s+charge)|free\s+to\s+(?:obtain|access|download|use|get)/i,
  },
  {
    label: "data_access",
    re: /\b(?:download|upload|data\s+access|access\s+(?:to\s+)?(?:the\s+)?data|how\s+to\s+(?:access|get|obtain|download)|where\s+to\s+(?:get|obtain|download|find\s+data)|obtain\s+(?:the\s+)?(?:data|dataset|information|files?|records?)|acquire\s+(?:the\s+)?(?:data|dataset)|retrieve[ds]?\s+(?:the\s+)?(?:data|dataset|files?|records?|information))\b|read\s+(?:the\s+)?(?:data|file|files|dataset|record)|readable|\b(?:data|dataset|datasets|information|resources?|records?|files?|archive)\b[^?]{0,60}\b(?:accessible|accessed|accessing|retrieved|downloaded|uploaded)\b|\b(?:accessible|accessed|accessing|retrieved|downloaded|uploaded)\b[^?]{0,40}\b(?:data|dataset|datasets|information|resources?|records?|files?|archive)\b/i,
  },
  {
    label: "data_access",
    re: /\bGDAC\b[^?]{0,80}(?:洋区|划分|每天|每日|多剖面|文件|格式|服务器|镜像|FTP|WWW|资料中心|数据中心|data|file|daily|partition|region|server|mirror|format)|(?:洋区|划分|每天|每日|多剖面|文件|格式|服务器|镜像|FTP|WWW|资料中心|数据中心)[^?]{0,80}\bGDAC\b/i,
  },
  {
    label: "data_access",
    re: /\bGTS\b[^?]{0,80}(?:格式|文件|上传|下载|读取|转换|接收|通讯|通信|传输|管理|交换|FTP|WWW|data|format|file|upload|download|read|convert|transmit|exchange|management)|(?:格式|文件|上传|下载|读取|转换|接收|通讯|通信|传输|管理|交换|FTP|WWW)[^?]{0,80}\bGTS\b/i,
  },
  {
    label: "data_access",
    re: /每天[^?]{0,30}(?:生成|文件|个|剖面|多剖面)|每日[^?]{0,30}(?:生成|文件|个|剖面)|一天[^?]{0,20}(?:生成|文件)|how\s+many\s+(?:files?|profiles?|multi-?profile\s+files?)[^?]{0,30}(?:per\s+day|a\s+day|daily)|(?:files?|profiles?)\s+per\s+day|daily\s+(?:files?|profiles?)/i,
  },
  {
    label: "data_access",
    re: /数据划分|划分.{0,12}洋区|洋区划分|数据流|数据管理|资料管理|管理组|data\s+management|data\s+flow/i,
  },
  {
    label: "data_access",
    re: /编程技巧|编程语言|programming|scripting|source\s+code|源代码|源码/i,
  },
  {
    label: "data_access",
    re: /许可协议|操作系统|编译|运行环境|命令行|图形界面|安装包|\bsoftware\b|\bprogramming(?:\s+language)?\b|\bcygwin\b|\boperating\s+system\b|\b(?:Unix|Linux|Mac\s*OS)\b|\blicen[cs]e\b|\bGUI\b|\bsource\s+code\b|\bopen[- ]source\b|\bsoftware\s+package\b|\bruntime\s+environment\b|软件|编程|源码|源代码/i,
  },
  {
    label: "data_access",
    // OS names are case-sensitive so "atmospheric windows" / "double-pane windows" do not match.
    re: /\b(?:Windows|Unix|Linux|Mac\s*OS|GfsView|Gerris)\b/,
  },
  {
    label: "data_access",
    re: /\bFTP\b|\bWWW\b|\bURL\b|网址|网站入口|网页入口/i,
  },
  {
    label: "data_access",
    re: /data\s+(?:portal|site|resources?|catalog(?:ue)?|repository|archive)|数据网站|数据门户|数据平台|数据档案|数据仓库/i,
  },
];

const DATA_ACCESS_SOFT_Q_PATTERNS = [
  {
    label: "data_access",
    re: /数据获取|获取.{0,8}(?:Argo|GTS|GDAC|NetCDF|多剖面|文件|资料|记录)|(?:数据|资料|记录|文件)[^?]{0,8}(?:如何|怎样|在哪|从哪里)获取|查询.{0,8}下载/i,
  },
  {
    label: "data_access",
    re: /\bdata\s+(?:acquisition|availability|retrieval|sharing|policy)\b(?!\s+(?:program|manager|officer|specialist))|how\s+(?:is|are)\s+(?:the\s+)?(?:\w+\s+){0,2}data\s+(?:acquired|obtained|accessed)\b/i,
  },
];

/**
 * Answer-level patterns are intentionally narrower than question-level ones:
 * they only catch explicit file formats, software/compile/runtime terms,
 * download/upload/access language, GTS/GDAC file management, multi-profile /
 * daily file counts and FTP/WWW.  General phrases that can occur inside normal
 * science answers (e.g. "free、无限制提供" in an Argo mechanism QA or "read
 * directly from a thermodynamic diagram") are not matched here.
 */
const DATA_ACCESS_ANSWER_PATTERNS = [
  {
    label: "data_access",
    re: /\b(?:NetCDF|Ocean\s*Data\s*View|ODV|MATLAB|Python|Fortran|cygwin)\b|\.nc\b|多剖面文件|multi-?profile\s+files?|文件格式|file\s*format|文件命名|命名规则|naming\s+convention|filename|file\s*name|文件名/i,
  },
  {
    label: "data_access",
    re: /(?<!向)上传|(?<!水)下载|读取|downloadable|downloaded|download|uploaded|upload|read\s+(?:the\s+)?(?:data|file|files|dataset|record)|readable|data\s+access|access\s+(?:to\s+)?(?:the\s+)?data|free\s+(?:access|download|obtain|availability|of\s+charge)/i,
  },
  {
    label: "data_access",
    re: /\b(?:GDAC|GTS)\b[^?]{0,80}(?:洋区|划分|每天|每日|多剖面|文件|格式|服务器|镜像|FTP|WWW|资料中心|数据中心|data|file|daily|partition|region|server|mirror|format|upload|download|read|convert|transmit|exchange|management)|(?:洋区|划分|每天|每日|多剖面|文件|格式|服务器|镜像|FTP|WWW)[^?]{0,80}\b(?:GDAC|GTS)\b/i,
  },
  {
    label: "data_access",
    re: /多剖面文件|multi-?profile|每天[^。；;\n]{0,30}(?:生成|文件|个)|每日[^。；;\n]{0,30}(?:生成|文件)|files?\s+per\s+day|daily\s+files?/i,
  },
  {
    label: "data_access",
    re: /编程技巧|编程语言|programming\s+language|source\s+code|源代码|源码|可视化软件|计算软件|分析软件|绘图软件|后处理软件|软件(?:读取|打开|处理|编译|安装|开发)|(?:读取|打开|处理|编译|安装|开发).{0,10}软件/i,
  },
  {
    label: "data_access",
    re: /\b(?:cygwin|source\s+code|operating\s+system|licen[cs]e)\b|许可协议|操作系统|编程语言|源代码|源码|编译/i,
  },
  {
    label: "data_access",
    re: /\b(?:Windows|Unix|Linux|Mac\s*OS)\b/,
  },
  {
    label: "data_access",
    re: /\b(?:FTP|WWW)\b/i,
  },
];

function checkDataAccess(question, answer, ctx = {}) {
  const q = asText(question);
  const a = asText(answer);
  // Hard file/format/software/access cues always reject (even if the question
  // happens to mention "data acquisition").
  const strongQ = collectHits(q, DATA_ACCESS_STRONG_Q_PATTERNS);
  if (strongQ.length) return makeResult(strongQ);
  // Argo Q15: general overview of data-acquisition characteristics is kept.
  if (isDataAccessOverview(q)) return makeResult([]);
  const softQ = collectHits(q, DATA_ACCESS_SOFT_Q_PATTERNS);
  if (softQ.length) return makeResult(softQ);
  return makeResult(collectHits(a, DATA_ACCESS_ANSWER_PATTERNS));
}

/* ========================================================================== *
 * 2. Station / buoy / observation-site measurements
 * ========================================================================== */

const SITE_EN_GENERIC_RE = /\b(?:(?:ocean|weather|synoptic|observing|observation|monitoring|hydrographic|meteorological|coastal|tide[- ]gauge)\s+stations?|(?:the|this|that)\s+(?:station|buoy|mooring|tide\s*gauge)|(?:at|near|off|from|in)\s+(?:a|the)\s+(?:station|buoy|mooring|tide\s*gauge)|(?:buoys?|moorings?|tide\s*gauges?))\b/i;
const SITE_EN_SPECIFIC_RES = [
  /\b(?:Ocean\s+Station|Weather\s+Station|Buoy|Station|Mooring|Tide\s+Gauge)\s+(?:[A-Z0-9][A-Za-z0-9'’-]*)(?:\s+[A-Z0-9][A-Za-z0-9'’-]*){0,3}\b/,
  /\b(?:at|near|off|from|in)\s+(?:the\s+)?(?:[A-Z][A-Za-z'’-]+\s+){1,4}(?:station|buoy|mooring|tide\s*gauge)\b/,
  /\b(?:NDBC|NOAA)\s+(?:buoy|station)\b/,
  /\b(?:station|buoy|mooring)\s*#?\s*\d{3,6}\b/i,
  /\b\d{3,6}\s+(?:buoy|station)\b/i,
  /\bPapa\b/,
];
const SITE_ZH_GENERIC_RE = /(?:海洋站|浮标站|观测站|观象台|测站|观测点|观测站位|验潮站|监测站|水文站|气象站)/;
const SITE_ZH_SPECIFIC_RE = /(?:[\u4e00-\u9fffA-Za-z0-9]{1,12})(?:海洋站|浮标站|观测站|观象台|测站|观测点|观测站位|验潮站|监测站|水文站|气象站)/;

const MEASUREMENT_VAR_RE = /\b(?:temperature|salinity|density|conductivity|depth|wind\s+speed|wind\s+velocity|wave\s+height|current\s+speed|water\s+level|sea\s+level|pressure|humidity|precipitation|dissolved\s+oxygen|oxygen|chlorophyll)\b|温度|盐度|密度|电导率|深度|水深|风速|波高|浪高|流速|水位|气压|湿度|降水|溶解氧|叶绿素/i;
const MEASURE_ACTION_RE = /\b(?:measure[ds]?|measuring|record(?:ed|ing)?|observ(?:ed|ation|ing)?|readings?|values?|at|in)\b|测量|实测|观测|测得|记录|读数|数值/;

const SITE_ASK_VALUE_RE = new RegExp(
  [
    // "What is the average sea surface temperature ...", "What were the measured values ..."
    String.raw`\bwhat\s+(?:is|are|was|were)\s+(?:the\s+)?(?:[a-z-]+\s+){0,6}(?:temperature|salinity|density|conductivity|depth|wind\s+speed|wind\s+velocity|wave\s+height|current\s+speed|water\s+level|sea\s+level|pressure|humidity|precipitation|dissolved\s+oxygen|oxygen|chlorophyll|value|values|reading|readings|measurement|measurements)\b`,
    // "What temperature does the station record?"
    String.raw`\bwhat\s+(?:temperature|salinity|density|conductivity|depth|wind\s+speed|wave\s+height|current\s+speed|water\s+level|pressure|humidity|precipitation|oxygen|chlorophyll)\b`,
    // "How much / how warm / how salty ..."
    String.raw`\bhow\s+(?:much|many|warm|cold|salty|dense)\b[^?]{0,40}\b(?:temperature|salinity|density|conductivity|wind\s+speed|wave\s+height|current\s+speed|water\s+level|pressure|oxygen|chlorophyll)\b`,
    // "measured/recorded temperature ..."
    String.raw`\b(?:measured|recorded|observed)\s+(?:temperature|salinity|density|values?|readings?|data)\b`,
    // Chinese: "温度和盐度约为多少", "盐度是多少", "温度范围是多少"
    String.raw`(?:温度|盐度|密度|电导率|深度|水深|风速|波高|浪高|流速|水位|气压|湿度|降水|溶解氧|叶绿素|观测值|实测值)[^？?]{0,14}(?:是多少|为多少|约为多少|多少|多大|什么数|几度|范围)`,
    String.raw`(?:多少|几度|多大|什么数值|什么范围)[^？?]{0,10}(?:温度|盐度|密度|电导率|风速|波高|浪高|流速|水位|气压|湿度|降水|溶解氧|叶绿素)`,
  ].join("|"),
  "i"
);

const SITE_NUMERIC_MEASURED_RE = /\b(?:temperature|salinity|density|conductivity|wind\s+speed|wave\s+height|current\s+speed|water\s+level|pressure|humidity|precipitation|oxygen|chlorophyll)\b[^.!?。！？]{0,80}\b\d+(?:[.,]\d+)?\s*(?:°\s*[CF]|℃|℉|‰|psu|PSS|g\/cm|kg\/m|m\/s|cm|m\b|mb|hPa|%)|\b\d+(?:[.,]\d+)?\s*(?:°\s*[CF]|℃|℉|‰|psu|PSS|g\/cm|kg\/m|m\/s|cm|m\b|mb|hPa|%)[^.!?。！？]{0,80}\b(?:temperature|salinity|density|conductivity|wind\s+speed|wave\s+height|current\s+speed|water\s+level|pressure|humidity|precipitation|oxygen|chlorophyll)\b|(?:温度|盐度|密度|电导率|风速|波高|浪高|流速|水位|气压|湿度|降水)[^。！？]{0,30}\d+(?:[.,]\d+)?\s*(?:°\s*[CF]|℃|℉|‰|psu|PSS|克\/立方厘米|g\/cm|m\/s|米|厘米|℃|%)|\d+(?:[.,]\d+)?\s*(?:°\s*[CF]|℃|℉|‰|psu|PSS|克\/立方厘米|g\/cm|m\/s|米|厘米)[^。！？]{0,30}(?:温度|盐度|密度|电导率|风速|波高|浪高|流速|水位|气压|湿度|降水)/i;

const SITE_LATLON_RE = /\b\d{1,2}(?:\.\d+)?\s*°?\s*[NS]\b[^?]{0,20}\b\d{1,3}(?:\.\d+)?\s*°?\s*[EW]\b|\b\d{1,3}(?:\.\d+)?\s*°?\s*[EW]\b[^?]{0,20}\b\d{1,2}(?:\.\d+)?\s*°?\s*[NS]\b/i;

function hasSpecificSite(text) {
  const t = asText(text);
  if (SITE_ZH_SPECIFIC_RE.test(t)) return true;
  return SITE_EN_SPECIFIC_RES.some((re) => re.test(t));
}

function hasAnySite(text) {
  const t = asText(text);
  return SITE_EN_GENERIC_RE.test(t) || SITE_ZH_GENERIC_RE.test(t) || hasSpecificSite(t);
}

function checkSiteObservation(question, answer, ctx = {}) {
  const q = asText(question);
  const a = asText(answer);
  const qSpecific = hasSpecificSite(q);
  const qSite = qSpecific || hasAnySite(q);
  const qMeas = MEASUREMENT_VAR_RE.test(q) || (qSite && MEASURE_ACTION_RE.test(q));
  const qAsk = SITE_ASK_VALUE_RE.test(q);
  const aMeas = MEASUREMENT_VAR_RE.test(a);
  const aNum = SITE_NUMERIC_MEASURED_RE.test(a);
  const hits = [];

  // A named station/buoy + a measured variable in the question is a concrete
  // station observation, regardless of the answer wording.
  if (qSpecific && qMeas) {
    hits.push(`site_observation: ${clip(firstMatch(q, /(?:[\u4e00-\u9fffA-Za-z0-9]{0,12}(?:海洋站|浮标站|观测站|测站|观测点|验潮站))|(?:(?:Ocean\s+Station|Station|Buoy|Mooring|Tide\s+Gauge)\s+[A-Z0-9][\w'’-]*)|(?:at|near|off)\s+[^?]{0,40}\b(?:station|buoy|mooring)\b/i) || q, 60)}`);
  } else if (qSite && qMeas && qAsk) {
    hits.push(`site_observation: ${clip(firstMatch(q, /(?:海洋站|浮标站|观测站|测站|观测点|验潮站|ocean\s+station|weather\s+station|synoptic\s+station|station|buoy|mooring|tide\s*gauge)/i) || q, 60)}`);
  } else if (qSpecific && aMeas && aNum) {
    hits.push(`site_observation: ${clip(firstMatch(q, /(?:海洋站|浮标站|观测站|测站|观测点|验潮站|ocean\s+station|station|buoy|mooring|tide\s*gauge)/i) || q, 60)}`);
  } else if (qSite && qMeas && aMeas && aNum) {
    hits.push(`site_observation: ${clip(firstMatch(q, /(?:海洋站|浮标站|观测站|测站|观测点|验潮站|ocean\s+station|weather\s+station|synoptic\s+station|station|buoy|mooring|tide\s*gauge)/i) || q, 60)}`);
  }

  // A measurement requested at an explicit latitude/longitude point.
  if (!hits.length && qMeas && qAsk && SITE_LATLON_RE.test(q)) {
    hits.push(`site_observation: ${clip(firstMatch(q, SITE_LATLON_RE), 40)}`);
  }

  return makeResult(hits);
}

/* ========================================================================== *
 * 3. Numbered formula / equation / figure / table references
 * ========================================================================== */

const FORMULA_REF_PATTERNS = [
  {
    label: "formula_reference",
    re: /\b(?:Eqs?\.?|Equations?)\s*\(?\s*\d+[a-z]?(?:\s*[–-]\s*\d+[a-z]?)?\s*\)?(?:\s*(?:and|&|to)\s*(?:Eqs?\.?|Equations?)?\s*\(?\s*\d+[a-z]?\s*\)?)?/i,
  },
  {
    label: "formula_reference",
    re: /\b(?:Figs?\.?|Figures?|Tables?|Tab\.?)\s*\(?\s*\d+[a-z]?(?:[.\-–]\d+[a-z]?)?\s*\)?(?:\s*(?:and|&|to)\s*(?:Figs?\.?|Figures?|Tables?)?\s*\(?\s*\d+[a-z]?\s*\)?)?/i,
  },
  {
    label: "formula_reference",
    re: /(?:公式|方程|式子)\s*[（(]?\s*\d+(?:\.\d+)?[a-z]?\s*[）)]?/i,
  },
  {
    label: "formula_reference",
    // "式（17）" / "式(17)" / "式 17", but not 方式/模式/格式/形式/正式/公式...
    re: /(?<![模方格形典正公样仪姿])式\s*[（(]?\s*\d+(?:\.\d+)?[a-z]?\s*[）)]?/i,
  },
  {
    label: "formula_reference",
    re: /第\s*\d+\s*(?:式|方程|公式|图|表)/,
  },
  {
    label: "formula_reference",
    // 图3 / 图 3 / 表2; avoid 代表/发表/列表/外表/仪表/报表 + number.
    re: /(?<![试意地海构])图\s*[（(]?\s*\d+(?:\.\d+)?[a-z]?\s*[）)]?|(?<![代发列外仪报])表\s*[（(]?\s*\d+(?:\.\d+)?[a-z]?\s*[）)]?/i,
  },
  {
    label: "formula_reference",
    // Dutch: vergelijking 3 / figuur 2 / tabel 1 / formule 3
    re: /\b(?:vergelijking|formule|figuur|tabel|vgl\.?)\s*\(?\s*\d+/i,
  },
  {
    label: "formula_reference",
    // French: équation 2 / figure 1 / tableau 2 / formule 1
    re: /(?<![A-Za-z])(?:équations?|equations?|formules?|figures?|tableaux?)\s*\(?\s*\d+/i,
  },
];

function checkFormulaReference(question, answer) {
  const hits = [
    ...collectHits(question, FORMULA_REF_PATTERNS),
    ...collectHits(answer, FORMULA_REF_PATTERNS),
  ];
  return makeResult(hits);
}

/* ========================================================================== *
 * 4. Literature credit / priority questions
 * ========================================================================== */

const LITERATURE_CREDIT_Q_PATTERNS = [
  {
    label: "literature_credit",
    re: /\bwho\s+(?:is|was)\s+(?:credited|given\s+credit|acknowledged)\b|\bwho\s+(?:gets?|receives?|deserves?)\s+credit\s+for\b|\b(?:credited\s+with|credit\s+for)\b/i,
  },
  {
    label: "literature_credit",
    re: /\bwho\s+(?:first|originally)\b|\bwho\s+was\s+the\s+first\s+to\b|\bwhich\s+(?:scientist|researcher|author|scholar|person|oceanographer|meteorologist)\s+(?:first|originally)\b/i,
  },
  {
    label: "literature_credit",
    re: /\bwhose\s+name\s+is\s+associated\s+with\b|\b(?:who|which)\b[^?]{0,40}\b(?:first\s+(?:traced|described|proposed|introduced|coined|suggested|formulated|derived|discovered|identified|named|reported)|credited\s+(?:with|for))\b/i,
  },
  {
    label: "literature_credit",
    re: /\bet\s+al\.\s*\((?:19|20)\d{2}[a-z]?\)|\bet\s+al\.\s*,?\s*(?:19|20)\d{2}/i,
  },
];

/**
 * Author-year attribution in the question (e.g. "Roberts (2007) characterize",
 * "Janssen and Battjes (2007) analytical expression", "... by Linke (1951)").
 * A bare "Name (YYYY)" is NOT enough: historical events such as
 * "Hurricane Wilma (2005)" must pass.  Attribution requires a reporting
 * verb/nominal right after the year, an attribution phrase right before it,
 * or an "et al." citation (handled separately).
 */
const AUTHOR_YEAR_RE = /\b([A-Z][A-Za-z'’-]+(?:\s+(?:and|&)\s+[A-Z][A-Za-z'’-]+)?(?:'s|’s)?)\s*\((?:19|20)\d{2}[a-z]?\)/g;
const NON_LITERATURE_EVENT_BEFORE_RE = /\b(?:hurricane|typhoon|cyclone|tropical\s+storm|storm|earthquake|eruption|tsunami|el\s+niño|la\s+niña|el\s+nino|la\s+nina)\b/i;
const AUTHOR_YEAR_AFTER_ATTR_RE = /^\s*(?:[a-z][a-z-]*\s+){0,3}(?:find|finds|found|show|shows|showed|report|reports|reported|propose|proposes|proposed|suggest|suggests|suggested|describe|describes|described|characteri[sz]e|characteri[sz]es|characteri[sz]ed|estimate|estimates|estimated|recommend|recommends|recommended|argue|argues|argued|state|states|stated|note|notes|noted|observe|observes|observed|conclude|concludes|concluded|derive|derives|derived|introduce|introduces|introduced|formulate|formulates|formulated|develop|develops|developed|define|defines|defined|establish|establishes|established|use|uses|used|present|presents|presented|measure|measures|measured|calculate|calculates|calculated|predict|predicts|predicted|explain|explains|explained|compare|compares|compared|test|tests|tested|evaluate|evaluates|evaluated|review|reviews|reviewed|model|models|formula|formulas|formulation|formulations|expression|expressions|equation|equations|method|methods|procedure|procedures|technique|techniques|theory|theories|study|studies|paper|papers|analysis|observations|data|experiment|experiments|approach|approaches|framework|scheme|schemes|relation|relations|parameterization|parameterizations|calibration|calibrations|finding|findings|results?|definition|definitions|concept|concepts|classification|classifications|criteria|index|indices|diagram|diagrams|chart|charts|curve|curves|coefficient|coefficients|constant|constants|parameter|parameters|law|laws|principle|principles|hypothesis|calculation|calculations|estimate|estimates|simulation|simulations|dataset|datasets|record|records|measurements?|values?)\b/i;
const AUTHOR_YEAR_BEFORE_ATTR_RE = /\b(?:according\s+to|as\s+(?:reported|described|proposed|shown|found|observed|noted|estimated|suggested|recommended|derived|measured|defined|introduced|formulated|developed|established|presented|calculated|predicted)|by|from)\s*$/i;

function authorYearAttributionHit(question) {
  const q = asText(question);
  if (!q) return "";
  const re = new RegExp(AUTHOR_YEAR_RE.source, "g");
  let m;
  while ((m = re.exec(q))) {
    if (re.lastIndex === m.index) re.lastIndex++;
    const before = q.slice(Math.max(0, m.index - 45), m.index);
    if (NON_LITERATURE_EVENT_BEFORE_RE.test(before)) continue;
    const after = q.slice(m.index + m[0].length, m.index + m[0].length + 80);
    if (AUTHOR_YEAR_BEFORE_ATTR_RE.test(before) || AUTHOR_YEAR_AFTER_ATTR_RE.test(after)) {
      return clip(m[0], 50);
    }
  }
  return "";
}

const LITERATURE_CREDIT_A_PATTERNS = [
  {
    label: "literature_credit",
    re: /\bet\s+al\.\s*\((?:19|20)\d{2}[a-z]?\)|\bet\s+al\.\s*,?\s*(?:19|20)\d{2}/i,
  },
  {
    label: "literature_credit",
    re: /\b(?:was|were|is|are|has\s+been|have\s+been)\s+credited\s+(?:with|for)\b/i,
  },
];

function checkLiteratureCredit(question, answer) {
  const q = asText(question);
  const a = asText(answer);
  const hits = collectHits(q, LITERATURE_CREDIT_Q_PATTERNS);
  const attribution = authorYearAttributionHit(q);
  if (attribution) hits.push(`literature_credit: ${attribution}`);
  hits.push(...collectHits(a, LITERATURE_CREDIT_A_PATTERNS));
  return makeResult(hits);
}

/* ========================================================================== *
 * 5. Figure / legend / colour dependency
 * ========================================================================== */

const FIGURE_EN_PATTERNS = [
  {
    label: "figure_dependency",
    // "in the ocean floor features graphic", "in the 300 mb chart";
    // not "in the context of ... imagery" / "in the satellite imagery lesson".
    re: /\b(?:in|on|from|within|see|shown\s+in|given\s+in|depicted\s+in|illustrated\s+in|listed\s+in|based\s+on|according\s+to|as\s+shown\s+in|as\s+illustrated\s+in|as\s+depicted\s+in)\s+(?:the|this|that)\s+(?:(?!\b(?:of|in|on|at|from|for|to|with|by|under|over|through|across|near|within|context|lesson|course|module|section|chapter|study|paper|article|topic)\b)[\w'’”"-]+\s+){0,6}(?:figure|fig\.?|diagram|graphic|image|imagery|map|chart|graph|plot|illustration|drawing|photo(?:graph)?|panel|inset|legend|colou?r\s*bar|visualization|display|screenshot)\b(?!\s+(?:lesson|course|module|training|context|section|chapter|paper|study|article|text|book|document|resource|program|page|website|field|discipline|area|subject|domain|community|industry|topic|class|classes|sequences?|data|dataset|processing|analysis|classification|interpretation|observations?|records?|pixels?|frames?|products?|methods?|techniques?)\b)/i,
  },
  {
    label: "figure_dependency",
    re: /\b(?:the|this|that)\s+(?:(?!\b(?:of|in|on|at|from|for|to|with|by|under|over|through|across|near|within|context|lesson|course|module|section|chapter|study|paper|article|topic)\b)[\w'’”"-]+\s+){0,6}(?:figure|fig\.?|diagram|graphic|image|imagery|map|chart|graph|plot|illustration|drawing|photo(?:graph)?|panel|inset|legend|colou?r\s*bar|visualization|display)\b(?:\s+[\w'’-]+){0,2}\s+(?:shows?|depicts?|illustrates?|indicates?|displays?|presents?|gives?|reports?|labels?|marks?|reveals?|compares?|lists?|means?|represents?)\b/i,
  },
  {
    label: "figure_dependency",
    // "the figure in the section shows", "the map of the ocean shows"
    re: /\b(?:the|this|that)\s+(?:[\w'’-]+\s+){0,2}(?:figure|fig\.?|diagram|graphic|image|imagery|map|chart|graph|plot|illustration|drawing|photo(?:graph)?|panel|inset|legend)\b[^?]{0,40}\b(?:shows?|depicts?|illustrates?|indicates?|displays?|presents?|reveals?|compares?|labels?|marks?)\b/i,
  },
  {
    label: "figure_dependency",
    re: /\b(?:shown|depicted|illustrated|labeled|labelled|marked|highlighted|colored|coloured|drawn|presented|displayed)\s+(?:in|on|by)\s+(?:red|blue|green|orange|yellow|black|white|different\s+colou?rs?)\b/i,
  },
  {
    label: "figure_dependency",
    re: /\b(?:shown|depicted|illustrated|labeled|labelled|marked|highlighted|colored|coloured|drawn|presented|displayed)\s+(?:in|on|by)\s+(?:the|this|that)\s+[^?]{0,60}\b(?:figure|fig\.?|diagram|graphic|image|imagery|map|chart|graph|plot|illustration|photo(?:graph)?|panel|inset|legend|red|blue|green|orange|yellow|black|white|different\s+colou?rs?)\b/i,
  },
  {
    label: "figure_dependency",
    re: /\b(?:the|this|that)\s+(?:red|blue|green|orange|yellow|dashed|solid|shaded)\s+(?:line|curve|arrow|area|region|bar|symbol|dot|circle|box|shading|contour|marker)s?\b/i,
  },
];

const FIGURE_COLOR_TERM_RE = /\b(?:red|blue|green|orange|yellow|brown|purple|pink|grey|gray|black|white|colou?rs?|colou?red|dashed|dotted|solid|shaded|shading)\b/i;
const FIGURE_VISUAL_NOUN_RE = /\b(?:radar|satellite|map|chart|image|imagery|diagram|graphic|figure|fig\.?|plot|visualization|display|picture|photo(?:graph)?|screen|legend|colou?r\s*bar|graph|curve|curves|line|lines|arrow|arrows|symbol|symbols|shading|contour|contours|bar|bars)\b/i;
const FIGURE_COLOR_QUESTION_RE = /\b(?:what|which|how)\b[^?]{0,100}\b(?:indicate|indicates|represent|represents|show|shows|mean|means|signify|signifies|denote|denotes|appear|appears|explain|explains|stand\s+for|stands\s+for)\b/i;

const FIGURE_ZH_PATTERNS = [
  {
    label: "figure_dependency",
    re: /(?:如图|如下图所示|如上图所示|如下图|见下图|见图|根据图|根据下图|根据上图|据图|从图中|由图中|图中|图里|图上|图内|图例|插图中|附图中|示意图中)/,
  },
  {
    label: "figure_dependency",
    re: /(?<![试意地海构])图\s*[（(]?\s*\d+|(?<![代发列外仪报])表\s*[（(]?\s*\d+/,
  },
  {
    label: "figure_dependency",
    // "图中所标示" / "下表给出" / "图显示"; do not cross words like
    // "制图家如...标注" or "地图如何标注".
    re: /(?:图|表)(?:中|上|里|内|例)[^。！？?]{0,12}(?:所示|显示|展示|给出|标出|标示|标注|表示|代表|说明)|(?:下表|上表|本表|该表|此表|图注|图示)[^。！？?]{0,12}(?:所示|显示|展示|给出|标出|标示|标注|表示|代表|说明)|(?<![制地海试意构])图[^。！？?]{0,4}(?:所示|显示|展示|给出|标出|标示|标注)|(?<![代发列外仪报])表[^。！？?]{0,4}(?:所示|显示|展示|给出|标出|标示|标注)/,
  },
  {
    label: "figure_dependency",
    re: /(?:红色|红色|蓝色|绿色|黄色|橙色|棕色|紫色|色标|图例|虚线|实线)[^？?]{0,25}(?:表示|代表|指示|含义|什么意思|说明)[^？?]{0,20}(?:图|色标|图例|雷达|卫星|地图|图表|示意图|分布图|等值线)/,
  },
  {
    label: "figure_dependency",
    re: /(?:图|色标|图例|雷达|卫星|地图|图表|示意图|分布图|等值线)[^？?]{0,30}(?:红色|蓝色|绿色|黄色|橙色|颜色|色标|虚线|实线)[^？?]{0,20}(?:表示|代表|指示|含义|什么意思)/,
  },
  {
    label: "figure_dependency",
    re: /(?:用|以)(?:红色|蓝色|绿色|黄色|橙色|不同颜色|不同顏色)(?:标出|标示|表示|显示|绘制|画出)/,
  },
  {
    label: "figure_dependency",
    re: /(?:图例|色标)[^？?]{0,20}(?:表示|代表|说明|含义|是什么)/,
  },
];

function checkFigureDependency(question, answer) {
  const q = asText(question);
  const a = asText(answer);
  const hits = [];
  // Only the question is checked: an answer may legitimately describe a
  // colour (red tide) or mention a map concept without depending on a figure.
  hits.push(...collectHits(q, FIGURE_EN_PATTERNS));
  if (FIGURE_COLOR_TERM_RE.test(q) && FIGURE_VISUAL_NOUN_RE.test(q) && FIGURE_COLOR_QUESTION_RE.test(q)) {
    hits.push(`figure_dependency: ${clip(firstMatch(q, FIGURE_COLOR_TERM_RE) + " … " + firstMatch(q, FIGURE_VISUAL_NOUN_RE), 60)}`);
  }
  hits.push(...collectHits(q, FIGURE_ZH_PATTERNS));
  return makeResult(hits);
}

/* ========================================================================== *
 * 6. Policy / admin / tourism / population / ICZM topics
 * ========================================================================== */

const TREATY_TITLE_RE = /\b(?:agreement|convention|protocol|treaty|regulation|directive|acts?)\b|(?:公约|公約|协定|協定|协议|協議|条约|條約|条例|條例|指令|法规|法規|法案)/i;
const CLAUSE_QUESTION_RE = /\b(?:article|annex|paragraph|clause|provision|provisions|agreement|convention|protocol|treaty|directive|regulation|parties|party|member\s+states?|obligations?|requirements?|required|must|prohibit|prohibited|permit|allowed|exception|exceptions|measures?|apply|applies|scope|aim|aims|purpose|objectives?|report|reporting|conservation|protection|implement(?:ation|ing)?|transpos(?:e|ition)|arrangements?|cooperat(?:e|ion)|scientific\s+committee|bureau|secretariat|limits?|waters?|jurisdiction|sovereignty)\b/i
  || /(?:条款|條款|条|條|附件|规定|規定|要求|义务|義務|缔约方|締約方|成员国|成員國|措施|禁止|允许|允許|例外|报告|報告|实施|實施|适用范围|適用範圍|目标|目標|保护|保護|协定|協定|协议|協議|公约|公約|条约|條約|法规|法規|指令|条例|條例|管辖|管轄|主权|主權|界限|范围|範圍)/.test;

function isTreatyContext(ctx) {
  const hay = titleHay(ctx);
  return !!hay && TREATY_TITLE_RE.test(hay);
}

function isClauseQuestion(question) {
  return CLAUSE_QUESTION_RE.test(asText(question));
}

const POLICY_Q_PATTERNS = [
  // Sovereignty / territory / legal status / maritime boundaries
  {
    label: "policy_admin",
    re: /\bsovereignt(?:y|ies)\b|\bterritorial\s+(?:claim|claims|dispute|disputes|waters?|sea|seas|integrity)\b|\blegal\s+status\b|\b(?:maritime|territorial|sea|ocean)\s+(?:boundary|boundaries|border|borders|delimitation|dispute|disputes)\b|\bboundary\s+dispute\b|\bdisputed\s+(?:island|islands|territory|territories|waters|seabed|region|area)\b|\b(?:law\s+of\s+the\s+sea|UNCLOS|exclusive\s+economic\s+zone|EEZ|territorial\s+waters?|contiguous\s+zone|maritime\s+jurisdiction|sovereign\s+rights?)\b|\bhigh\s+seas?\b[^?]{0,40}\b(?:freedom|rights?|jurisdiction|sovereignty|regime|legal|law)\b/i,
  },
  {
    label: "policy_admin",
    re: /\b(?:claim|claims|claimed|dispute|disputed|sovereign|control)\b[^?]{0,30}\b(?:territory|territories|island|islands|waters|seabed|arctic|antarctic|continental\s+shelf)\b|\b(?:territory|territories|island|islands|waters|seabed|arctic|antarctic|continental\s+shelf)\b[^?]{0,30}\b(?:claim|claims|claimed|dispute|disputed|sovereign)\b/i,
  },
  {
    label: "policy_admin",
    re: /\b(?:northwest|northeast|northern\s+sea|transpolar|arctic)\s+(?:passage|route|routes|corridor|corridors|waterway|waterways)\b|\b(?:shipping|maritime|sea|ocean|arctic|polar)\s+(?:route|routes|lane|lanes|corridor|corridors|voyage|voyages|waterway|waterways)\b|\bvoyage|\bvoyages\b|\b(?:arctic|polar)\s+(?:shipping|navigation)\s+(?:route|routes|traffic|activity|activities)\b/i,
  },
  {
    label: "policy_admin",
    re: /主权|主權|领土|領土|领海|領海|领空|領空|法律地位|海洋法公约|海洋法公約|联合国海洋法公约|聯合國海洋法公約|专属经济区|專屬經濟區|大陆架主张|大陸架主張|领土主张|領土主張|主权归属|主權歸屬|声称拥有|聲稱擁有|领土争端|領土爭端|划界|劃界|海洋边界(?!层|層)|海洋邊界(?!層)|北方海航道|西北航道|东北航道|東北航道|跨极海路|跨極海路|北极航道|北極航道|通航|航运|航運|航次|航线|航線|航道|公海自由|公海航行|公海权利|公海權利|公海管辖权|公海管轄權|国际法|國際法|北方海路|西北水路/,
  },
  // Tourism
  {
    label: "policy_admin",
    re: /\btouris(?:m|t|ts|tic)\b|\btourist\s+(?:destination|resort|period|season|infrastructure|development|activities|industry|attractions?|appeal|traffic|revenue|income|jobs?)\b|\btourist[- ]dependent\b|\bholiday\s+makers?\b/i,
  },
  {
    label: "policy_admin",
    re: /旅游|旅遊|游客|遊客|观光|觀光|度假|渡假|旅游目的地|旅遊目的地|旅游基础设施|旅遊基礎設施|旅游开发|旅遊開發|非旅游|非旅遊/,
  },
  // Population / area / municipalities / administrative statistics
  {
    label: "policy_admin",
    re: /\b(?:how\s+many\s+)?(?:people|inhabitants|residents)\s+(?:inhabit|live|reside|are\s+there)\b|\bhow\s+many\s+inhabitants\b|\binhabitants?\s+of\b|\b(?:its|human)\s+population\b|\bpopulation\s+concentration\b|\breligious\s+(?:affiliation|composition|demographics?)\b/i,
  },
  {
    label: "policy_admin",
    re: /\bland\s+area\b|\bisland\s+area\b|\barea\s+(?:and|or)\s+population\b|\bpopulation\s+(?:and|or)\s+area\b|\b(?:municipality|commune|town|village|city|island|islands|prefecture|county|department|region)\b[^?]{0,50}\b(?:area|size)\b|\b(?:area|size)\b[^?]{0,50}\b(?:municipality|commune|town|village|city|island|islands|prefecture|county|department|region)\b/i,
  },
  {
    label: "policy_admin",
    re: /\bmunicipalit(?:y|ies)\b|\bcommunes?\b|\bprefectures?\b|\b(?:county|parish|borough)\b[^?]{0,40}\b(?:population|inhabitants|area|seat|capital|municipality|commune|administration)\b|\b(?:population|inhabitants|area|seat|capital|municipality|commune|administration)\b[^?]{0,40}\b(?:county|parish|borough)\b/i,
  },
  {
    label: "policy_admin",
    re: /人口|居民(?:人数|人數|数量|數量|人口)|(?:多少|几|幾|数量|數量)[^？?]{0,6}居民|市镇|市鎮|行政区|行政區|陆地面积|陸地面積|岛屿面积|島嶼面積|土地面积|土地面積|面积和人口|面積和人口|人口密度|平方公里|公顷|公頃|(?:市|县|縣|镇|鎮|乡|鄉|村|岛|島)(?:的)?(?:总|總|陆地|陸地|土地|岛屿|島嶼)?面积|面积[^？?]{0,4}(?:市|县|縣|镇|鎮|乡|鄉|村|岛|島)/,
  },
  // Indigenous / Inuit / hunting
  {
    label: "policy_admin",
    re: /\bInuit\b|\bIndigenous\s+(?:peoples?|communities|hunters?|groups?|populations?|residents?|villages?)\b|\bAboriginal\s+(?:peoples?|communities|hunters?)\b|\bFirst\s+Nations\b|\b(?:subsistence|traditional)\s+(?:hunting|whaling|sealing|harvest(?:ing)?)\b|\b(?:hunting|whaling|sealing)\b[^?]{0,40}\b(?:Inuit|Indigenous|Aboriginal|native\s+peoples?)\b/i,
  },
  {
    label: "policy_admin",
    re: /因纽特|因紐特|原住民|土著|狩猎|狩獵|捕鲸|捕鯨|(?:原住民|土著|居民|人类|人類|猎人|獵人|传统|傳統|生计|生計)[^。！？]{0,20}(?:捕猎|捕獵)|(?:捕猎|捕獵)[^。！？]{0,20}(?:为食|為食|生计|生計|传统|傳統|权利|權利)/,
  },
  // Fishing fleet counts / landings / fishing ports
  {
    label: "policy_admin",
    re: /\b(?:known\s+for|first|largest|major|main|important|busiest|historic)\b[^?]{0,50}\bfishing\s+(?:port|harbou?r)\b|\bfishing\s+(?:port|harbou?r)\b[^?]{0,40}\b(?:of|in|at)\s+[A-Z]|\bfishing\s+(?:port|harbou?r)\b[^?]{0,40}\b(?:how\s+many|number|total|largest|first)\b|\b(?:how\s+many|number\s+of|total\s+of|count\s+of|size\s+of|how\s+large|how\s+big)\b[^?]{0,60}\bfishing\s+fleet\b|\bfishing\s+fleet\b[^?]{0,60}\b(?:how\s+many|number|total|vessels?|boats?|consists?|composed|made\s+up|contains?|has)\b|\b[A-Z][A-Za-z'’-]+(?:'s|’s)?\s+(?:small\s+|active\s+)?fishing\s+fleet\b|\b(?:vessel\s+type\s*\d|fishing\s+vessels?\s*\(vessel\s+type|coastal\s+fishing\s+vessels?|high\s+sea\s+vessels?)\b|\b(?:fish(?:ery)?|catch|port|vessel|fleet|annual|total)\b[^?]{0,20}\blandings?\b|\blandings?\b[^?]{0,20}\b(?:tonnes?|tons?|kg|weight|value|quota|fish)\b/i,
  },
  {
    label: "policy_admin",
    re: /渔船|漁船|捕捞量|捕撈量|渔获|漁獲|渔港|漁港|上岸量|卸港|船队|船隊/,
  },
  // ICZM / policy process / clause numbers / EU recommendation
  {
    label: "policy_admin",
    re: /\bICZM\b[^?]{0,80}\b(?:process|implementation|legislation|regulation|policy|strateg\w*|report|phase|recommendation|article|protocol|annex|capacity\s+(?:assessment|needs)|stakeholder|consultation|stocktake|forum|participation|guidelines?|programme|program|planning|protocol)\b|\b(?:process|implementation|legislation|regulation|policy|strateg\w*|report|phase|recommendation|article|protocol|annex|capacity\s+(?:assessment|needs)|stakeholder|consultation|stocktake|forum|participation|guidelines?|programme|program|planning)\b[^?]{0,80}\bICZM\b|\bICZM\s+protocol\b/i,
  },
  {
    label: "policy_admin",
    re: /ICZM[^？?]{0,50}(?:第\s*\d+\s*条|条款|條款|协议|協議|公约|公約|建议|建議|进程|進程|实施|實施|报告|報告|政策|战略|戰略|阶段|階段|能力评估|能力評估)|(?:综合海岸带管理|綜合海岸帶管理|海岸带综合管理|海岸帶綜合管理)[^？?]{0,50}(?:第\s*\d+\s*条|条款|條款|协议|協議|公约|公約|建议|建議|进程|進程|实施|實施|报告|報告|政策|战略|戰略|阶段|階段)/,
  },
  {
    label: "policy_admin",
    re: /\b(?:Article|Annex|Paragraph|Clause)\s+\d+[A-Za-z0-9.-]*\b|\bRecommendation\s+\d{4}\/\d+(?:\/[A-Z]+)?\b|第\s*\d+\s*条/,
  },
  // Regional economy / jobs / income (Aegean-style admin case pages)
  {
    label: "policy_admin",
    re: /\b(?:islands?|municipalities|communes|prefectures?|archipelago|Aegean|region|county|department)\b[^?]{0,80}\b(?:jobs?|income|employment|tourism|tourist|economic\s+importance|sectors?\s+of\s+(?:minor|major)?\s*economic|holidays?|tourist\s+period)\b|\b(?:jobs?|income|employment|tourism|tourist|economic\s+importance|sectors?\s+of\s+(?:minor|major)?\s*economic|holidays?|tourist\s+period)\b[^?]{0,80}\b(?:islands?|municipalities|communes|prefectures?|Aegean|archipelago)\b/i,
  },
];

const POLICY_A_PATTERNS = [
  {
    label: "policy_admin",
    re: /\b\d[\d.,]*\s+(?:inhabitants|residents|municipalities|communes)\b|\b(?:Municipalities|Communes|Prefecture)\b|\b(?:first|largest|major|main|important|busiest)\s+fishing\s+port\b|\bfishing\s+port\s+of\s+[A-Z]|\bfishing\s+fleet\b[^.!?]{0,80}\b(?:total\s+of\s+\d+|\d+\s+(?:vessels?|boats?)|consists?\s+of\s+\d+|has\s+(?:a\s+total\s+of\s+)?\d+)\b/i,
  },
  {
    label: "policy_admin",
    re: /\btourist\s+(?:resort|destination|period|season|infrastructure|development)\b|\btourism[- ]dependent\b|\b(?:main|major|primary|two\s+major)\s+(?:providers?|sources?|generators?)\s+of\s+(?:jobs?|income|employment)\b|\b(?:main|major|primary)\s+income\s+generator\b|\b(?:jobs?|income)\s+and\s+(?:income|jobs?)\b[^.!?]{0,80}\btouris(?:m|t)\b|\btouris(?:m|t)\b[^.!?]{0,80}\b(?:jobs?|income)\s+and\s+(?:income|jobs?)\b|\bemployment\s+in\s+tourism\b|\bseasonal\s+increase\s+of\s+population\b|\buncontrolled\s+urbani[sz]ation\b|\buncontrolled\s+tourist\b/i,
  },
  {
    label: "policy_admin",
    re: /\b(?:land|island)\s+area\s+of\b|\b(?:has|have)\s+an?\s+(?:island|land)\s+area\s+of\b|\b(?:is|was)\s+classified\s+as\s+a\s+["“]?tourist\b/i,
  },
  {
    label: "policy_admin",
    re: /(?:人口|居民人数|居民人口)[^。！？]{0,10}\d|\d[\d,.]*\s*(?:万|萬|亿|億)\s*(?:人口|居民)|市镇|市鎮|因纽特|因紐特|原住民|土著|(?:原住民|土著|居民|人类|人類|猎人|獵人|传统|傳統|生计|生計)[^。！？]{0,20}(?:狩猎|狩獵|捕猎|捕獵|捕鲸|捕鯨)|主权归属|主權歸屬|领土主张|領土主張|第\s*\d+\s*条|ICZM[^。！？]{0,30}(?:条款|條款|协议|協議|公约|公約|建议|建議)/,
  },
];

const ADMIN_AREA_OF_RE = /\barea\s+of\s+(?:the\s+)?([A-Z][A-Za-z'’-]+(?:\s+[A-Z][A-Za-z'’-]+){0,4})\b/;
const WATER_BODY_RE = /\b(?:sea|ocean|bay|gulf|strait|basin|shelf|current|lake|river|estuary|sound|channel|bight|fjord|waters|coast|reef|atoll|atlantic|pacific|arctic|antarctic|indian|mediterranean|baltic|black\s+sea|caspian|red\s+sea|caribbean|gulf\s+of\s+mexico)\b/i;

/**
 * "area of X" is only an admin/geography statistic when X is not a water body.
 * Keep oceanographic facts such as "surface area of the North Sea" and
 * "area of the Mediterranean Sea".
 */
function areaAdminHits(question) {
  const q = asText(question);
  const m = q.match(ADMIN_AREA_OF_RE);
  if (!m) return [];
  const entity = m[1] || "";
  if (WATER_BODY_RE.test(entity) || WATER_BODY_RE.test(m[0])) return [];
  if (/\b(?:surface|sea[\s-]?surface|water)\s+area\b/i.test(q)) return [];
  return [`policy_admin: ${clip(m[0], 50)}`];
}

const POP_DENSITY_RE = /\bpopulation\s+density\b/i;
const POP_PLACE_RE = /\bpopulation\s+(?:of|in)\s+(?:the\s+)?(?:[A-Z][A-Za-z'’-]+(?:\s+[A-Z][A-Za-z'’-]+){0,3}|world)(?:\s+(?:complex|islands?|region|area|municipality|commune|city|town|village|department|prefecture|county|archipelago))?\b(?=\s*(?:$|[?.,;:]|\b(?:is|was|are|were|has|have|had|and|or|of|in|on|at|for|per|according|as)\b))/;
const NAMED_POP_RE = /\b(?:the|of\s+the)\s+[A-Z][a-z]+\s+population\b|\b[A-Z][A-Za-z'’-]+(?:'s|’s)\s+population\b/;

/** Case-sensitive place/people population patterns (kept out of /i patterns). */
function populationPlaceAdminHit(question) {
  const q = asText(question);
  const m = q.match(POP_PLACE_RE) || q.match(NAMED_POP_RE);
  return m ? [`policy_admin: ${clip(m[0], 50)}`] : [];
}

/**
 * Population density is a demographic statistic only when tied to a place /
 * administrative area; keep ecological "population density" questions.
 */
function populationDensityAdminHit(question) {
  const q = asText(question);
  if (!POP_DENSITY_RE.test(q)) return [];
  const words = q.replace(/[?.!,;:()]/g, " ").split(/\s+/).filter(Boolean);
  const hasPlaceName = words.slice(1).some((w) => /^[A-Z][A-Za-z'’-]+$/.test(w));
  const hasAdminTerm = /\b(?:area|commune|municipality|municipalities|island|islands|region|country|city|town|department|prefecture|county|coastal\s+areas?|Flanders|Bouches)\b/i.test(q);
  if (hasPlaceName || hasAdminTerm) return [`policy_admin: ${clip(firstMatch(q, POP_DENSITY_RE), 40)}`];
  return [];
}

function checkPolicyAdminTopic(question, answer, ctx = {}) {
  const q = asText(question);
  const a = asText(answer);
  // Clause questions on treaty/regulation articles are in scope (ACCOBAMS,
  // Birds/Habitats Directives, etc.) when ctx names the instrument.
  if (isTreatyContext(ctx) && isClauseQuestion(q)) return makeResult([]);
  const hits = [
    ...collectHits(q, POLICY_Q_PATTERNS),
    ...areaAdminHits(q),
    ...populationDensityAdminHit(q),
    ...populationPlaceAdminHit(q),
    ...collectHits(a, POLICY_A_PATTERNS),
  ];
  return makeResult(hits);
}

/* ========================================================================== *
 * 7. Forecast/Advisory product specs and named data resources
 * ========================================================================== */

const PRODUCT_Q_PATTERNS = [
  {
    label: "product_resource",
    re: /\b(?:Tropical\s+Cyclone\s+)?Forecast\s*[\/‑–-]?\s*Advisory\b|\b(?:NHC|National\s+Hurricane\s+Center)\s+(?:Tropical\s+Cyclone\s+)?Forecast\b|\bspecial\s+advis(?:ory|ories)\b|\bheads[- ]up\b|\bwind\s+radii\b|\bforecast\s+(?:hours?|time\s+periods?|positions?|advisories?)\b|\bforecast\s+advisory\b|\badvisory\s+forecast\b/i,
  },
  {
    label: "product_resource",
    re: /\b(?:quadrant\s+(?:values?|definitions?)|four\s+quadrants?|wind\s+and\s+sea\s+radii|wind\s+and\s+sea\s+radius)\b|\b(?:winds?|seas?|radii|radius)\b[^?]{0,60}\bquadrants?\b|\bquadrants?\b[^?]{0,60}\b(?:winds?|seas?|radii|radius|tropical\s+cyclone)\b/i,
  },
  {
    label: "product_resource",
    re: /\b(?:initial|updated|intermediate|supplementary|cancellation|final)\s+tsunami\s+messages?\b|\balert\s+levels?\b[^?]{0,50}\b(?:tsunamis?|warning|advisory|watch|message)\b|\btsunami\s+messages?\b[^?]{0,60}\b(?:include|contain|provide|alert\s+levels?|what\s+information)\b/i,
  },
  {
    label: "product_resource",
    re: /\bDART\b[^?]{0,80}\b(?:locat\w*|distribut\w*|coverage|deploy\w*|where|ocean\s+basins?|seas?|how\s+many|number\s+of|map|global|around\s+the\s+world|network|array)\b|\b(?:locat\w*|distribut\w*|coverage|deploy\w*|where|ocean\s+basins?|how\s+many|number\s+of|map|global|around\s+the\s+world|network|array)\b[^?]{0,80}\bDART\b/i,
  },
  {
    label: "product_resource",
    re: /\bSOS\s*Explorer\b|\bSOSx\b|\bScience\s+On\s+a\s+Sphere\b|\bNOAA\s+Paleoclimatology\b|\bPaleoclimatology\s+(?:data|program|resource|database)\b|\bNOAA\s+View(?:\s+Global\s+Data\s+Explorer)?\b|\bClimate\s+Data\s+Online\b|\bLocal\s+Climatological\s+Data\b|\bNCEI\s+(?:archive|data|datasets?|database|portal|resource|hold|holds|contains?)\b|\b(?:in|from|held\s+in|contained\s+in)\s+(?:the\s+)?NCEI\b|\bdata\s+(?:portal|site|resources?|catalog(?:ue)?|repository)\b|\bsevere\s+weather\s+data\s+site\b|\bNational\s+Digital\s+Forecast\s+Database(?:\s+Graphical\s+Forecasts?)?\b/i,
  },
  {
    label: "product_resource",
    // GLOBE is case-sensitive (keeps "around the globe" / "globe lightning").
    re: /\bGLOBE\b/,
  },
  {
    label: "product_resource",
    re: /特别警报|特別警報|特殊警报|风圈半径|風圈半徑|预报时效|預報時效|海啸消息|海嘯消息|警报级别|警報級別|警报等级|警報等級|初始海啸|初始海嘯|更新海啸|更新海嘯|SOS\s*Explorer|科学在球上|科学在球上|NOAA\s*View|气候数据在线|氣候數據在線|本地气候数据|本地氣候數據|NCEI\s*档案|NCEI\s*檔案|DART[^？?]{0,30}(?:分布|分佈|覆盖|覆蓋|位于|位於|部署)/i,
  },
  {
    label: "product_resource",
    re: /GLOBE\s*(?:计划|計畫)/i,
  },
];

const PRODUCT_A_PATTERNS = [
  {
    label: "product_resource",
    re: /\b(?:Tropical\s+Cyclone\s+)?Forecast\s*[\/‑–-]?\s*Advisory\b|\bspecial\s+advis(?:ory|ories)\b|\bheads[- ]up\s+(?:statement|message|alert)\b|\bwind\s+radii\b|\bforecast\s+(?:hours?|time\s+periods?|positions?|advisories?)\b|\b(?:initial|updated|intermediate|supplementary|cancellation|final)\s+tsunami\s+messages?\b|\balert\s+levels?\b[^.!?]{0,50}\b(?:tsunamis?|warning|advisory|watch|message)\b/i,
  },
  {
    label: "product_resource",
    re: /\bSOS\s*Explorer\b|\bSOSx\b|\bScience\s+On\s+a\s+Sphere\b|\bGLOBE\s+(?:Program|Data|Visualization|resource)\b|\bNOAA\s+Paleoclimatology\b|\bNOAA\s+View(?:\s+Global\s+Data\s+Explorer)?\b|\bClimate\s+Data\s+Online\b|\bLocal\s+Climatological\s+Data\b|\bNCEI\s+(?:archive|data|datasets?|database|portal|resource|hold|holds|contains?)\b|\bsevere\s+weather\s+data\s+site\b|\bNational\s+Digital\s+Forecast\s+Database(?:\s+Graphical\s+Forecasts?)?\b/i,
  },
];

function checkProductOrResource(question, answer, ctx = {}) {
  const q = asText(question);
  const a = asText(answer);
  // Do not reject an entire Forecast/Advisory or data page by title: such pages
  // can carry stable meteorological definitions (tropical-depression wind
  // thresholds, knots conversion). Data/resource catalogs are rejected at the
  // page-type layer; product-spec QAs are caught by the question/answer cues
  // below.
  const hits = [
    ...collectHits(q, PRODUCT_Q_PATTERNS),
    ...collectHits(a, PRODUCT_A_PATTERNS),
  ];
  return makeResult(hits);
}

/* ========================================================================== *
 * 8. Compound questions (two independent targets only)
 * ========================================================================== */

const COMPOUND_EN_PATTERNS = [
  {
    label: "compound_question",
    re: /\band\s+(?:how|what|why|when|where|which|who)\b/i,
  },
  {
    label: "compound_question",
    // "What is X, what is Y?" / "What is X, why ...?" but not relative "which".
    re: /\b(?:what|how|why|when|where|who)\b[^?]{0,80}[,;]\s*(?:and\s+)?(?:what|how|why|when|where|who)\b/i,
  },
  {
    label: "compound_question",
    re: /[;；]\s*(?:what|how|why|when|where|which|who)\b/i,
  },
];

const COMPOUND_ZH_INTERROGATIVE_RE = /(?:什么|什麼|如何|为什么|為什麼|为何|為何|怎样|怎樣|怎么|怎麼|哪些|哪个|哪個|哪里|哪裡|何时|何時|是否|多少|哪)/;

function zhCompoundHit(question) {
  const q = asText(question);
  // "A 以及 B 如何..." (no question word before 以及) is a parallel-subject
  // question, not a compound one.  Require an earlier interrogative and a
  // later interrogative around 以及.
  const idx = q.search(/以及/);
  if (idx >= 0) {
    const before = q.slice(0, idx);
    const after = q.slice(idx + 2);
    if (COMPOUND_ZH_INTERROGATIVE_RE.test(before) && COMPOUND_ZH_INTERROGATIVE_RE.test(after)) {
      return `compound_question: ${clip(q.slice(Math.max(0, idx - 12), idx + 14), 40)}`;
    }
  }
  const conjIdx = q.search(/(?:并且|並且|同时|同時|另外)/);
  if (conjIdx >= 0) {
    const before = q.slice(0, conjIdx);
    const after = q.slice(conjIdx + 2);
    if (COMPOUND_ZH_INTERROGATIVE_RE.test(before) && COMPOUND_ZH_INTERROGATIVE_RE.test(after)) {
      return `compound_question: ${clip(q.slice(Math.max(0, conjIdx - 12), conjIdx + 14), 40)}`;
    }
  }
  // Comma-separated second interrogative clause: "X是什么，其作用是什么？",
  // "X如何变化，并产生什么效果？".  Require an interrogative before the comma
  // and a pronoun/conjunction/question-word start after it, so single-target
  // sentences like "在什么条件下，X如何变化？" are not rejected.
  const commaRe = /[，,]\s*(?:(?:其|它|它们|它們|他|她|该|該|此|这|這|这种|這種|这一|這一|这些|這些|并|並|又|以及|同时|同時|并且|並且|另外|且)\s*)?(?:[^？?，,]{0,20}?)(是什么|什麼|什么|為何|为何|为什么|為什麼|如何|怎样|怎樣|怎么|怎麼|哪些|哪个|哪個|多少|是否)/g;
  let m;
  while ((m = commaRe.exec(q))) {
    const before = q.slice(0, m.index);
    if (COMPOUND_ZH_INTERROGATIVE_RE.test(before)) {
      const afterSeg = q.slice(m.index, Math.min(q.length, m.index + 40));
      // "在什么情况下，X如何变化" starts the second clause with a noun/pronoun
      // X rather than 其/它/并; require either an explicit connector/pronoun or
      // a direct question word at the second clause start.
      const direct = /^[，,]\s*(?:(?:其|它|它们|它們|他|她|该|該|此|这|這|这种|這種|这一|這一|这些|這些|并|並|又|以及|同时|同時|并且|並且|另外|且)|(?:是什么|什麼|什么|為何|为何|为什么|為什麼|如何|怎样|怎樣|怎么|怎麼|哪些|哪个|哪個|多少|是否))/.test(afterSeg);
      if (direct) return `compound_question: ${clip(q.slice(Math.max(0, m.index - 16), m.index + 20), 44)}`;
    }
  }
  return "";
}

function checkCompoundQuestion(question) {
  const q = asText(question);
  // "Where and when does X occur?" / "How and why does X form?" are fused
  // interrogatives about one target; do not treat them as two questions.
  const enText = q.replace(
    /\b(where|when|how|what|who|why|which)\s+and\s+(?:where|when|how|what|who|why|which)\b/gi,
    (_m, first) => first
  );
  const hits = collectHits(enText, COMPOUND_EN_PATTERNS);
  const zh = zhCompoundHit(q);
  if (zh) hits.push(zh);
  return makeResult(hits);
}

/* ========================================================================== *
 * 9. General-method relevance (ML/math pages)
 * ========================================================================== */

/**
 * When ctx.domain.general_method is true, the article is a general method /
 * ML / math page with only incidental ocean/coastal application.  Such a page
 * must not export generic method theory as ocean-science facts:
 *
 *   - the article's MAIN DEFINITION QA is always allowed;
 *   - every other QA must contain at least one ocean/coastal/earth-application
 *     context word (in the question or answer).
 *
 * "Main definition" is detected in this order:
 *   1. explicit ctx.isMainDefinition / ctx.isDefinition / ctx.mainDefinition
 *      or ctx.mainDefinitionQuestion === question;
 *   2. ctx.qaIndex === 0 / ctx.index === 0 / ctx.isLead / ctx.isFirstQa /
 *      ctx.kind === "lead" / ctx.sourceField === "lead" plus a definitional
 *      question;
 *   3. a definitional question whose subject matches ctx.title / ctx.aliases
 *      (e.g. "What are artificial neural networks (ANNs)?" on the page
 *      "Artificial Neural Networks and coastal applications").
 *
 * If the caller supplies neither title/aliases nor a main-definition hint, a
 * non-excluded "What is X?" question whose answer reads like a definition is
 * treated as the main definition fallback.
 *
 * Context words are restricted to genuine ocean/coastal/earth/application
 * domain terms.  Generic ML vocabulary (prediction, measurement, data,
 * forecast, monitoring, application) is deliberately NOT counted, otherwise
 * generic theory QAs would leak through.
 */
const GENERAL_METHOD_CONTEXT_RE = /\b(?:ocean|oceanic|oceanography|oceanographic|marine|maritime|coastal|coast|coastline|shore|shoreline|nearshore|beach|beaches|surf|wave|waves|wave\s+height|tide|tides|tidal|tsunami|estuary|estuarine|shelf|seawater|sea\s+level|sea-level|sea\s+ice|seafloor|seabed|bathymetry|salinity|thermohaline|upwelling|sediment|sedimentation|erosion|accretion|sandbar|dune|lagoon|reef|reefs|coral|mangrove|marsh|fishery|fisheries|port|harbour|harbor|offshore|breaker|rip\s+current|storm\s+surge|air-sea|atmosphere|atmospheric|weather|climate|meteorological|meteorology|hydrolog\w*|watershed|glacier|polar|arctic|antarctic|satellite|remote\s+sensing|radar|lidar|geospatial|geographic|gis|earth|geophysical|geological|engineering|tide\s+gauge|gauge|buoy|water\s+level|sea\s+surface|suspended\s+sediment|morpholog\w*|morphodynamic|hydrodynamic|coastal\s+zone|coastal\s+management|river|ice\s+sheet|ocean\s+current|ocean\s+circulation|thermohaline\s+circulation|storm\s+surge|sea\s+surface\s+temperature|sst)\b|海洋|海水|海面|海表|海岸|沿海|近岸|滨海|海灘|海滩|潮汐|潮流|海浪|波浪|海啸|海嘯|海冰|海平面|盐度|鹽度|沉积|沉積|侵蚀|侵蝕|淤积|淤積|沙坝|沙壩|沙洲|珊瑚|红树林|紅樹林|渔业|漁業|渔场|漁場|港口|港湾|港灣|离岸|離岸|风暴潮|風暴潮|大气|大氣|气象|氣象|天气|天氣|气候|氣候|水文|流域|冰川|极地|極地|北极|北極|南极|南極|卫星|衛星|遥感|遙感|雷达|雷達|激光雷达|激光雷達|地理信息|地球|地质|地質|工程|水位|浮标|浮標|海流|洋流|环流|環流/i;

const GENERAL_METHOD_DEFINITIONAL_RE = /^\s*(?:what|which)\s+(?:is|are|was|were)\s+(?:an?\s+|the\s+)?(.+?)(?:\?|$)|^\s*what\s+(?:does|do|did)\s+(.+?)\s+(?:mean|refer\s+to|stand\s+for|represent)\b|^\s*(?:什么是|什麼是|何為|何为|何谓|何謂)\s*(.+?)[？?]?$|^\s*(.+?)\s*(?:是什么|是什麼|是指什么|是指什麼|的定义是什么|的定義是什麼|如何定义|如何定義)[？?]?$/i;

/**
 * Structural predicates that make a question something other than a main
 * definition ("limitation", "difference", "why", "how", "inspired by", ...).
 * Technical subject words (gradient, training, error, ...) are intentionally
 * NOT listed here: the title-prefix check in isMainDefinitionQa already
 * rejects questions whose subject is a subtopic rather than the title term.
 */
const GENERAL_METHOD_NON_DEF_PREDICATE_RE = /\b(?:limitation|limitations|drawback|drawbacks|disadvantage|disadvantages|advantage|advantages|difference|differences|importance|significance|effect|effects|impact|impacts|role|problem|problems|challenge|challenges|risk|risks|inspired|used\s+for|used\s+to|composed|made\s+of|derived|related\s+to|based\s+on|depend(?:s|ence)?\s+on|why|how)\b|(?:局限|限制|缺点|缺點|优点|優點|区别|區別|意义|意義|影响|影響|风险|風險|启发|啟發|用于|用於|由.*组成|由.*組成|为什么|為什麼|如何)/i;

function normalizePhrase(value) {
  return asText(value)
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/[’']s\b/g, "")
    .replace(/[^a-z0-9\u3400-\u9fff]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function generalMethodCandidates(ctx) {
  const raw = [ctxText(ctx, "title"), ...(Array.isArray(ctx && ctx.aliases) ? ctx.aliases : ctx && ctx.aliases ? [ctx.aliases] : [])]
    .filter(Boolean)
    .map(String);
  const out = new Set();
  for (const item of raw) {
    const full = normalizePhrase(item);
    if (full) out.add(full);
    // Split title into main concept / application part.
    const parts = String(item)
      .split(/\s+(?:and|&|for|in|of|on|to|with)\s+|[:：/|–—]|以及|与|與|和|及|、/i)
      .map((p) => normalizePhrase(p))
      .filter((p) => p && p.length >= 2);
    for (const p of parts) {
      out.add(p);
      // Singular/plural robustness ("artificial neural network" vs "networks")
      // and a title-derived acronym ("Artificial Neural Networks" -> "ann").
      if (p.endsWith("s") && p.length > 4) out.add(p.slice(0, -1));
      const words = p.split(" ").filter((w) => w.length >= 3);
      if (words.length >= 2) {
        const initials = words.map((w) => w[0]).join("");
        if (initials.length >= 3) out.add(initials);
      }
    }
    // Drop trailing generic descriptors from the whole title as well.
    const cleaned = full
      .replace(/\b(?:applications?|application|engineering|modelling|modeling|methods?|analysis|theory|introduction|overview|principles?|basics?)\b/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (cleaned) out.add(cleaned);
  }
  // Prefer longer candidates, but return all; matching requires the candidate
  // to be a prefix of the question subject (after generic prefixes).
  return [...out].filter((c) => c.length >= 3).sort((a, b) => b.length - a.length);
}

function isDefinitionalQuestion(question) {
  const q = asText(question);
  if (GENERAL_METHOD_NON_DEF_PREDICATE_RE.test(q)) {
    // "What is the main purpose of X?" is a main-definition variant; do not
    // exclude it merely because it says "purpose" (purpose is not in the list).
    if (!/\b(?:main|key|primary|basic|central)\s+(?:purpose|definition|meaning|function|role)\b|(?:主要|基本|核心)?(?:目的|定义|定義|含义|含義|作用)/i.test(q)) {
      return false;
    }
  }
  return GENERAL_METHOD_DEFINITIONAL_RE.test(q);
}

function isMainDefinitionQa(question, answer, ctx) {
  if (!question) return false;
  if (ctx && (ctx.isMainDefinition === true || ctx.isDefinition === true || ctx.mainDefinition === true)) return true;
  if (ctx && typeof ctx.mainDefinitionQuestion === "string" && ctx.mainDefinitionQuestion.trim() === asText(question).trim()) return true;
  const q = asText(question);
  if (!isDefinitionalQuestion(q)) return false;

  const leadHint = !!(ctx && (ctx.qaIndex === 0 || ctx.index === 0 || ctx.isLead === true || ctx.isFirstQa === true || ctx.kind === "lead" || ctx.sourceField === "lead" || ctx.segmentKind === "lead"));
  const candidates = generalMethodCandidates(ctx || {});

  if (leadHint) {
    // First QA on the page: accept a definitional question (already excluded
    // non-definition predicates like limitation/how/why).
    return true;
  }
  if (candidates.length) {
    // For "What is/are X?" take the text after the copula; strip parenthetical
    // abbreviations and generic "main purpose/definition" prefixes, then
    // require the title candidate to be at the start of the subject.
    let subject = "";
    const en = q.match(/^\s*(?:what|which)\s+(?:is|are|was|were)\s+(?:an?\s+|the\s+)?(.+?)(?:\?|$)/i);
    if (en) subject = en[1];
    else {
      const enMean = q.match(/^\s*what\s+(?:does|do|did)\s+(.+?)\s+(?:mean|refer\s+to|stand\s+for|represent)\b/i);
      if (enMean) subject = enMean[1];
      else {
        const zh = q.match(/^\s*(?:什么是|什麼是|何為|何为|何谓|何謂)\s*(.+?)[？?]?$/);
        const zh2 = q.match(/^\s*(.+?)\s*(?:是什么|是什麼|是指什么|是指什麼|的定义是什么|的定義是什麼|如何定义|如何定義)[？?]?$/);
        if (zh) subject = zh[1];
        else if (zh2) subject = zh2[1];
      }
    }
    let core = normalizePhrase(subject);
    core = core.replace(/^(?:an?|the)\s+/, "");
    core = core.replace(/^(?:(?:main|key|primary|basic|central)\s+)?(?:purpose|definition|meaning|concept|function|role)\s+(?:of\s+)?/, "");
    core = core.replace(/^(?:主要|基本|核心)?(?:目的|定义|定義|含义|含義|概念|作用|功能)\s*(?:of|是|为)?\s*/, "");
    if (core) {
      for (const candidate of candidates) {
        if (!core.startsWith(candidate)) continue;
        const next = core.charAt(candidate.length);
        if (next === "" || /[\s\-–—]/.test(next)) return true;
      }
    }
    // With a known title, do NOT fall back to a loose "any definition" match.
    return false;
  }
  // Without a title/alias or a main-definition hint we cannot tell which
  // definitional QA is the article's main definition, so do not guess; the
  // caller should pass ctx.title/aliases or ctx.isMainDefinition/qaIndex.
  return false;
}

function checkGeneralMethodRelevance(question, answer, ctx = {}) {
  const domain = ctx && (ctx.domain || {});
  const isGeneralMethod = domain.general_method === true || (ctx && ctx.general_method === true);
  if (!isGeneralMethod) return makeResult([]);
  const q = asText(question);
  const a = asText(answer);
  if (isMainDefinitionQa(q, a, ctx)) return makeResult([]);
  if (GENERAL_METHOD_CONTEXT_RE.test(q) || GENERAL_METHOD_CONTEXT_RE.test(a)) return makeResult([]);
  return makeResult(["general_method: missing ocean/coastal/application context"]);
}

module.exports = {
  checkDataAccess,
  checkSiteObservation,
  checkFormulaReference,
  checkLiteratureCredit,
  checkFigureDependency,
  checkPolicyAdminTopic,
  checkProductOrResource,
  checkCompoundQuestion,
  checkGeneralMethodRelevance,
  // Internal helpers exported for tests/diagnostics (not part of evaluateItem).
  isDataAccessOverview,
  isTreatyContext,
  isClauseQuestion,
  isMainDefinitionQa,
  GENERAL_METHOD_CONTEXT_RE,
};

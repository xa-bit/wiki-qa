"use strict";

/**
 * Entry-level domain relevance scoring for an oceanography corpus.
 *   3 = ocean / coast / air-sea interaction (primary target)
 *   2 = meteorology / climate / hydrology (secondary, acceptable)
 *   1 = adjacent physical science (borderline)
 *   0 = unrelated
 *
 * Term lists are split into strong and generic tiers:
 *   - strong ocean terms (ocean, coastal, tide, ...) carry full weight;
 *   - generic ocean terms (coast, sea, water, shore, bay, surf) never reach 3 on
 *     their own; 1-2 generic hits are weak, coastal generic words alone cap at 2;
 *   - generic meteorology terms (front, pressure, wind, cloud, satellite, radar,
 *     temperature) count toward the secondary meteorology tier only.
 *
 * General-method ML/math/statistics pages (neural network, machine learning,
 * regression, wavelet, optimization, ...) are flagged with `general_method:true`
 * and capped (2 when there is real ocean/met context, 1 when there is none), so
 * an ocean title or a few incidental ocean words cannot yield 3.
 *
 * Policy/management pages (ICZM, capacity assessment, coastal management,
 * Recommendation 2002/413/EC, ...) are flagged with `policy_management:true` and
 * capped at 2 (or 1 when there is no ocean/met context).
 *
 * Existing return fields (score, level, title_score, body_score, ocean_terms,
 * met_terms, matched) are preserved; new fields: base_score, ocean_strong_terms,
 * ocean_generic_terms, met_strong_terms, met_generic_terms, general_method,
 * method_terms, policy_management, policy_terms.
 *
 * Default processing threshold is >= 2 (configurable via options.minDomainScore).
 */
const OCEAN_STRONG_TERMS = [
  "ocean", "oceanic", "oceanography", "oceanographer",
  "marine", "maritime", "coastal", "coastally", "coastline", "estuary", "estuaries", "estuarine",
  "beach", "shoreline", "shoreface", "dune", "lagoon", "fjord", "strait", "gulf",
  "sea level", "sea ice", "sea state", "ice shelf", "ice shelves", "iceberg", "seabed", "seafloor", "seawater", "water column", "offshore", "nearshore", "littoral", "intertidal", "subtidal", "mudflat", "tidal flat",
  "tide", "tidal", "tsunami", "swell", "bathymetry",
  "salinity", "thermohaline", "upwelling", "gulf stream", "ocean current", "surface current", "longshore current", "tidal current", "coastal current", "equatorial current", "circumpolar current", "cold current", "warm current",
  "coriolis", "ekman", "thermocline", "pycnocline", "halocline", "mixed layer",
  "pelagic", "benthic", "plankton", "coral", "reef", "mangrove", "salt marsh", "seagrass", "mussel", "oyster",
  "marine ecosystem", "fisheries", "fishery", "ocean acidification", "red tide", "algal bloom",
  "sea surface", "wave height", "wind wave", "rogue wave", "ocean wave", "breaking wave", "wave breaking",
];
const OCEAN_GENERIC_TERMS = ["coast", "sea", "water", "shore", "bay", "surf"];
const WEAK_OCEAN_GENERIC = new Set(["water"]);
const MET_STRONG_TERMS = [
  "weather", "meteorology", "meteorological", "atmosphere", "atmospheric", "climate", "climatic",
  "precipitation", "evaporation", "transpiration", "condensation", "runoff", "hydrologic", "hydrological",
  "hydrology", "groundwater", "soil-water", "hydraulic", "lightning", "thunderstorm", "hurricane",
  "cyclone", "typhoon", "tornado", "jet stream", "el nino", "el niño", "la niña", "enso",
  "monsoon", "carbon cycle", "greenhouse", "global warming", "climate change", "air mass", "storm",
  "troposphere", "stratosphere", "radiation balance", "heat index", "drought",
  "rain", "rainfall", "snow", "snowfall", "hail", "fog", "frost",
];
const MET_GENERIC_TERMS = ["front", "pressure", "wind", "cloud", "temperature", "satellite", "radar"];
const GENERAL_METHOD_TERMS = [
  "neural network", "artificial neural network", "convolutional neural network", "recurrent neural network",
  "machine learning", "deep learning", "supervised learning", "unsupervised learning", "reinforcement learning",
  "backpropagation", "gradient descent", "stochastic gradient", "random forest", "support vector", "support vector machine",
  "decision tree", "regression tree", "classifier", "classification", "clustering", "ensemble learning",
  "training", "validation", "training data", "training set", "validation set", "test set", "cross-validation",
  "overfitting", "hyperparameter", "feature selection", "feature engineering", "dimensionality reduction", "pattern recognition",
  "algorithm", "optimization", "optimisation", "objective function", "loss function", "cost function",
  "regression", "linear regression", "logistic regression", "kriging", "variogram", "interpolation", "data interpolation",
  "principal component", "empirical orthogonal function", "singular spectrum", "singular spectrum analysis",
  "wavelet", "wavelet transform", "fourier", "fourier transform", "spectral analysis",
  "bayesian", "monte carlo", "least squares", "maximum likelihood", "statistics", "statistical",
  "finite element", "finite volume", "finite difference", "differential equation", "partial differential equation",
  "numerical analysis", "numerical method", "linear algebra", "eigenvalue", "eigenvector",
  "data analysis", "parameter estimation", "prediction tool", "prediction model",
];
const POLICY_MANAGEMENT_TERMS = [
  "iczm", "integrated coastal zone management", "capacity assessment", "capacity building", "capacity development",
  "recommendation 2002/413/ec", "2002/413/ec", "coastal zone management", "coastal management", "shoreline management",
  "marine spatial planning", "governance", "stakeholder", "stakeholders", "institutional", "legislation",
  "directive", "protocol", "policy", "policies", "recommendation", "convention", "treaty", "regulation",
  "implementation", "implementing", "member state", "member states", "public participation", "participation",
  "consultation", "management plan", "management plans", "planning process", "decision support",
  "authority", "authorities", "commission", "parliament", "council", "legal framework",
];
const CJK_OCEAN_STRONG = ["海洋","海水","海面","海平面","海冰","海嘯","海啸","海峽","海峡","海岸","海濱","海滨","海灘","海滩","海浪","風浪","风浪","海洋學","海洋学","洋流","暖流","寒流","潮汐","潮間帶","潮间带","鹽度","盐度","鹽水","盐水","沙灘","沙滩","沙丘","潟湖","大陸架","大陆架","大陸棚","大陆棚","底棲","底栖","浮游","珊瑚","紅樹林","红树林","漁業","渔业","海洋酸化","風暴潮","风暴潮","埃克曼","自由表面","深海","海底","海流","海霧","海雾","潮池","海表","海溫","海温","海水面","海緣","海缘","海氣","海气","沿岸"];
const CJK_OCEAN_GENERIC = ["海灣","海湾"];
const CJK_MET_STRONG = ["氣象","气象","天氣","天气","氣候","气候","大氣","大气","降水","蒸發","蒸发","凝結","凝结","逕流","径流","水文","雷電","雷电","閃電","闪电","颱風","台风","颶風","飓风","氣旋","气旋","龍捲風","龙卷风","季風","季风","乾旱","干旱","碳循環","碳循环","溫室","温室","全球暖化","全球变暖","雷暴","風暴","风暴","對流","对流","太陽輻射","太阳辐射"];
const CJK_MET_GENERIC = ["雲","云","雨","雪","霧","雾","氣壓","气压","高氣壓","高气压","低氣壓","低气压","氣團","气团","鋒面","锋面"];

const OCEAN_TERMS = [...OCEAN_STRONG_TERMS, ...OCEAN_GENERIC_TERMS];
const METEOROLOGY_TERMS = [...MET_STRONG_TERMS, ...MET_GENERIC_TERMS];

function escapeRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
function countMatches(text, terms) {
  const src = String(text || "");
  const lower = src.toLowerCase();
  const hits = new Map();
  for (const term of terms) {
    const isCjk = /[\u3400-\u9fff]/.test(term);
    let count = 0;
    if (isCjk) {
      let idx = 0;
      while ((idx = src.indexOf(term, idx)) >= 0) { count++; idx += term.length; }
    } else {
      const re = new RegExp("\\b" + escapeRe(term.toLowerCase()) + "(?:s|es)?\\b", "g");
      const m = lower.match(re);
      count = m ? m.length : 0;
    }
    if (count > 0) hits.set(term, count);
  }
  return hits;
}
function sumHits(h) { let s = 0; for (const v of h.values()) s += v; return s; }
function hitSummary(hits, limit = 8) { return [...hits.keys()].slice(0, limit); }

// Proper-noun current names (e.g. "Algerian Current", "Kuroshio countercurrent")
// are ocean-current terms even though bare "current" is ambiguous.
const NAMED_CURRENT_RE = /\b[A-Z][A-Za-zÀ-ÿ'’-]*(?:\s+[A-Za-zÀ-ÿ'’-]+){0,3}\s+(?:[Uu]nder|[Cc]ounter)?[Cc]urrents?\b/;

function analyzeGeneralMethod(title, text) {
  const t = String(title || "");
  const full = t + "\n" + String(text || "");
  const methodHits = countMatches(full, GENERAL_METHOD_TERMS);
  const titleMethodHits = countMatches(t, GENERAL_METHOD_TERMS);
  const oceanStrong = countMatches(full, [...OCEAN_STRONG_TERMS, ...CJK_OCEAN_STRONG]);
  const oceanGeneric = countMatches(full, [...OCEAN_GENERIC_TERMS, ...CJK_OCEAN_GENERIC]);
  const metStrong = countMatches(full, [...MET_STRONG_TERMS, ...CJK_MET_STRONG]);
  const metGeneric = countMatches(full, [...MET_GENERIC_TERMS, ...CJK_MET_GENERIC]);
  const methodTotal = sumHits(methodHits);
  const methodDistinct = methodHits.size;
  const domainStrongTotal = sumHits(oceanStrong) + sumHits(metStrong);
  const domainGenericTotal = sumHits(oceanGeneric) + sumHits(metGeneric);
  const titleMethod = titleMethodHits.size > 0;
  const ratioBase = Math.max(domainStrongTotal, 1);
  const ratio = methodTotal / ratioBase;
  const dominant = methodTotal >= 2 * ratioBase;
  const general = methodTotal >= 6 && methodDistinct >= 2 && dominant;
  return {
    general_method: general,
    method_terms: methodDistinct,
    method_total: methodTotal,
    title_method: titleMethod,
    domain_strong_total: domainStrongTotal,
    domain_generic_total: domainGenericTotal,
    ratio,
  };
}
const POLICY_TITLE_RE = /\b(?:ICZM|GIZC)\b|gestion\s+intégrée\s+des\s+zones\s+côtières|integrated\s+coastal\s+zone\s+management|\bcapacity\s+(?:assessment|building|development)\b|\bcoastal\s+(?:zone\s+)?management\b|\bshoreline\s+management\b|\bmarine\s+spatial\s+planning\b|\bcoastal\s+(?:zone\s+)?(?:policy|policies|strategy|strategies|plan|plans|programme|program|governance)\b|\bmaritime\s+policy\b|\bEU\s+legislation\b|\bcoastal\s+zone\s+policy\b/i;
function analyzePolicyManagement(full, title) {
  const titleText = String(title || "");
  const policyHits = countMatches(full, POLICY_MANAGEMENT_TERMS);
  const oceanStrong = countMatches(full, [...OCEAN_STRONG_TERMS, ...CJK_OCEAN_STRONG]);
  const metStrong = countMatches(full, [...MET_STRONG_TERMS, ...CJK_MET_STRONG]);
  const oceanGeneric = countMatches(full, [...OCEAN_GENERIC_TERMS, ...CJK_OCEAN_GENERIC]);
  const metGeneric = countMatches(full, [...MET_GENERIC_TERMS, ...CJK_MET_GENERIC]);
  const policyTotal = sumHits(policyHits);
  const policyDistinct = policyHits.size;
  const domainStrongTotal = sumHits(oceanStrong) + sumHits(metStrong);
  const oceanStrongTotal = sumHits(oceanStrong);
  const oceanGenericTotal = sumHits(oceanGeneric);
  const domainGenericTotal = sumHits(oceanGeneric) + sumHits(metGeneric);
  const policyTitle = POLICY_TITLE_RE.test(titleText) || /2002\/413\/EC|recommendation\s*(?:\(?2002\)?\s*\/?\s*413)/i.test(full);
  const treatyTitle = /\b(?:convention|treaty|protocol|directive|agreement|law of the sea|charter|accord|act)\b/i.test(titleText);
  const managementKeyword = /\b(?:ICZM|GIZC)\b|gestion\s+intégrée\s+des\s+zones\s+côtières|integrated\s+coastal\s+zone\s+management|capacity\s+assessment|coastal\s+(?:zone\s+)?management|shoreline\s+management|marine\s+spatial\s+planning|public\s+participation|capacity\s+building|2002\/413\/EC/i.test(full);
  const bodyDominant = !treatyTitle && managementKeyword && policyTotal >= 8 && policyDistinct >= 3 && domainStrongTotal <= 12 && policyTotal >= 2 * Math.max(domainStrongTotal, 1);
  const dominant = policyTitle || bodyDominant;
  return {
    policy_management: dominant,
    policy_title: policyTitle,
    policy_terms: policyDistinct,
    policy_total: policyTotal,
    domain_strong_total: domainStrongTotal,
    ocean_strong_total: oceanStrongTotal,
    ocean_generic_total: oceanGenericTotal,
    domain_generic_total: domainGenericTotal,
  };
}

function scoreDomain(title, text) {
  const t = String(title || "");
  const body = String(text || "");
  const full = t + "\n" + body;

  const tOStrong = countMatches(t, [...OCEAN_STRONG_TERMS, ...CJK_OCEAN_STRONG]);
  const tOGen = countMatches(t, [...OCEAN_GENERIC_TERMS, ...CJK_OCEAN_GENERIC]);
  const tMStrong = countMatches(t, [...MET_STRONG_TERMS, ...CJK_MET_STRONG]);
  const tMGen = countMatches(t, [...MET_GENERIC_TERMS, ...CJK_MET_GENERIC]);

  const titleNamedCurrent = NAMED_CURRENT_RE.test(t);
  const titleOceanStrong = tOStrong.size > 0 || titleNamedCurrent;
  let titleScore = 0;
  let titleMatched = [];
  if (titleOceanStrong) {
    titleScore = 3;
    titleMatched = tOStrong.size ? hitSummary(tOStrong, 3) : [t.match(NAMED_CURRENT_RE)[0].trim()];
  } else if (tOGen.size) { titleScore = 2; titleMatched = hitSummary(tOGen, 3); }
  else if (tMStrong.size) { titleScore = 2; titleMatched = hitSummary(tMStrong, 3); }
  else if (tMGen.size) { titleScore = 2; titleMatched = hitSummary(tMGen, 3); }

  const oStrong = countMatches(body, [...OCEAN_STRONG_TERMS, ...CJK_OCEAN_STRONG]);
  const oGen = countMatches(body, [...OCEAN_GENERIC_TERMS, ...CJK_OCEAN_GENERIC]);
  const mStrong = countMatches(body, [...MET_STRONG_TERMS, ...CJK_MET_STRONG]);
  const mGen = countMatches(body, [...MET_GENERIC_TERMS, ...CJK_MET_GENERIC]);
  const oStrongTotal = sumHits(oStrong);
  const oGenTotal = sumHits(oGen);
  const mStrongTotal = sumHits(mStrong);
  const mGenTotal = sumHits(mGen);
  let coastalGenTotal = 0;
  let weakGenTotal = 0;
  for (const [term, count] of oGen.entries()) {
    if (WEAK_OCEAN_GENERIC.has(term)) weakGenTotal += count;
    else coastalGenTotal += count;
  }
  const oceanTotalDistinct = new Set([...oStrong.keys(), ...oGen.keys()]).size;
  const metTotalDistinct = new Set([...mStrong.keys(), ...mGen.keys()]).size;

  // Ocean body score: generic terms alone never reach 3; 1-2 generic hits are weak.
  let oceanBodyScore = 0;
  if (
    oStrong.size >= 3 ||
    (oStrong.size >= 2 && oStrongTotal + 0.5 * Math.min(oGenTotal, 8) >= 4) ||
    (oStrongTotal >= 1 && titleOceanStrong) ||
    (oStrong.size >= 2 && tOGen.size > 0)
  ) {
    oceanBodyScore = 3;
  } else if (oStrongTotal >= 1) {
    oceanBodyScore = 2;
  } else if (coastalGenTotal >= 1 || weakGenTotal >= 3) {
    oceanBodyScore = 2;
  } else if (weakGenTotal >= 1) {
    oceanBodyScore = 1;
  }

  // Meteorology body score (generic met terms count here; they can only reach
  // the secondary meteorology/climate tier, never ocean_coast=3).
  let metBodyScore = 0;
  if (
    metTotalDistinct >= 2 ||
    mStrongTotal + mGenTotal >= 3 ||
    ((tMStrong.size > 0 || tMGen.size > 0) && metTotalDistinct >= 1)
  ) {
    metBodyScore = 2;
  } else if (metTotalDistinct >= 1) {
    metBodyScore = 1;
  }

  // A strong ocean title cannot by itself score 3 when the body has no ocean
  // evidence at all (e.g. an ocean-titled ML/math/policy tutorial).
  if (titleOceanStrong && oStrongTotal === 0 && oGenTotal === 0) titleScore = Math.min(titleScore, 2);

  const oceanEvidence = oStrongTotal + 0.35 * Math.min(oGenTotal, 8);
  const metEvidence = mStrongTotal + 0.35 * Math.min(mGenTotal, 8);

  let baseScore = Math.max(titleScore, oceanBodyScore, metBodyScore);
  // Adjacent physical-science heuristic when no domain terms matched.
  if (baseScore === 0) {
    if (/\b(?:fluid dynamics|turbulence|nonlinear physics|numerical analysis|differential equation|linear algebra|vorticity|pendulum)\b/i.test(full) || /(?:流體力學|流体力学|數值分析|数值分析|湍流|非線性|非线性)/.test(full)) {
      baseScore = 1;
    }
  }

  // If ocean evidence produced 3 but the page is overwhelmingly meteorological
  // (and the title itself is not an ocean title), treat it as meteorology=2.
  if (baseScore === 3 && oceanBodyScore === 3 && !titleOceanStrong && metEvidence >= 2.5 * Math.max(oceanEvidence, 1)) {
    baseScore = 2;
  }

  // General-method (ML / math / statistics) pages cannot score 3 merely from
  // an ocean title or a few incidental ocean words.
  const gm = analyzeGeneralMethod(t, body);
  let generalMethod = gm.general_method;
  let cap = null;
  if (generalMethod) {
    const hasDomainContext =
      oStrong.size > 0 || mStrong.size > 0 || tOStrong.size > 0 || tMStrong.size > 0 ||
      oGenTotal + mGenTotal >= 3;
    cap = hasDomainContext ? 2 : 1;
  }

  // Policy / management dominance cap (ICZM, legislation, governance ...):
  // pages whose policy vocabulary far outweighs ocean/met science terms are
  // capped at 2 (or 1 when there is essentially no ocean context).
  const pm = analyzePolicyManagement(full, t);
  let policyManagement = pm.policy_management;
  if (policyManagement) {
    const noDomainContext = oStrong.size === 0 && oStrongTotal <= 2 && oGenTotal <= 2 && tOStrong.size === 0 && mStrongTotal === 0 && tMStrong.size === 0;
    const pcap = noDomainContext ? 1 : 2;
    cap = cap === null ? pcap : Math.min(cap, pcap);
  }

  let score = baseScore;
  if (cap !== null) score = Math.min(score, cap);
  const level = score >= 3 ? "ocean_coast" : score === 2 ? "meteorology_climate" : score === 1 ? "adjacent" : "unrelated";
  const methodMatched = gm.general_method ? hitSummary(countMatches(full, GENERAL_METHOD_TERMS), 4) : [];
  const policyMatched = policyManagement ? hitSummary(countMatches(full, POLICY_MANAGEMENT_TERMS), 4) : [];
  const matched = [...new Set([
    ...titleMatched,
    ...hitSummary(oStrong, 6),
    ...hitSummary(oGen, 4),
    ...hitSummary(mStrong, 4),
    ...hitSummary(mGen, 3),
    ...methodMatched,
    ...policyMatched,
  ])].slice(0, 12);

  return {
    score,
    level,
    base_score: baseScore,
    title_score: titleScore,
    body_score: Math.max(oceanBodyScore, metBodyScore),
    ocean_terms: oceanTotalDistinct,
    met_terms: metTotalDistinct,
    ocean_strong_terms: oStrong.size,
    ocean_generic_terms: oGen.size,
    met_strong_terms: mStrong.size,
    met_generic_terms: mGen.size,
    general_method: generalMethod,
    method_terms: gm.method_terms,
    policy_management: policyManagement,
    policy_terms: pm.policy_terms,
    matched,
  };
}
module.exports = { scoreDomain, detectGeneralMethod: (t, x) => analyzeGeneralMethod(t, x).general_method, analyzeGeneralMethod, OCEAN_TERMS, METEOROLOGY_TERMS, OCEAN_STRONG_TERMS, OCEAN_GENERIC_TERMS, MET_STRONG_TERMS, MET_GENERIC_TERMS, GENERAL_METHOD_TERMS, POLICY_MANAGEMENT_TERMS };

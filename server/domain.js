"use strict";

/**
 * Entry-level domain relevance scoring for an oceanography corpus.
 *   3 = ocean / coast / air-sea interaction (primary target)
 *   2 = meteorology / climate / hydrology (secondary, acceptable)
 *   1 = adjacent physical science (borderline)
 *   0 = unrelated
 * Default processing threshold is >= 2 (configurable via options.minDomainScore).
 */

const OCEAN_TERMS = [
  "ocean", "oceanic", "oceanography", "oceanographer",
  "marine", "maritime", "coastal", "coastline", "coast",
  "estuary", "estuarine", "beach", "shoreline", "shore", "dune", "lagoon", "bay", "gulf", "strait", "fjord",
  "sea", "seawater", "sea level", "sea ice", "seabed", "seafloor", "shoreface", "offshore",
  "tide", "tidal", "tsunami", "swell", "surf", "bathymetry",
  "salinity", "thermohaline", "upwelling", "gulf stream", "ocean current", "surface current",
  "coriolis", "ekman", "thermocline", "pycnocline", "halocline", "mixed layer",
  "pelagic", "benthic", "plankton", "coral", "mangrove", "salt marsh", "mussel", "oyster",
  "marine ecosystem", "fisheries", "fishery", "ocean acidification", "red tide", "algal bloom",
  "sea surface", "wave height", "wind wave", "rogue wave", "ocean wave", "breaking wave", "wave breaking",
];

const METEOROLOGY_TERMS = [
  "weather", "meteorology", "meteorological", "atmosphere", "atmospheric", "climate", "climatic",
  "precipitation", "evaporation", "transpiration", "condensation", "runoff", "hydrologic", "hydrological",
  "hydrology", "groundwater", "soil-water", "hydraulic", "lightning", "thunderstorm", "hurricane",
  "cyclone", "typhoon", "tornado", "wind", "jet stream", "el nino", "el niño", "la niña", "enso",
  "monsoon", "pressure", "temperature", "cloud", "rain", "snow", "hail", "fog", "frost", "drought",
  "carbon cycle", "greenhouse", "global warming", "climate change", "air mass", "front", "storm",
  "troposphere", "stratosphere", "radiation balance", "heat index", "radar", "satellite",
];

const CJK_OCEAN = [
  "海洋", "海水", "海面", "海平面", "海冰", "海嘯", "海啸", "海峽", "海峡", "海岸", "海濱", "海滨",
  "海灘", "海滩", "海氣", "海气", "海浪", "風浪", "风浪", "海洋學", "海洋学", "洋流", "暖流", "寒流",
  "潮汐", "潮間帶", "潮间带", "鹽度", "盐度", "鹽水", "盐水", "沙灘", "沙滩", "沙丘", "潟湖", "海灣", "海湾",
  "大陸架", "大陆架", "大陸棚", "大陆棚", "底棲", "底栖", "浮游", "珊瑚", "紅樹林", "红树林", "漁業", "渔业",
  "海洋酸化", "風暴潮", "风暴潮", "埃克曼", "自由表面", "深海", "海底", "海流", "海霧", "海雾", "潮池",
  "海水", "海表", "海溫", "海温", "海水面", "海緣", "海缘",
];

const CJK_MET = [
  "氣象", "气象", "天氣", "天气", "氣候", "气候", "大氣", "大气", "降水", "蒸發", "蒸发", "凝結", "凝结",
  "逕流", "径流", "水文", "雷電", "雷电", "閃電", "闪电", "颱風", "台风", "颶風", "飓风", "氣旋", "气旋",
  "龍捲風", "龙卷风", "季風", "季风", "雲", "云", "雨", "雪", "霧", "雾", "乾旱", "干旱",
  "碳循環", "碳循环", "溫室", "温室", "全球暖化", "全球变暖", "氣壓", "气压", "高氣壓", "高气压", "低氣壓", "低气压",
  "氣團", "气团", "鋒面", "锋面", "雷暴", "風暴", "风暴", "對流", "对流", "太陽輻射", "太阳辐射",
];

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function countMatches(text, terms) {
  const src = String(text || "");
  const lower = src.toLowerCase();
  const hits = new Map();
  for (const term of terms) {
    const isCjk = /[\u3400-\u9fff]/.test(term);
    let count = 0;
    if (isCjk) {
      let idx = 0;
      while ((idx = src.indexOf(term, idx)) >= 0) {
        count++;
        idx += term.length;
      }
    } else {
      const re = new RegExp("\\b" + escapeRe(term.toLowerCase()) + "\\b", "g");
      const m = lower.match(re);
      count = m ? m.length : 0;
    }
    if (count > 0) hits.set(term, count);
  }
  return hits;
}

function hitSummary(hits, limit = 8) {
  return [...hits.keys()].slice(0, limit);
}

function scoreDomain(title, text) {
  const t = String(title || "");
  const body = String(text || "");

  const titleOcean = countMatches(t, [...OCEAN_TERMS, ...CJK_OCEAN]);
  const titleMet = countMatches(t, [...METEOROLOGY_TERMS, ...CJK_MET]);
  let titleScore = 0;
  let titleMatched = [];
  if (titleOcean.size) {
    titleScore = 3;
    titleMatched = hitSummary(titleOcean, 3);
  } else if (titleMet.size) {
    titleScore = 2;
    titleMatched = hitSummary(titleMet, 3);
  }

  const oceanHits = countMatches(body, [...OCEAN_TERMS, ...CJK_OCEAN]);
  const metHits = countMatches(body, [...METEOROLOGY_TERMS, ...CJK_MET]);
  const oceanTotal = [...oceanHits.values()].reduce((a, b) => a + b, 0);
  const metTotal = [...metHits.values()].reduce((a, b) => a + b, 0);

  let bodyScore = 0;
  if (oceanHits.size >= 3 || (oceanHits.size >= 2 && oceanTotal >= 4)) bodyScore = 3;
  else if (oceanHits.size >= 1) bodyScore = 2;
  else if (metHits.size >= 2 || metTotal >= 3) bodyScore = 2;
  else if (metHits.size >= 1) bodyScore = 1;

  // Adjacent physical-science heuristic when no domain terms matched.
  let baseScore = Math.max(titleScore, bodyScore);
  if (baseScore === 0) {
    if (/\b(?:fluid dynamics|turbulence|nonlinear physics|numerical analysis|differential equation|linear algebra|vorticity|pendulum)\b/i.test(t + " " + body) || /(?:流體力學|流体力学|數值分析|数值分析|湍流|非線性|非线性)/.test(t + " " + body)) {
      baseScore = 1;
    }
  }
  const level = baseScore >= 3 ? "ocean_coast" : baseScore === 2 ? "meteorology_climate" : baseScore === 1 ? "adjacent" : "unrelated";
  return {
    score: baseScore,
    level,
    title_score: titleScore,
    body_score: bodyScore,
    ocean_terms: oceanHits.size,
    met_terms: metHits.size,
    matched: [...new Set([...titleMatched, ...hitSummary(oceanHits, 6), ...hitSummary(metHits, 4)])].slice(0, 12),
  };
}

module.exports = { scoreDomain, OCEAN_TERMS, METEOROLOGY_TERMS };

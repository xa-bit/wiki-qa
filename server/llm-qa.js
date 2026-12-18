"use strict";

/**
 * LLM QA generation layer.
 *
 * Per prepared paragraph segment:
 *   title + aliases + section path + neighbor context + target paragraph
 *   -> LLM JSON {answerable, items:[{question, answer, evidence_quotes, knowledge_type, time_sensitivity, subject}], reason}
 *   -> deterministic gates per item:
 *        - time_sensitivity must be "stable"; knowledge_type validated
 *        - evidence_quotes verbatim substrings (>=1 from target)
 *        - question format / no source navigation / no residue / no leakage
 *        - answer citation stripping, source-reference check, no residue, complete sentence,
 *          explicit subject (no It/This/它 start), non-tautology
 *        - stability guard: no relative time, year-specific events, organization actor, news, education
 *        - optional judge (default on in state; different model): faithful, self_contained,
 *          answerable, timeless, non_trivial
 *   -> up to maxItemsPerParagraph atomic QAs per paragraph (main proposition first)
 *   -> finalize/dedup/IDs via wiki.finalizeArticle.
 * --no-llm baseline stays deterministic (server/wiki.js extractWikiQAs).
 */

const wiki = require("./wiki");
const questions = require("./questions");
const llmClient = require("./llm");
const prompts = require("./prompts");
const {
  formatQuestion,
  formatAnswer,
  leakage,
  sanitizeAnswer,
  checkResidue,
  sentenceComplete,
  explicitSubject,
  checkStability,
  checkOrganizationActor,
  checkHistoricalEvent,
  checkCourseMeta,
  checkQuestionStyle,
  normalizeMathDelimiters,
} = require("./format");

let qaFilters = {};
try {
  qaFilters = require("./qa-filters");
} catch {
  qaFilters = {};
}
let acronyms = {};
try {
  acronyms = require("./acronyms");
} catch {
  acronyms = {};
}

function callQaFilter(name, ...args) {
  const fn = qaFilters && qaFilters[name];
  if (typeof fn !== "function") return { ok: true, hits: [] };
  try {
    const r = fn(...args);
    return r && typeof r === "object" ? r : { ok: true, hits: [] };
  } catch {
    return { ok: true, hits: [] };
  }
}

function filterFailure(result, label, retryable, snippet) {
  if (!result || result.ok !== false) return null;
  const hits = Array.isArray(result.hits) ? result.hits.filter(Boolean) : [];
  return {
    ok: false,
    reason: "llm_" + label + (hits.length ? ": " + hits.join("；") : ""),
    retryable,
    snippet: snippet || "",
  };
}

const KNOWLEDGE_TYPES = new Set(["definition", "mechanism", "relation", "quantitative", "regulation", "classification", "history", "other"]);
const TIME_SENSITIVITY = new Set(["stable", "time_bound", "volatile"]);

function clip(s, n = 180) {
  const t = String(s == null ? "" : s).replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n) + "…" : t;
}

function normSpace(s) {
  return String(s || "").replace(/\s+/g, " ").trim();
}

const KNOWLEDGE_CUE_RES = [
  /\b(?:called|known\s+as|referred\s+to\s+as|defined\s+as|termed|is\s+a\s+type\s+of|are\s+a\s+type\s+of|consists?\s+of|comprises?)\b/i,
  /\b(?:because|since|due\s+to|results?\s+from|causes?|leads?\s+to|produces?|driven\s+by|as\s+a\s+result|therefore|means\s+that)\b/i,
  /\b(?:\d[\d,.]*\s*[-–]?\s*(?:times|%|percent|km|kilometers?|kilometres?|miles?|meters?|metres?|feet|ft|days?|hours?|minutes?|years?|ka|ma|degrees?)\b|twice|half|double|triple|over\s+twice|more\s+than\s+\d|less\s+than\s+\d)\b/i,
  /\b(?:is|are)\s+(?:a|an|the)\b/i,
];

/** Estimate how many sentences in a paragraph carry distinct knowledge cues. */
function knowledgeCueSentenceCount(text) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (!t) return 0;
  const sentences = t.match(/[^.!?。！？]+[.!?。！？]+|[^.!?。！？]+$/g) || [t];
  let n = 0;
  for (const sentence of sentences) {
    const s = sentence.trim();
    if (s.length < 20) continue;
    if (KNOWLEDGE_CUE_RES.some((re) => re.test(s))) n++;
  }
  return n;
}

function shouldRunCoverage(text, acceptedCount, maxItems) {
  if (acceptedCount <= 0 || acceptedCount >= maxItems) return false;
  return knowledgeCueSentenceCount(text) > acceptedCount;
}

function buildContext(seg) {
  const parts = [];
  if (seg.contextBefore) parts.push("Previous paragraph(s):\n" + seg.contextBefore);
  if (seg.contextAfter) parts.push("Following paragraph(s):\n" + seg.contextAfter);
  return parts.join("\n\n") || "(none)";
}

function buildPrompt(prep, seg) {
  const tpl = prompts.getGenerateTemplate();
  const section = seg.section || (seg.heading ? seg.heading : "");
  const aliases = Array.isArray(prep.aliases) && prep.aliases.length ? prep.aliases.join("; ") : "(none)";
  return prompts.fillTemplate(tpl, {
    title: prep.title,
    aliases,
    section: section || "(none)",
    language: prep.language || "en",
    target: seg.text,
    context: buildContext(seg),
  });
}

function validateEvidence(seg, obj) {
  const rawQuotes = Array.isArray(obj.evidence_quotes)
    ? obj.evidence_quotes.filter((q) => typeof q === "string").map((q) => q.trim()).filter(Boolean)
    : [];
  if (!rawQuotes.length) return { ok: false, reason: "evidence_quotes_missing", quotes: [] };
  if (rawQuotes.length > 5) return { ok: false, reason: "too_many_evidence_quotes", quotes: [] };
  const targetNorm = normSpace(seg.text);
  const contextNorm = normSpace([seg.contextBefore, seg.contextAfter].filter(Boolean).join("\n\n"));
  let targetMatched = 0;
  for (const q of rawQuotes) {
    const qn = normSpace(q);
    if (qn.length < 6) return { ok: false, reason: "evidence_quote_too_short", quotes: [] };
    if (qn.length > 500) return { ok: false, reason: "evidence_quote_too_long", quotes: [] };
    const inTarget = targetNorm.includes(qn);
    const inContext = contextNorm.includes(qn);
    if (!inTarget && !inContext) return { ok: false, reason: "evidence_quote_not_in_source", quotes: [] };
    if (inTarget) targetMatched++;
  }
  if (!targetMatched) return { ok: false, reason: "evidence_quote_not_from_target_paragraph", quotes: [] };
  return { ok: true, reason: "", quotes: rawQuotes };
}

async function verifyWithJudge(judgeCfg, prep, seg, question, answer) {
  if (!judgeCfg || !judgeCfg.endpoint) return { ok: true, skipped: true };
  const tpl = prompts.getJudgeTemplate();
  const prompt = prompts.fillTemplate(tpl, {
    title: prep.title || "",
    section: seg.section || "",
    target: seg.text,
    context: buildContext(seg),
    question,
    answer,
  });
  try {
    const raw = await llmClient.chatCompletion(judgeCfg, prompt, { timeoutMs: 120000, retries: 4 });
    const obj = prompts.extractJson(raw);
    if (!obj) return { ok: false, reason: "judge_invalid_json" };
    const fields = {
      faithful: obj.faithful,
      self_contained: obj.self_contained,
      answerable: obj.answerable,
      timeless: obj.timeless,
      non_trivial: obj.non_trivial,
      scientific_knowledge: obj.scientific_knowledge,
      natural_language: obj.natural_language,
      question_quality: obj.question_quality,
      answer_quality: obj.answer_quality,
      reject_reason: obj.reject_reason || "",
    };
    const booleanChecks = [
      ["faithful", "judge_unfaithful"],
      ["self_contained", "judge_not_self_contained"],
      ["answerable", "judge_not_answerable"],
      ["timeless", "judge_not_timeless"],
      ["non_trivial", "judge_trivial"],
      ["scientific_knowledge", "judge_not_scientific"],
      ["natural_language", "judge_unnatural"],
    ];
    for (const [field, rejection] of booleanChecks) {
      if (typeof obj[field] !== "boolean") {
        return { ok: false, reason: "judge_missing_field: " + field, fields };
      }
      if (obj[field] !== true) {
        return { ok: false, reason: rejection + ": " + clip(obj.reject_reason || "", 120), fields };
      }
    }
    const qq = Number(obj.question_quality);
    const aq = Number(obj.answer_quality);
    if (!Number.isFinite(qq) || !Number.isFinite(aq)) {
      return { ok: false, reason: "judge_missing_quality", fields };
    }
    if (qq < 4) return { ok: false, reason: "judge_question_quality: " + clip(obj.reject_reason || String(qq), 120), fields };
    if (aq < 4) return { ok: false, reason: "judge_answer_quality: " + clip(obj.reject_reason || String(aq), 120), fields };
    return { ok: true, reason: "", fields };
  } catch (e) {
    return { ok: false, reason: "judge_error: " + clip(e.message || e, 120) };
  }
}

function isTautological(question, answer) {
  const norm = (s) =>
    String(s || "")
      .toLowerCase()
      .replace(/[?.!？。！，,;:：'"“”‘’()（）\s]+/g, "");
  const q = norm(question);
  const a = norm(answer);
  if (!q || !a) return true;
  if (q === a) return true;
  // Answer that only repeats the question words plus a generic copula is trivial.
  const qTokens = new Set(
    String(question || "")
      .toLowerCase()
      .match(/[a-z0-9à-ÿ]+|[\u3400-\u9fff]/g) || []
  );
  const aTokens = String(answer || "")
    .toLowerCase()
    .match(/[a-z0-9à-ÿ]+|[\u3400-\u9fff]/g) || [];
  if (qTokens.size && aTokens.length) {
    const overlap = aTokens.filter((t) => qTokens.has(t)).length / aTokens.length;
    if (overlap >= 0.9 && aTokens.length <= qTokens.size + 2) return true;
  }
  return false;
}

/** Normalize model output to an items array (supports legacy single-QA shape). */
function extractItems(obj) {
  if (!obj || typeof obj !== "object") return [];
  if (Array.isArray(obj.items)) return obj.items.filter((x) => x && typeof x === "object");
  if (obj.question || obj.answer) {
    return [
      {
        question: obj.question,
        answer: obj.answer,
        evidence_quotes: obj.evidence_quotes,
        knowledge_type: obj.knowledge_type || "other",
        time_sensitivity: obj.time_sensitivity || "",
        subject: obj.subject || "",
      },
    ];
  }
  return [];
}

/** Deterministic validation of one LLM item. */
function evaluateItem(prep, seg, obj) {
  if (!obj || typeof obj !== "object") return { ok: false, reason: "llm_invalid_json", retryable: true };
  if (wiki.isCourseDescriptionParagraph(seg.text)) {
    return { ok: false, reason: "source_course_description", retryable: false, snippet: seg.text };
  }
  let knowledgeType = String(obj.knowledge_type || "other").toLowerCase();
  if (!KNOWLEDGE_TYPES.has(knowledgeType)) knowledgeType = "other";
  const rawTimeSensitivity = String(obj.time_sensitivity || "").toLowerCase();
  if (!rawTimeSensitivity) return { ok: false, reason: "llm_missing_time_sensitivity", retryable: true, snippet: seg.text };
  const timeSensitivity = rawTimeSensitivity;
  if (!TIME_SENSITIVITY.has(timeSensitivity)) return { ok: false, reason: "llm_invalid_time_sensitivity", retryable: true, snippet: seg.text };
  if (timeSensitivity !== "stable") {
    return { ok: false, reason: "llm_time_sensitivity: " + timeSensitivity, retryable: false, snippet: normSpace(obj.question || seg.text) };
  }
  const question = normSpace(obj.question || "");
  let answer = normSpace(obj.answer || "").replace(/\s+/g, " ").trim();
  if (!question || !answer) return { ok: false, reason: "llm_empty_question_or_answer", retryable: true, snippet: seg.text };
  if (question.length < 6 || question.length > 400) return { ok: false, reason: "llm_question_length", retryable: true, snippet: question };
  if (answer.length < 15 || answer.length > 3000) return { ok: false, reason: "llm_answer_length", retryable: true, snippet: answer };
  if (!/[?？]\s*$/.test(question)) return { ok: false, reason: "llm_question_missing_question_mark", retryable: true, snippet: question };
  const style = checkQuestionStyle(question);
  if (!style.ok) return { ok: false, reason: "llm_question_style: " + style.hits.join("；"), retryable: true, snippet: question };
  // Historical/case-specific QAs are preserved in rejected records but are not
  // part of the default stable-science export.
  if (knowledgeType === "history") {
    return { ok: false, reason: "llm_case_history", retryable: false, snippet: question };
  }
  const ev = validateEvidence(seg, obj);
  if (!ev.ok) return { ok: false, reason: "llm_evidence: " + ev.reason, retryable: true, snippet: seg.text };
  answer = sanitizeAnswer(normalizeMathDelimiters(answer));
  if (!answer) return { ok: false, reason: "llm_answer_empty_after_clean", retryable: true, snippet: seg.text };
  const qf = formatQuestion(question);
  if (!qf.ok) return { ok: false, reason: "llm_question_format: " + qf.hits.join("；"), retryable: true, snippet: question };
  const qRes = checkResidue(question);
  if (!qRes.ok) return { ok: false, reason: "llm_question_residue: " + qRes.hits.join("；"), retryable: true, snippet: question };
  const af = formatAnswer(answer);
  if (!af.ok) return { ok: false, reason: "llm_answer_format: " + af.hits.join("；"), retryable: true, snippet: answer };
  const aRes = checkResidue(answer);
  if (!aRes.ok) return { ok: false, reason: "llm_answer_residue: " + aRes.hits.join("；"), retryable: true, snippet: answer };
  const sent = sentenceComplete(answer);
  if (!sent.ok) return { ok: false, reason: "llm_answer_sentence: " + sent.reason, retryable: true, snippet: answer };
  const subj = explicitSubject(answer);
  if (!subj.ok) return { ok: false, reason: "llm_answer_" + subj.reason, retryable: true, snippet: answer };
  const ctx = {
    title: prep.title,
    subject: prep.subject,
    aliases: prep.aliases || [],
    domain: prep.domain || null,
    pageTypes: prep.pageTypes || null,
    language: prep.language,
    questionLanguage: prep.questionLanguage,
    answer,
    isTreaty:
      typeof qaFilters.isTreatyContext === "function"
        ? qaFilters.isTreatyContext({ title: prep.title, aliases: prep.aliases || [] })
        : false,
    isClause:
      typeof qaFilters.isClauseQuestion === "function" ? qaFilters.isClauseQuestion(question) : false,
    isMainDefinition: wiki.isMainDefinitionQuestion(
      question,
      [prep.title, prep.subject, ...(prep.aliases || [])].filter(Boolean)
    ),
  };
  const stab = checkStability(question + "\n" + answer);
  if (!stab.ok) return { ok: false, reason: "llm_stability: " + stab.hits.join("；"), retryable: false, snippet: question };
  const org = checkOrganizationActor(question, ctx);
  if (!org.ok) return { ok: false, reason: "llm_stability: " + org.hits.join("；"), retryable: false, snippet: question };
  const hist = checkHistoricalEvent(question);
  if (!hist.ok) return { ok: false, reason: "llm_stability: " + hist.hits.join("；"), retryable: false, snippet: question };
  const courseMeta = checkCourseMeta(question + "\n" + answer);
  if (!courseMeta.ok) return { ok: false, reason: "llm_course_meta: " + courseMeta.hits.join("；"), retryable: true, snippet: question };
  for (const [name, label, retryable] of [
    ["checkDataAccess", "data_access", false],
    ["checkSiteObservation", "site_observation", false],
    ["checkFormulaReference", "formula_reference", true],
    ["checkLiteratureCredit", "literature_credit", true],
    ["checkFigureDependency", "figure_dependency", true],
    ["checkPolicyAdminTopic", "policy_admin", false],
    ["checkProductOrResource", "product_or_resource", false],
    ["checkCompoundQuestion", "compound_question", true],
    ["checkGeneralMethodRelevance", "off_domain", false],
  ]) {
    const fail = filterFailure(callQaFilter(name, question, answer, ctx), label, retryable, question);
    if (fail) return fail;
  }
  // Enforce the article's dominant Chinese script, not a single mixed-script
  // source segment: a Hant article must not produce Hans QAs because one
  // paragraph happens to be in the other script.
  const scriptSource = prep.chineseScript || wiki.detectChineseScript(seg.text);
  const scriptCheck = wiki.checkChineseScript(question + "\n" + answer, scriptSource);
  if (!scriptCheck.ok) {
    return { ok: false, reason: "llm_chinese_script: " + scriptCheck.hits.join("；"), retryable: true, snippet: question };
  }
  if (isTautological(question, answer)) return { ok: false, reason: "llm_tautology", retryable: true, snippet: answer };
  const allowed = wiki.allowedPhrasesFor(prep, seg);
  const lk = leakage(question, answer, allowed);
  if (!lk.ok) {
    return {
      ok: false,
      reason: "llm_leakage: longest=" + lk.longest + (lk.phrase ? `; phrase="${clip(lk.phrase, 80)}"` : ""),
      retryable: true,
      snippet: question,
    };
  }
  let finalAnswer = answer;
  if (acronyms && typeof acronyms.expandAcronymsFromSource === "function") {
    const sourceText = [seg.text, seg.contextBefore, seg.contextAfter].filter(Boolean).join("\n");
    const lang = prep.questionLanguage || prep.language;
    const expanded = acronyms.expandAcronymsFromSource(finalAnswer, sourceText, lang);
    if (typeof expanded === "string" && expanded.trim()) finalAnswer = expanded;
    if (typeof acronyms.checkAcronymsExpanded === "function") {
      const ac = acronyms.checkAcronymsExpanded(question, finalAnswer, sourceText, lang);
      if (ac && ac.ok === false) {
        return {
          ok: false,
          reason: "llm_acronym_not_expanded: " + (Array.isArray(ac.hits) ? ac.hits.join("；") : ""),
          retryable: true,
          snippet: question,
        };
      }
    }
  }
  return {
    ok: true,
    question,
    answer: finalAnswer,
    quotes: ev.quotes,
    leakage: lk,
    knowledgeType,
    timeSensitivity,
    subject: normSpace(obj.subject || ""),
  };
}

function ruleFallback(seg, prep) {
  const qas = [];
  const rejected = [];
  const q = questions.pickQuestion(wiki.segmentSpec(prep, seg), new Set(), seg.text);
  if (q) {
    wiki.gateAndBuildQa({
      qas,
      baseQuestion: q,
      answer: seg.text,
      seg,
      prep,
      stats: prep.stats,
      rejected,
      generator: "rules-fallback",
    });
  }
  return { qas, rejected };
}

/**
 * @param {string} md
 * @param {object} opts same options as extractWikiQAs ({options, fileStem, relFile, manifestEntry})
 * @param {object} llmConfig resolved config from state.resolveLlmConfig (with apiKey)
 */
async function extractWikiQAsLlm(md, opts = {}, llmConfig = {}) {
  const prep = wiki.prepareArticle(md, opts);
  if (prep.filtered) {
    return {
      title: prep.title,
      language: prep.language,
      questionLanguage: prep.questionLanguage,
      source: prep.source,
      aliases: prep.aliases || [],
      domain: prep.domain || null,
      pageTypes: prep.pageTypes || null,
      chineseScript: prep.chineseScript || null,
      qas: [],
      skipReasons: prep.skipReasons && prep.skipReasons.length ? prep.skipReasons : ["language_filtered"],
      stats: prep.stats,
      rejectedParagraphs: prep.rejectedParagraphs || [],
    };
  }
  const gen = llmConfig.generator || {};
  const concurrency = Math.max(1, Math.min(16, Number(llmConfig.concurrency) || 4));
  const verify = !!llmConfig.verify;
  const fallbackToRules = llmConfig.fallbackToRules !== false;
  const maxItems = Math.max(1, Math.min(5, Number(llmConfig.maxItemsPerParagraph) || 3));
  const retries = llmConfig.retries != null ? Math.max(0, Math.min(3, Number(llmConfig.retries) || 0)) : 1;
  const candidates = prep.segments.filter((seg) => seg.llmCandidate || seg.keepDeterministic);

  const llmStats = {
    enabled: true,
    model_id: gen.modelId || gen.modelName || "",
    judge_model_id: verify && llmConfig.judge ? llmConfig.judge.modelId || llmConfig.judge.modelName || "" : "",
    endpoint: gen.endpoint || "",
    concurrency,
    verify,
    max_items_per_paragraph: maxItems,
    candidates: candidates.length,
    calls: 0,
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    paragraphsAnswerable: 0,
    answerable: 0,
    notAnswerable: 0,
    rejected: 0,
    gateRejected: 0,
    stabilityRejected: 0,
    timeSensitivityRejected: 0,
    judgeRejected: 0,
    parseErrors: 0,
    errors: 0,
    fallback: 0,
    coveragePasses: 0,
    coverageAdded: 0,
    coverageErrors: 0,
  };

  async function processSegment(seg) {
    const segQas = [];
    const segRejected = [];
    const reject = (reason, snippet) => {
      llmStats.rejected++;
      if (/stability|time_sensitivity|case_history/.test(reason)) llmStats.stabilityRejected++;
      if (/judge/.test(reason)) llmStats.judgeRejected++;
      if (/time_sensitivity/.test(reason)) llmStats.timeSensitivityRejected++;
      segRejected.push({
        section: seg.section || "",
        block_id: seg.blockId || "",
        paragraph_index: seg.paragraphIndex != null ? seg.paragraphIndex : null,
        reason,
        text: String(snippet || seg.text || "").slice(0, 260),
      });
    };
    const basePrompt = buildPrompt(prep, seg);
    let feedback = "";
    let lastErr = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      const prompt = feedback ? `${basePrompt}\n\n## Correction required\nYour previous JSON was rejected: ${feedback}\nFix the issue and return ONLY valid JSON.` : basePrompt;
      let raw;
      try {
        llmStats.calls++;
        raw = await llmClient.chatCompletion(gen, prompt, {
          timeoutMs: 180000,
          retries: 4,
          onUsage: (usage) => {
            if (!usage) return;
            llmStats.promptTokens += usage.promptTokens;
            llmStats.completionTokens += usage.completionTokens;
            llmStats.totalTokens += usage.totalTokens;
          },
        });
      } catch (e) {
        lastErr = e;
        llmStats.errors++;
        break;
      }
      const obj = prompts.extractJson(raw);
      if (!obj) {
        llmStats.parseErrors++;
        feedback = "response was not valid JSON";
        if (attempt < retries) continue;
        reject("llm_invalid_json", seg.text);
        return { qas: segQas, rejected: segRejected };
      }
      if (obj.answerable === false) {
        llmStats.notAnswerable++;
        segRejected.push({
          section: seg.section || "",
          block_id: seg.blockId || "",
          paragraph_index: seg.paragraphIndex != null ? seg.paragraphIndex : null,
          reason: "llm_not_answerable: " + clip(obj.reason || "", 120),
          text: String(seg.text || "").slice(0, 260),
        });
        return { qas: segQas, rejected: segRejected };
      }
      if (obj.answerable !== true) {
        if (attempt < retries) {
          feedback = "missing answerable flag";
          continue;
        }
        reject("llm_missing_answerable_flag", seg.text);
        return { qas: segQas, rejected: segRejected };
      }
      const items = extractItems(obj);
      if (!items.length) {
        if (attempt < retries) {
          feedback = "items array is empty";
          continue;
        }
        reject("llm_no_items", seg.text);
        return { qas: segQas, rejected: segRejected };
      }
      if (seg.mainDefinitionTarget && attempt < retries) {
        const names = [seg.term, seg.subject, prep.title, ...(prep.aliases || [])].filter(Boolean);
        const firstQuestion = items[0] && items[0].question;
        if (!firstQuestion || !wiki.isMainDefinitionQuestion(firstQuestion, names)) {
          feedback = `The first item must be the main definition of "${prep.title}" (for example "What is ${prep.title}?").`;
          continue;
        }
      }
      const accepted = [];
      let retryReason = "";
      let retryableReason = "";
      for (const item of items.slice(0, maxItems)) {
        const ev = evaluateItem(prep, seg, item);
        if (!ev.ok) {
          retryReason = ev.reason;
          // Do not discard later items from the same response just because one
          // item failed a retryable gate (e.g. one leaky question while its
          // sibling items are valid). Retry the whole response only when
          // nothing was accepted.
          if (ev.retryable) retryableReason = ev.reason;
          else reject(ev.reason, ev.snippet);
          continue;
        }
        if (verify) {
          const judgeCheck = await verifyWithJudge(llmConfig.judge, prep, seg, ev.question, ev.answer);
          if (!judgeCheck.ok) {
            reject("llm_" + judgeCheck.reason, ev.answer);
            retryReason = "quality review failed: " + judgeCheck.reason;
            continue;
          }
          ev.judge = judgeCheck.fields || null;
        }
        accepted.push(ev);
      }
      // If all failing items were retryable and nothing was accepted, ask for one correction pass.
      if (!accepted.length && retryableReason && attempt < retries && !/judge_/.test(retryableReason)) {
        feedback = retryableReason;
        continue;
      }
      if (!accepted.length) {
        if (!segRejected.length) {
          if (retryReason) reject(retryReason, seg.text);
          else reject("llm_gate_rejected: unknown", seg.text);
        }
        return { qas: segQas, rejected: segRejected };
      }
      // Coverage completion: if the paragraph likely states more distinct facts than
      // the first pass extracted, ask for the remaining items (with one correction retry).
      if (shouldRunCoverage(seg.text, accepted.length, maxItems)) {
        let coverageFeedback = "";
        for (let coverageAttempt = 0; coverageAttempt < 2 && accepted.length < maxItems; coverageAttempt++) {
          const remaining = maxItems - accepted.length;
          const existing = accepted.map((ev, i) => `${i + 1}. ${ev.question}`).join("\n");
          const coveragePrompt =
            basePrompt +
            "\n\n" +
            prompts.fillTemplate(prompts.getCoverageTemplate(), { existing, remaining: String(remaining) }) +
            (coverageFeedback
              ? `\n\n## Correction required\nYour previous additional items were rejected: ${coverageFeedback}\nFix the issue and return ONLY valid JSON.`
              : "");
          llmStats.coveragePasses++;
          try {
            llmStats.calls++;
            const rawCoverage = await llmClient.chatCompletion(gen, coveragePrompt, {
              timeoutMs: 180000,
              retries: 4,
              onUsage: (usage) => {
                if (!usage) return;
                llmStats.promptTokens += usage.promptTokens;
                llmStats.completionTokens += usage.completionTokens;
                llmStats.totalTokens += usage.totalTokens;
              },
            });
            const coverageObj = prompts.extractJson(rawCoverage);
            if (!coverageObj || coverageObj.answerable === false) break;
            const extraItems = extractItems(coverageObj);
            if (!extraItems.length) break;
            let addedThisAttempt = 0;
            let coverageRetryableReason = "";
            for (const item of extraItems.slice(0, remaining)) {
              const ev = evaluateItem(prep, seg, item);
              if (!ev.ok) {
                if (ev.retryable) coverageRetryableReason = ev.reason;
                else reject(ev.reason, ev.snippet);
                continue;
              }
              if (
                accepted.some((old) =>
                  wiki.isNearDuplicateQa({ question: old.question, answer: old.answer }, { question: ev.question, answer: ev.answer })
                )
              ) {
                continue;
              }
              if (verify) {
                const judgeCheck = await verifyWithJudge(llmConfig.judge, prep, seg, ev.question, ev.answer);
                if (!judgeCheck.ok) {
                  reject("llm_" + judgeCheck.reason, ev.answer);
                  continue;
                }
                ev.judge = judgeCheck.fields || null;
              }
              accepted.push(ev);
              llmStats.coverageAdded++;
              addedThisAttempt++;
              if (accepted.length >= maxItems) break;
            }
            if (accepted.length >= maxItems) break;
            if (coverageRetryableReason) {
              coverageFeedback = coverageRetryableReason;
              continue;
            }
            if (addedThisAttempt === 0) break;
          } catch (e) {
            llmStats.coverageErrors++;
            break;
          }
        }
      }
      llmStats.paragraphsAnswerable++;
      for (const ev of accepted) {
        llmStats.answerable++;
        wiki.incrementStats(prep.stats, seg);
        segQas.push({
          id: "",
          kind: seg.kind,
          question: ev.question,
          answer: ev.answer,
          section: seg.section || "",
          part: null,
          parts: null,
          sourceField: seg.sourceField || seg.kind,
          sectionLevel: seg.sectionLevel || null,
          blockId: seg.blockId || "",
          paragraphIndex: seg.paragraphIndex != null ? seg.paragraphIndex : null,
          chunkIndex: seg.chunkIndex != null ? seg.chunkIndex : null,
          chunkCount: seg.chunkCount != null ? seg.chunkCount : null,
          evidenceQuotes: ev.quotes,
          generator: "llm",
          modelId: gen.modelId || gen.modelName || "",
          knowledgeType: ev.knowledgeType,
          timeSensitivity: ev.timeSensitivity,
          subject: ev.subject,
          formatCheck: { ok: true, hits: [] },
          answerFormatCheck: { ok: true, hits: [] },
          leakageCheck: { ok: true, longest: ev.leakage.longest },
          residueCheck: { ok: true, hits: [] },
          sentenceCheck: { ok: true, reason: "" },
          subjectCheck: { ok: true, reason: "" },
          stabilityCheck: { ok: true, hits: [] },
          evidenceCheck: { ok: true, quotes: ev.quotes.length },
          judgeCheck: ev.judge || null,
        });
      }
      return { qas: segQas, rejected: segRejected };
    }
    // Network/API error path
    if (lastErr) {
      if (fallbackToRules) {
        llmStats.fallback++;
        const fb = ruleFallback(seg, prep);
        for (const q of fb.qas) segQas.push(q);
        for (const r of fb.rejected) segRejected.push(r);
        if (fb.qas.length) return { qas: segQas, rejected: segRejected };
      }
      reject("llm_error: " + clip(lastErr.message || lastErr, 140), seg.text);
    }
    return { qas: segQas, rejected: segRejected };
  }

  let nextIdx = 0;
  const results = new Array(candidates.length);
  const workerCount = Math.min(concurrency, candidates.length);
  async function worker() {
    while (true) {
      const idx = nextIdx++;
      if (idx >= candidates.length) break;
      results[idx] = await processSegment(candidates[idx]);
    }
  }
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  const allQas = [];
  const allRejected = (prep.rejectedParagraphs || []).slice();
  for (const r of results) {
    if (!r) continue;
    if (r.qas && r.qas.length) allQas.push(...r.qas);
    if (r.rejected && r.rejected.length) allRejected.push(...r.rejected);
  }
  llmStats.gateRejected = llmStats.rejected - llmStats.errors;
  return wiki.finalizeArticle(prep, allQas, allRejected, opts, { llm: llmStats });
}

module.exports = {
  extractWikiQAsLlm,
  buildPrompt,
  validateEvidence,
  evaluateItem,
  extractItems,
  isTautological,
};

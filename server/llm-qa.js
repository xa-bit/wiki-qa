"use strict";

/**
 * LLM QA generation layer.
 *
 * Flow per prepared paragraph segment:
 *   title + section path + neighbor context + target paragraph
 *   -> LLM JSON {answerable, question, answer, evidence_quotes, reason}
 *   -> deterministic gates:
 *        - evidence_quotes must be verbatim substrings of target/context (>=1 from target)
 *        - question format/self-containment/no source navigation
 *        - question/answer leakage check
 *        - answer citation/URL stripping + source-reference check
 *        - answer dangling-reference (preceding paragraph/following matters) check
 *        - answer complete-sentence check
 *        - optional LLM judge (llm.verify)
 *   -> one paragraph one QA; finalize/dedup/IDs via wiki.finalizeArticle.
 * --no-llm baseline stays deterministic (server/wiki.js extractWikiQAs).
 */

const wiki = require("./wiki");
const questions = require("./questions");
const llmClient = require("./llm");
const prompts = require("./prompts");
const { formatQuestion, formatAnswer, leakage, sanitizeAnswer, checkResidue, sentenceComplete } = require("./format");

function clip(s, n = 180) {
  const t = String(s == null ? "" : s).replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n) + "…" : t;
}

function normSpace(s) {
  return String(s || "").replace(/\s+/g, " ").trim();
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
  return prompts.fillTemplate(tpl, {
    title: prep.title,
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
    section: seg.section || "",
    target: seg.text,
    context: buildContext(seg),
    question,
    answer,
  });
  try {
    const raw = await llmClient.chatCompletion(judgeCfg, prompt, { timeoutMs: 120000, retries: 1 });
    const obj = prompts.extractJson(raw);
    if (!obj) return { ok: false, reason: "judge_invalid_json" };
    if (obj.faithful === false) return { ok: false, reason: "judge_unfaithful: " + clip(obj.reject_reason || "", 120) };
    if (obj.self_contained === false) return { ok: false, reason: "judge_not_self_contained: " + clip(obj.reject_reason || "", 120) };
    if (obj.answerable === false) return { ok: false, reason: "judge_not_answerable: " + clip(obj.reject_reason || "", 120) };
    return { ok: true, reason: "" };
  } catch (e) {
    return { ok: false, reason: "judge_error: " + clip(e.message || e, 120) };
  }
}

/** Deterministic validation of one LLM JSON object. */
function evaluateObject(prep, seg, obj) {
  if (!obj || typeof obj !== "object") return { ok: false, reason: "llm_invalid_json", retryable: true };
  if (obj.answerable !== true) return { ok: false, reason: "llm_missing_answerable_flag", retryable: true };
  const question = normSpace(obj.question || "");
  let answer = normSpace(obj.answer || "").replace(/\s+/g, " ").trim();
  if (!question || !answer) return { ok: false, reason: "llm_empty_question_or_answer", retryable: true, snippet: seg.text };
  if (question.length < 6 || question.length > 400) return { ok: false, reason: "llm_question_length", retryable: true, snippet: question };
  if (answer.length < 15 || answer.length > 3000) return { ok: false, reason: "llm_answer_length", retryable: true, snippet: answer };
  if (!/[?？]\s*$/.test(question)) return { ok: false, reason: "llm_question_missing_question_mark", retryable: true, snippet: question };
  const ev = validateEvidence(seg, obj);
  if (!ev.ok) return { ok: false, reason: "llm_evidence: " + ev.reason, retryable: true, snippet: seg.text };
  answer = sanitizeAnswer(answer);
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
  const allowed = wiki.allowedPhrasesFor(prep, seg);
  const lk = leakage(question, answer, allowed);
  if (!lk.ok) return { ok: false, reason: "llm_leakage: longest=" + lk.longest, retryable: true, snippet: question };
  return { ok: true, question, answer, quotes: ev.quotes, leakage: lk };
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
      qas: [],
      skipReasons: ["language_filtered"],
      stats: prep.stats,
      rejectedParagraphs: [],
    };
  }
  const gen = llmConfig.generator || {};
  const concurrency = Math.max(1, Math.min(16, Number(llmConfig.concurrency) || 4));
  const verify = !!llmConfig.verify;
  const fallbackToRules = llmConfig.fallbackToRules !== false;
  const retries = llmConfig.retries != null ? Math.max(0, Math.min(3, Number(llmConfig.retries) || 0)) : 1;
  const candidates = prep.segments.filter((seg) => seg.llmCandidate || seg.keepDeterministic);

  const llmStats = {
    enabled: true,
    model_id: gen.modelId || gen.modelName || "",
    endpoint: gen.endpoint || "",
    concurrency,
    verify,
    candidates: candidates.length,
    calls: 0,
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    answerable: 0,
    notAnswerable: 0,
    rejected: 0,
    gateRejected: 0,
    parseErrors: 0,
    errors: 0,
    fallback: 0,
  };

  async function processSegment(seg) {
    const segQas = [];
    const segRejected = [];
    const reject = (reason, snippet) => {
      llmStats.rejected++;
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
          retries: 1,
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
      const ev = evaluateObject(prep, seg, obj);
      if (!ev.ok) {
        if (attempt < retries && ev.retryable) {
          feedback = ev.reason;
          continue;
        }
        reject(ev.reason, ev.snippet);
        return { qas: segQas, rejected: segRejected };
      }
      if (verify) {
        const judgeCheck = await verifyWithJudge(llmConfig.judge, prep, seg, ev.question, ev.answer);
        if (!judgeCheck.ok) {
          if (attempt < retries) {
            feedback = "quality review failed: " + judgeCheck.reason;
            continue;
          }
          reject("llm_judge: " + judgeCheck.reason, ev.answer);
          return { qas: segQas, rejected: segRejected };
        }
      }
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
        evidenceQuotes: ev.quotes,
        generator: "llm",
        modelId: gen.modelId || gen.modelName || "",
        formatCheck: { ok: true, hits: [] },
        answerFormatCheck: { ok: true, hits: [] },
        leakageCheck: { ok: true, longest: ev.leakage.longest },
        residueCheck: { ok: true, hits: [] },
        sentenceCheck: { ok: true, reason: "" },
        evidenceCheck: { ok: true, quotes: ev.quotes.length },
      });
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
  const allRejected = [];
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
  evaluateObject,
};

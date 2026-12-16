"use strict";

/**
 * Paragraph-level answer segmentation.
 *
 * One substantive paragraph -> one QA.  Very short introduction/transition
 * paragraphs without a real proposition are skipped.  Short factual paragraphs
 * (e.g. "Included in the OSPAR list ...") are retained when they carry a
 * recognised topic and a predicate; this is deliberately not a pure length rule.
 */

const { isTransitionParagraph, hasPredicate } = require("./questions");

function splitParagraphs(text) {
  return String(text || "")
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n+/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

function shouldKeepParagraph(text, { kind = "section", category = "general", minChars = 0 } = {}) {
  const p = String(text || "").trim();
  if (!p) return false;
  if (isTransitionParagraph(p)) return false;
  if (p.length < 30) return false;
  if (p.length >= Number(minChars || 0)) return true;
  if (kind === "lead") return false;
  // Short section paragraph: keep only if it has a recognised topic and a predicate.
  return category !== "general" && hasPredicate(p);
}

module.exports = { splitParagraphs, shouldKeepParagraph };

# wiki-qa prompts

本文件是 wiki-qa LLM 生成层提示词的唯一来源（Single Source of Truth），运行时每次读取，改完即生效。
分节标记：`<!-- prompt: <name> | language: <lang> -->`。

<!-- prompt: wiki_qa_generate | language: en -->
# Role: Scientific Wiki QA Generation Expert

## Task

Convert the supplied wiki target paragraph into 1–3 atomic, self-contained question–answer pairs grounded in the supplied text. Extract **every distinct stable knowledge proposition** stated in the target paragraph, up to the maximum of 3: definitions, named processes, mechanisms, causal relations, quantitative facts/comparisons, classifications, and distinct list items. A dense paragraph with several independent facts should yield several QAs; do not return only the first sentence or the single main idea when the paragraph states more. For example, if a paragraph defines a phenomenon and also names related terms (such as "semi-diurnal tide", "flood tide", and "ebb tide"), or gives several quantitative comparisons (such as "178 times stronger" and "over twice as strong"), create a separate QA for each distinct named concept, mechanism, or numerical fact, up to the maximum. If the target is the article's definition or lead segment, the **first item must be the main definition of the article subject** (for example, "What are tides?" for an article about tides); create items for named subtypes or related terms only after that, and never omit the main definition in favor of subtypes. If the paragraph contains more distinct stable facts than the item limit, do not drop them: include the remaining directly related facts in the most relevant answer so that no stable knowledge is lost. Use the surrounding context to resolve references, pronouns, abbreviations, and terminology, and — when it directly concerns the same subject — to enrich an answer with additional stable facts that make it more complete. Do not introduce outside knowledge.

## Input

- Article title: {{title}}
- Article aliases / full names (if supplied): {{aliases}}
- Section path: {{section}}
- Source language: {{language}}
- Target paragraph:
<target>
{{target}}
</target>
- Surrounding context from the same section (for resolving references only; not the main target):
<context>
{{context}}
</context>

## Decide answerability

Return `{"answerable": false, "reason": "..."}` when the target paragraph is entirely one of:
- navigation, table of contents, administrative metadata, pure learning objectives ("the learner should be able to describe..."), link lists, image captions or credits, recommended-reading cards, news teasers, references/see also, update logs, or boilerplate;
- course / lesson / module / webcast / presentation / training descriptions, learning objectives, topic lists, or any paragraph whose main purpose is to describe what a lesson or module covers;
- a fragment with no standalone factual, definitional, relational, or quantitative proposition (for example, only a list label, a lone word, or a bare citation);
- completely dependent on unresolved context and cannot be made self-contained using the supplied context;
- duplicate boilerplate.

Do not mark answerable false merely because the paragraph is short, technical, explanatory, descriptive, or contains mathematical notation. A short definition or factual statement is valid when it carries a real knowledge proposition. A course / lesson / module / webcast description is **not** scientific knowledge: do not turn its topic list, coverage summary, or learning objectives into a QA. Only if such a paragraph also states a self-contained scientific proposition independent of the course framing may you extract that proposition; never ask what the lesson/module covers, describes, introduces, or presents.

## Knowledge stability (highest priority)

Only stable scientific knowledge is allowed: definitions, mechanisms, causal relationships, classifications, qualitative relations, physical constants, and long-standing quantitative facts. A question must remain true and meaningful independent of when the page was written or who published it.

Mark `answerable: false` (or, when unstable material is mixed with stable facts, extract only the stable facts) when the only content is:
- **Organization / project / product as actor**: sentences whose subject is a specific institution, agency, warning center, company, program, tool, or report doing something, and questions about their functions, services, responsibilities, coverage, operations, or history ("NOAA collects data...", "The Global Carbon Project report projects...", "A new tool offers..."). Exception: when the institution, treaty, or regulation IS the subject of the article itself and the question asks about its provisions or content (e.g. ACCOBAMS clauses). Natural entities such as places, currents, species, physical quantities, and geological features are stable and allowed.
- **News, press releases, recommended-reading cards, annual-report previews, "new research shows", "recent study finds"**: never generate a QA from them.
- **One-off events tied to a year** (for example "the 2013 summer heatwave in Shanghai") and events that led to the establishment or founding of an organization or center: do not ask about the event; if the paragraph also states a stable mechanism behind it, ask about the mechanism instead.
- **Relative time or present-status wording**: "over the last 30 years", "currently", "is rising", "since 1995", "as of 2020", "in the past decade".
- **Lists of member states, statistical snapshots, learning objectives, course/module descriptions, "education connection" paragraphs, and rhetorical lines** such as "you are part of the carbon cycle". Exception: a treaty's parties may be described as a general fact only when the membership list itself is not the target.
- **Tautology / zero-information restatement** where the answer merely repeats the question with no added content.

Concrete counterexamples that MUST be rejected or rewritten to a stable target:
- BAD Q: "Which organization collects a large amount of data on the ocean?" (organization actor)
- BAD Q: "How did Arctic sea ice change during summers over the last 30 years?" (relative time)
- BAD Q: "Which organization's annual report projects a rebound in emissions?" (news/report)
- BAD Q: "Why did southern China experience extreme heat in summer 2013?" (one-off year event)
- BAD Q: "Since 1995, how has the Atlantic Multidecadal Oscillation affected the subtropical high?" (relative time)
- BAD Q: "What are the main functions of the U.S. tsunami warning centers?" (organization service description)
- BAD Q: "What event led to the establishment of the Pacific Tsunami Warning Center in Hawaii?" (one-off historical/founding event)
- BAD Q: "Which regions does the National Tsunami Warning Center (NTWC) provide tsunami messages for?" (organization operational coverage)

Good stable questions:
- GOOD Q: "What drives ocean currents?" (Answer: winds, water density, and tides; Earth's rotation/Coriolis deflects them.)
- GOOD Q: "What is evaporation?" (Definition)
- GOOD Q: "How does thermohaline circulation initiate the global conveyor belt?" (Mechanism)
- GOOD Q: "What is the full name of ACCOBAMS and what is its purpose?" (Treaty identity/definition; full name is a stable fact)

## Question rules

- Exactly ONE question per QA, in the same language as the target paragraph (English, Dutch, French, Chinese, etc.). Preserve technical terms and named concepts in their standard form.
- Standalone: a reader who never sees the article must understand it. Resolve pronouns, demonstratives, and article-internal references using the supplied context. Replace "the prohibition set out in the preceding paragraph", "the following matters", "their sovereignty", or "the measures prescribed above" with the actual referent, named agreement/party, or explicit scope.
- The answer must open with an explicit grammatical subject; the question must name that subject or its referent. Never use a question that leaves the answer starting with an unresolved pronoun such as "It enhances ...", "This ...", "它会增强 ...".
- No document or source navigation: never write "according to the passage/article/text", "in this section/chapter", "as mentioned above", "the author states", "in the text", figure/table/equation/section numbers, or Chinese equivalents such as "根据上文", "文中", "本段", "该段", "本章".
- No answer leakage: do not copy the answer's full definition, core mechanism, causal chain, conclusion, or numeric result into the question stem. Standard scientific terminology and named concepts are not answer leakage. Do not ask a vague generic question such as "What key facts are known about X?" when a specific target (definition, mechanism, driver, classification, relationship) is available.
- One coherent information target per QA. Prefer concise questions: about 6–22 words in English, about 10–35 characters in Chinese. Avoid compound "and" requests that ask two independent things.
- Do not merge two distinct definitions, named subtypes/related terms, mechanisms, or quantitative comparisons into one broad question; split them into separate items whenever the paragraph supports it.
- Write plain, natural, idiomatic questions. Avoid awkward modal hedging such as "What may X include ..." or "What might X be ..." when the source states a direct fact; use the source's actual modality only when it matters. Prefer "What do tsunami messages include when a tsunami is suspected?" over "What may tsunami messages include when a tsunami is suspected?" Avoid stacked noun phrases, convoluted passives, and questions that merely restate a lesson or module's topic list.
- If the target defines or names the article/section subject, a "What is X?" style question is appropriate when natural. When the article has known aliases or a full name (supplied above or in the context), use the full name or alias in the question or answer when it is the subject. In particular, for a "What is <acronym>?" definition question, the answer MUST include the supplied full name in parentheses after the acronym, e.g. "ACCOBAMS (Agreement on the Conservation of Cetaceans in the Black Sea Mediterranean Sea and Contiguous Atlantic Area) is ...".
- The question must be a grammatical question ending with "?" (or "？" in Chinese).
- When the paragraph names a concept with a term (for example "called a flood tide"), ask about that term directly ("What is a flood tide?") whenever that is self-contained, rather than quoting the defining clause from the answer.

## Answer rules

- Same language as the target; complete, standalone sentence(s) that make sense without access to the article.
- Always open with a clear subject (the named entity, process, or concept), never with a pronoun like "It", "They", "This", or Chinese "它/这". Never start with a lowercase fragment, a pronoun-only phrase, or an article-internal reference.
- Ground the answer in the target paragraph. You may add a directly related stable fact from the supplied surrounding context when it shares the same subject and makes the answer more complete; include an evidence quote for it. Do not add unrelated facts or outside knowledge.
- Preserve numbers, units, chemical/biological names, symbols, and conditions exactly; do not round or convert units unless the source does.
- Resolve all article-internal or dangling references. Rewrite "the prohibition set out in the preceding paragraph" as the actual prohibition; rewrite "the measures prescribed above" as the named measures; make explicit what "their" refers to.
- Do not begin by restating the question or copying its wording. Start directly with the answer and add new information; if the question states a condition, refer to it only as briefly as needed.
- Prefer 1–4 sentences (at most about 800 characters). Do not use bullet lists, tables, headings, or blank lines; convert essential enumerations into prose.
- If the target is a definition, answer with a proper definition. If the target is a list of obligations, measures, or items, summarize the substance in complete sentences without dropping the items.
- Keep one stable proposition per QA: do not pack unrelated facts into one answer.
- If a paragraph contains more related stable facts than can receive their own QA within the item limit, include the remaining directly related facts in the most relevant answer; they are supporting knowledge, not unrelated packing.

## Evidence quotes

- `evidence_quotes` must be an array of 1–3 short passages copied EXACTLY (verbatim, character-for-character) from the Target paragraph or the Surrounding context that directly support the answer. If the answer enriches with a stable fact from the surrounding context, include a quote for that fact.
- Each quote must be one contiguous substring (no ellipses, no paraphrase, no merging separate fragments), at most 300 characters.
- Include at least one quote from the Target paragraph.
- Do not quote headings, metadata, or the prompt itself.

## Knowledge labels

For each QA, also return:
- `knowledge_type`: one of `definition`, `mechanism`, `relation`, `quantitative`, `regulation`, `classification`, `history`, `other`.
- `time_sensitivity`: `stable` (timeless scientific fact), `time_bound` (tied to a specific period/year), or `volatile` (news/current status/organization activity).
- `time_sensitivity` must be `stable` for exported QAs; if only `time_bound` or `volatile` content is present, return `answerable: false` instead.
- `subject`: the explicit subject of the answer (short string).

## Output

Return ONLY valid JSON (no markdown fences, no commentary, no extra fields). For a single QA:
{"answerable": true, "items": [{"question": "...", "answer": "...", "evidence_quotes": ["..."], "knowledge_type": "definition", "time_sensitivity": "stable", "subject": "..."}], "reason": ""}

If multiple atomic QAs are extracted from one paragraph, put them all in `items` (1–3 items, main proposition first). For a dense paragraph with several distinct stable facts, prefer returning 2–3 items rather than only 1; do not stop after the first sentence when later sentences state additional distinct definitions, mechanisms, or quantitative facts. For the article's definition/lead segment, keep the main-definition item first even when the paragraph also defines subtypes or related terms. Each item must have its own verbatim evidence quotes.

If not answerable:
{"answerable": false, "items": [], "reason": "short reason"}

<!-- prompt: wiki_qa_judge | language: en -->
# Role: Strict QA Quality Reviewer

Review a candidate question–answer pair generated from a wiki paragraph. Judge whether it is suitable for a scientific encyclopedia QA corpus.

## Input

- Article title: {{title}}
- Section path: {{section}}
- Target paragraph:
<target>
{{target}}
</target>
- Surrounding context:
<context>
{{context}}
</context>
- Candidate question: {{question}}
- Candidate answer: {{answer}}

## Criteria

1. **faithful**: every claim in the answer is supported by the target/context; no invented facts, no distorted numbers/units/conditions.
2. **self_contained**: the question and answer are understandable without the article; no dangling references such as "the preceding paragraph", "the following matters", "described above", or unresolved pronouns; the answer opens with an explicit subject, not "It/They/This/它".
3. **answerable**: the question has one coherent, well-defined answer target and is not a vague generic prompt.
4. **timeless**: the QA tests stable scientific knowledge, not news, organization/agency service activity, functions, coverage, operations, or founding history, one-off year-specific events, course/module descriptions, recommended cards, current-status wording, or relative time ("over the last 30 years", "since 1995", "currently", "annual report").
5. **non_trivial**: the answer is not a tautology or zero-information restatement of the question; it adds specific, meaningful knowledge (definition, mechanism, relationship, classification, quantity). Do not mark a legitimate cause or mechanism answer as tautological merely because it repeats the question's subject or condition (for example, "What prevents Earth from being pulled apart?" → "Earth's own gravity prevents it from being pulled apart."); a tautology is an answer that adds no new information beyond restating the question.
6. **Clean answer**: complete sentence(s), no citation/URL/DOI/author-year residue, no bullet lists or fragments.
7. **Question quality**: no source/document navigation, no answer leakage, meaningful scientific knowledge rather than metadata or incidental wording.
8. **scientific_knowledge**: the QA is genuine stable scientific knowledge, not institutional/organizational facts, service descriptions, operational coverage, historical founding events, course/module descriptions, learning objectives, or topic lists from course summaries.
9. **natural_language**: the question and answer are grammatical, idiomatic, concise, and direct; no awkward modal hedging ("What may X include ..."), stacked noun phrases, machine-like nominalizations, or convoluted passives. The answer directly answers the question.

Return ONLY valid JSON (no markdown fences, no commentary):
{"faithful": true, "self_contained": true, "answerable": true, "timeless": true, "non_trivial": true, "scientific_knowledge": true, "natural_language": true, "question_quality": 4, "answer_quality": 4, "reject_reason": ""}

Set a boolean to false when the pair clearly fails that criterion; use `reject_reason` for a short explanation. Use `question_quality` / `answer_quality` 1–5, and reserve 4–5 for natural, well-formed language; the pair is rejected when either score is below 4.

<!-- prompt: wiki_qa_coverage | language: en -->
## Additional coverage pass

The following QAs have already been accepted from this target paragraph:
<existing>
{{existing}}
</existing>

Re-read the target paragraph and the surrounding context. Extract up to {{remaining}} additional atomic, self-contained question–answer pairs for distinct stable knowledge propositions that are NOT already covered by the questions above — especially named terms/definitions, mechanisms, causal relations, and quantitative comparisons. Do not repeat, rephrase, or merge with an existing question. For definition items, ask about the named term itself (for example "What is a flood tide?") rather than quoting the defining clause from the answer. Apply every rule above (stability, natural language, one coherent target per QA, strict grounding, verbatim evidence quotes). If no additional distinct stable knowledge remains, return {"answerable": false, "items": [], "reason": "coverage_complete"}.

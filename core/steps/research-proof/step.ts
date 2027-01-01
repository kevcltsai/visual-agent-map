import { withoutEarlierText } from "../../earlier-text";
import type { AdmissionContext } from "../../admission";
import { isNewSourcesHeading, isResearchNotesHeading, updateLogKeys } from "../../../ai/section-aliases";
import { fencedLines } from "../../../ai/markdown-blocks";
import { instructionLanguageOf, type ContentLanguage } from "../../../i18n";
import type { AiCalls } from "../../ai-calls";
import { numbersIn } from "../../argument-map/source-proof";
import { webUrlKey } from "../../web-sources";
import { applyAiEdits, type RawAiEdit } from "../../book-pipeline/ai-fix";
import {
  AI_NOTE_CHECK_KINDS,
  fixTargetsOf,
  reviewAiProof,
  type AiCheck,
  type AiFixTarget,
  type AiVerdict,
  type RawAiProof
} from "../../book-pipeline/ai-proof";
import { SOURCE_LINE, stripImageLines } from "../../book-pipeline/image-slots";
import { safeHref } from "../../book-pipeline/proof";
import { singleLine } from "../../book-pipeline/text";
import { withoutFullText } from "../../full-text";
import { sentenceKind } from "../../own-view";
import { withoutSourceQuotes, type QuoteCandidate } from "../../source-quotes";
import { prepareStep, renderTemplate, type StepDefinition } from "../../step-runner";
import { AI_BOOK_PROOF_SCHEMA, parseAiProof } from "../book-pipeline/ai-proof";
import { parseAiFix } from "../book-pipeline/ai-fix";
import { fail, languageInstruction, overBudget, parseJson, type BookStepBase } from "../book-pipeline/base";
import { textOnlyCall } from "../book-pipeline/run";
import { DEFINITION, sourcesOf, type NoteCitations } from "./citations";
import type { ProofSource } from "./sources";
import { joinProofReplies, MAX_PROOF_GROUPS, proofGroups, SPLIT_SENTENCES } from "./groups";
import type { UsageSources } from "../../ai-usage-store";
import {
  backedBy,
  betterSaid,
  namedAs,
  rowPutRight,
  type Backed,
  type CitedSentence,
  type SourceAnswer
} from "../../source-check";
import { CLAUDE_STRUCTURED_OUTPUT, inLanguage } from "../_shared/fragments";
import { claudeModelChoice } from "../../../ai/providers/provider";
import factsAloneEn from "./facts-alone.en.md";
import factsAloneZh from "./facts-alone.zh.md";
import factsEn from "./facts.en.md";
import factsPartEn from "./facts-part.en.md";
import factsPartZh from "./facts-part.zh.md";
import factsZh from "./facts.zh.md";
import fixEn from "./fix.en.md";
import fixZh from "./fix.zh.md";
import proofEn from "./proof.en.md";
import proofZh from "./proof.zh.md";

const SHAPE =
  '{"facts":[{"id":"F1","verdict":"same","proofs":[{"source":"S1","quote":""}],"year":""}],"checks":[{"id":"C1","kind":"fact","chapter":2,"quote":"","verdict":"problem","problem":"","fixable":true,"why":"","suggestion":"","sources":["S1"],"source_quote":""}],"prior":[]}';
const SHAPE_ALONE =
  '{"facts":[{"id":"F1","verdict":"different","proofs":[{"source":"S1","quote":""}],"year":"","says":""}],"checks":[],"prior":[]}';
const JSON_ZH = `只回傳 JSON：${SHAPE}`;
const JSON_EN = `Return only JSON: ${SHAPE}`;

/** At four characters a token, for the longest sources that sources.ts lets through: English pages. */
export const NOTE_PROOF_TOKEN_BUDGET = 80_000;
export const NOTE_PROOF_MAX_FACTS = 12;
/** The one sentence that tells what a page says; the prompt asks for 120. */
// Cut: inside, the page's own words are one press away and are shown whole
const SAYS_MAX = 300;
export const NOTE_PROOF_MAX_FLUENCY = 5;

/** A note as stored: the two parts that are proofread, each on its own. */
export interface NoteText {
  summary: string;
  detail: string;
}
type Parts = readonly string[];

const ONLY_PICTURE = /^\s*(?:!\[\[[^\]\n]*\]\]|!\[[^\]\n]*\]\([^)\n]*\))\s*$/;
const HEADING = /^[ \t]{0,3}(#{1,6})[ \t]+(?![ \t])(.+(?:(?<![ \t#])|(?<=#)(?=[ \t]+#))|)[ \t]*(?:#+[ \t]*)?$/;
const LOG_NAMES = updateLogKeys();
const isSystemHeading = (name: string, sources: boolean): boolean =>
  LOG_NAMES.has(name.trim().toLocaleLowerCase()) ||
  isResearchNotesHeading(name) ||
  (!sources && isNewSourcesHeading(name));

/**
 * The prose of `text`: no code, picture lines, the credit line under a picture, full-text blocks, the program's source quotes, update
 * log or research notes;
 * `sources` keeps the sources sections too, and the footnote definitions (with their continuation lines) inside the skipped sections.
 */
function prose(text: string, sources: boolean): string {
  const lines = withoutSourceQuotes(withoutFullText(withoutEarlierText(text)).replace(/\r\n?/g, "\n")).split("\n");
  const code = fencedLines(lines);
  const kept: string[] = [];
  let skip = 0;
  let definition = false;
  lines.forEach((line, at) => {
    if (code[at]) return;
    const heading = HEADING.exec(line);
    if (heading) {
      if (skip && heading[1].length <= skip) skip = 0;
      if (!skip && isSystemHeading(heading[2], sources)) skip = heading[1].length;
    }
    const continues = definition && /^[ \t]+\S/.test(line);
    definition = DEFINITION.test(line) || continues || (definition && !line.trim());
    // The image step writes a picture, its caption and a credit line one under the other; the credit is the picture's, not a source of a fact.
    const credit = SOURCE_LINE.test(line) && ONLY_PICTURE.test(lines[at - 2] ?? "") && !!lines[at - 1]?.trim();
    if (credit || ONLY_PICTURE.test(line)) return;
    if (!skip || (sources && definition && line.trim())) kept.push(line);
  });
  return stripImageLines(kept.join("\n")).trim();
}

/**
 * What the proofreader reads of a note's Summary or Detail: prose only. Code and mermaid blocks, picture lines, the VAM full-text
 * blocks and the update log, research notes and sources sections are left out; they are not claims and are never quoted or edited.
 */
export const proofBody = (text: string): string => prose(text, false);

/** What a note cites: `proofBody` with its sources sections kept (footnote definitions, the source list), read only to find addresses. */
export const noteSourceText = (text: string): string => prose(text, true);

const zh = (language: ContentLanguage): boolean => instructionLanguageOf(language) === "zh";
const partsJson = (parts: Parts): string =>
  JSON.stringify(parts.map((text, at) => ({ chapter: at + 1, text })).filter(part => part.text));

export interface NoteProofRequest extends BookStepBase {
  /** `proofBody` of the Summary and of the Detail. */
  parts: Parts;
  sources: readonly ProofSource[];
  /** What the sentences cite, from the whole note (the proofreader's reply only names what it relied on). */
  citations: NoteCitations;
  /** Full web research: the sentences and table rows of the note, to be compared with its sources (core/source-check.ts). */
  cited?: readonly CitedSentence[];
  /** `cited` is one share of the note's sentences; another call compares the rest at the same time. */
  part?: true;
  /** 核對, pressed by the user: compare only (no contradictions, no wording), any page counts for any sentence, and pages may disagree. */
  alone?: true;
}

const checkItem = AI_BOOK_PROOF_SCHEMA.properties.checks.items;
export const NOTE_PROOF_SCHEMA = {
  ...AI_BOOK_PROOF_SCHEMA,
  properties: {
    ...AI_BOOK_PROOF_SCHEMA.properties,
    checks: {
      type: "array",
      items: {
        ...checkItem,
        properties: {
          ...Object.fromEntries(Object.entries(checkItem.properties).filter(([key]) => key !== "otherChapter")),
          kind: { type: "string", enum: [...AI_NOTE_CHECK_KINDS] },
          source_quote: { type: "string" }
        },
        required: [...checkItem.required.filter(key => key !== "otherChapter"), "source_quote"]
      }
    }
  }
};

/** The schema of a proofread that also compares each cited sentence with its source. */
export const NOTE_PROOF_FACTS_SCHEMA = {
  ...NOTE_PROOF_SCHEMA,
  properties: {
    ...NOTE_PROOF_SCHEMA.properties,
    facts: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          id: { type: "string" },
          verdict: { type: "string", enum: ["same", "different", "absent", "nothing", "found", "own"] },
          proofs: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              properties: { source: { type: "string" }, quote: { type: "string" } },
              required: ["source", "quote"]
            }
          },
          year: { type: "string" }
        },
        required: ["id", "verdict", "proofs", "year"]
      }
    }
  },
  required: [...NOTE_PROOF_SCHEMA.required, "facts"]
};

const factItem = NOTE_PROOF_FACTS_SCHEMA.properties.facts.items;
/** The schema of a 核對: pages may disagree with each other (`disputed`), and each answer says in one sentence what the page says. */
export const NOTE_CHECK_SCHEMA = {
  ...NOTE_PROOF_FACTS_SCHEMA,
  properties: {
    ...NOTE_PROOF_FACTS_SCHEMA.properties,
    facts: {
      type: "array",
      items: {
        ...factItem,
        properties: {
          ...factItem.properties,
          verdict: { type: "string", enum: [...factItem.properties.verdict.enum, "disputed"] },
          says: { type: "string" }
        },
        required: [...factItem.required, "says"]
      }
    }
  }
};

/** The `facts` of a reply; anything that is not an answer is left out. */
function answersOf(raw: string): SourceAnswer[] {
  const facts = parseJson(raw).facts;
  const out = new Map<string, SourceAnswer>();
  for (const entry of Array.isArray(facts) ? facts : []) {
    if (!entry || typeof entry !== "object") continue;
    const { id, verdict, proofs, year, says } = entry as Record<string, unknown>;
    if (typeof id !== "string" || typeof verdict !== "string" || out.has(id.trim())) continue;
    out.set(id.trim(), {
      id: id.trim(),
      verdict: verdict.trim(),
      proofs: (Array.isArray(proofs) ? proofs : []).slice(0, 8).flatMap(item => {
        const { source, quote } = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
        return typeof source === "string"
          ? [{ source: source.trim(), quote: typeof quote === "string" ? quote : "" }]
          : [];
      }),
      year: typeof year === "string" ? year : "",
      ...(typeof says === "string" && says.trim() ? { says: singleLine(says, SAYS_MAX) } : {})
    });
  }
  return [...out.values()];
}

/** A note proofread's reply: the proofread, and what each check (by id) copied from its source page (`source_quote`). */
export interface RawNoteProof extends RawAiProof {
  sourceQuotes: Map<string, string>;
  /** What it says of each cited sentence, when it was asked. */
  answers?: SourceAnswer[];
}

/** The `source_quote` of each check of a reply, by check id: one line, at most 500 characters; empty ones are left out. */
function sourceQuotesOf(raw: string): Map<string, string> {
  const out = new Map<string, string>();
  const checks = parseJson(raw).checks;
  if (!Array.isArray(checks)) return out;
  for (const entry of checks) {
    if (!entry || typeof entry !== "object") continue;
    const { id, source_quote: quote } = entry as Record<string, unknown>;
    if (typeof id !== "string" || typeof quote !== "string") continue;
    const line = quote.trim();
    if (line && line.length <= 500 && !/[\r\n]/.test(line) && !out.has(id.trim())) out.set(id.trim(), line);
  }
  return out;
}

const sourcesJson = (sources: readonly ProofSource[]): string =>
  JSON.stringify(
    sources.map(source => ({
      id: source.id,
      ...(source.url ? { url: source.url } : { path: source.path }),
      status: source.status,
      text: source.text
    }))
  );

const renderProof = (request: NoteProofRequest): string =>
  renderTemplate(zh(request.language) ? proofZh : proofEn, {
    languageInstruction: languageInstruction(request.language, request.parts.join("\n")),
    maxFacts: String(NOTE_PROOF_MAX_FACTS),
    maxFluency: String(NOTE_PROOF_MAX_FLUENCY),
    sources: sourcesJson(request.sources),
    parts: partsJson(request.parts)
  });

/** The proofread of one note: two text-only prompts' worth of data, no web (the program fetched the sources). */
export const noteProofStep: StepDefinition<NoteProofRequest, RawNoteProof> = {
  id: "research-proof.proof",
  version: 2,
  render: renderProof,
  schema: NOTE_PROOF_SCHEMA,
  policy: (prompt, request) => {
    if (!request.parts.some(text => text.trim())) fail("A note proofread needs the note text");
    overBudget(prompt, NOTE_PROOF_SCHEMA, NOTE_PROOF_TOKEN_BUDGET);
  },
  parse: raw => ({ ...parseAiProof(raw), sourceQuotes: sourceQuotesOf(raw) })
};

/**
 * The proofread of a full web research: each sentence is compared with the sources, and the note is read for sentences that
 * contradict each other or cannot be understood.
 */
export const noteFactsProofStep: StepDefinition<NoteProofRequest, RawNoteProof> = {
  id: "research-proof.proof-facts",
  version: 6,
  render: request => {
    const { cited = [], language, alone } = request;
    const json = zh(language) ? JSON_ZH : JSON_EN;
    const aside = alone ? [factsAloneZh, factsAloneEn] : request.part ? [factsPartZh, factsPartEn] : ["", ""];
    return renderTemplate(zh(language) ? factsZh : factsEn, {
      languageInstruction: languageInstruction(language, request.parts.join("\n")),
      output: claudeModelChoice(request.model)
        ? inLanguage(CLAUDE_STRUCTURED_OUTPUT, language)
        : alone
          ? json.replace(SHAPE, SHAPE_ALONE)
          : json,
      maxFluency: String(NOTE_PROOF_MAX_FLUENCY),
      part: aside[zh(language) ? 0 : 1],
      facts: JSON.stringify(
        cited.map(({ id, text, sources: from }) => ({ id, text, ...(from.length ? { sources: from } : {}) }))
      ),
      sources: sourcesJson(request.sources),
      parts: partsJson(request.parts)
    });
  },
  schema: NOTE_PROOF_FACTS_SCHEMA,
  policy: (prompt, request) => {
    if (!request.cited?.length) fail("No sentence to compare");
    overBudget(prompt, NOTE_PROOF_FACTS_SCHEMA, NOTE_PROOF_TOKEN_BUDGET);
  },
  parse: raw => ({ ...parseAiProof(raw), sourceQuotes: sourceQuotesOf(raw), answers: answersOf(raw) })
};

/** 核對: the same comparison, asked for by the user on a text that stands. */
export const noteCheckStep: StepDefinition<NoteProofRequest, RawNoteProof> = {
  ...noteFactsProofStep,
  id: "note-check.compare",
  version: 1,
  schema: NOTE_CHECK_SCHEMA,
  policy: (prompt, request) => {
    if (!request.cited?.length) fail("No sentence to compare");
    overBudget(prompt, NOTE_CHECK_SCHEMA, NOTE_PROOF_TOKEN_BUDGET);
  }
};

/** ok, problem and unverifiable are the proofreader's; not_checked is the program's: the evidence a verdict needs is not there. */
type NoteVerdict = AiVerdict | "not_checked";
/** `passages`: what the page says instead, found there by the program. `row`: the quote is a whole table row. */
export type NoteFixTarget = AiFixTarget & { passages?: string[]; row?: true };
export interface NoteProof {
  /** Fixable problems (never a not-checked one, never a quote holding a link). */
  targets: NoteFixTarget[];
  /** The ids of the targets that are only about wording (fluency): fixing them changes no fact. */
  wording: string[];
  /** Every problem of the reply, also the ones the program ignores (a quote that is not in the note, a repeated id); what is not fixed is left unchanged. */
  problems: number;
  /**
   * Every check of the reply that is unverifiable, fluency aside and without the writer's own view (a labelled inference, what the
   * research did not find; see core/own-view.ts): no source could hold those. Nothing is written to the note for them.
   */
  unverified: number;
  /** The sentences behind `unverified`, as quoted: for the console, so a card kept below 高 can be explained. */
  unverifiedQuotes: string[];
  /** Asked of a full web research: the sentences a page holds, the ones it was not confirmed for with what was answered, and how many state no fact. */
  compared?: {
    backed: (Backed & { answer: SourceAnswer })[];
    open: { sentence: CitedSentence; answer?: SourceAnswer }[];
    own: number;
  };
  /** The sentences behind `problems`, as quoted. */
  problemQuotes: string[];
  /** The ones among them that are about a fact, not about wording or about two sentences of the note. */
  factQuotes: string[];
  /** Sources not read completely (unreadable: not fetched, not allowed, failed, over the limit, not text or no content; cut: too long to send), and the ones with no address or document. */
  unreadable: number;
  /** Facts found right in exactly one web page that was read and that their sentence cites, with what the proofreader copied from it. Not yet checked against the page. */
  quotes: QuoteCandidate[];
}

const LINK_IN_QUOTE = /\[|\]\(|https?:\/\//;

/**
 * The program's reading of a reply: the checks that survive the quote rule (`reviewAiProof`), at most 12 facts/numbers/citations and 5
 * fluency problems may change the note. Evidence decides which problem may change it:
 * - a fact, number or citation problem needs a reply that names at least one source, every source it names and every citation of the
 *   sentence (resolved) read completely; a cut source never backs a change. A name is a source's id (S1, S2, …) or its address
 *   (compared in the form `safeHref` gives); a name that matches no source blocks.
 * - a line that cites nothing (the summary, a callout, a list under a cited sentence) is never changed for these or for a contradiction:
 *   nothing shows which source it rests on, and that one may not have been read (or, for `top`, is in the old text).
 * - a consistency problem needs the same, but no named source.
 * - a fluency problem needs none.
 * With `asked` (every sentence was compared) a fact problem goes by the comparison alone: the page says something else, or has what the
 * sentence calls not found, and the copied words stand on it. A link beside the sentence is not needed; one no page speaks of is only listed.
 * An unverifiable check changes nothing; it is only counted.
 */
export function reviewNoteProof(
  raw: RawAiProof & { sourceQuotes?: ReadonlyMap<string, string> },
  parts: Parts,
  sources: readonly ProofSource[],
  citations: NoteCitations,
  asked?: { cited: readonly CitedSentence[]; answers: readonly SourceAnswer[] }
): NoteProof {
  const passagesOf = new Map<string, ReturnType<typeof betterSaid>>();
  const review = reviewAiProof(raw, {
    body: [...parts],
    kinds: AI_NOTE_CHECK_KINDS,
    keepName: name => safeHref(name) ?? (name.trim() || undefined)
  });
  const kept: { check: AiCheck; verdict: NoteVerdict }[] = [];
  let facts = 0;
  let fluency = 0;
  const named = (name: string): ProofSource | undefined =>
    sources.find(
      source =>
        source.id === name || (!!source.url && webUrlKey(safeHref(source.url) ?? source.url) === webUrlKey(name))
    );
  const quotes: QuoteCandidate[] = [];
  for (const check of review.checks) {
    const copied = raw.sourceQuotes?.get(check.id);
    if (
      copied &&
      check.verdict === "ok" &&
      (check.kind === "fact" || check.kind === "number" || check.kind === "citation")
    ) {
      // One web page, read whole, that the sentence itself cites: the fact rests on that page alone.
      const page = check.sources.length === 1 ? named(check.sources[0]) : undefined;
      const cited = citations.of(check.chapter ?? 1, check.quote);
      if (page?.url && page.status === "read" && !cited.unresolved && sourcesOf(cited, sources).includes(page))
        quotes.push({ chapter: check.chapter ?? 1, claim: check.quote, url: page.url, page: page.text, copied });
    }
    if (check.kind === "fluency") {
      if (check.verdict === "problem" && ++fluency <= NOTE_PROOF_MAX_FLUENCY) kept.push({ check, verdict: "problem" });
      continue;
    }
    if (check.verdict !== "problem" || ++facts > NOTE_PROOF_MAX_FACTS) continue;
    if (asked && check.kind !== "consistency") {
      const better = betterSaid(check.chapter ?? 1, check.quote, asked.cited, asked.answers, sources);
      // The passage is what it is put right from, also when the proofreader left the sentence for the reader.
      const { why: _why, ...rest } = check;
      if (better.passages.length) kept.push({ check: { ...rest, fixable: true }, verdict: "problem" });
      passagesOf.set(check.id, better);
      continue;
    }
    const cited = citations.of(check.chapter ?? 1, check.quote);
    const resolved = sourcesOf(cited, sources);
    const backs = (source: ProofSource | undefined): boolean => source?.status === "read";
    const names = check.sources.map(named);
    const evidence =
      !cited.unresolved &&
      resolved.length > 0 &&
      resolved.every(backs) &&
      (check.kind === "consistency" || (names.length > 0 && names.every(backs)));
    if (evidence) kept.push({ check, verdict: "problem" });
  }
  const unverified = raw.checks.filter(
    check =>
      check.verdict === "unverifiable" &&
      check.kind !== "fluency" &&
      sentenceKind(check.quote, parts.join("\n")) !== "own"
  );
  const problems = raw.checks.filter(check => check.verdict === "problem");
  return {
    targets: fixTargetsOf(kept.map(item => item.check))
      .map(target => {
        const better = passagesOf.get(target.id);
        if (!better) return target;
        const { passages, row } = better;
        return { ...target, passages, ...(row ? { quote: row, row: true as const } : {}) };
      })
      .filter(target => !LINK_IN_QUOTE.test(target.quote)),
    wording: kept.filter(item => item.check.kind === "fluency").map(item => item.check.id),
    problems: problems.length,
    problemQuotes: problems.map(check => check.quote),
    factQuotes: problems
      .filter(check => check.kind !== "fluency" && check.kind !== "consistency")
      .map(check => check.quote),
    unverified: unverified.length,
    unverifiedQuotes: unverified.map(check => check.quote),
    unreadable: sources.filter(source => source.status !== "read").length + citations.unplaced,
    quotes
  };
}

/** `proof` with what the reply says of each cited sentence, as far as the program finds it on the page. Only these count as unverified. */
export function compareCited(
  proof: NoteProof,
  cited: readonly CitedSentence[],
  answers: readonly SourceAnswer[],
  sources: readonly ProofSource[]
): NoteProof {
  const compared: NonNullable<NoteProof["compared"]> = { backed: [], open: [], own: 0 };
  for (const sentence of cited) {
    const answer = answers.find(item => item.id === sentence.id);
    const backed = backedBy(sentence, answer, sources);
    if (backed && answer) compared.backed.push({ ...backed, answer });
    else if (answer?.verdict === "own") compared.own++;
    else compared.open.push({ sentence, ...(answer ? { answer } : {}) });
  }
  // One reported as a problem too is counted there.
  const unverifiedQuotes = compared.open
    .map(item => namedAs(item.sentence.raw))
    .filter(raw => !proof.problemQuotes.some(quote => raw.includes(quote)));
  return { ...proof, compared, unverified: unverifiedQuotes.length, unverifiedQuotes };
}

export interface NoteRun {
  signal: AbortSignal;
  admission?: AdmissionContext;
  /** One limit for the call; the caller shares one limit between the proofread and the fix. */
  timeoutMs?: number;
}

/** Counts and sizes of the sources one proofread sends (no content), for the usage record. */
export function proofSourceSizes(sources: readonly ProofSource[]): UsageSources {
  const size = (text: string): number => JSON.stringify(text).length - 2;
  const sum = { read: 0, cut: 0, unreadable: 0, chars: 0, cutChars: 0 };
  for (const source of sources) {
    if (source.status === "read") {
      sum.read++;
      sum.chars += size(source.text);
    } else if (source.status === "cut") {
      sum.cut++;
      sum.cutChars += size(source.page ?? "");
    } else sum.unreadable++;
  }
  return sum;
}

/** One text-only proofread call and its reply. */
function askNoteProof(aiCalls: AiCalls, request: NoteProofRequest, run: NoteRun): Promise<RawNoteProof> {
  const step = request.alone ? noteCheckStep : request.cited?.length ? noteFactsProofStep : noteProofStep;
  const prepared = prepareStep(step, request);
  return aiCalls.run(
    prepared,
    textOnlyCall(request, run, {
      topic: request.alone ? "Note check" : "Card research proofread",
      taskName: "research-proof",
      task: { ...(run.timeoutMs ? { timeoutMs: run.timeoutMs } : {}) },
      sources: proofSourceSizes(request.sources)
    }),
    raw => prepared.parse(raw)
  );
}

/**
 * The proofread of a note. The proofreader has no web tool, so what it knows of the sources is what `sources` holds. A note with many
 * sentences to compare is shared between two calls at the same time; one that fails or a stop ends both, as with a single call.
 */
export async function runNoteProof(aiCalls: AiCalls, request: NoteProofRequest, run: NoteRun): Promise<NoteProof> {
  const { cited = [], parts, sources, citations } = request;
  if (!cited.length) return reviewNoteProof(await askNoteProof(aiCalls, request, run), parts, sources, citations);
  const groups = proofGroups(cited, sources);
  const own = new AbortController();
  const stop = (): void => own.abort();
  if (run.signal.aborted) stop();
  run.signal.addEventListener("abort", stop, { once: true });
  const calls = groups.map((group, at) =>
    askNoteProof(
      aiCalls,
      { ...request, ...group, ...(at ? { part: true as const } : {}) },
      { ...run, signal: own.signal }
    )
  );
  let replies: RawNoteProof[];
  try {
    replies = await Promise.all(calls);
  } catch (error) {
    stop();
    await Promise.allSettled(calls);
    throw error;
  } finally {
    run.signal.removeEventListener("abort", stop);
  }
  const reply = joinProofReplies(replies, groups);
  const answers = reply.answers ?? [];
  const proof = reviewNoteProof(reply, parts, sources, citations, { cited, answers });
  return compareCited(proof, cited, answers, sources);
}

/**
 * 核對: what the pages say of each sentence, in one call or two at the same time. Every call gets every page, for a sentence may stand on
 * a page it does not cite. One that fails leaves the answers of the other: `left` are the sentences nobody answered for, `error` why.
 */
export async function runNoteCheck(
  aiCalls: AiCalls,
  request: NoteProofRequest,
  run: NoteRun
): Promise<{ answers: SourceAnswer[]; left: CitedSentence[]; error?: unknown }> {
  const { cited = [] } = request;
  const half = cited.length < SPLIT_SENTENCES ? cited.length : Math.ceil(cited.length / MAX_PROOF_GROUPS);
  const groups: CitedSentence[][] = [];
  for (let at = 0; at < cited.length; at += half) groups.push(cited.slice(at, at + half));
  const replies = await Promise.allSettled(
    groups.map(group => askNoteProof(aiCalls, { ...request, cited: group, alone: true }, run))
  );
  const answers: SourceAnswer[] = [];
  let error: unknown;
  replies.forEach((reply, at) => {
    if (reply.status === "rejected") return void (error ??= reply.reason);
    const own = new Set(groups[at].map(sentence => sentence.id));
    answers.push(...(reply.value.answers ?? []).filter(answer => own.has(answer.id)));
  });
  const told = new Set(answers.map(answer => answer.id));
  return {
    answers,
    left: cited.filter(sentence => !told.has(sentence.id)),
    ...(error === undefined ? {} : { error })
  };
}

export interface NoteFixRequest extends BookStepBase {
  parts: Parts;
  targets: readonly NoteFixTarget[];
}

export const NOTE_FIX_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    edits: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          id: { type: "string" },
          chapter: { type: "integer", minimum: 1 },
          quote: { type: "string" },
          replacement: { type: "string" }
        },
        required: ["id", "chapter", "quote", "replacement"]
      }
    }
  },
  required: ["edits"]
};

/** The fix of the quoted problem sentences only: one text-only call. */
export const noteFixStep: StepDefinition<NoteFixRequest, RawAiEdit[]> = {
  id: "research-proof.fix",
  version: 2,
  render: request =>
    renderTemplate(zh(request.language) ? fixZh : fixEn, {
      languageInstruction: languageInstruction(request.language, request.parts.join("\n")),
      problems: JSON.stringify(
        request.targets.map(target => ({
          id: target.id,
          chapter: target.chapter ?? 1,
          quote: target.quote,
          problem: singleLine(target.problem, 300),
          suggestion: singleLine(target.suggestion, 300),
          ...(target.passages ? { passages: target.passages } : {})
        }))
      ),
      parts: partsJson(request.parts)
    }),
  schema: NOTE_FIX_SCHEMA,
  policy: (prompt, request) => {
    if (!request.targets.length) fail("A fix needs a problem to repair");
    overBudget(prompt, NOTE_FIX_SCHEMA);
  },
  parse: raw => parseAiFix(raw)
};

export async function runNoteFix(aiCalls: AiCalls, request: NoteFixRequest, run: NoteRun): Promise<RawAiEdit[]> {
  const prepared = prepareStep(noteFixStep, request);
  return aiCalls.run(
    prepared,
    textOnlyCall(request, run, {
      topic: "Card research proofread fix",
      taskName: "research-proof",
      task: { ...(run.timeoutMs ? { timeoutMs: run.timeoutMs } : {}) }
    }),
    raw => prepared.parse(raw)
  );
}

const ZH_NUMERALS = /[〇零一二兩两三四五六七八九十百千萬万億亿半]/g;
const figures = (text: string): string => JSON.stringify([numbersIn(text), text.match(ZH_NUMERALS) ?? []]);

/** A replacement adds nothing: it stays near the length of its quote (longer when it is put right from a passage) and every number in it is already in the quote, the problem text or the passages of the page. A wording fix keeps the quote's numbers, also the ones in Chinese numerals, in their order. */
export function addsNothing(edit: RawAiEdit, target: NoteFixTarget, wording: boolean): boolean {
  // What a page says on whom and when it holds takes more words than the wrong sentence had.
  const room = target.passages ? target.quote.length * 2 + 60 : target.quote.length * 1.5 + 20;
  if (edit.replacement.length > room) return false;
  if (target.row && !rowPutRight(target.quote, edit.replacement)) return false;
  if (wording) return figures(edit.replacement) === figures(target.quote);
  const known = new Set(
    numbersIn([target.quote, target.problem, target.suggestion, ...(target.passages ?? [])].join("\n"))
  );
  return numbersIn(edit.replacement).every(number => known.has(number));
}

export interface NoteProofApplied extends NoteText {
  fixed: number;
}

/**
 * The note after the fix, as text; nothing is written here. `note` is the stored Summary and Detail, `shown` what the proofreader saw
 * (`proofBody`). An edit counts only for a target of this proofread, with exactly its quote, and adds nothing (`addsNothing`);
 * `applyAiEdits` still refuses a quote that is not in the stored text exactly once, a changed link or picture, and program syntax.
 */
export function applyNoteProof(
  note: NoteText,
  shown: Parts,
  proof: NoteProof,
  edits: readonly RawAiEdit[],
  /** The passages of the user's own sentences, which stay as they are. */
  theirs?: (passage: string) => boolean
): NoteProofApplied {
  const texts = [note.summary, note.detail];
  let fixed = 0;
  for (const chapter of [1, 2]) {
    const targets = proof.targets.filter(target => (target.chapter ?? 1) === chapter);
    const valid = edits.filter(edit => {
      const target = targets.find(item => item.id === edit.id);
      return !!target && edit.quote === target.quote && addsNothing(edit, target, proof.wording.includes(target.id));
    });
    const result = applyAiEdits(texts[chapter - 1], targets, valid, {
      shown: shown[chapter - 1],
      percent: true,
      brackets: true,
      ...(theirs ? { theirs } : {})
    });
    texts[chapter - 1] = result.text;
    fixed += result.applied;
  }
  return { summary: texts[0], detail: texts[1], fixed };
}

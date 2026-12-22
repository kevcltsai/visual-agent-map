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
import { onlyNamesGap, saysOnlyGap, sentenceKind } from "../../own-view";
import { pageHolds, withoutSourceQuotes, type QuoteCandidate } from "../../source-quotes";
import { prepareStep, renderTemplate, type StepDefinition } from "../../step-runner";
import { AI_BOOK_PROOF_SCHEMA, parseAiProof } from "../book-pipeline/ai-proof";
import { parseAiFix } from "../book-pipeline/ai-fix";
import { fail, languageInstruction, overBudget, parseJson, type BookStepBase } from "../book-pipeline/base";
import { textOnlyCall } from "../book-pipeline/run";
import { DEFINITION, sourcesOf, type Cited, type NoteCitations } from "./citations";
import type { ProofSource } from "./sources";
import type { UsageSources } from "../../ai-usage-store";
import { statedFacts } from "../../unread-recheck";
import { QUOTE_MAX, tellsSomething } from "../../sentence-proof";
import { backs as figuresBack } from "../../figure-backing";
import {
  FIGURE_RECORDS_MAX,
  figureProof,
  gapPassage,
  leadOf,
  pageOfText,
  sentenceAround,
  UNSEARCHED,
  type FigureProof,
  type FigureRecord
} from "../../figure-records";
import factsEn from "./facts.en.md";
import factsZh from "./facts.zh.md";
import fixEn from "./fix.en.md";
import fixZh from "./fix.zh.md";
import proofEn from "./proof.en.md";
import proofZh from "./proof.zh.md";

export const NOTE_PROOF_MAX_FACTS = 12;
export const NOTE_PROOF_MAX_FLUENCY = 5;
/** At most this many sentences are put to the proofread one by one; what is past it has no answer, so it stays open. */
export const NOTE_PROOF_MAX_ANSWERS = 80;

/** A note as stored: the two parts that are proofread, each on its own. */
export interface NoteText {
  summary: string;
  detail: string;
}
type Parts = readonly [string, string];

const ONLY_PICTURE = /^\s*(?:!\[\[[^\]\n]*\]\]|!\[[^\]\n]*\]\([^)\n]*\))\s*$/;
const HEADING = /^[ \t]{0,3}(#{1,6})[ \t]+(.*?)[ \t]*#*[ \t]*$/;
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
  const lines = withoutSourceQuotes(withoutFullText(text).replace(/\r\n?/g, "\n")).split("\n");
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
  /** Full web research: the sentences that each need an answer. */
  facts?: readonly NoteFact[];
  /** Where numbers stand on the pages, as the look-up wrote them down and the program found them there (`proofRecords`). */
  records?: readonly ProofRecord[];
}

/** One number of a source, with the page's own words that say what it is: a proof the program has already compared with the page. */
export interface ProofRecord extends FigureProof {
  id: string;
  /** The id of its source. */
  source: string;
}

/** What the records may add to the prompt, in characters. */
const RECORDS_MAX_CHARS = 12_000;

/** The records whose number, subject and place are right on a page that was read whole; the others are dropped. */
export function proofRecords(records: readonly FigureRecord[], sources: readonly ProofSource[]): ProofRecord[] {
  const out: ProofRecord[] = [];
  const pages = new Map<ProofSource, ReturnType<typeof pageOfText>>();
  let room = RECORDS_MAX_CHARS;
  for (const record of records) {
    const source = sources.find(
      item => item.url && item.status === "read" && webUrlKey(item.url) === webUrlKey(record.url)
    );
    if (!source) continue;
    if (!pages.has(source)) pages.set(source, pageOfText(source.text));
    const proof = figureProof(pages.get(source)!, record);
    if (!proof || out.some(item => item.source === source.id && item.text === proof.text)) continue;
    room -= proof.text.length;
    if (room < 0 || out.length >= FIGURE_RECORDS_MAX) break;
    out.push({ id: `R${out.length + 1}`, source: source.id, ...proof });
  }
  return out;
}

/** One sentence or table row of the note the proofread must answer for. */
export interface NoteFact {
  id: string;
  chapter: number;
  text: string;
  /** The line of the note it stands in, where its sources are written. */
  line: string;
  /** As the note writes it, its own sources included. */
  raw: string;
  /** The header of the table it is a row of: the units of its numbers may stand there. */
  header?: string;
}

/** What a full web research asks the proofread about, sentence by sentence: the program lists them, so none can be passed over in silence. */
export const noteFacts = (parts: Parts): NoteFact[] => everyFact(parts).slice(0, NOTE_PROOF_MAX_ANSWERS);
const everyFact = (parts: Parts): NoteFact[] =>
  parts
    .flatMap((text, at) => statedFacts(text).map(fact => ({ chapter: at + 1, ...fact })))
    .map((fact, at) => ({ id: `F${at + 1}`, ...fact }));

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

/** The schema of a proofread that answers for every listed sentence. */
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
          verdict: { type: "string", enum: ["ok", "problem", "unverifiable", "gap"] },
          proofs: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              properties: { source: { type: "string" }, quote: { type: "string" } },
              required: ["source", "quote"]
            }
          },
          terms: { type: "array", items: { type: "string" } }
        },
        required: ["id", "verdict", "proofs", "terms"]
      }
    }
  },
  required: [...NOTE_PROOF_SCHEMA.required, "facts"]
};

/** The proofread's answer for one listed sentence, with the page sentences it rests on. */
export interface FactAnswer {
  id: string;
  verdict: string;
  proofs: { source: string; quote: string }[];
  /** For a gap: the words, in the pages' language, that a passage with the answer would have. */
  terms: string[];
}

/** The `facts` of a reply; anything that is not an answer is left out, and what is left out has no answer. */
function answersOf(raw: string): FactAnswer[] | undefined {
  const facts = parseJson(raw).facts;
  if (!Array.isArray(facts)) return undefined;
  const out = new Map<string, FactAnswer>();
  for (const entry of facts) {
    if (!entry || typeof entry !== "object") continue;
    const { id, verdict, proofs, terms } = entry as Record<string, unknown>;
    if (typeof id !== "string" || typeof verdict !== "string" || out.has(id.trim())) continue;
    out.set(id.trim(), {
      id: id.trim(),
      verdict: verdict.trim(),
      proofs: (Array.isArray(proofs) ? proofs : []).slice(0, 4).flatMap(item => {
        const { source, quote } = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
        return typeof source === "string" && typeof quote === "string" ? [{ source: source.trim(), quote }] : [];
      }),
      terms: (Array.isArray(terms) ? terms : []).filter((term): term is string => typeof term === "string").slice(0, 8)
    });
  }
  return [...out.values()];
}

/** A note proofread's reply: the proofread, and what each check (by id) copied from its source page (`source_quote`). */
export interface RawNoteProof extends RawAiProof {
  sourceQuotes: Map<string, string>;
  /** Absent: the reply answers for no listed sentence. */
  answers?: FactAnswer[];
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

/** The proofread of one note: two text-only prompts' worth of data, no web (the program fetched the sources). */
export const noteProofStep: StepDefinition<NoteProofRequest, RawNoteProof> = {
  id: "research-proof.proof",
  version: 2,
  render: request =>
    renderTemplate(zh(request.language) ? proofZh : proofEn, {
      languageInstruction: languageInstruction(request.language, request.parts.join("\n")),
      maxFacts: String(NOTE_PROOF_MAX_FACTS),
      maxFluency: String(NOTE_PROOF_MAX_FLUENCY),
      sources: JSON.stringify(
        request.sources.map(source => ({
          id: source.id,
          ...(source.url ? { url: source.url } : { path: source.path }),
          status: source.status,
          text: source.text
        }))
      ),
      parts: partsJson(request.parts)
    }),
  schema: NOTE_PROOF_SCHEMA,
  policy: (prompt, request) => {
    if (!request.parts.some(text => text.trim())) fail("A note proofread needs the note text");
    overBudget(prompt, NOTE_PROOF_SCHEMA);
  },
  parse: raw => ({ ...parseAiProof(raw), sourceQuotes: sourceQuotesOf(raw) })
};

/** The proofread of a full web research: the same, and an answer for every sentence the program lists. */
export const noteFactsProofStep: StepDefinition<NoteProofRequest, RawNoteProof> = {
  ...noteProofStep,
  id: "research-proof.proof-facts",
  version: 2,
  render: request =>
    `${noteProofStep.render(request)}\n\n${renderTemplate(zh(request.language) ? factsZh : factsEn, {
      facts: JSON.stringify((request.facts ?? []).map(({ id, chapter, text }) => ({ id, chapter, text }))),
      records: JSON.stringify((request.records ?? []).map(({ id, source, text }) => ({ id, source, text })))
    })}`,
  schema: NOTE_PROOF_FACTS_SCHEMA,
  policy: (prompt, request) => {
    if (!request.facts?.length) fail("No sentences to answer for");
    noteProofStep.policy?.(prompt, request);
    overBudget(prompt, NOTE_PROOF_FACTS_SCHEMA);
  },
  parse: raw => ({ ...parseAiProof(raw), sourceQuotes: sourceQuotesOf(raw), answers: answersOf(raw) })
};

/** ok, problem and unverifiable are the proofreader's; not_checked is the program's: the evidence a verdict needs is not there. */
type NoteVerdict = AiVerdict | "not_checked";
export interface NoteProof {
  /** Fixable problems (never a not-checked one, never a quote holding a link). */
  targets: AiFixTarget[];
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
  /** The sentences the proofread found right, as quoted. */
  rightQuotes: string[];
  /** The proofread was asked about every sentence: `rightQuotes` are then the ones whose proof the program found on the page. */
  answered: boolean;
  /** The sentences behind `problems`, as quoted. */
  problemQuotes: string[];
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
 * An unverifiable check changes nothing; it is only counted.
 */
export function reviewNoteProof(
  raw: RawAiProof & { sourceQuotes?: ReadonlyMap<string, string>; answers?: readonly FactAnswer[] },
  parts: Parts,
  sources: readonly ProofSource[],
  citations: NoteCitations,
  listed: readonly NoteFact[] = [],
  records: readonly ProofRecord[] = []
): NoteProof {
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
  // A sentence is right only when the program finds the proof itself: every copied sentence word for word on a page it read, one the
  // sentence cites when it cites any (its line's sources when it has none of its own), and every figure of the sentence in them.
  const answers = new Map((raw.answers ?? []).map(answer => [answer.id, answer]));
  const proven = listed.filter(fact => {
    const answer = answers.get(fact.id);
    const itself = citations.in(fact.raw);
    const cites = (cited: Cited): boolean => cited.unresolved || cited.urls.length + cited.docs.length > 0;
    if (answer?.verdict === "gap") {
      if (cites(itself) || !(saysOnlyGap(fact.text) || onlyNamesGap(fact.text))) return false;
      // "Not found" is looked for by the program too: a page that has the words may well have the answer, and so may one nobody could read.
      const pages = sources.map(source => (source.status === "read" ? source.text : (source.page ?? "")));
      const passage = pages.every(Boolean) ? gapPassage(pages, answer.terms) : UNSEARCHED;
      // Only which sentence: a passage may come from the user's own document.
      if (passage) console.debug("VAM gap doubted", { id: fact.id, unsearched: passage === UNSEARCHED });
      return !passage;
    }
    if (answer?.verdict !== "ok" || !answer.proofs.length) return false;
    const cited = cites(itself) ? itself : citations.of(fact.chapter, fact.line);
    if (cited.unresolved) return false;
    const own = sourcesOf(cited, sources);
    const noted = answer.proofs.map(proof => records.find(record => record.id === proof.source));
    const pages = answer.proofs.map((proof, at) => {
      const page = named(noted[at]?.source ?? proof.source);
      if (page?.status !== "read" || (own.length && !own.includes(page))) return undefined;
      if (noted[at]) return page;
      return proof.quote.length <= QUOTE_MAX && pageHolds(page.text, proof.quote) ? page : undefined;
    });
    if (pages.some(page => !page) || !answer.proofs.some((proof, at) => noted[at] || tellsSomething(proof.quote)))
      return false;
    const quoted = answer.proofs.filter((_proof, at) => !noted[at]).map(proof => proof.quote);
    const recorded = [...new Set(noted.flatMap(record => record ?? []))];
    const around = { header: fact.header, lead: leadOf(fact.line) };
    if (!figuresBack(fact.raw, quoted, recorded, around)) {
      // Copied too short to show the year or the name: once more with the page's whole sentences around the copied words.
      const whole = answer.proofs.map((proof, at) => (noted[at] ? [] : sentenceAround(pages[at]!.text, proof.quote)));
      if (
        whole.some(sentences => !sentences) ||
        !figuresBack(
          fact.raw,
          whole.flatMap(item => item ?? []),
          recorded,
          around
        )
      )
        return false;
    }
    const shown = noted[0] ? noted[0].words : answer.proofs[0].quote;
    if (answer.proofs.length === 1 && pages[0]!.url && shown)
      quotes.push({
        chapter: fact.chapter,
        claim: fact.text,
        url: pages[0]!.url,
        page: pages[0]!.text,
        copied: shown
      });
    return true;
  });
  // A sentence that stands twice (another source, another table) is right only when it is right in every place.
  const settled = new Set(proven.map(fact => fact.id));
  const elsewhere = new Set(
    listed.length
      ? everyFact(parts)
          .filter(fact => !settled.has(fact.id))
          .map(fact => fact.text)
      : []
  );
  // Said to be nowhere in the sources: worth another look, as an unverifiable check is.
  const nowhere = listed
    .filter(fact => answers.get(fact.id)?.verdict === "unverifiable")
    .map(fact => fact.text)
    .filter(text => !unverified.some(check => check.quote.includes(text) || text.includes(check.quote)));
  return {
    targets: fixTargetsOf(kept.map(item => item.check)).filter(target => !LINK_IN_QUOTE.test(target.quote)),
    wording: kept.filter(item => item.check.kind === "fluency").map(item => item.check.id),
    problems: problems.length,
    problemQuotes: problems.map(check => check.quote),
    rightQuotes: listed.length
      ? proven.map(fact => fact.text).filter(text => !elsewhere.has(text))
      : raw.checks.filter(check => check.verdict === "ok" && check.kind !== "fluency").map(check => check.quote),
    answered: listed.length > 0,
    unverified: unverified.length + nowhere.length,
    unverifiedQuotes: [...unverified.map(check => check.quote), ...nowhere],
    unreadable: sources.filter(source => source.status !== "read").length + citations.unplaced,
    quotes
  };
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

/** One text-only proofread call. The proofreader has no web tool, so what it knows of the sources is what `sources` holds. */
export async function runNoteProof(aiCalls: AiCalls, request: NoteProofRequest, run: NoteRun): Promise<NoteProof> {
  const prepared = prepareStep(request.facts?.length ? noteFactsProofStep : noteProofStep, request);
  return aiCalls.run(
    prepared,
    textOnlyCall(request, run, {
      topic: "Card research proofread",
      taskName: "research-proof",
      task: { ...(run.timeoutMs ? { timeoutMs: run.timeoutMs } : {}) },
      sources: proofSourceSizes(request.sources)
    }),
    raw =>
      reviewNoteProof(
        prepared.parse(raw),
        request.parts,
        request.sources,
        request.citations,
        request.facts,
        request.records
      )
  );
}

export interface NoteFixRequest extends BookStepBase {
  parts: Parts;
  targets: readonly AiFixTarget[];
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
  version: 1,
  render: request =>
    renderTemplate(zh(request.language) ? fixZh : fixEn, {
      languageInstruction: languageInstruction(request.language, request.parts.join("\n")),
      problems: JSON.stringify(
        request.targets.map(target => ({
          id: target.id,
          chapter: target.chapter ?? 1,
          quote: target.quote,
          problem: singleLine(target.problem, 300),
          suggestion: singleLine(target.suggestion, 300)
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

/** A replacement adds nothing: it stays near the length of its quote and every number in it is already in the quote or the problem text. A wording fix keeps the quote's numbers, also the ones in Chinese numerals, in their order. */
function addsNothing(edit: RawAiEdit, target: AiFixTarget, wording: boolean): boolean {
  if (edit.replacement.length > target.quote.length * 1.5 + 20) return false;
  if (wording) return figures(edit.replacement) === figures(target.quote);
  const known = new Set(numbersIn(`${target.quote}\n${target.problem}\n${target.suggestion}`));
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
  edits: readonly RawAiEdit[]
): NoteProofApplied {
  const texts = [note.summary, note.detail];
  let fixed = 0;
  for (const chapter of [1, 2]) {
    const targets = proof.targets.filter(target => (target.chapter ?? 1) === chapter);
    const valid = edits.filter(edit => {
      const target = targets.find(item => item.id === edit.id);
      return !!target && edit.quote === target.quote && addsNothing(edit, target, proof.wording.includes(target.id));
    });
    const result = applyAiEdits(texts[chapter - 1], targets, valid, { shown: shown[chapter - 1] });
    texts[chapter - 1] = result.text;
    fixed += result.applied;
  }
  return { summary: texts[0], detail: texts[1], fixed };
}

import type { AdmissionContext } from "../../admission";
import { isNewSourcesHeading, isResearchNotesHeading } from "../../../ai/section-aliases";
import { fencedLines } from "../../../ai/markdown-blocks";
import { instructionLanguageOf, NOTE_LANGUAGES, translate, translateNote, type ContentLanguage } from "../../../i18n";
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
import { stepEffort } from "../../provider-step-runner";
import { prepareStep, renderTemplate, type StepDefinition } from "../../step-runner";
import { AI_BOOK_PROOF_SCHEMA, parseAiProof } from "../book-pipeline/ai-proof";
import { parseAiFix } from "../book-pipeline/ai-fix";
import { fail, languageInstruction, overBudget, type BookStepBase } from "../book-pipeline/base";
import { planFailMessage } from "../book-pipeline/run";
import { DEFINITION, sourcesOf, type NoteCitations } from "./citations";
import type { ProofSource } from "./sources";
import fixEn from "./fix.en.md";
import fixZh from "./fix.zh.md";
import proofEn from "./proof.en.md";
import proofZh from "./proof.zh.md";

export const NOTE_PROOF_MAX_FACTS = 12;
export const NOTE_PROOF_MAX_FLUENCY = 5;

/** A note as stored: the two parts that are proofread, each on its own. */
export interface NoteText {
  summary: string;
  detail: string;
}
type Parts = readonly [string, string];

const ONLY_PICTURE = /^\s*(?:!\[\[[^\]\n]*\]\]|!\[[^\]\n]*\]\([^)\n]*\))\s*$/;
const HEADING = /^[ \t]{0,3}(#{1,6})[ \t]+(.*?)[ \t]*#*[ \t]*$/;
const LOG_NAMES = new Set(NOTE_LANGUAGES.map(locale => translate(locale, "detail.update_log").toLocaleLowerCase()));
const isSystemHeading = (name: string, sources: boolean): boolean =>
  LOG_NAMES.has(name.trim().toLocaleLowerCase()) ||
  isResearchNotesHeading(name) ||
  (!sources && isNewSourcesHeading(name));

/**
 * The prose of `text`: no code, picture lines, the credit line under a picture, full-text blocks, update log or research notes;
 * `sources` keeps the sources sections too, and the footnote definitions (with their continuation lines) inside the skipped sections.
 */
function prose(text: string, sources: boolean): string {
  const lines = withoutFullText(text).replace(/\r\n?/g, "\n").split("\n");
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
          kind: { type: "string", enum: [...AI_NOTE_CHECK_KINDS] }
        },
        required: checkItem.required.filter(key => key !== "otherChapter")
      }
    }
  }
};

/** The proofread of one note: two text-only prompts' worth of data, no web (the program fetched the sources). */
export const noteProofStep: StepDefinition<NoteProofRequest, RawAiProof> = {
  id: "research-proof.proof",
  version: 1,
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
  parse: raw => parseAiProof(raw)
};

/** ok, problem and unverifiable are the proofreader's; not_checked is the program's: the evidence a verdict needs is not there. */
type NoteVerdict = AiVerdict | "not_checked";
export interface NoteProof {
  /** Fixable problems (never a not-checked one, never a quote holding a link). */
  targets: AiFixTarget[];
  /** The ids of the targets that are only about wording (fluency): fixing them changes no fact. */
  wording: string[];
  /** Sentences the program may mark: unverifiable facts, numbers and citations, only on positive evidence. */
  unverifiable: AiCheck[];
  /** Sources not read completely (unreadable: not fetched, not allowed, failed, over the limit, not text or no content; cut: too long to send). */
  unreadable: number;
  /** Problems the proofreader reported that the program dropped for lack of evidence (a source not read completely, not named, not resolved). */
  dropped: number;
}

const LINK_IN_QUOTE = /\[|\]\(|https?:\/\//;

/**
 * The program's reading of a reply: the checks that survive the quote rule (`reviewAiProof`), at most 12 facts/numbers/citations and 5
 * fluency problems. Evidence decides what a fact, number or citation check may do; contradictions and fluency need none.
 * - unverifiable is kept (the sentence may be marked) only when its citations are all resolved and every one is a source read completely
 *   (at least one), or it cites nothing and the note has sources and all of them were read completely. Else it is not_checked.
 * - problem is kept (the sentence may be changed) only when the reply names at least one source and every source it names, and every
 *   citation of the sentence (resolved), was read completely; a cut source never backs a mark or a change. Else it is not_checked.
 *   A name is a source's id (S1, S2, …) or its address (compared in the form `safeHref` gives); a name that matches no source blocks.
 */
export function reviewNoteProof(
  raw: RawAiProof,
  parts: Parts,
  sources: readonly ProofSource[],
  citations: NoteCitations
): NoteProof {
  const review = reviewAiProof(raw, {
    body: [...parts],
    kinds: AI_NOTE_CHECK_KINDS,
    keepName: name => safeHref(name) ?? (name.trim() || undefined)
  });
  const kept: { check: AiCheck; verdict: NoteVerdict }[] = [];
  let facts = 0;
  let fluency = 0;
  let dropped = 0;
  for (const check of review.checks) {
    if (check.kind === "fluency") {
      if (check.verdict === "problem" && ++fluency <= NOTE_PROOF_MAX_FLUENCY) kept.push({ check, verdict: "problem" });
      continue;
    }
    if (++facts > NOTE_PROOF_MAX_FACTS) continue;
    let verdict: NoteVerdict = check.verdict;
    if (verdict !== "ok" && check.kind !== "consistency") {
      const cited = citations.of(check.chapter ?? 1, check.quote);
      const resolved = sourcesOf(cited, sources);
      const backs = (source: ProofSource | undefined): boolean => source?.status === "read";
      const named = check.sources.map(name =>
        sources.find(
          source =>
            source.id === name || (!!source.url && webUrlKey(safeHref(source.url) ?? source.url) === webUrlKey(name))
        )
      );
      const evidence =
        !cited.unresolved &&
        resolved.every(backs) &&
        (verdict === "problem"
          ? named.length > 0 && named.every(backs)
          : resolved.length > 0 || (sources.length > 0 && sources.every(source => source.status === "read")));
      if (!evidence) {
        if (verdict === "problem") dropped++;
        verdict = "not_checked";
      }
    }
    kept.push({ check, verdict });
  }
  return {
    targets: fixTargetsOf(kept.filter(item => item.verdict === "problem").map(item => item.check)).filter(
      target => !LINK_IN_QUOTE.test(target.quote)
    ),
    wording: kept.filter(item => item.check.kind === "fluency").map(item => item.check.id),
    unverifiable: kept
      .filter(item => item.verdict === "unverifiable" && item.check.kind !== "consistency")
      .map(item => item.check),
    unreadable: sources.filter(source => source.status !== "read").length,
    dropped
  };
}

export interface NoteRun {
  signal: AbortSignal;
  admission?: AdmissionContext;
  /** One limit for the call; the caller shares one limit between the proofread and the fix. */
  timeoutMs?: number;
}

/** One text-only proofread call. The proofreader has no web tool, so what it knows of the sources is what `sources` holds. */
export async function runNoteProof(aiCalls: AiCalls, request: NoteProofRequest, run: NoteRun): Promise<NoteProof> {
  const prepared = prepareStep(noteProofStep, request);
  return aiCalls.run(
    prepared,
    {
      model: request.model,
      effort: stepEffort(request.reasoning),
      topic: "Card research proofread",
      taskName: "research-proof",
      signal: run.signal,
      localCodex: true,
      noContentLog: true,
      failMessage: planFailMessage,
      usage: { action: "other", mapPath: request.usageMapPath },
      ...(run.admission ? { admission: run.admission } : {}),
      task: { textOnly: true, searchBudget: 0, ...(run.timeoutMs ? { timeoutMs: run.timeoutMs } : {}) }
    },
    raw => reviewNoteProof(prepared.parse(raw), request.parts, request.sources, request.citations)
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
    {
      model: request.model,
      effort: stepEffort(request.reasoning),
      topic: "Card research proofread fix",
      taskName: "research-proof",
      signal: run.signal,
      localCodex: true,
      noContentLog: true,
      failMessage: planFailMessage,
      usage: { action: "other", mapPath: request.usageMapPath },
      ...(run.admission ? { admission: run.admission } : {}),
      task: { textOnly: true, searchBudget: 0, ...(run.timeoutMs ? { timeoutMs: run.timeoutMs } : {}) }
    },
    raw => prepared.parse(raw)
  );
}

// Every run that could scan to the end of a line without a match is bounded, so a very long line of brackets costs linear time.
const PICTURE = /!\[\[[^\]\n]{0,300}\]\]|!\[[^\]\n]{0,300}\]\([^)\n]{0,1000}\)/g;
const LINKS = /\[\[[^\]\n]{0,300}\]\]|\[[^\]\n]{0,300}\]\([^)\n]{0,1000}\)|https?:\/\/[^\s<>)\]]+/g;
const tokens = (text: string): string => JSON.stringify([text.match(PICTURE) ?? [], text.match(LINKS) ?? []]);

/** `text` with the marker after the one place `quote` stands, or undefined: not exactly once, already marked, or the marker would touch a link or picture. */
function markAfter(text: string, quote: string, markers: readonly string[], marker: string): string | undefined {
  const at = text.indexOf(quote);
  if (at < 0 || text.indexOf(quote, at + 1) >= 0) return undefined;
  const end = at + quote.length;
  if (markers.some(item => text.slice(end).trimStart().startsWith(item))) return undefined;
  const next = `${text.slice(0, end)} ${marker}${text.slice(end)}`;
  return tokens(next) === tokens(text) ? next : undefined;
}

/** A replacement adds nothing: it stays near the length of its quote and every number in it is already in the quote or the problem text. */
function addsNothing(edit: RawAiEdit, target: AiFixTarget): boolean {
  if (edit.replacement.length > target.quote.length * 1.5 + 20) return false;
  const known = new Set(numbersIn(`${target.quote}\n${target.problem}\n${target.suggestion}`));
  return numbersIn(edit.replacement).every(number => known.has(number));
}

export interface NoteProofApplied extends NoteText {
  fixed: number;
  marked: number;
}

/**
 * The note after the fix and the markers, as text; nothing is written here. `note` is the stored Summary and Detail, `shown` what the
 * proofreader saw (`proofBody`). An edit counts only for a target of this proofread, with exactly its quote, and adds nothing
 * (`addsNothing`); `applyAiEdits` still refuses a quote that is not in the stored text exactly once, a changed link or picture, and
 * program syntax. Each unverifiable sentence then gets the marker (the program's text, in the note's language), once.
 */
export function applyNoteProof(
  note: NoteText,
  shown: Parts,
  proof: NoteProof,
  edits: readonly RawAiEdit[],
  language: ContentLanguage
): NoteProofApplied {
  const texts = [note.summary, note.detail];
  let fixed = 0;
  let marked = 0;
  const marker = translateNote(language, "note.proof_unverifiable");
  const markers = NOTE_LANGUAGES.map(locale => translateNote(locale, "note.proof_unverifiable"));
  for (const chapter of [1, 2]) {
    const targets = proof.targets.filter(target => (target.chapter ?? 1) === chapter);
    const valid = edits.filter(edit => {
      const target = targets.find(item => item.id === edit.id);
      return !!target && edit.quote === target.quote && addsNothing(edit, target);
    });
    const result = applyAiEdits(texts[chapter - 1], targets, valid, { shown: shown[chapter - 1] });
    texts[chapter - 1] = result.text;
    fixed += result.applied;
    for (const check of proof.unverifiable.filter(item => (item.chapter ?? 1) === chapter)) {
      const next = markAfter(texts[chapter - 1], check.quote, markers, marker);
      if (next !== undefined) {
        texts[chapter - 1] = next;
        marked++;
      }
    }
  }
  return { summary: texts[0], detail: texts[1], fixed, marked };
}

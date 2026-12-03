import type { ContentLanguage } from "../../i18n";
import { languageInstruction } from "../steps/argument-map/shared";
import { renderTemplate } from "../step-runner";
import {
  BOOK_ARCHITECTURES,
  BOOK_ROLES,
  BOOK_SETTING_FIELDS,
  EDITOR_NOTE_MAX,
  EDITOR_TIMEOUT_MS,
  FACT_SUMMARY_MAX,
  PROOF_TIMEOUT_MS,
  REPLACEMENT_KINDS,
  LENGTH_FLOOR,
  MAX_STRUCTURE_ADDS,
  MAX_STRUCTURE_OPS,
  STUB_RATIO,
  THESIS_MAX,
  VOICE_RULES_MAX,
  VOICE_SAMPLE_MAX,
  WRITE_TIMEOUT_MS,
  type AiCall,
  type AiPort,
  type BookArchitecture,
  type Bible,
  type BibleChapter,
  type BibleEdit,
  type BibleThread,
  type BibleTerm,
  type BookSettings,
  type EditorOutput,
  type FactSheet,
  type Fact,
  type Replacement,
  type SettingsSuggestion,
  type StepFailure,
  type StructureOp
} from "./types";
import { withoutOwnSpellings, type BibleProblem } from "./bible";
import planTemplate from "./prompts/plan.md";
import planRetryTemplate from "./prompts/plan-retry.md";
import researchTemplate from "./prompts/research.md";
import draftTemplate from "./prompts/draft.md";
import reviseTemplate from "./prompts/revise.md";
import editTemplate from "./prompts/edit.md";
import { fullWidthPunctuation } from "./punctuation";
import proofTemplate from "./prompts/proof.md";
import canonFactsTemplate from "./prompts/canon-facts.md";
import canonCheckTemplate from "./prompts/canon-check.md";
import notesTemplate from "./prompts/notes.md";
import editSettingsTemplate from "./prompts/edit-settings.md";
import suggestTemplate from "./prompts/suggest.md";

/** What every step needs: the model port, the book's language, and the run's abort signal. */
export interface StepEnv {
  ai: AiPort;
  language: ContentLanguage;
  signal: AbortSignal;
  lengthUnit: "words" | "characters";
}
/** `reason`: why a plan reply was refused, told to the next attempt (the plan step only). */
export type StepResult<T> = { ok: true; value: T } | { ok: false; code: StepFailure; reason?: string };
export interface MapCard {
  id: string;
  title: string;
  summary: string;
  parent: string | null;
}
export interface ChapterText {
  id: string;
  title: string;
  text: string;
  /** Hand-edited or locked: sent as read-only. */ readOnly?: boolean;
}

const LIGHT_TIMEOUT_MS = 90_000;
const VALUE_MAX = 200;
const REPLY_MAX = 300;
const MAX_REPLACEMENTS = 40;
const MAX_FACTS = 40;
const MAX_FIGURES = 6;
const DETAILS_MAX = 3000;
const SHORT = 400;

class Bad extends Error {
  constructor(readonly reason?: string) {
    super();
  }
}
type Rec = Record<string, unknown>;
const bad = (reason?: string): never => {
  throw new Bad(reason);
};

/** An object whose keys are all in `required` + `optional`, and has every required one. */
function shape(value: unknown, required: readonly string[], optional: readonly string[] = []): Rec {
  if (!value || typeof value !== "object" || Array.isArray(value)) return bad();
  const rec = value as Rec;
  const keys = Object.keys(rec);
  if (required.some(key => !keys.includes(key)) || keys.some(key => !required.includes(key) && !optional.includes(key)))
    bad();
  return rec;
}
const str = (value: unknown, max = SHORT): string => (typeof value === "string" ? value.trim().slice(0, max) : bad());
const word = (value: unknown, max = SHORT): string => str(value, max) || bad();
const list = (value: unknown, max: number): unknown[] => (Array.isArray(value) ? value.slice(0, max) : bad());
const strings = (value: unknown, max: number, each = SHORT): string[] => list(value, max).map(item => str(item, each));
const oneOf = <T extends string>(value: unknown, allowed: readonly T[]): T =>
  allowed.includes(value as T) ? (value as T) : bad();
/** The architecture word; a model often adds its reason after it ("journey: …", "Journey — …"), so the leading word counts. */
const architectureOf = (value: unknown): BookArchitecture =>
  oneOf(typeof value === "string" ? (/^\s*([a-z]+)/i.exec(value)?.[1] ?? "").toLowerCase() : value, BOOK_ARCHITECTURES);

/** The reply as JSON: the whole text, else the first block that starts at a line start with `{` and parses (a model may talk first). */
function json(text: string): unknown {
  const body = text.trim().replace(/^```(?:json)?\s*\n([\s\S]*)\n```$/, "$1");
  const starts = [0, ...[...body.matchAll(/\n(?=\{)/g)].map(match => match.index + 1)];
  for (const start of starts) {
    const tail = body.slice(start).replace(/\n?```\s*$/, "");
    try {
      return JSON.parse(tail);
    } catch {
      /* try the next block start */
    }
  }
  // A fenced JSON block followed by prose (live research listed its sources after the fence): the one block that parses.
  // Two or more that parse is ambiguous (which one is the answer?), so it is a bad reply, not a guess.
  const parsed: unknown[] = [];
  for (const match of body.matchAll(/```(?:json)?\s*\n([\s\S]*?)\n```/g)) {
    try {
      parsed.push(JSON.parse(match[1]));
    } catch {
      /* not JSON: skip it */
    }
  }
  return parsed.length === 1 ? parsed[0] : bad();
}

async function ask<T>(
  env: StepEnv,
  request: Omit<AiCall, "signal">,
  parse: (text: string) => T
): Promise<StepResult<T>> {
  const result = await env.ai.call({ ...request, signal: env.signal });
  if (!result.ok) return result;
  try {
    return { ok: true, value: parse(result.text) };
  } catch (error) {
    if (error instanceof Bad)
      return { ok: false, code: "bad_json", ...(error.reason ? { reason: error.reason.slice(0, SHORT) } : {}) };
    throw error;
  }
}
/** Target lengths are counted in `StepEnv.lengthUnit`: the caller picks words for languages written with spaces, characters otherwise. */
const unit = (env: StepEnv): string => env.lengthUnit;
const language = (env: StepEnv, anchor: string): string => languageInstruction(env.language, anchor);
const CANON_MAX = 1200;
/** Rules a Chinese book adds to every prose prompt: full-width punctuation, Chinese numerals for small counts, Taiwan renderings. Empty for other languages. */
export function localeRules(env: StepEnv): string {
  if (!/^zh/.test(env.language)) return "";
  const taiwan = /^zh-(CN|Hans)/i.test(env.language)
    ? ""
    : "\n- Translated names and terms: use the renderings Taiwan publishers use (as in Taiwan's Ministry of Education term bank and Taiwanese Wikipedia), never the mainland rendering; the bible's terms table holds the Taiwan form as canonical.";
  return `Chinese writing rules:\n- Punctuation: full-width ，：？！； only; never a half-width , : ? ! ; next to Han characters.\n- Numerals: counts of people, things and months under about ten are written in Chinese numerals (五個人, 四條人命, 三個月), as Taiwan publishing does; years, percentages, statistics and quantities with units stay in Arabic digits.${taiwan}`;
}
const data = (value: unknown): string => JSON.stringify(value);
const round = (bible: Bible): Bible => ({ ...bible, factSummaries: {} });

// ── prompts (exported for the snapshots) ──
export interface PlanInput {
  title: string;
  summary: string;
  rootId: string;
  cards: MapCard[];
  settings: BookSettings;
  /** Why the previous plan reply was refused. */
  rejected?: string;
}
export const prompts = {
  plan: (env: StepEnv, input: PlanInput): string => {
    const first = renderTemplate(planTemplate, {
      localeRules: localeRules(env),
      languageInstruction: language(env, input.title),
      maxOps: String(MAX_STRUCTURE_OPS),
      maxAdds: String(MAX_STRUCTURE_ADDS),
      settings: data(input.settings),
      root: data({ id: input.rootId, title: input.title, summary: input.summary }),
      cards: data(input.cards)
    });
    return input.rejected
      ? `${first}\n\n${renderTemplate(planRetryTemplate, { reason: data(input.rejected) })}`
      : first;
  },
  research: (env: StepEnv, bible: Bible, chapter: BibleChapter): string =>
    renderTemplate(researchTemplate, {
      languageInstruction: language(env, bible.title),
      bible: data(round(bible)),
      chapter: data(chapter)
    }),
  draft: (env: StepEnv, bible: Bible, chapter: BibleChapter, facts: FactSheet, target: number): string =>
    renderTemplate(draftTemplate, {
      localeRules: localeRules(env),
      languageInstruction: language(env, bible.title),
      target: String(target),
      unit: unit(env),
      bible: data(round(bible)),
      chapter: data(chapter),
      summaries: summaries(bible),
      facts: data({ facts: facts.facts, details: facts.details, figures: facts.figures })
    }),
  revise: (
    env: StepEnv,
    bible: Bible,
    chapterId: string,
    drafts: ChapterText[],
    facts: FactSheet,
    target: number
  ): string =>
    renderTemplate(reviseTemplate, {
      localeRules: localeRules(env),
      languageInstruction: language(env, bible.title),
      target: String(target),
      unit: unit(env),
      facts: data({ facts: facts.facts, details: facts.details }),
      bible: data(round(bible)),
      chapterId,
      drafts: chaptersText(drafts)
    }),
  edit: (env: StepEnv, bible: Bible, chapters: ChapterText[], target = 0, mismatches: CanonMismatch[] = []): string =>
    renderTemplate(editTemplate, {
      localeRules: localeRules(env),
      lengthRule: target
        ? `- length: a chapter whose prose is under ${Math.round(target * LENGTH_FLOOR)} ${unit(env)} (the target is about ${target}) is too thin: put it in open with problem "too_short" (a local replacement cannot fix it).`
        : "",
      languageInstruction: language(env, bible.title),
      bible: data(round(bible)),
      chapters: chaptersText(chapters),
      canon: data(mismatches)
    }),
  canonFacts: (env: StepEnv, bible: Bible, chapter: ChapterText): string =>
    renderTemplate(canonFactsTemplate, {
      languageInstruction: language(env, bible.title),
      bible: data(round(bible)),
      chapterId: chapter.id,
      chapter: chapter.text
    }),
  canonCheck: (env: StepEnv, bible: Bible, facts: ChapterFacts[]): string =>
    renderTemplate(canonCheckTemplate, {
      languageInstruction: language(env, bible.title),
      bible: data(round(bible)),
      facts: data(facts)
    }),
  proof: (env: StepEnv, bible: Bible, chapter: ChapterText): string =>
    renderTemplate(proofTemplate, {
      localeRules: localeRules(env),
      languageInstruction: language(env, bible.title),
      bible: data(round(bible)),
      chapterId: chapter.id,
      chapter: chapter.text
    }),
  notes: (env: StepEnv, bible: Bible, chapter: ChapterText, notes: string): string =>
    renderTemplate(notesTemplate, {
      languageInstruction: language(env, bible.title),
      bible: data(round(bible)),
      notes: data(notes),
      chapter: chapter.text
    }),
  editSettings: (
    env: StepEnv,
    settings: BookSettings,
    message: string,
    turns: { owner: string; editor: string }[]
  ): string =>
    renderTemplate(editSettingsTemplate, {
      languageInstruction: language(env, ""),
      message: data(message.replace(/\s+/g, " ").trim().slice(0, 500)),
      settings: data(
        Object.fromEntries(BOOK_SETTING_FIELDS.map(field => [field, (settings[field] ?? "").slice(0, VALUE_MAX)]))
      ),
      turns: data(
        turns.slice(-6).map(turn => ({ owner: turn.owner.slice(0, 500), editor: turn.editor.slice(0, REPLY_MAX) }))
      )
    }),
  suggest: (env: StepEnv, title: string, summary: string, chapters: string[]): string =>
    renderTemplate(suggestTemplate, {
      languageInstruction: language(env, title),
      bookTitle: data(title),
      summary: data(summary),
      chapters: data(chapters)
    })
};
const summaries = (bible: Bible): string =>
  bible.chapters
    .map(chapter => `[${chapter.id}] ${chapter.title}: ${bible.factSummaries[chapter.id] ?? ""}`)
    .join("\n");
const chaptersText = (chapters: ChapterText[]): string =>
  chapters
    .map(chapter => `### [${chapter.id}] ${chapter.title}${chapter.readOnly ? " (read-only)" : ""}\n${chapter.text}`)
    .join("\n\n");

// ── plan ──
function parseChapter(value: unknown): BibleChapter {
  const rec = shape(value, ["id", "title", "role", "thesis", "covers", "overview", "examples"], ["children", "bridge"]);
  if (typeof rec.overview !== "boolean") bad();
  return {
    id: word(rec.id, 60),
    title: word(rec.title),
    role: oneOf(rec.role, BOOK_ROLES),
    thesis: str(rec.thesis, THESIS_MAX),
    covers: strings(rec.covers, 8),
    overview: rec.overview as boolean,
    ...(rec.children === undefined ? {} : { children: strings(rec.children, 40, 60) }),
    examples: parseExamples(rec.examples),
    ...(rec.bridge === undefined ? {} : { bridge: str(rec.bridge) })
  };
}
const parseExamples = (value: unknown): { name: string; angle: string }[] =>
  list(value, 12).map(item => {
    const rec = shape(item, ["name", "angle"]);
    return { name: word(rec.name), angle: str(rec.angle) };
  });
const parseTerms = (value: unknown): BibleTerm[] =>
  list(value, 80).map(item => {
    const rec = shape(item, ["canonical", "variants"]);
    return { canonical: word(rec.canonical), variants: strings(rec.variants, 12) };
  });
const parseVoice = (value: unknown): Bible["voice"] => {
  const rec = shape(value, ["sample", "rules"]);
  return { sample: str(rec.sample, VOICE_SAMPLE_MAX), rules: strings(rec.rules, VOICE_RULES_MAX) };
};
const parseStyle = (value: unknown): Bible["style"] => {
  const rec = shape(value, ["years", "numerals"], ["quotes"]);
  return {
    years: str(rec.years),
    numerals: str(rec.numerals),
    ...(rec.quotes === undefined || rec.quotes === "" ? {} : { quotes: str(rec.quotes) })
  };
};
const parseThread = (value: unknown): BibleThread => {
  const rec = shape(value, ["name", "kind", "plantIn", "payoffIn"], ["canon"]);
  return {
    name: word(rec.name),
    ...(rec.canon === undefined || rec.canon === "" ? {} : { canon: str(rec.canon, CANON_MAX) }),
    kind: oneOf(rec.kind, ["character", "question", "setup"] as const),
    plantIn: str(rec.plantIn, 60),
    payoffIn: strings(rec.payoffIn, 12, 60)
  };
};
function parseOp(value: unknown, id: string): StructureOp {
  const kind = (value as Rec | null)?.kind;
  const fields: Record<string, [string[], string[]]> = {
    add: [["title", "summary", "parent", "ref"], ["after"]],
    remove: [["card"], []],
    merge: [["card", "into"], []],
    move: [["card", "parent"], ["after"]],
    rename: [["card", "title"], []]
  };
  if (typeof kind !== "string" || !fields[kind]) return bad();
  const [required, optional] = fields[kind];
  const rec = shape(value, ["kind", "reason", ...required], optional);
  const out: Rec = { id, kind, reason: str(rec.reason) };
  for (const key of [...required, ...optional])
    if (rec[key] !== undefined && rec[key] !== "") out[key] = str(rec[key], key === "summary" ? 600 : 200);
  for (const key of required) if (key !== "summary" && !out[key]) bad();
  return out as unknown as StructureOp;
}
const parseOps = (value: unknown, prefix: string): StructureOp[] =>
  list(value, 60).map((op, index) => parseOp(op, `${prefix}${index + 1}`));

/** One call: the architecture, the bible without fact summaries, and the structure ops from the mind map to the planned book. */
export async function planBook(
  env: StepEnv,
  input: PlanInput
): Promise<StepResult<{ bible: Bible; ops: StructureOp[] }>> {
  const request = { role: "plan" as const, prompt: prompts.plan(env, input), web: true, timeoutMs: WRITE_TIMEOUT_MS };
  const result = await ask(env, request, text => {
    const top = shape(json(text), ["bible", "ops"]);
    const rec = shape(top.bible, [
      "title",
      "reader",
      "goal",
      "architecture",
      "through",
      "threads",
      "voice",
      "style",
      "terms",
      "chapters"
    ]);
    const chapters = list(rec.chapters, 60).map(parseChapter);
    const ids = chapters.map(chapter => chapter.id);
    if (!ids.length) bad("chapters is empty");
    if (new Set(ids).size !== ids.length) bad("chapter ids repeat");
    const ops = parseOps(top.ops, "p");
    const known = new Set([
      ...input.cards.map(card => card.id),
      ...ops.flatMap(op => (op.kind === "add" ? [op.ref] : []))
    ]);
    const gone = new Set(ops.flatMap(op => (op.kind === "remove" || op.kind === "merge" ? [op.card] : [])));
    const unknown = ids.find(id => !known.has(id));
    if (unknown !== undefined) bad(`chapter id "${unknown}" is not a given card id or an add op ref`);
    const lost = input.cards.find(card => !ids.includes(card.id) && !gone.has(card.id));
    if (lost) bad(`card "${lost.id}" is neither a chapter nor removed or merged by an op`);
    const threads = list(rec.threads, 12).map(parseThread);
    const allowed = new Set([...ids, ...known, input.rootId]);
    const refs = ops.flatMap(op =>
      ("card" in op ? [op.card] : []).concat(
        "into" in op ? [op.into] : [],
        "parent" in op ? [op.parent] : [],
        "after" in op && op.after ? [op.after] : []
      )
    );
    const strayRef = refs.find(ref => !allowed.has(ref));
    if (strayRef !== undefined) bad(`an op refers to "${strayRef}", which is not a card id, an add ref or the root id`);
    const strayThread = threads.flatMap(thread => [thread.plantIn, ...thread.payoffIn]).find(id => !ids.includes(id));
    if (strayThread !== undefined)
      bad(`a thread plantIn or payoffIn names "${strayThread}", which is not a chapter id`);
    const strayChild = chapters.flatMap(chapter => chapter.children ?? []).find(id => !ids.includes(id));
    if (strayChild !== undefined) bad(`children names "${strayChild}", which is not a chapter id`);
    const childless = chapters.find(chapter => chapter.overview && !chapter.children?.length);
    if (childless) bad(`overview chapter "${childless.id}" lists no children`);
    const bible: Bible = {
      v: 1,
      title: word(rec.title),
      reader: str(rec.reader),
      goal: str(rec.goal),
      architecture: architectureOf(rec.architecture),
      through: str(rec.through, THESIS_MAX * 2),
      threads,
      voice: parseVoice(rec.voice),
      style: parseStyle(rec.style),
      terms: withoutOwnSpellings(parseTerms(rec.terms)),
      chapters,
      factSummaries: {}
    };
    return { bible, ops };
  });
  if (result.ok || result.code !== "bad_json" || result.reason) return result;
  return {
    ...result,
    reason:
      "it was not one JSON object of exactly the requested JSON shape (a field missing, extra, empty or of the wrong type)"
  };
}

/** Why a parsed plan's bible is refused (`checkBible`), in words the next plan attempt can act on. */
export function planRejection(problems: BibleProblem[]): string {
  return problems
    .slice(0, 3)
    .map(({ code, chapterId, name }) =>
      code === "term_conflict"
        ? `terms: variant "${name}" is another term's canonical spelling; never list a right spelling as a variant`
        : code === "example_shared"
          ? `example "${name}" is listed under more than one chapter (again under "${chapterId}")`
          : [code, chapterId, name].filter(Boolean).join(" ")
    )
    .join("; ");
}

// ── research ──
/** Web research for one chapter: the fact sheet only. `bibleRev` and `planKey` come from the caller and are copied in unchanged. */
export async function researchChapter(
  env: StepEnv,
  bible: Bible,
  chapterId: string,
  fence: { bibleRev: number; planKey: string }
): Promise<StepResult<FactSheet>> {
  const chapter = bible.chapters.find(item => item.id === chapterId);
  if (!chapter) return { ok: false, code: "empty" };
  return ask(
    env,
    {
      role: "plan",
      prompt: prompts.research(env, bible, chapter),
      web: true,
      requireWeb: true,
      label: chapterId,
      timeoutMs: WRITE_TIMEOUT_MS
    },
    text => {
      const rec = shape(json(text), ["facts", "details", "figures", "summary"]);
      const facts: Fact[] = list(rec.facts, MAX_FACTS).map(item => {
        const fact = shape(item, ["claim", "source", "sure"]);
        if (typeof fact.sure !== "boolean") bad();
        return { claim: word(fact.claim, 600), source: str(fact.source, 300), sure: fact.sure as boolean };
      });
      const figures = list(rec.figures, MAX_FIGURES).map(item => {
        const fig = shape(item, ["need", "subject"]);
        return { need: oneOf(fig.need, ["photo", "artwork", "diagram"] as const), subject: word(fig.subject) };
      });
      const sheet: FactSheet = {
        chapterId,
        ...fence,
        facts,
        details: str(rec.details, DETAILS_MAX),
        figures,
        summary: str(rec.summary, FACT_SUMMARY_MAX)
      };
      if (!facts.length && !sheet.details) bad();
      return sheet;
    }
  );
}

// ── draft / revise ──
/** Pure Markdown, or null (a stub): nothing but headings/markers, shorter than STUB_RATIO of the target, or an unclosed code fence. */
export function checkChapterText(raw: string, target: number, words = false): string | null {
  const text = raw
    .trim()
    .replace(/^```(?:markdown|md)?\s*\n([\s\S]*)\n```$/, "$1")
    .trim();
  const prose = text
    .replace(/```[\s\S]*?```/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/^#+\s.*$/gm, "")
    .replace(/\s+/g, "");
  const length = words ? text.split(/\s+/).length : text.length;
  const lead = text.split("\n", 1)[0];
  if (/^(我先查|我先搜|我來查|讓我先|讓我來|Let me|Here is|Here's|以下是)/i.test(lead)) return null;
  if (!prose || length < target * STUB_RATIO || (text.match(/^```/gm) ?? []).length % 2) return null;
  return text;
}
/** `target` is in words for English and characters otherwise. */
async function writeStep(env: StepEnv, prompt: string, target: number): Promise<StepResult<string>> {
  const result = await env.ai.call({
    role: "write",
    prompt,
    web: true,
    timeoutMs: WRITE_TIMEOUT_MS,
    signal: env.signal
  });
  if (!result.ok) return result;
  const text = checkChapterText(result.text, target, env.lengthUnit === "words");
  if (text === null) return { ok: false, code: "stub" };
  return { ok: true, value: /^zh/.test(env.language) ? fullWidthPunctuation(text) : text };
}
/** Length of a chapter's prose in the run's unit (code, comments and headings do not count). */
export function proseLength(text: string, env: StepEnv): number {
  const prose = text
    .replace(/```[\s\S]*?```/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/^#+\s.*$/gm, "");
  return env.lengthUnit === "words" ? prose.split(/\s+/).filter(Boolean).length : prose.replace(/\s+/g, "").length;
}
/** First draft of one chapter (run all chapters in parallel). */
export function draftChapter(
  env: StepEnv,
  bible: Bible,
  chapterId: string,
  facts: FactSheet,
  target: number
): Promise<StepResult<string>> {
  const chapter = bible.chapters.find(item => item.id === chapterId);
  return chapter
    ? writeStep(env, prompts.draft(env, bible, chapter, facts, target), target)
    : Promise.resolve({ ok: false, code: "empty" });
}
/** Final text of one chapter, rewritten with every chapter's full draft in context. */
export async function reviseChapter(
  env: StepEnv,
  bible: Bible,
  chapterId: string,
  drafts: ChapterText[],
  facts: FactSheet,
  target: number
): Promise<StepResult<string>> {
  const prompt = prompts.revise(env, bible, chapterId, drafts, facts, target);
  const first = await writeStep(env, prompt, target);
  if (!first.ok || proseLength(first.value, env) >= target * LENGTH_FLOOR) return first;
  // far under the target (live run 4: ~1,000 of 1,200 asked, and the editor cannot add a chapter's worth): one expand retry, the longer text wins
  const again = await writeStep(
    env,
    `${prompt}\n\nYour previous revision was only ${proseLength(first.value, env)} ${unit(env)}, far under the required about ${target}. Write the whole chapter again at the required length: develop each point with concrete detail, scenes and examples from the fact sheet and drafts, without padding or repetition. Previous revision (data):\n${first.value}`,
    target
  );
  return again.ok && proseLength(again.value, env) > proseLength(first.value, env) ? again : first;
}

// ── edit / proof / notes ──
function parseReplacement(value: unknown, forced?: { chapterId: string; kind?: "note" }): Replacement {
  const rec = shape(value, ["quote", "replacement", "note", ...(forced ? [] : ["chapterId", "kind"])]);
  const kind = forced?.kind ?? oneOf(rec.kind, REPLACEMENT_KINDS);
  return {
    chapterId: forced?.chapterId ?? word(rec.chapterId, 60),
    quote: word(rec.quote, 600),
    replacement: str(rec.replacement, 4000),
    kind,
    note: str(rec.note, EDITOR_NOTE_MAX)
  };
}
function parseEditorOutput(text: string, only?: string): EditorOutput {
  const rec = shape(json(text), ["replacements", "open"]);
  const replacements = list(rec.replacements, MAX_REPLACEMENTS).map(item => {
    const done = parseReplacement(item);
    return done.kind === "note" ? bad() : done;
  });
  const open = list(rec.open, MAX_REPLACEMENTS).map(item => {
    const issue = shape(item, ["chapterId", "quote", "problem"]);
    return { chapterId: word(issue.chapterId, 60), quote: str(issue.quote, 600), problem: word(issue.problem, 300) };
  });
  if (only && [...replacements, ...open].some(item => item.chapterId !== only)) bad();
  return { replacements, open };
}
/** The chief editor reads the whole book once; `mismatches` come from {@link checkCanon} and must each be fixed or left open. */
export function editBook(
  env: StepEnv,
  bible: Bible,
  chapters: ChapterText[],
  target = 0,
  mismatches: CanonMismatch[] = []
): Promise<StepResult<EditorOutput>> {
  return ask(
    env,
    {
      role: "proof",
      prompt: prompts.edit(env, bible, chapters, target, mismatches),
      web: true,
      timeoutMs: EDITOR_TIMEOUT_MS
    },
    text => parseEditorOutput(text)
  );
}
export interface CanonFact {
  fact: string;
  quote: string;
}
export interface ChapterFacts {
  chapterId: string;
  title: string;
  facts: CanonFact[];
}
/** A chapter fact that disagrees with the canon or another chapter; `quote` is in chapter `chapterId`. */
export interface CanonMismatch {
  chapterId: string;
  quote: string;
  problem: string;
}
const MAX_CANON_FACTS = 60;
const MAX_MISMATCHES = 30;
/**
 * The canon check before the chief editor: each chapter's checkable facts (one call per chapter), then one comparison
 * against the bible's canon and each other. A chapter whose list fails is left out of the comparison; the editor still reads it.
 * Runs on the write model: live sonnet missed a contradiction opus caught (decision D18).
 */
export async function checkCanon(
  env: StepEnv,
  bible: Bible,
  chapters: ChapterText[]
): Promise<StepResult<CanonMismatch[]>> {
  const lists = await Promise.all(
    chapters.map(chapter =>
      ask(env, { role: "write", prompt: prompts.canonFacts(env, bible, chapter), timeoutMs: PROOF_TIMEOUT_MS }, text =>
        list(shape(json(text), ["facts"]).facts, MAX_CANON_FACTS).map(item => {
          const rec = shape(item, ["fact", "quote"]);
          return { fact: word(rec.fact, 300), quote: str(rec.quote, 200) };
        })
      )
    )
  );
  const facts: ChapterFacts[] = [];
  for (const [i, r] of lists.entries()) {
    if (!r.ok && r.code === "cancelled") return r;
    if (r.ok) facts.push({ chapterId: chapters[i].id, title: chapters[i].title, facts: r.value });
  }
  if (!facts.length) return lists.find((r): r is { ok: false; code: StepFailure } => !r.ok) ?? { ok: true, value: [] };
  const known = new Set(facts.map(f => f.chapterId));
  return ask(env, { role: "write", prompt: prompts.canonCheck(env, bible, facts), timeoutMs: PROOF_TIMEOUT_MS }, text =>
    list(shape(json(text), ["mismatches"]).mismatches, MAX_MISMATCHES)
      .map(item => {
        const rec = shape(item, ["chapterId", "quote", "problem"]);
        return { chapterId: word(rec.chapterId, 60), quote: str(rec.quote, 600), problem: word(rec.problem, 300) };
      })
      .filter(m => known.has(m.chapterId))
  );
}
/** Independent fact proof of one chapter; every replacement is kind "fact" for that chapter. */
export function proofChapter(env: StepEnv, bible: Bible, chapter: ChapterText): Promise<StepResult<EditorOutput>> {
  return ask(
    env,
    { role: "proof", prompt: prompts.proof(env, bible, chapter), web: true, timeoutMs: PROOF_TIMEOUT_MS },
    text => {
      const out = parseEditorOutput(text, chapter.id);
      if (out.replacements.some(item => item.kind !== "fact")) bad();
      return out;
    }
  );
}
/** Reader notes on one chapter, as replacements of kind "note". */
export function applyReaderNotes(
  env: StepEnv,
  bible: Bible,
  chapter: ChapterText,
  notes: string
): Promise<StepResult<Replacement[]>> {
  return ask(
    env,
    { role: "proof", prompt: prompts.notes(env, bible, chapter, notes), web: true, timeoutMs: PROOF_TIMEOUT_MS },
    text => {
      const rec = shape(json(text), ["replacements"]);
      return list(rec.replacements, MAX_REPLACEMENTS).map(item =>
        parseReplacement(item, { chapterId: chapter.id, kind: "note" })
      );
    }
  );
}

// ── plan edits / settings (no web) ──
const threadsIn = (value: unknown, bible: Bible): BibleThread[] =>
  list(value, 12)
    .map(parseThread)
    .filter(thread => bible.chapters.some(chapter => chapter.id === thread.plantIn) || bad());
export function parseEdit(value: unknown, index: number, bible: Bible): BibleEdit {
  const kind = (value as Rec | null)?.kind;
  if (kind === "chapter") {
    const rec = shape(value, ["kind", "chapterId"], ["thesis", "covers", "examples", "role", "bridge"]);
    const chapterId = word(rec.chapterId, 60);
    if (!bible.chapters.some(chapter => chapter.id === chapterId)) bad();
    return {
      kind,
      chapterId,
      ...(rec.thesis === undefined ? {} : { thesis: str(rec.thesis, THESIS_MAX) }),
      ...(rec.covers === undefined ? {} : { covers: strings(rec.covers, 8) }),
      ...(rec.examples === undefined ? {} : { examples: parseExamples(rec.examples) }),
      ...(rec.role === undefined ? {} : { role: oneOf(rec.role, BOOK_ROLES) }),
      ...(rec.bridge === undefined ? {} : { bridge: str(rec.bridge) })
    };
  }
  if (kind === "book") {
    const rec = shape(
      value,
      ["kind"],
      ["reader", "goal", "voice", "style", "terms", "architecture", "through", "threads"]
    );
    return {
      kind,
      ...(rec.reader === undefined ? {} : { reader: str(rec.reader) }),
      ...(rec.goal === undefined ? {} : { goal: str(rec.goal) }),
      ...(rec.voice === undefined ? {} : { voice: parseVoice(rec.voice) }),
      ...(rec.style === undefined ? {} : { style: parseStyle(rec.style) }),
      ...(rec.terms === undefined ? {} : { terms: parseTerms(rec.terms) }),
      ...(rec.architecture === undefined ? {} : { architecture: architectureOf(rec.architecture) }),
      ...(rec.through === undefined ? {} : { through: str(rec.through, THESIS_MAX * 2) }),
      ...(rec.threads === undefined ? {} : { threads: threadsIn(rec.threads, bible) })
    };
  }
  if (kind === "structure") return { kind, op: parseOp(shape(value, ["kind", "op"]).op, `c${index + 1}`) };
  return bad();
}
/** The start card's talk with the chief editor: a short reply and the settings the message changes (only those that differ from the current ones). No web. */
export function editSettings(
  env: StepEnv,
  settings: BookSettings,
  message: string,
  turns: { owner: string; editor: string }[]
): Promise<StepResult<{ reply: string; changes: SettingsSuggestion[] }>> {
  return ask(
    env,
    { role: "plan", prompt: prompts.editSettings(env, settings, message, turns), timeoutMs: LIGHT_TIMEOUT_MS },
    text => {
      const rec = shape(json(text), ["reply", "changes"]);
      const reply = str(rec.reply, REPLY_MAX).replace(/\s+/g, " ") || bad();
      const changes = shape(rec.changes, BOOK_SETTING_FIELDS);
      return {
        reply,
        changes: BOOK_SETTING_FIELDS.flatMap(field => {
          const value = str(changes[field], VALUE_MAX).replace(/\s+/g, " ");
          return value && value !== (settings[field] ?? "").replace(/\s+/g, " ").trim().slice(0, VALUE_MAX)
            ? [{ field, value }]
            : [];
        })
      };
    }
  );
}
/** Defaults for the owner's settings fields, from the root topic only. */
export function suggestSettings(
  env: StepEnv,
  title: string,
  summary: string,
  chapters: string[]
): Promise<StepResult<SettingsSuggestion[]>> {
  return ask(
    env,
    { role: "plan", prompt: prompts.suggest(env, title, summary, chapters), timeoutMs: LIGHT_TIMEOUT_MS },
    text => {
      const rec = shape(json(text), [], BOOK_SETTING_FIELDS);
      const out = BOOK_SETTING_FIELDS.flatMap(field => {
        if (rec[field] === undefined) return [];
        const value = str(rec[field], VALUE_MAX).replace(/\s+/g, " ");
        return value ? [{ field, value }] : [];
      });
      return out.length ? out : bad();
    }
  );
}

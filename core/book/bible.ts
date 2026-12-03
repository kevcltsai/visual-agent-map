/**
 * The whole-book bible: checks (one example one chapter, threads point at real chapters, term table), the diff that decides which chapters
 * are researched again, edits from the gate / chat, and the sidecar file text. Pure.
 */
import {
  BOOK_ARCHITECTURES,
  BOOK_ROLES,
  FACT_SUMMARY_MAX,
  THESIS_MAX,
  VOICE_RULES_MAX,
  VOICE_SAMPLE_MAX,
  hashText,
  type Bible,
  type BibleChapter,
  type BibleEdit,
  type BookSidecar,
  type BibleTerm
} from "./types";

export interface BibleProblem {
  code:
    | "duplicate_chapter"
    | "thesis_too_long"
    | "through_too_long"
    | "voice_too_long"
    | "summary_too_long"
    | "children_unknown"
    | "example_shared"
    | "thread_unknown_chapter"
    | "term_empty"
    | "term_conflict";
  chapterId?: string;
  name?: string;
}
const norm = (s: string): string => s.normalize("NFKC").toLowerCase().replace(/\s+/g, "");
const chars = (s: string): number => Array.from(s).length;

/** A planned term table without the variants that only re-spell their own right spelling (case, spacing): they ban nothing else, and would refuse the whole plan. */
export const withoutOwnSpellings = (terms: BibleTerm[]): BibleTerm[] =>
  terms.map(t => ({ ...t, variants: t.variants.filter(v => norm(v) !== norm(t.canonical)) }));

/** Every rule the bible must keep; empty when it is sound. */
export function checkBible(b: Bible): BibleProblem[] {
  const out: BibleProblem[] = [];
  const ids = new Set<string>();
  const owner = new Map<string, string>();
  for (const c of b.chapters) {
    if (ids.has(c.id)) out.push({ code: "duplicate_chapter", chapterId: c.id });
    ids.add(c.id);
    if (chars(c.thesis) > THESIS_MAX) out.push({ code: "thesis_too_long", chapterId: c.id });
    for (const e of c.examples) {
      const key = norm(e.name);
      const first = owner.get(key);
      if (first !== undefined && first !== c.id) out.push({ code: "example_shared", chapterId: c.id, name: e.name });
      else owner.set(key, c.id);
    }
  }
  for (const c of b.chapters)
    for (const kid of c.children ?? [])
      if (!ids.has(kid)) out.push({ code: "children_unknown", chapterId: c.id, name: kid });
  if (chars(b.through) > 2 * THESIS_MAX) out.push({ code: "through_too_long" });
  if (chars(b.voice.sample) > VOICE_SAMPLE_MAX || b.voice.rules.length > VOICE_RULES_MAX)
    out.push({ code: "voice_too_long" });
  for (const [id, s] of Object.entries(b.factSummaries))
    if (chars(s) > FACT_SUMMARY_MAX) out.push({ code: "summary_too_long", chapterId: id });
  for (const t of b.threads) {
    for (const id of [t.plantIn, ...t.payoffIn])
      if (!ids.has(id)) out.push({ code: "thread_unknown_chapter", name: t.name, chapterId: id });
  }
  for (const t of b.terms) {
    if (!norm(t.canonical)) out.push({ code: "term_empty" });
    // a banned spelling that is its own right spelling, or another term's, makes the table fight itself
    for (const v of t.variants)
      if (b.terms.some(o => norm(o.canonical) === norm(v))) out.push({ code: "term_conflict", name: v });
  }
  return out;
}

/** Banned spellings found in a text: `[variant, canonical]` pairs. */
export function termHits(text: string, b: Pick<Bible, "terms">): [string, string][] {
  const flat = text.normalize("NFKC");
  return b.terms.flatMap(t =>
    t.variants
      .filter(v => v.trim() && flat.includes(v.normalize("NFKC")))
      .map((v): [string, string] => [v, t.canonical])
  );
}

/** What the research of a chapter depends on; a change of anything else (bridge, summaries) leaves research alone. */
export const planKey = (c: BibleChapter): string =>
  hashText(JSON.stringify([c.title, c.role, c.thesis, c.covers, c.examples]));
/**
 * Which chapters to research again after a plan change: the new ones and those whose own entry changed. A change of architecture, through-line,
 * threads, terms, voice or style alone re-researches nothing (`bookChanged` tells the writers to see it).
 */
export function diffBible(
  before: Bible,
  after: Bible
): { research: string[]; removed: string[]; bookChanged: boolean } {
  const old = new Map(before.chapters.map(c => [c.id, planKey(c)]));
  const { chapters: _a, factSummaries: _b, ...b } = before;
  const { chapters: _c, factSummaries: _d, ...a } = after;
  return {
    research: after.chapters.filter(c => old.get(c.id) !== planKey(c)).map(c => c.id),
    removed: before.chapters.filter(c => !after.chapters.some(x => x.id === c.id)).map(c => c.id),
    bookChanged: JSON.stringify(a) !== JSON.stringify(b)
  };
}

/** A gate or chat edit applied to a copy of the bible (`structure` edits belong to structure.ts; the bible comes back unchanged). */
export function applyBibleEdit(bible: Bible, edit: BibleEdit): Bible {
  if (edit.kind === "structure") return bible;
  if (edit.kind === "book") {
    const { kind: _k, ...patch } = edit;
    return { ...bible, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) };
  }
  const { kind: _k, chapterId, ...patch } = edit;
  const set = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
  return { ...bible, chapters: bible.chapters.map(c => (c.id === chapterId ? { ...c, ...set } : c)) };
}

/** The bible as the prompts carry it (one compact JSON text). */
export const bibleText = (b: Bible): string => JSON.stringify(b);

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const strs = (v: unknown): v is string[] => Array.isArray(v) && v.every(x => typeof x === "string");
function chapterShape(c: unknown): c is BibleChapter {
  return (
    isObj(c) &&
    typeof c.id === "string" &&
    typeof c.title === "string" &&
    BOOK_ROLES.includes(c.role as never) &&
    typeof c.thesis === "string" &&
    strs(c.covers) &&
    typeof c.overview === "boolean" &&
    (c.children === undefined || strs(c.children)) &&
    (c.bridge === undefined || typeof c.bridge === "string") &&
    Array.isArray(c.examples) &&
    c.examples.every(e => isObj(e) && typeof e.name === "string" && typeof e.angle === "string")
  );
}
/** The bible of a sidecar file, or null when the file is missing, damaged or not this version. */
export function readSidecar(text: string | null): BookSidecar | null {
  try {
    const d = JSON.parse(text ?? "") as BookSidecar;
    const b = d.bible as unknown;
    if (!isObj(d) || d.v !== 1 || typeof d.bibleRev !== "number" || !isObj(b) || b.v !== 1 || !isObj(d.facts))
      return null;
    const ok =
      typeof b.title === "string" &&
      typeof b.reader === "string" &&
      typeof b.goal === "string" &&
      typeof b.through === "string" &&
      BOOK_ARCHITECTURES.includes(b.architecture as never) &&
      Array.isArray(b.chapters) &&
      b.chapters.every(chapterShape) &&
      Array.isArray(b.threads) &&
      b.threads.every(
        t => isObj(t) && typeof t.name === "string" && typeof t.plantIn === "string" && strs(t.payoffIn)
      ) &&
      isObj(b.voice) &&
      typeof b.voice.sample === "string" &&
      strs(b.voice.rules) &&
      isObj(b.style) &&
      Array.isArray(b.terms) &&
      b.terms.every(t => isObj(t) && typeof t.canonical === "string" && strs(t.variants)) &&
      isObj(b.factSummaries);
    return ok ? d : null;
  } catch {
    return null;
  }
}
export const sidecarText = (s: BookSidecar): string => JSON.stringify(s, null, 1);

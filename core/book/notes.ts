/**
 * The reader's notes inside a chapter: `==text==%%備註#n：note%%`. A note is applied as a replacement of its paragraph (kind "note") through the
 * same apply rules as the editor's; the notes never change the fingerprint (the wrappers are projected away there). Pure.
 */
import { applyReplacements } from "./apply";
import { fencedLines, integrityFp, withoutHiddenCallouts } from "./chapter-file";
import type { ApplyResult, NotesUndoRecord, Replacement } from "./types";

const PARTS = /==((?:(?!==)[^\r\n])+?)==%%備註#(\d+)：((?:(?!%%)[^\r\n])*)%%/g;
export const SKIP_MARK = " ⚠ 這則沒套用";
const LINK =
  /!\[\[[^\]\n]*\]\]|\[\[[^\]\n]*\]\]|!\[[^\]\n]*\]\([^)\n]*\)|\[[^\]\n]*\]\([^)\n]*\)|<https?:\/\/[^>\s]+>|https?:\/\/[^\s<>)\]]+/g;

export interface FoundNote {
  from: number;
  to: number;
  n: number;
  selected: string;
  note: string;
}
export const findNotes = (text: string): FoundNote[] =>
  [...text.matchAll(PARTS)].map(m => ({
    from: m.index ?? 0,
    to: (m.index ?? 0) + m[0].length,
    n: Number(m[2]),
    selected: m[1],
    note: m[3]
  }));
export const countNotes = (detail: string): number => {
  const lines = detail.split("\n");
  const fenced = fencedLines(lines);
  return findNotes(withoutHiddenCallouts(lines.filter((_, i) => !fenced[i])).join("\n")).length;
};
/** The wrapper of one note, or null when the text or the note could not be told from other syntax. */
export function wrapNote(text: string, n: number, note: string): string | null {
  const bad = (v: string): boolean => !v.trim() || /[\r\n]/.test(v) || /==|%%/.test(v);
  return bad(text) || bad(note) || !Number.isInteger(n) || n < 1 ? null : `==${text}==%%備註#${n}：${note}%%`;
}

/** The paragraphs (runs of plain text lines) that carry a note, as the model is shown them. */
export function noteParagraphs(
  detail: string
): { text: string; notes: { n: number; selected: string; note: string }[] }[] {
  const lines = withoutHiddenCallouts(detail.replace(/\r\n/g, "\n").split("\n"));
  const fenced = fencedLines(lines);
  const out: { text: string; notes: { n: number; selected: string; note: string }[] }[] = [];
  let run: string[] = [];
  const close = (): void => {
    const text = run.join("\n");
    const notes = findNotes(text).map(f => ({ n: f.n, selected: f.selected, note: f.note.split(SKIP_MARK)[0] }));
    if (notes.length) out.push({ text, notes });
    run = [];
  };
  lines.forEach((l, i) =>
    fenced[i] || !l.trim() || /^#{1,6}[ \t]/.test(l) || /^\s*!\[/.test(l) ? close() : run.push(l)
  );
  close();
  return out;
}

/** Why a note replacement is turned down before it reaches apply, or null. The links of the paragraph must come back unchanged. */
export function noteReplacementProblem(
  r: Pick<Replacement, "quote" | "replacement">
): "no_note" | "markers_left" | "syntax" | "links_changed" | "lines_changed" | null {
  if (!findNotes(r.quote).length) return "no_note";
  if (/==|%%/.test(r.replacement)) return "markers_left";
  if (/\[!|\[[ xX]\]|<[A-Za-z/!]|^\s{0,3}#{1,6}(\s|$)/m.test(r.replacement)) return "syntax";
  if ((r.quote.match(LINK) ?? []).sort().join("\n") !== (r.replacement.match(LINK) ?? []).sort().join("\n"))
    return "links_changed";
  const [a, b] = [r.quote, r.replacement].map(t => t.split("\n"));
  return a.length !== b.length || b.some(l => !l.trim()) ? "lines_changed" : null;
}
/** Splits the model's replacements into those fit for apply (kind "note") and those turned down with a code. */
export function checkNoteReplacements(rs: readonly Replacement[]): {
  ok: Replacement[];
  refused: { replacement: Replacement; code: string }[];
} {
  const out = { ok: [] as Replacement[], refused: [] as { replacement: Replacement; code: string }[] };
  for (const r of rs) {
    const code = noteReplacementProblem(r);
    if (code) out.refused.push({ replacement: r, code });
    else out.ok.push({ ...r, kind: "note" });
  }
  return out;
}
/** The notes of paragraph `quote` get a visible "not applied" mark (once each); a quote not found exactly once is left alone. */
export function markSkipped(detail: string, quotes: readonly string[]): string {
  let text = detail;
  for (const q of quotes) {
    const at = text.indexOf(q);
    if (at < 0 || text.indexOf(q, at + 1) >= 0) continue;
    const marked = q.replace(PARTS, (m, _s, _n, note: string) =>
      note.includes(SKIP_MARK) ? m : `${m.slice(0, -2)}${SKIP_MARK}%%`
    );
    text = text.slice(0, at) + marked + text.slice(at + q.length);
  }
  return text;
}

/** What to keep so an apply can be undone: the applied paragraphs, and the fingerprint right after. */
export const undoRecord = (
  path: string,
  detailAfter: string,
  applied: readonly Replacement[],
  at: string
): NotesUndoRecord => ({
  path,
  fpAfter: integrityFp(detailAfter),
  items: applied.map(r => ({ before: r.quote, after: r.replacement })),
  at
});
/**
 * Puts the paragraphs back (notes with them). When the chapter still has the fingerprint it had after the apply the whole undo holds
 * (`intact`); otherwise each paragraph goes back only where its new text is found exactly once; the others are counted as skipped.
 */
export function undoNotes(
  detail: string,
  rec: NotesUndoRecord
): { text: string; restored: number; skipped: number; intact: boolean } {
  const fp = integrityFp(detail);
  const res: ApplyResult = applyReplacements(
    { c: { body: detail, sentFp: fp } },
    {
      replacements: rec.items.map(i => ({
        chapterId: "c",
        quote: i.after,
        replacement: i.before,
        kind: "note",
        note: ""
      })),
      open: []
    },
    { terms: [] }
  );
  return {
    text: res.bodies.c ?? detail,
    restored: res.applied.length,
    skipped: res.rejected.length,
    intact: fp === rec.fpAfter
  };
}

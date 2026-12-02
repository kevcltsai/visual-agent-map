/**
 * Applying replacements: the chief editor's, a chapter proof's (kind "fact"), reader notes' and a rerun's all go through the same rules.
 * A replacement is applied only if the chapter is open to the program, still has the fingerprint it was sent with, the quote is found exactly
 * once, it adds or removes no figure, Mermaid block or heading, and the new text carries no banned spelling, research voice or leftover marker.
 * Everything else becomes an open issue with a code. Pure; the one async function writes through a port (backup first).
 */
import { fullWidthPunctuation } from "./punctuation";
import { termHits } from "./bible";
import {
  bodyState,
  detailBlockOf,
  fencedLines,
  integrityFp,
  readBodyRecord,
  sanitizeModelText,
  programStampProof,
  withDetail,
  writeChapter
} from "./chapter-file";
import {
  FIGURE_RECORD,
  type ApplyRejectCode,
  type ApplyResult,
  type Bible,
  type EditorOutput,
  type Replacement,
  type VaultPort
} from "./types";

const RESEARCH_VOICE = ["現有資料不足", "我沒有核對", "沒有核對過", "資料不足以", "查無資料", "無法查證", "未能查證"];
const LEFTOVER = [/\{\{圖位/, /<!--\s*圖位/, /vam-fig/, /book-body/, /\[!vam-/i, /"replacements"\s*:/, /^```json/m];

/** Residue a text must not carry: banned spellings, research-note voice, pipeline leftovers. */
export function findResidue(
  text: string,
  bible: Pick<Bible, "terms">
): { code: Extract<ApplyRejectCode, "forbidden_variant" | "research_voice" | "leftover_marker">; hit: string }[] {
  return [
    ...termHits(text, bible).map(([hit]) => ({ code: "forbidden_variant" as const, hit })),
    ...RESEARCH_VOICE.filter(w => text.includes(w)).map(hit => ({ code: "research_voice" as const, hit })),
    ...LEFTOVER.filter(r => r.test(text)).map(r => ({ code: "leftover_marker" as const, hit: r.source }))
  ];
}

/** What a replacement must not change: figure lines (image, caption, record, marker), Mermaid blocks, headings. */
function guarded(text: string): { figure: string; mermaid: string; heading: string } {
  const lines = text.split("\n");
  const fenced = fencedLines(lines);
  const figure: string[] = [];
  const mermaid: string[] = [];
  const heading: string[] = [];
  let block = -1;
  lines.forEach((l, i) => {
    if (fenced[i]) {
      if (/^[ \t]{0,3}(?:`{3,}|~{3,})[ \t]*mermaid/i.test(l)) block = mermaid.push("") - 1;
      else if (!fenced[i - 1]) block = -1;
      if (block >= 0) mermaid[block] += `${l}\n`;
      return;
    }
    block = -1;
    const t = l.trim();
    if (/^!\[[^\]]*\]\(/.test(t) || /vam-fig/.test(t)) figure.push(t);
    if (FIGURE_RECORD.test(t) && i > 0) figure.push(lines[i - 1].trim());
    if (/^#{1,6}[ \t]/.test(t)) heading.push(t);
  });
  return { figure: figure.join("\n"), mermaid: mermaid.join("\n"), heading: heading.join("\n") };
}
const occurrences = (text: string, quote: string): number => {
  let n = 0;
  for (let at = text.indexOf(quote); at >= 0; at = text.indexOf(quote, at + 1)) n++;
  return n;
};

export interface ChapterInput {
  /** The chapter's Detail text now. */
  body: string;
  /** Its fingerprint when the replacements were asked for. */
  sentFp: string;
  /** Hand-edited, kept, AI-locked: read-only, every replacement for it is turned down. */
  locked?: boolean;
}
/** Applies `output` to the chapters; nothing is written (see {@link commitApplied}). Replacements of one chapter apply in order, each located in the text the earlier ones left. */
export function applyReplacements(
  chapters: Record<string, ChapterInput>,
  output: EditorOutput,
  bible: Pick<Bible, "terms">,
  /** A Chinese book: the replacement's half-width punctuation after Han characters becomes full-width. */
  fullWidth = false
): ApplyResult {
  const bodies: Record<string, string> = {};
  const applied: Replacement[] = [];
  const rejected: ApplyResult["rejected"] = [];
  for (const r of output.replacements) {
    const ch = chapters[r.chapterId];
    const cur = bodies[r.chapterId] ?? ch?.body ?? "";
    const clean = sanitizeModelText(r.replacement);
    const rep = fullWidth ? fullWidthPunctuation(clean) : clean;
    // a model often copies a Chinese quote with half-width punctuation; the text has the full-width form
    const quote = fullWidth && r.quote && !cur.includes(r.quote) ? fullWidthPunctuation(r.quote) : r.quote;
    const n = quote ? occurrences(cur, quote) : 0;
    const at = n === 1 ? cur.indexOf(quote) : -1;
    const next = at >= 0 ? cur.slice(0, at) + rep + cur.slice(at + quote.length) : cur;
    const before = guarded(cur);
    const after = guarded(next);
    const code: ApplyRejectCode | undefined = !ch
      ? "quote_missing"
      : ch.locked
        ? "locked_chapter"
        : integrityFp(ch.body) !== ch.sentFp
          ? "fingerprint_changed"
          : n === 0
            ? "quote_missing"
            : n > 1
              ? "quote_ambiguous"
              : before.figure !== after.figure
                ? "touches_figure"
                : before.mermaid !== after.mermaid
                  ? "touches_mermaid"
                  : before.heading !== after.heading
                    ? "touches_heading"
                    : JSON.stringify(readBodyRecord(cur)) !== JSON.stringify(readBodyRecord(next))
                      ? "leftover_marker"
                      : findResidue(rep, bible)[0]?.code;
    if (code) rejected.push({ replacement: r, code });
    else {
      bodies[r.chapterId] = next;
      applied.push({ ...r, replacement: rep });
    }
  }
  return {
    bodies,
    applied,
    rejected,
    open: [
      ...output.open,
      ...rejected.map(x => ({ chapterId: x.replacement.chapterId, quote: x.replacement.quote, problem: x.code }))
    ]
  };
}

/**
 * Writes the changed chapters: each backed up first (a failed backup writes nothing and its replacements become open issues), the record
 * re-stamped with the new text and the applied notes (`pass` numbers the pass; notes of the same pass add up). `files` hold each chapter's raw note text.
 */
export async function commitApplied(
  port: VaultPort,
  files: Record<string, { path: string; raw: string }>,
  result: ApplyResult,
  pass: number
): Promise<ApplyResult> {
  const out: ApplyResult = {
    ...result,
    bodies: {},
    applied: [],
    rejected: [...result.rejected],
    open: [...result.open]
  };
  for (const [id, body] of Object.entries(result.bodies)) {
    const file = files[id];
    const mine = result.applied.filter(r => r.chapterId === id);
    if (!file) {
      for (const replacement of mine) {
        out.rejected.push({ replacement, code: "fingerprint_changed" });
        out.open.push({ chapterId: id, quote: replacement.quote, problem: "fingerprint_changed" });
      }
      continue;
    }
    const base = detailBlockOf(file.raw) ?? "";
    const old = readBodyRecord(base)?.proof;
    const notes = [...(old?.pass === pass ? old.notes : []), ...mine.map(r => ({ kind: r.kind, note: r.note }))];
    const code = await writeChapter(
      port,
      file.path,
      file.raw,
      withDetail(file.raw, programStampProof(base, body, { pass, notes }))
    );
    if (code === "ok") {
      out.bodies[id] = body;
      out.applied.push(...mine);
      continue;
    }
    for (const replacement of mine) {
      const why = code === "backup_failed" ? code : "fingerprint_changed";
      out.rejected.push({ replacement, code: why });
      out.open.push({ chapterId: id, quote: replacement.quote, problem: why });
    }
  }
  return out;
}

/** The chapters the program may change: untouched or empty (not hand-edited, not unknown). */
export const openToProgram = (detail: string): boolean => ["clean", "empty"].includes(bodyState(detail));

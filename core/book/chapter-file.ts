/**
 * The chapter file: model text made safe, the hidden fingerprint record, and "has a hand been on it". Pure (the one async helper takes a port).
 * The record `<!-- book-body:v2 {...} -->` (v1 is still read) sits in a hidden `[!vam-book]` callout of the chapter's Detail. The v2 fingerprint
 * leaves out what the program owns: hidden/program callouts, placed figure blocks (image, caption, `vam-figure` line), the sources lines of
 * those figures, `vam-fig` markers and the reader's note wrappers. A chapter is untouched when the fingerprint fits AND the figure blocks in
 * the text are exactly the recorded figures (a deleted figure or an edited caption is a hand edit).
 */
import {
  BODY_RECORD_V2,
  FIGURE_RECORD,
  FIG_MARKER,
  hashText,
  type BodyRecordV2,
  type FigSlot,
  type PlacedFigure,
  type VaultPort
} from "./types";

const FENCE = /^[ \t]{0,3}(`{3,}|~{3,})/;
const HIDDEN_HEAD = /^[ \t]{0,3}>[ \t]?\[!vam-book\][+-]?(?:[ \t].*)?$/i;
const QUOTE_LINE = /^[ \t]{0,3}>/;
const PROGRAM_HEAD = /^[ \t]{0,3}>[ \t]?\[!(vam-trial|vam-review)(?:\|[^\]]*)?\]([+-])?(?:[ \t].*)?$/i;
const OWNER_LINE =
  /^[ \t]{0,3}>[ \t]?%%vam-(trial|review):([\w.-]+):([\w.-]+)(?::([\w.-]+))?(?::([\w.-]+):([\w.-]+)(?::(q))?)?%%[ \t]*$/;
const BODY_V1 = /^(?:[ \t]{0,3}>[ \t]?)*<!-- book-body:v1 (\{.*\}) -->$/;
const OPEN_ITEMS_LINE = /^\s*<!--\s*aim-open-items\s+\[[^\n]*\]\s*-->\s*$/;
const NOTE_WRAPPER = /==((?:(?!==)[^\r\n])+?)==%%備註#\d+：(?:(?!%%)[^\r\n])*%%/g;
const HEX16 = /^[0-9a-f]{16}$/;
const bare = (line: string): string => line.replace(/\r$/, "");

/** Per line: true inside a fenced code block (the fence lines included). Same output as the old note-sections.fencedLines. */
export function fencedLines(lines: string[]): boolean[] {
  const flags: boolean[] = [];
  let open: string | undefined;
  for (const line of lines) {
    const m = FENCE.exec(line);
    if (open) {
      flags.push(true);
      if (m && m[1][0] === open[0] && m[1].length >= open.length && !line.replace(FENCE, "").trim()) open = undefined;
    } else if (m) {
      open = m[1];
      flags.push(true);
    } else flags.push(false);
  }
  return flags;
}

const HIDDEN_TYPE = /\[!\s*vam-(?:book|trial|review)\s*(?:\|[^\]]*)?\]/gi;
/** An owner marker and the `%%` that directly ends its token: both become full-width, so no lone `%%` opens an Obsidian comment. A later `%%` on the line (an author's own comment) is left alone. */
const OWNER_MARKER = /%%([ \t]*vam-(?:trial|review|callout-version)\b[^%\s]*)(%%)?/gi;
const fullWidthMarker = (_match: string, body: string, close?: string): string => `％％${body}${close ? "％％" : ""}`;
/** Author-controlled text: hidden callout types become `[!note]`, owner markers get full-width percent signs. Same as the old neutralizeText. */
export const neutralizeText = (text: string): string =>
  text.replace(HIDDEN_TYPE, "[!note]").replace(OWNER_MARKER, fullWidthMarker);

/** The run of `>` lines that starts at `from`: end (exclusive). */
const quoteEnd = (lines: string[], fenced: boolean[], from: number): number => {
  let end = from;
  while (end < lines.length && !fenced[end] && QUOTE_LINE.test(lines[end])) end++;
  return end;
};

/** Line ranges of the hidden `[!vam-book]` callouts and of the program's own trial/review callouts (head + its owner marker line). */
function callouts(lines: string[], fenced: boolean[]): { start: number; end: number; hidden: boolean }[] {
  const found: { start: number; end: number; hidden: boolean }[] = [];
  for (let i = 0; i < lines.length;) {
    const hidden = !fenced[i] && HIDDEN_HEAD.test(bare(lines[i]));
    const head = !hidden && !fenced[i] ? PROGRAM_HEAD.exec(bare(lines[i])) : null;
    if (!hidden && !head) {
      i++;
      continue;
    }
    const end = quoteEnd(lines, fenced, i + 1);
    const own =
      head && lines.slice(i + 1, end).some(l => OWNER_LINE.exec(bare(l))?.[1] === head[1].toLowerCase().slice(4));
    if (hidden || own) found.push({ start: i, end, hidden });
    i = end;
  }
  return found;
}
export const hasHiddenCallout = (text: string): boolean => {
  const lines = text.split("\n");
  return callouts(lines, fencedLines(lines)).some(c => c.hidden);
};
/** Without the hidden callouts and the program's callouts (each with the one blank line it brought). */
export function withoutHiddenCallouts(lines: string[]): string[] {
  const fenced = fencedLines(lines);
  const ranges = callouts(lines, fenced).map(c => ({
    ...c,
    end: !c.hidden && c.end < lines.length && !lines[c.end].trim() ? c.end + 1 : c.end
  }));
  return ranges.length ? lines.filter((_, i) => !ranges.some(r => i >= r.start && i < r.end)) : lines;
}

// ── figures and markers ──
const IMAGE_LINE = /^!\[[^\]\n]*\]\(([^)\s]+)\)$/;
const CAPTION_LINE = /^\*(.+)\*$/;
const SOURCES_HEADING = /^#{1,6}[ \t]+(?:圖片來源|图片来源|來源|来源|Image sources|Sources)[ \t]*$/i;
export function parseMarker(json: string): FigSlot | undefined {
  try {
    const d = JSON.parse(json) as { subject?: unknown; kind?: unknown; query?: unknown };
    return typeof d.subject === "string" &&
      d.subject.trim() &&
      d.subject.length <= 200 &&
      (d.kind === "photo" || d.kind === "artwork")
      ? {
          subject: d.subject,
          kind: d.kind,
          ...(typeof d.query === "string" && d.query.trim() ? { query: d.query.trim().slice(0, 120) } : {})
        }
      : undefined;
  } catch {
    return undefined;
  }
}
const markerOnly = (line: string): boolean =>
  line.trim().replace(FIG_MARKER, "") === "" && new RegExp(FIG_MARKER.source).test(line);

/** The placed figure blocks (outside code): first line of the image, and the key that must match a recorded figure. */
function figureBlocks(lines: string[], fenced = fencedLines(lines)): { at: number; key: string }[] {
  const out: { at: number; key: string }[] = [];
  lines.forEach((line, i) => {
    const rec = fenced[i] || i < 2 ? null : FIGURE_RECORD.exec(line.trim());
    const img = rec ? IMAGE_LINE.exec(lines[i - 2].trim()) : null;
    const cap = img ? CAPTION_LINE.exec(lines[i - 1].trim()) : null;
    if (!rec || !img || !cap) return;
    try {
      const d = JSON.parse(rec[1]) as { id?: unknown; hash?: unknown };
      out.push({ at: i - 2, key: [d.id, d.hash, img[1], cap[1]].join("\n") });
    } catch {
      // a damaged record is no figure block
    }
  });
  return out;
}
const figureKey = (f: PlacedFigure): string => [f.id, f.hash, f.url, f.caption].join("\n");
const dropBlank = (lines: string[], drop: Set<number>, from: number): void => {
  drop.add(from);
  if (from + 1 < lines.length && !lines[from + 1].trim()) drop.add(from + 1);
};

/** The lines without placed figure blocks, their sources lines (pages of `figures`) and `vam-fig` markers, so placing a figure changes nothing. */
function withoutFigures(lines: string[], figures: readonly PlacedFigure[]): string[] {
  const fenced = fencedLines(lines);
  const drop = new Set<number>();
  for (const b of figureBlocks(lines, fenced)) {
    for (let k = 0; k < 3; k++) drop.add(b.at + k);
    if (b.at + 3 < lines.length && !lines[b.at + 3].trim()) drop.add(b.at + 3);
  }
  let sources = false;
  lines.forEach((line, i) => {
    if (fenced[i]) return;
    if (markerOnly(line)) dropBlank(lines, drop, i);
    else if (figures.some(f => /^\s*[-*+]\s+\[/.test(line) && line.includes(`(${f.page})`))) {
      drop.add(i);
      sources = true;
    }
  });
  const out = lines.flatMap((l, i) => (drop.has(i) ? [] : [fenced[i] ? l : l.replace(FIG_MARKER, "")]));
  if (!sources) return out;
  // a sources heading the figure lines left empty goes too
  const keep = out.map(() => true);
  out.forEach((line, i) => {
    if (!SOURCES_HEADING.test(line.trim())) return;
    let j = i + 1;
    while (j < out.length && !out[j].trim()) j++;
    if (j >= out.length || /^#{1,6}[ \t]/.test(out[j])) for (let k = i; k < j; k++) keep[k] = false;
  });
  return out.filter((_, i) => keep[i]);
}

/** The reader's note wrappers removed, the annotated text kept. */
export const projectProofBody = (body: string): string => body.replace(NOTE_WRAPPER, "$1");

/** The text a fingerprint is made of. v1: the old rule (pictures count). v2: figures, their sources lines and markers do not. */
export function integrityText(
  detail: string,
  v: 1 | 2 = 2,
  figures: readonly PlacedFigure[] = readBodyRecord(detail)?.figures ?? []
): string {
  const lines = withoutHiddenCallouts(detail.replace(/\r\n/g, "\n").split("\n"));
  const fenced = fencedLines(lines);
  const kept = lines.filter((line, at) => fenced[at] || !OPEN_ITEMS_LINE.test(line));
  return projectProofBody((v === 2 ? withoutFigures(kept, figures) : kept).join("\n")).trim();
}
export const integrityFp = (detail: string, v: 1 | 2 = 2): string => hashText(integrityText(detail, v));

/** The figure blocks in the text are exactly the recorded figures (same id, hash, url, caption). */
export function figuresMatch(detail: string, figures: readonly PlacedFigure[] = []): boolean {
  const found = figureBlocks(withoutHiddenCallouts(detail.replace(/\r\n/g, "\n").split("\n")))
    .map(b => b.key)
    .sort();
  const want = figures.map(figureKey).sort();
  return found.length === want.length && found.every((k, i) => k === want[i]);
}

export interface BodyRecord extends Partial<BodyRecordV2> {
  v: 1 | 2;
}
const figureShape = (f: unknown): f is PlacedFigure =>
  !!f &&
  typeof f === "object" &&
  ["id", "hash", "url", "page", "licence", "caption", "subject"].every(
    k => typeof (f as Record<string, unknown>)[k] === "string"
  );

/** The latest valid record of a Detail (v1 or v2); undefined when none. */
export function readBodyRecord(detail: string): BodyRecord | undefined {
  const lines = detail.split("\n");
  const fenced = fencedLines(lines);
  let found: BodyRecord | undefined;
  lines.forEach((raw, at) => {
    const line = bare(raw).trim();
    const m2 = fenced[at] ? null : BODY_RECORD_V2.exec(line);
    const m1 = fenced[at] || m2 ? null : BODY_V1.exec(line);
    const m = m2 ?? m1;
    if (!m) return;
    try {
      const d = JSON.parse(m[1]) as BodyRecordV2;
      const fp = typeof d.fp === "string" && HEX16.test(d.fp) ? d.fp : undefined;
      const kept = typeof d.kept === "string" && HEX16.test(d.kept) ? d.kept : undefined;
      if (!fp && !kept) return;
      const figures = m2 && Array.isArray(d.figures) && d.figures.every(figureShape) ? d.figures : undefined;
      const proof =
        m2 && d.proof && Array.isArray(d.proof.notes) && typeof d.proof.pass === "number" ? d.proof : undefined;
      found = {
        v: m2 ? 2 : 1,
        ...(fp ? { fp } : {}),
        ...(kept ? { kept } : {}),
        ...(figures ? { figures } : {}),
        ...(proof ? { proof } : {})
      };
    } catch {
      // a damaged record is no record
    }
  });
  return found;
}

/** empty: no text; clean: as the program left it; edited: differs from the stored fingerprint; unknown: text but no fingerprint. */
export type BodyState = "empty" | "clean" | "edited" | "unknown";
/** A `book-body:vN` line (outside code) of a version this code does not read: the text may be hand-edited, so it is never judged clean. */
const otherBodyVersion = (detail: string): boolean => {
  const lines = detail.split("\n");
  const fenced = fencedLines(lines);
  return lines.some((l, i) => !fenced[i] && /^(?:[ \t]{0,3}>[ \t]?)*<!-- book-body:v\d+ /.test(bare(l).trim()));
};
function vouched(detail: string): boolean {
  const rec = readBodyRecord(detail);
  return !!rec?.fp && rec.fp === integrityFp(detail, rec.v) && (rec.v === 1 || figuresMatch(detail, rec.figures));
}
export function bodyState(detail: string, wrote: boolean = hasHiddenCallout(detail)): BodyState {
  const rec = readBodyRecord(detail);
  if (!rec?.fp) {
    if (!integrityText(detail, rec?.v ?? 2)) return "empty";
    if (wrote && !rec && !/<!-- book-(?:proof|slots):v1 /.test(detail) && !otherBodyVersion(detail)) return "clean";
  }
  return vouched(detail) ? "clean" : rec?.fp ? "edited" : "unknown";
}
export const isUntouched = (detail: string): boolean => ["clean", "empty"].includes(bodyState(detail));
export const isKept = (detail: string): boolean => {
  const rec = readBodyRecord(detail);
  return !!rec?.kept && rec.kept === integrityFp(detail, rec.v);
};
export const keepVoided = (detail: string): boolean => !!readBodyRecord(detail)?.kept && !isKept(detail);

/** `detail` with its record line set (in place when it has one; else a new hidden callout at the end). */
function setRecord(detail: string, rec: BodyRecord): string {
  const { v, ...rest } = rec;
  const json = JSON.stringify(rest);
  const line = `<!-- book-body:v${v} ${json} -->`;
  const lines = detail.split("\n");
  const fenced = fencedLines(lines);
  const at = lines
    .map((l, i) => (!fenced[i] && (BODY_RECORD_V2.test(bare(l).trim()) || BODY_V1.test(bare(l).trim())) ? i : -1))
    .filter(i => i >= 0);
  if (!at.length) return `${detail.replace(/\s+$/, "")}\n\n> [!vam-book]-\n> ${line}\n`;
  const last = at[at.length - 1];
  lines[last] = `${/^(?:[ \t]{0,3}>[ \t]?)*/.exec(lines[last])?.[0] ?? ""}${line}`;
  return lines.filter((_, i) => !at.includes(i) || i === last).join("\n");
}

/** `detail` with the record set to its own fingerprint: the program just wrote this text. `patch` replaces figures/proof. A kept choice ends. */
export function stampDetail(
  detail: string,
  patch: { figures?: PlacedFigure[]; proof?: BodyRecordV2["proof"] } = {}
): string {
  const old = readBodyRecord(detail);
  const figures = patch.figures ?? old?.figures;
  const proof = patch.proof ?? old?.proof;
  const fp = hashText(integrityText(detail, 2, figures ?? []));
  if (old?.v === 2 && old.fp === fp && !old.kept && !patch.figures && !patch.proof) return detail;
  return setRecord(detail, { v: 2, fp, ...(figures?.length ? { figures } : {}), ...(proof ? { proof } : {}) });
}
/** The reader's "keep my version" for the text as it is now (the record keeps its version and fingerprint). */
export function keepDetail(detail: string): string {
  const old = readBodyRecord(detail) ?? { v: 2 as const };
  const kept = integrityFp(detail, old.v);
  return old.kept === kept ? detail : setRecord(detail, { ...old, kept });
}
/** A later program change of the text: the fingerprint follows only when the text it started from still carried its own. */
export const programStamp = (base: string, next: string): string => {
  if (!vouched(base)) return next;
  const stamped = stampDetail(next);
  return isKept(base) ? keepDetail(stamped) : stamped;
};

/**
 * A program change of `base` into `next` that also carries new proof notes. The record follows the text only when `base` carried its own
 * fingerprint; a hand-edited chapter stays edited and a kept one stays kept (its kept mark moves to the new text), notes included.
 */
export function programStampProof(base: string, next: string, proof: NonNullable<BodyRecordV2["proof"]>): string {
  if (vouched(base)) {
    const stamped = stampDetail(next, { proof });
    return isKept(base) ? keepDetail(stamped) : stamped;
  }
  const rec = readBodyRecord(next);
  if (!rec) return next;
  // the record is written as v2 so the notes can be read back (a v1 line carries none)
  const kept = isKept(base) ? integrityFp(next, 2) : rec.kept;
  return setRecord(next, { ...rec, v: 2, ...(kept ? { kept } : {}), proof });
}

// ── on a note's whole raw text ──
const DETAIL_START = "<!-- visual-agent-map:detail:start -->";
const DETAIL_END = "<!-- visual-agent-map:detail:end -->";
export function detailBlockOf(content: string): string | undefined {
  const start = content.indexOf(DETAIL_START);
  const end = content.indexOf(DETAIL_END, start + 1);
  return start < 0 || end < 0 ? undefined : content.slice(start + DETAIL_START.length, end);
}
const spliceDetail = (raw: string, change: (detail: string) => string): string => {
  const start = raw.indexOf(DETAIL_START);
  const end = raw.indexOf(DETAIL_END, start + 1);
  if (start < 0 || end < 0) return raw;
  const at = start + DETAIL_START.length;
  const detail = raw.slice(at, end);
  const next = change(detail);
  return next === detail ? raw : `${raw.slice(0, at)}${next}${raw.slice(end)}`;
};
/** The note's raw text with its Detail block replaced. */
export const withDetail = (raw: string, detail: string): string => spliceDetail(raw, () => detail);
export const stampRaw = (raw: string): string => spliceDetail(raw, d => stampDetail(d));
export const keepRaw = (raw: string): string => spliceDetail(raw, keepDetail);
export const programStampRaw = (baseRaw: string, nextRaw: string): string => {
  const base = detailBlockOf(baseRaw);
  return base !== undefined && vouched(base) ? stampRaw(nextRaw) : nextRaw;
};
export const isKeptRaw = (raw: string): boolean => isKept(detailBlockOf(raw) ?? "");
export const integrityFpRaw = (raw: string): string =>
  integrityFp(detailBlockOf(raw) ?? "", readBodyRecord(detailBlockOf(raw) ?? "")?.v);
/** Evidence that the pipeline itself wrote this note: a hidden callout, or a written/checked stage. */
export function pipelineWroteRaw(raw: string): boolean {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(raw)?.[1];
  return hasHiddenCallout(raw) || (!!fm && /^pipeline-stage:[ \t]*["']?(?:written|checked)["']?[ \t]*\r?$/m.test(fm));
}
export const bodyStateRaw = (raw: string): BodyState => bodyState(detailBlockOf(raw) ?? "", pipelineWroteRaw(raw));
/** The program may rewrite without asking: untouched/empty and not kept (a rerun may rewrite a kept one it wrote), or a permit for exactly this text. */
export function mayRewriteRaw(raw: string, allow: { rerun?: boolean; permit?: string } = {}): boolean {
  if (["clean", "empty"].includes(bodyStateRaw(raw)) && (!isKeptRaw(raw) || allow.rerun)) return true;
  return !!allow.permit && allow.permit === integrityFpRaw(raw);
}

// ── model text ──
/**
 * Model text made safe to write: every HTML comment dropped except a valid `vam-fig` marker (so no fingerprint line, figure record or managed
 * marker can be forged), an unclosed `<!--` escaped, THEN forged `[!vam-*]` callouts and owner markers neutralized (so a comment spliced into
 * them cannot rebuild one), a lone `---` line turned into `***`. Each step repeats until the text is stable (a removal can join a new one).
 */
export function sanitizeModelText(text: string): string {
  const stable = (from: string, step: (s: string) => string): string => {
    for (let s = from; ;) {
      const next = step(s);
      if (next === s) return s;
      s = next;
    }
  };
  const validMarker = (c: string): boolean => {
    const m = new RegExp(`^${FIG_MARKER.source}$`).exec(c);
    return !!m && !!parseMarker(m[1]);
  };
  const noComments = stable(text.replace(/\r\n?/g, "\n"), s =>
    s.replace(/<!--[\s\S]*?-->/g, c => (validMarker(c) ? c : ""))
  ).replace(/<!--[\s\S]*?-->|<!--/g, c => (validMarker(c) ? c : "&lt;!--"));
  const calm = stable(noComments, s => neutralizeText(s).replace(/\[!\s*vam-[\w-]*\s*(?:\|[^\]]*)?\]/gi, "[!note]"));
  const lines = calm.split("\n");
  const fenced = fencedLines(lines);
  return lines.map((l, i) => (!fenced[i] && /^[ \t]{0,3}-{3,}[ \t]*$/.test(l) ? "***" : l)).join("\n");
}
/** A chapter's Detail from model text: sanitized and stamped. */
export const assembleChapter = (text: string, patch?: Parameters<typeof stampDetail>[1]): string =>
  stampDetail(sanitizeModelText(text).replace(/\s+$/, ""), patch);

/** The three-line figure block (blank lines around it come from the caller). */
export const figureBlock = (f: PlacedFigure): string =>
  `![${f.subject.replace(/[\][\n]/g, " ")}](${f.url})\n*${f.caption}*\n<!-- vam-figure:${JSON.stringify({ id: f.id, hash: f.hash })} -->`;
/** The valid `vam-fig` markers of a text (outside code), in order. */
export function readMarkers(text: string): FigSlot[] {
  const lines = text.split("\n");
  const fenced = fencedLines(lines);
  return lines.flatMap((l, i) => (fenced[i] ? [] : [...l.matchAll(FIG_MARKER)].flatMap(m => parseMarker(m[1]) ?? [])));
}
/** The first marker for `subject` replaced by the figure block (recorded, fingerprint unchanged), or removed without a trace when `fig` is null. */
export function fillMarker(detail: string, subject: string, fig: PlacedFigure | null): string {
  const m = [...detail.matchAll(FIG_MARKER)].find(x => parseMarker(x[1])?.subject === subject);
  if (!m || m.index === undefined) return detail;
  const before = detail.slice(0, m.index);
  const after = detail.slice(m.index + m[0].length);
  const [head, tail] = [before.replace(/\s+$/, ""), after.replace(/^\s+/, "")];
  const standalone = /(?:^|\n)[ \t]*$/.test(before) && /^[ \t]*(?:\n|$)/.test(after);
  const mid = fig ? figureBlock(fig) : "";
  const joined =
    !fig && !standalone ? before + after : [head, mid, tail].filter(Boolean).join("\n\n") + (tail ? "" : "\n");
  const figures = fig ? [...(readBodyRecord(detail)?.figures ?? []), fig] : undefined;
  return figures ? stampDetail(joined, { figures }) : joined;
}

/** Backs the chapter up, then writes `next` only if the file still holds `current`. A failed backup writes nothing. */
export async function writeChapter(
  port: VaultPort,
  path: string,
  current: string,
  next: string
): Promise<"ok" | "backup_failed" | "conflict"> {
  if (!(await port.backup(path, current))) return "backup_failed";
  return (await port.writeIf(path, current, next)) ? "ok" : "conflict";
}

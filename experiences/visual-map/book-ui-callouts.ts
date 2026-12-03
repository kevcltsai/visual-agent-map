import {
  instructionLanguageOf,
  LANGUAGES,
  t,
  translate,
  translateNote,
  type ContentLanguage,
  type TranslationKey
} from "../../i18n";
import type { BookView } from "../../core/book/book-run";
import {
  detailBlockOf,
  fencedLines,
  mayRewriteRaw,
  neutralizeText,
  readBodyRecord,
  sanitizeModelText
} from "../../core/book/chapter-file";
import {
  BOOK_ARCHITECTURES,
  BOOK_ROLES,
  hashText,
  type Bible,
  type BibleChapter,
  type BibleEdit,
  type BookArchitecture,
  type BookRole,
  type EditorIssue
} from "../../core/book/types";

/**
 * The program's own text in the notes of a picture book, driven by the new engine's `BookView`: the single write coordinator
 * (`createNoteWriter`), the AI proofread box and the "please look" box of a chapter, the book plan and chapter plan callouts (written at the plan
 * gate, read back as `BibleEdit`s), the plan view marks (display only), and the book's "still open" page.
 */

// ---- the write coordinator ----

/** A markdown view that has the note open: its live text (typed but maybe not yet saved) and a way to replace it as an editor edit. */
export interface OpenNoteView {
  text(): string;
  /** Applies `next` as one editor transaction; false when it could not. */
  replace(next: string): boolean;
}
export interface NoteWritePorts {
  /** Every markdown view that has this note open right now (a note open in two panes has two). */
  openViews(path: string): OpenNoteView[];
  /** Check the live editor/file bytes, not the last saved snapshot. */
  canWrite?(content: string): boolean;
  /** `updateNoteRawGuarded`: `authorize` runs inside the write on the text it is given; false writes nothing and answers "discarded". */
  rawGuarded(
    path: string,
    transform: (content: string) => string,
    options: { authorize: () => boolean }
  ): Promise<"written" | "discarded">;
  /** The note's text was changed by the program: its open reading-mode views render it again (the port must wait until the view holds the new text). */
  rerender?(path: string): void | Promise<unknown>;
}
/** written: the text changed; unchanged: it already was as wanted; refused: nothing was written (views disagree, or the note changed under us). */
export type NoteWriteResult = "written" | "unchanged" | "refused";

/** The part of a markdown view the coordinator needs (Obsidian's `MarkdownView` satisfies it). */
export interface MarkdownViewLike {
  file: { path: string } | null;
  getMode(): string;
  editor: {
    getValue(): string;
    offsetToPos(offset: number): { line: number; ch: number };
    transaction(spec: {
      changes: { from: { line: number; ch: number }; to: { line: number; ch: number }; text: string }[];
    }): void;
  };
}

/** The views of `path` the coordinator may edit through; a view in reading (preview) mode is left out (a note only it has open is written as a file). */
export function editorViewsOf(path: string, views: MarkdownViewLike[]): OpenNoteView[] {
  const out: OpenNoteView[] = [];
  for (const view of views) {
    if (view.file?.path !== path || view.getMode() === "preview") continue;
    out.push({
      text: () => view.editor.getValue(),
      replace: next => {
        const editor = view.editor;
        const change = minimalChange(editor.getValue(), next);
        if (!change) return true;
        editor.transaction({
          changes: [{ from: editor.offsetToPos(change.from), to: editor.offsetToPos(change.to), text: change.insert }]
        });
        return true;
      }
    });
  }
  return out;
}

/** A reading view as the forced re-render needs it: whether it shows `path` in reading mode, the text it holds, and how to render. */
export interface ReadingViewLike {
  path: string | undefined;
  reading: boolean;
  data(): string;
  rerender(): void;
}
/** The open reading views of `path` render again, but only once each holds the file's current text (a view that never catches up within `tries` pauses is drawn anyway). */
export async function rerenderReadingViewsWhenLoaded(
  views: readonly ReadingViewLike[],
  path: string,
  read: () => Promise<string>,
  pause: (ms: number) => Promise<void>,
  tries = 40
): Promise<number> {
  const open = views.filter(view => view.path === path && view.reading);
  if (!open.length) return 0;
  const text = await read();
  let drawn = 0;
  for (const view of open) {
    for (let i = 0; i < tries && view.data() !== text; i++) await pause(50);
    view.rerender();
    drawn++;
  }
  return drawn;
}

/** The text a markdown view shows now: its editor in source and live preview; in reading mode the view's data. */
export function shownText(view: { getMode(): string; getViewData(): string; editor: { getValue(): string } }): string {
  return view.getMode() === "preview" ? view.getViewData() : view.editor.getValue();
}

/** The smallest single replacement that turns `before` into `after` (common head and tail kept), so a cursor elsewhere in the text stays put. */
export function minimalChange(before: string, after: string): { from: number; to: number; insert: string } | null {
  if (before === after) return null;
  let head = 0;
  const max = Math.min(before.length, after.length);
  while (head < max && before.charCodeAt(head) === after.charCodeAt(head)) head++;
  let tail = 0;
  while (tail < max - head && before.charCodeAt(before.length - 1 - tail) === after.charCodeAt(after.length - 1 - tail))
    tail++;
  return { from: head, to: before.length - tail, insert: after.slice(head, after.length - tail) };
}

/**
 * The write coordinator of the chapter notes. A note a markdown view has open is changed through that view's editor (one transaction on the
 * live text); two views that disagree refuse. A note no view has open goes through the guarded file write, whose `authorize` checks again
 * inside the write that no view has opened it meanwhile; if one has, the write is retried once through the editor.
 */
export function createNoteWriter(
  ports: NoteWritePorts
): (path: string, transform: (text: string) => string) => Promise<NoteWriteResult> {
  const viaEditor = (views: OpenNoteView[], transform: (text: string) => string): NoteWriteResult => {
    const texts = views.map(view => view.text());
    if (texts.some(text => text !== texts[0]) || ports.canWrite?.(texts[0]) === false) return "refused";
    const next = transform(texts[0]);
    if (next === texts[0]) return "unchanged";
    return views[0].replace(next) ? "written" : "refused";
  };
  const write = async (path: string, transform: (text: string) => string): Promise<NoteWriteResult> => {
    const views = ports.openViews(path);
    if (views.length) return viaEditor(views, transform);
    let opened = false;
    let same = false;
    let refused = false;
    const outcome = await ports.rawGuarded(
      path,
      content => {
        if (ports.canWrite?.(content) === false) {
          refused = true;
          return content;
        }
        const next = transform(content);
        same = next === content;
        return next;
      },
      {
        authorize: () => {
          opened = ports.openViews(path).length > 0;
          return !opened;
        }
      }
    );
    if (refused) return "refused";
    if (outcome === "written") return same ? "unchanged" : "written";
    if (!opened) return "refused";
    const now = ports.openViews(path);
    return now.length ? viaEditor(now, transform) : "refused";
  };
  return async (path, transform) => {
    const result = await write(path, transform);
    if (result === "written") void Promise.resolve(ports.rerender?.(path)).catch(() => undefined);
    return result;
  };
}

// ---- plain text and the program's callout syntax ----

/** Plain text for a note: an allow-list (no HTML, callout, `%%`, list, heading, link or image syntax can form). */
function escapeMarkdownText(value: unknown, max = 400): string {
  if (typeof value !== "string") return "";
  const kept = value
    .replace(/[^\p{L}\p{N}\p{M}\p{P}\p{S}]+/gu, " ")
    .replace(/ +/g, " ")
    .trim();
  return Array.from(kept)
    .slice(0, max)
    .join("")
    .replace(/</g, "＜")
    .replace(/>/g, "＞")
    .replace(/%/g, "％")
    .replace(/[\\`*_[\]()!|~#$]/g, "\\$&")
    .replace(/^([-+])(?=[ ]|$)/, "\\$1")
    .replace(/^(\d+)([.)])/, "$1\\$2")
    .replace(/^([=-])(?=[=-]*$)/, "\\$1");
}
/** Untrusted text as plain text for a callout line: also no `==` highlight and no bare web address. */
export const plainText = (value: unknown, max = 300): string =>
  escapeMarkdownText(value, max).replace(/=/g, "＝").replace(/:\/\//g, ":／／");
export const idPart = (value: string): string => value.replace(/[^\w.-]/g, "");

/** The callout metadata of the please-look box: Obsidian renders it as `data-callout-metadata`, so the rerun button finds the box without reading its title. */
export const ATTENTION_HOOK = "vam-attention";
const VERSION_LINE = "> %%vam-callout-version:1%%";
const DETAIL_START = "<!-- visual-agent-map:detail:start -->";
const DETAIL_END = "<!-- visual-agent-map:detail:end -->";
const PROGRAM_HEAD = /^[ \t]{0,3}>[ \t]?\[!(vam-trial|vam-review)(?:\|[^\]]*)?\]([+-])?(?:[ \t].*)?$/i;
const OWNER_LINE =
  /^[ \t]{0,3}>[ \t]?%%vam-(trial|review):([\w.-]+):([\w.-]+)(?::([\w.-]+))?(?::([\w.-]+):([\w.-]+)(?::(q))?)?%%[ \t]*$/;
const QUOTE_LINE = /^[ \t]{0,3}>/;
const bare = (line: string): string => line.replace(/\r$/, "");

export interface ProgramCallout {
  kind: "trial" | "review";
  /** Line range: `start` is the head line, `end` is exclusive. */
  start: number;
  end: number;
  runId: string;
  nodeId: string;
  fp?: string;
  /** A hand-edited chapter's box (older books): its operation id; such a box is never taken off by the aligner. */
  op?: string;
}
/** The line span of the Detail block (the lines between its markers), or undefined when the text has none. */
function detailSpan(lines: string[]): { from: number; to: number } | undefined {
  const from = lines.findIndex(line => bare(line).trim() === DETAIL_START);
  if (from < 0) return undefined;
  let to = -1;
  for (let i = lines.length - 1; i > from; i--)
    if (bare(lines[i]).trim() === DETAIL_END) {
      to = i;
      break;
    }
  return to < 0 ? undefined : { from, to };
}
/** The program's callouts (a `[!vam-trial]`/`[!vam-review]` callout that carries its own owner marker) inside the Detail block. */
export function findProgramCallouts(text: string): ProgramCallout[] {
  const lines = text.split("\n");
  const span = detailSpan(lines);
  if (!span) return [];
  const fenced = fencedLines(lines);
  const found: ProgramCallout[] = [];
  for (let i = span.from + 1; i < span.to;) {
    const head = fenced[i] ? null : PROGRAM_HEAD.exec(bare(lines[i]));
    if (!head) {
      i++;
      continue;
    }
    let end = i + 1;
    while (end < lines.length && !fenced[end] && QUOTE_LINE.test(lines[end])) end++;
    const kind = head[1].toLowerCase() === "vam-trial" ? "trial" : "review";
    for (let j = i + 1; j < end; j++) {
      const owner = OWNER_LINE.exec(bare(lines[j]));
      if (owner && owner[1] === kind) {
        found.push({
          kind,
          start: i,
          end,
          runId: owner[2],
          nodeId: owner[3],
          ...(owner[4] ? { fp: owner[4] } : {}),
          ...(owner[5] ? { op: owner[5] } : {})
        });
        break;
      }
    }
    i = end;
  }
  return found.filter(c => c.end <= span.to);
}
/** The text without the program's callouts that `drop` picks, each with the one blank line it brought. */
export function removeProgramCalloutsWhere(text: string, drop: (callout: ProgramCallout) => boolean): string {
  const lines = text.split("\n");
  const picked = findProgramCallouts(text).filter(drop);
  if (!picked.length) return text;
  const gone = new Set<number>();
  for (const c of picked) {
    for (let i = c.start; i < c.end; i++) gone.add(i);
    if (c.end < lines.length && !bare(lines[c.end]).trim()) gone.add(c.end);
  }
  return lines.filter((_, i) => !gone.has(i)).join("\n");
}
export const removeProgramCallouts = (text: string, kind?: "trial" | "review"): string =>
  removeProgramCalloutsWhere(text, c => !kind || c.kind === kind);
export const hasProgramCallouts = (text: string): boolean => findProgramCallouts(text).length > 0;

/** `block` (lines joined with `\n`) at the top of the Detail block; a text without a Detail block comes back unchanged. */
function putAtTop(text: string, block: string): string {
  const lines = text.split("\n");
  const span = detailSpan(lines);
  if (!span) return text;
  const cr = text.includes("\r\n") ? "\r" : "";
  return [
    ...lines.slice(0, span.from + 1),
    ...block.split("\n").map(l => l + cr),
    cr,
    ...lines.slice(span.from + 1)
  ].join("\n");
}
/** `callout` at the top of the Detail block, replacing the program's review callouts. Running it twice gives the same text. */
export function putProgramCallout(text: string, callout: string): string {
  return putAtTop(removeProgramCallouts(text, "review"), callout);
}

// ---- the AI proofread box and the please-look box ----

export interface AiBoxFix {
  problem?: string;
  replacement?: string;
}
export interface AiBoxInput {
  checked: number;
  fixed?: number;
  fixes: readonly AiBoxFix[];
  bookFixes?: readonly AiBoxFix[];
  open: readonly { problem: string; reason: string }[];
  incomplete?: boolean;
}
const AI_REASON_KEY: Record<string, TranslationKey> = {
  still_present: "ui.book_ai_reason_still_present",
  sources_conflict: "ui.book_ai_reason_sources_conflict",
  source_unreachable: "ui.book_ai_reason_source_unreachable",
  unfixable: "ui.book_ai_reason_unfixable",
  fix_refused_picture: "ui.book_ai_reason_fix_refused_picture",
  fix_refused_length: "ui.book_ai_reason_fix_refused_length",
  fix_quote_missing: "ui.book_ai_reason_fix_quote_missing",
  fix_forbidden_syntax: "ui.book_ai_reason_fix_forbidden_syntax",
  hand_edited: "ui.book_ai_reason_hand_edited",
  fix_failed: "ui.book_ai_reason_fix_failed",
  proof_incomplete: "ui.book_ai_reason_proof_incomplete",
  not_fixed: "ui.book_ai_reason_not_fixed",
  not_fixed_in_time: "ui.book_ai_reason_not_fixed_in_time"
};
/** A reason code in words (an unknown code reads as the general sentence; the code itself is never shown). */
export const aiReasonText = (reason: string): string =>
  t(Object.prototype.hasOwnProperty.call(AI_REASON_KEY, reason) ? AI_REASON_KEY[reason] : "ui.book_ai_reason_other");

const FIX_SHOWN_CHARS = 60;
const fixLine = (fix: AiBoxFix): string => {
  const problem = plainText(fix.problem);
  const raw = typeof fix.replacement === "string" ? fix.replacement : "";
  const cut = Array.from(raw.replace(/\s+/g, " ").trim());
  const written = cut.length
    ? plainText(cut.slice(0, FIX_SHOWN_CHARS).join("")) + (cut.length > FIX_SHOWN_CHARS ? "…" : "")
    : "";
  if (!written) return `> ・${t("ui.book_ai_box_fixed_0", problem)}`;
  return `> ・${problem ? t("ui.book_ai_box_fixed_0_1", problem, written) : t("ui.book_ai_box_fixed_replaced_0", written)}`;
};
/**
 * The box at the top of a chapter the AI proofread: a title with the counts, one plain sentence per fix, one per problem it could not fix.
 * Nothing in it asks the reader to do anything. Every word a model wrote goes through {@link plainText}; its marker carries a fingerprint of
 * its text, so an unchanged box is not written again.
 */
export function aiProofCallout(input: AiBoxInput, runId: string, nodeId: string): string {
  const title = input.incomplete
    ? t("ui.book_ai_box_title_incomplete")
    : t("ui.book_ai_box_title_0_1_2", input.checked, input.fixed ?? input.fixes.length, input.open.length);
  const lines = [
    ...input.fixes.map(fixLine),
    ...(input.bookFixes?.length
      ? [`> ・${t("ui.book_ai_box_book_fixed_0", input.bookFixes.length)}`, ...input.bookFixes.map(fixLine)]
      : []),
    ...input.open.map(item => {
      const why = aiReasonText(item.reason);
      const problem = plainText(item.problem);
      return `> ・${t("ui.book_ai_box_open_0", problem ? `${problem}${t("ui.book_ai_box_sep")}${why}` : why)}`;
    })
  ];
  const fp = hashText([title, ...lines].join("\n"));
  return [
    `> [!vam-review] ${title}`,
    ...lines,
    `> %%vam-review:${idPart(runId)}:${idPart(nodeId)}:${idPart(fp)}%%`,
    VERSION_LINE
  ].join("\n");
}
/** The "please look at this chapter" box: a title and the main reason in plain words, no tick box (the rerun button is added at display time). */
export function attentionCallout(reason: string, runId: string, nodeId: string): string {
  const line = plainText(reason);
  const fp = hashText(`attention\n${line}`);
  return [
    `> [!vam-review|${ATTENTION_HOOK}] ${t("ui.book_note_attention_title")}`,
    `> ${line}`,
    `> %%vam-review:${idPart(runId)}:${idPart(nodeId)}:${idPart(fp)}%%`,
    VERSION_LINE
  ].join("\n");
}
const fpOf = (callout: string): string => /%%vam-review:[^:]*:[^:]*:([\w.-]+)%%/.exec(callout)?.[1] ?? "";

/** What one chapter note should carry now: nothing (undefined), or a box (written again only when its fingerprint differs). */
export interface WantedBox {
  runId: string;
  nodeId: string;
  box?: string;
}
/**
 * `text` with the program's callouts as `want` says. With `want` undefined every program callout goes. Callouts of another run or chapter
 * always go; a hand-edited chapter's own box (an operation id in its marker) stays. Running it again changes nothing.
 */
export function alignCallouts(text: string, want: WantedBox | undefined): string {
  if (!want) return removeProgramCallouts(text);
  const out = removeProgramCalloutsWhere(
    text,
    c => c.runId !== idPart(want.runId) || c.nodeId !== idPart(want.nodeId) || c.kind === "trial"
  );
  const have = findProgramCallouts(out).find(c => c.kind === "review");
  if (want.box === undefined) return have?.op ? out : removeProgramCallouts(out, "review");
  if (have?.op) return out;
  return have && have.fp === fpOf(want.box) ? out : putProgramCallout(out, want.box);
}

/** What the chapter's AI proof box says, from the engine's own records (`BodyRecordV2.proof` and the open issues); undefined when nothing was checked. */
export function chapterBox(view: BookView, chapterId: string, raw: string): string | undefined {
  const data = view.data;
  const ch = data?.chapters[chapterId];
  if (!data || !ch || ch.state === "removed") return undefined;
  const open: EditorIssue[] = (view.open ?? []).filter(issue => issue.chapterId === chapterId);
  if (ch.state === "needs-review") {
    const reason = open[0]?.problem || t("ui.book_panel_reason_unmet_plain");
    return attentionCallout(reason, data.runId, chapterId);
  }
  const record = readBodyRecord(detailBlockOf(raw) ?? "");
  const notes = record?.proof?.notes ?? [];
  if (!record?.proof && !open.length) return undefined;
  const handEdited = ch.state === "hand-edited" || ch.state === "kept";
  return aiProofCallout(
    {
      checked: notes.length + open.length,
      fixes: notes.map(n => ({ problem: n.note })),
      open: open.map(i => ({ problem: i.problem, reason: handEdited ? "hand_edited" : "not_fixed" }))
    },
    data.runId,
    chapterId
  );
}

export interface BookCalloutPorts {
  readText(path: string): Promise<string>;
  /** {@link createNoteWriter}. */
  write(path: string, transform: (text: string) => string): Promise<NoteWriteResult>;
  log?(line: string): void;
}
/**
 * Aligns the chapter notes of the book with the engine's view: the proof/attention boxes once the book is done, none otherwise. It writes only while
 * `BookView.busy` is false (a drive or side operation may rewrite the chapter), only what differs, and skips a chapter the program may not touch
 * (a locked or hand-edited text is not written, not even to take a box off). Failures are logged, never thrown.
 */
export class BookCallouts {
  private tail: Promise<unknown> = Promise.resolve();
  private disposed = false;
  constructor(private readonly ports: BookCalloutPorts) {}

  align(view: BookView): Promise<void> {
    return this.enqueue(async () => {
      const data = view.data;
      if (!data || view.busy) return;
      for (const [id, ch] of Object.entries(data.chapters)) {
        if (this.disposed || ch.state === "removed") continue;
        const raw = await this.ports.readText(ch.path).catch(() => undefined);
        if (raw === undefined || !detailBlockOf(raw)) continue;
        const want: WantedBox = {
          runId: data.runId,
          nodeId: id,
          ...(data.phase === "done" ? { box: chapterBox(view, id, raw) } : {})
        };
        if (alignCallouts(raw, want) === raw) continue;
        await this.put(ch.path, text => alignCallouts(text, want));
      }
    });
  }
  /** Takes every program callout off the chapters (before the book is abandoned); true when every note is clean. */
  clear(view: BookView): Promise<boolean> {
    return this.enqueue(async () => {
      let clean = true;
      for (const ch of Object.values(view.data?.chapters ?? {})) {
        const raw = await this.ports.readText(ch.path).catch(() => undefined);
        if (raw === undefined || !hasProgramCallouts(raw)) continue;
        if (!(await this.put(ch.path, text => removeProgramCallouts(text)))) clean = false;
      }
      return clean;
    }).then(clean => clean ?? false);
  }
  async idle(): Promise<void> {
    await this.tail.catch(() => undefined);
  }
  dispose(): void {
    this.disposed = true;
  }
  private enqueue<T>(job: () => Promise<T>): Promise<T | undefined> {
    const next = this.tail.then(
      () => (this.disposed ? undefined : job()),
      () => (this.disposed ? undefined : job())
    );
    this.tail = next.catch(() => undefined);
    return next.catch(() => undefined);
  }
  private async put(path: string, transform: (text: string) => string): Promise<boolean> {
    try {
      // A chapter the program may not rewrite (locked, hand-edited) is left byte for byte.
      const result = await this.ports.write(path, text =>
        mayRewriteRaw(text) || hasProgramCallouts(text) ? transform(text) : text
      );
      if (result === "refused") this.ports.log?.("callout_failed refused");
      return result !== "refused";
    } catch {
      this.ports.log?.("callout_failed error");
      return false;
    }
  }
}

// ---- the plan callouts (book plan on the root note, chapter plan on each chapter note) ----

/** The zh-TW title and row labels: the names `readPlanCallout` takes and answers with, whatever language a box was written in. */
export const BOOK_PLAN_TITLE = "全書企劃";
export const CHAPTER_PLAN_TITLE = "章企劃";
export const PLAN_LABELS = {
  through: "主軸",
  reader: "讀者",
  goal: "目標",
  architecture: "架構",
  thesis: "論點",
  covers: "涵蓋",
  role: "角色",
  bridge: "銜接"
} as const;
type PlanKind = "book" | "chapter";
type PlanRow = [keyof typeof PLAN_LABELS, string];
const TITLE_KEYS = {
  book: "ui.book_plan_note_book_title",
  chapter: "ui.book_plan_note_chapter_title"
} as const;
const LABEL_KEYS = {
  through: "ui.book_plan_note_through",
  reader: "ui.book_plan_note_reader",
  goal: "ui.book_plan_note_goal",
  architecture: "ui.book_plan_note_architecture",
  thesis: "ui.book_plan_note_thesis",
  covers: "ui.book_plan_note_covers",
  role: "ui.book_plan_note_role",
  bridge: "ui.book_plan_note_bridge"
} as const;
/** Every title a plan box of this kind may carry (a box stays readable when the book's language changes, and older books wrote Chinese only). */
const planTitles = (kind: PlanKind): string[] => LANGUAGES.map(l => translate(l.id, TITLE_KEYS[kind]));
const planHead = (kind: PlanKind): RegExp =>
  new RegExp(`^[ \\t]{0,3}>[ \\t]?\\[!vam-book\\][+-]?[ \\t]+(?:${planTitles(kind).join("|")})[ \\t]*$`, "i");
const kindOfTitle = (title: string): PlanKind => (title === CHAPTER_PLAN_TITLE ? "chapter" : "book");
const PLAN_ROW = /^[ \t]{0,3}>[ \t]?([^：:]+)[：:][ \t]*(.*)$/;
/** The zh-TW label of a row label written in any language (an unknown label is returned as it is). */
function planLabel(written: string): string {
  const label = written.trim();
  for (const [row, key] of Object.entries(LABEL_KEYS))
    if (LANGUAGES.some(l => translate(l.id, key) === label)) return PLAN_LABELS[row as keyof typeof PLAN_LABELS];
  return label;
}
/** A bible value as one callout line; the bible comes from the model, so it passes the same sanitizing as chapter text (no comment, figure record, managed marker, `[!vam-*]` callout or owner marker survives). */
const oneLine = (value: string): string =>
  neutralizeText(
    sanitizeModelText(value)
      .replace(/\s*[\r\n]+\s*/g, " ")
      .trim()
  );
const SEP = "、";
const bookRows = (bible: Bible): PlanRow[] => [
  ["through", bible.through],
  ["reader", bible.reader],
  ["goal", bible.goal],
  ["architecture", bible.architecture]
];
const chapterRows = (chapter: BibleChapter): PlanRow[] => [
  ["thesis", chapter.thesis],
  ["covers", chapter.covers.join(SEP)],
  ["role", chapter.role],
  ["bridge", chapter.bridge ?? ""]
];
const planCallout = (kind: PlanKind, rows: PlanRow[], language: ContentLanguage): string => {
  const colon = instructionLanguageOf(language) === "zh" ? "：" : ": ";
  return [
    `> [!vam-book]- ${translate(language, TITLE_KEYS[kind])}`,
    ...rows.map(([k, v]) => `> ${translate(language, LABEL_KEYS[k])}${colon}${oneLine(v)}`)
  ].join("\n");
};

/** The root note's hidden `[!vam-book]` book plan callout: the through-line, reader, goal and architecture. */
export const bookPlanCallout = (bible: Bible, language: ContentLanguage = "zh-TW"): string =>
  planCallout("book", bookRows(bible), language);
/** A chapter note's chapter plan callout: thesis, what it covers, its role and how it opens into the next chapter. */
export const chapterPlanCallout = (chapter: BibleChapter, language: ContentLanguage = "zh-TW"): string =>
  planCallout("chapter", chapterRows(chapter), language);

/** The rows (keyed by the {@link PLAN_LABELS} value) of the plan callout with this title in a note text (undefined when there is none). */
export function readPlanCallout(text: string, title: string): Record<string, string> | undefined {
  const lines = text.split("\n").map(bare);
  const head = planHead(kindOfTitle(title));
  const at = lines.findIndex(l => head.test(l));
  if (at < 0) return undefined;
  const rows: Record<string, string> = {};
  for (let i = at + 1; i < lines.length && QUOTE_LINE.test(lines[i]); i++) {
    const m = PLAN_ROW.exec(lines[i]);
    if (m) rows[planLabel(m[1])] = m[2].trim();
  }
  return rows;
}
/** The plan callout with this title replaced (or put at the top of the Detail block); unchanged when it already reads the same. */
export function putPlanCallout(text: string, title: string, callout: string): string {
  const lines = text.split("\n");
  const head = planHead(kindOfTitle(title));
  const at = lines.findIndex(l => head.test(bare(l)));
  if (at < 0) return putAtTop(text, callout);
  let end = at + 1;
  while (end < lines.length && QUOTE_LINE.test(lines[end])) end++;
  const cr = text.includes("\r\n") ? "\r" : "";
  const next = [...lines.slice(0, at), ...callout.split("\n").map(l => l + cr), ...lines.slice(end)].join("\n");
  return next;
}
/**
 * The text without the plan callouts that still read exactly as the program writes `rows`, each with the one blank line it brought. A box that
 * holds anything else (a line the owner added, a value that is not the plan's) is the owner's text and stays whole.
 */
function removePlanCallouts(text: string, kind: PlanKind, rows: PlanRow[]): string {
  const lines = text.split("\n");
  const fenced = fencedLines(lines);
  const head = planHead(kind);
  const written = new Map<string, string>(rows.map(([k, v]) => [PLAN_LABELS[k], oneLine(v).trim()]));
  const own = (line: string): boolean => {
    const m = PLAN_ROW.exec(line);
    return !!m && written.get(planLabel(m[1])) === m[2].trim();
  };
  const gone = new Set<number>();
  for (let i = 0; i < lines.length; i++) {
    if (fenced[i] || !head.test(bare(lines[i]))) continue;
    let end = i + 1;
    while (end < lines.length && !fenced[end] && QUOTE_LINE.test(lines[end])) end++;
    if (!lines.slice(i + 1, end).every(l => own(bare(l)))) continue;
    for (let j = i; j < end; j++) gone.add(j);
    if (end < lines.length && !bare(lines[end]).trim()) gone.add(end);
  }
  return gone.size ? lines.filter((_, i) => !gone.has(i)).join("\n") : text;
}

/**
 * The text with the rows of its plan box moved from the plan's old values to its new ones. Only a row that still reads as the program wrote
 * `before` changes: a row the owner changed, a line the owner added and a box the owner removed stay as they are.
 */
function refreshPlanCallout(text: string, kind: PlanKind, before: PlanRow[], after: PlanRow[]): string {
  const lines = text.split("\n");
  const fenced = fencedLines(lines);
  const head = planHead(kind);
  const at = lines.findIndex((l, i) => !fenced[i] && head.test(bare(l)));
  if (at < 0) return text;
  const was = new Map<string, string>(before.map(([k, v]) => [PLAN_LABELS[k], oneLine(v).trim()]));
  const now = new Map<string, string>(after.map(([k, v]) => [PLAN_LABELS[k], oneLine(v).trim()]));
  for (let i = at + 1; i < lines.length && !fenced[i] && QUOTE_LINE.test(lines[i]); i++) {
    const line = bare(lines[i]);
    const m = PLAN_ROW.exec(line);
    if (!m) continue;
    const label = planLabel(m[1]);
    const old = was.get(label);
    const next = now.get(label);
    if (old === undefined || next === undefined || old === next || m[2].trim() !== old) continue;
    const start = line.slice(0, line.length - m[2].length);
    lines[i] = `${start}${start.endsWith(":") ? " " : ""}${next}${lines[i].slice(line.length)}`;
  }
  return lines.join("\n");
}

const isArchitecture = (v: string): v is BookArchitecture => (BOOK_ARCHITECTURES as readonly string[]).includes(v);
const isRole = (v: string): v is BookRole => (BOOK_ROLES as readonly string[]).includes(v);
/** The edits the owner's changes to the plan callouts mean: only a row whose text differs from the bible is an edit; an unknown role or architecture is ignored. */
export function planEditsFrom(bible: Bible, texts: { root?: string; chapters: Record<string, string> }): BibleEdit[] {
  const edits: BibleEdit[] = [];
  const book = texts.root === undefined ? undefined : readPlanCallout(texts.root, BOOK_PLAN_TITLE);
  if (book) {
    const edit: Extract<BibleEdit, { kind: "book" }> = { kind: "book" };
    if (book[PLAN_LABELS.through] !== undefined && book[PLAN_LABELS.through] !== oneLine(bible.through))
      edit.through = book[PLAN_LABELS.through];
    if (book[PLAN_LABELS.reader] !== undefined && book[PLAN_LABELS.reader] !== oneLine(bible.reader))
      edit.reader = book[PLAN_LABELS.reader];
    if (book[PLAN_LABELS.goal] !== undefined && book[PLAN_LABELS.goal] !== oneLine(bible.goal))
      edit.goal = book[PLAN_LABELS.goal];
    const arch = book[PLAN_LABELS.architecture];
    if (arch !== undefined && arch !== bible.architecture && isArchitecture(arch)) edit.architecture = arch;
    if (Object.keys(edit).length > 1) edits.push(edit);
  }
  for (const chapter of bible.chapters) {
    const text = texts.chapters[chapter.id];
    const rows = text === undefined ? undefined : readPlanCallout(text, CHAPTER_PLAN_TITLE);
    if (!rows) continue;
    const edit: Extract<BibleEdit, { kind: "chapter" }> = { kind: "chapter", chapterId: chapter.id };
    const thesis = rows[PLAN_LABELS.thesis];
    if (thesis !== undefined && thesis !== oneLine(chapter.thesis)) edit.thesis = thesis;
    const covers = rows[PLAN_LABELS.covers];
    if (covers !== undefined && covers !== chapter.covers.map(oneLine).join(SEP))
      edit.covers = covers
        .split(SEP)
        .map(s => s.trim())
        .filter(Boolean);
    const role = rows[PLAN_LABELS.role];
    if (role !== undefined && role !== chapter.role && isRole(role)) edit.role = role;
    const bridge = rows[PLAN_LABELS.bridge];
    if (bridge !== undefined && bridge !== oneLine(chapter.bridge ?? "")) edit.bridge = bridge;
    if (Object.keys(edit).length > 2) edits.push(edit);
  }
  return edits;
}

export interface PlanCalloutPorts extends BookCalloutPorts {
  /** Vault path of the book's root note. */
  rootPath(): string;
  /** The book's content language: the plan boxes are titled and labelled in it. */
  language(): ContentLanguage;
}
/** Writes the plan callouts when the book waits at the plan gate, reads the owner's changes back before "go", and takes them off when the book is given up. */
export class BookPlanCallouts {
  constructor(private readonly ports: PlanCalloutPorts) {}
  /** Root and chapter notes get their plan callout (rewritten only when it differs). Only at the gate with the engine idle. */
  async show(view: BookView): Promise<void> {
    const data = view.data;
    if (!data || data.phase !== "gate" || view.busy || !view.bible) return;
    const language = this.ports.language();
    const targets: [string, string, string][] = [
      [this.ports.rootPath(), BOOK_PLAN_TITLE, bookPlanCallout(view.bible, language)],
      ...view.bible.chapters.flatMap((c): [string, string, string][] => {
        const path = data.chapters[c.id]?.path;
        return path ? [[path, CHAPTER_PLAN_TITLE, chapterPlanCallout(c, language)]] : [];
      })
    ];
    for (const [path, title, callout] of targets)
      await this.ports.write(path, text => putPlanCallout(text, title, callout)).catch(() => undefined);
  }
  /** Takes the plan boxes off the root and chapter notes (the book is given up); `view` is the book as it was. Failures are logged, never thrown. */
  async clear(view: BookView): Promise<void> {
    const { data, bible } = view;
    if (!data || !bible) return;
    const targets: [string, PlanKind, PlanRow[]][] = [
      [this.ports.rootPath(), "book", bookRows(bible)],
      ...bible.chapters.flatMap((c): [string, PlanKind, PlanRow[]][] => {
        const path = data.chapters[c.id]?.path;
        return path ? [[path, "chapter", chapterRows(c)]] : [];
      })
    ];
    for (const [path, kind, rows] of targets) {
      const result = await this.ports
        .write(path, text => removePlanCallouts(text, kind, rows))
        .catch(() => "error" as const);
      if (result === "refused" || result === "error") this.ports.log?.(`callout_failed ${result}`);
    }
  }
  /**
   * Brings the plan boxes up to a plan the program changed (the planning chat), so "go" does not read the old values back as the owner's
   * edits. The owner's own changes in the boxes stay; a chapter new to the plan gets its box; a chapter that left keeps its note as it is.
   * Failures are logged, never thrown.
   */
  async follow(before: BookView, after: BookView): Promise<void> {
    const old = before.bible;
    const { data, bible } = after;
    if (!old || !data || !bible) return;
    const language = this.ports.language();
    const targets: [string, (text: string) => string][] = [
      [this.ports.rootPath(), text => refreshPlanCallout(text, "book", bookRows(old), bookRows(bible))],
      ...bible.chapters.flatMap((c): [string, (text: string) => string][] => {
        const path = data.chapters[c.id]?.path;
        if (!path) return [];
        const was = old.chapters.find(o => o.id === c.id);
        return [
          [
            path,
            was
              ? text => refreshPlanCallout(text, "chapter", chapterRows(was), chapterRows(c))
              : text =>
                  readPlanCallout(text, CHAPTER_PLAN_TITLE)
                    ? text
                    : putPlanCallout(text, CHAPTER_PLAN_TITLE, chapterPlanCallout(c, language))
          ]
        ];
      })
    ];
    for (const [path, transform] of targets) {
      const result = await this.ports.write(path, transform).catch(() => "error" as const);
      if (result === "refused" || result === "error") this.ports.log?.(`callout_failed ${result}`);
    }
  }
  /** The edits the owner made to the callouts (feed them to `BookRun.editPlan` before `approve()`). */
  async collect(view: BookView): Promise<BibleEdit[]> {
    const data = view.data;
    if (!data || !view.bible) return [];
    const chapters: Record<string, string> = {};
    for (const c of view.bible.chapters) {
      const path = data.chapters[c.id]?.path;
      const text = path ? await this.ports.readText(path).catch(() => undefined) : undefined;
      if (text !== undefined) chapters[c.id] = text;
    }
    const root = await this.ports.readText(this.ports.rootPath()).catch(() => undefined);
    return planEditsFrom(view.bible, { ...(root !== undefined ? { root } : {}), chapters });
  }
}

// ---- the plan view marks (display only) ----

export const PLAN_CALLOUT_CLASS = "vam-book-plan";
export const PLAN_HIDDEN_CLASS = "vam-book-plan-hidden";
const DONE_ATTR = "data-vam-plan-view";
const CALLOUT = '.callout[data-callout="vam-book"]';
const planKindShown = (title: string): PlanKind | undefined =>
  (["book", "chapter"] as const).find(kind => planTitles(kind).includes(title));
/** What the plan view needs from its surroundings: the book's content language, and whether the plan is waiting at the gate (shown open once). */
export interface PlanViewEnv {
  language: () => ContentLanguage;
  open: () => boolean;
}
/** Marks the plan callouts under `root` (and `root` itself) and gives them their display title. Idempotent; the stored text is untouched. */
export function markPlanCallouts(root: HTMLElement, env: PlanViewEnv): void {
  const callouts = root.matches(CALLOUT) ? [root] : [];
  callouts.push(...Array.from(root.querySelectorAll<HTMLElement>(CALLOUT)));
  for (const callout of callouts) {
    if (callout.hasAttribute(DONE_ATTR)) continue;
    const title = callout.querySelector<HTMLElement>(".callout-title-inner");
    const kind = title ? planKindShown((title.textContent ?? "").trim()) : undefined;
    if (!title || !kind) continue;
    callout.classList.add(PLAN_CALLOUT_CLASS);
    const content = callout.querySelector<HTMLElement>(".callout-content");
    // An empty body is not rendered yet: it is looked at again when it is.
    if (!content || !content.childNodes.length) continue;
    callout.setAttribute(DONE_ATTR, kind);
    if (env.open() && callout.classList.contains("is-collapsed")) {
      callout.querySelector<HTMLElement>(".callout-title")?.click();
      if (callout.classList.contains("is-collapsed")) {
        callout.classList.remove("is-collapsed");
        callout.querySelector(".callout-fold")?.classList.remove("is-collapsed");
        content.style.removeProperty("display");
      }
    }
    const locale = env.language();
    title.textContent =
      kind === "book"
        ? translate(locale, "ui.book_plan_title_book", translate(locale, "ui.book_bar_plan_go"))
        : translate(locale, "ui.book_plan_title_chapter");
  }
}

const ATTENTION_BUTTON = "vam-book-attention-rerun";
const CALLOUT_ATTENTION = `.callout[data-callout="vam-review"][data-callout-metadata="${ATTENTION_HOOK}"]`;
/** Adds the "rerun this chapter" button to the "please look at this chapter" callouts under `root` (once each; the note itself holds no button). */
export function markAttentionCallouts(root: HTMLElement, rerun: () => void): void {
  const callouts = root.matches(CALLOUT_ATTENTION) ? [root] : [];
  callouts.push(...Array.from(root.querySelectorAll<HTMLElement>(CALLOUT_ATTENTION)));
  for (const callout of callouts) {
    const content = callout.querySelector<HTMLElement>(".callout-content");
    if (!content || content.querySelector(`.${ATTENTION_BUTTON}`)) continue;
    const button = content.createEl("button", {
      cls: `mod-cta ${ATTENTION_BUTTON}`,
      text: t("ui.book_note_attention_rerun")
    });
    // Live preview moves the cursor into the callout on mousedown (the box would turn into source text).
    button.addEventListener("mousedown", event => event.preventDefault());
    button.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      rerun();
    });
  }
}
/** Marks a proofread box whose content area holds only one empty paragraph (its hidden marker lines), so the stylesheet hides that area without `:has`. */
export const REVIEW_EMPTY_CLASS = "vam-review-content-empty";
export function markEmptyReviewContent(root: HTMLElement): void {
  for (const content of Array.from(
    root.querySelectorAll<HTMLElement>('.callout[data-callout="vam-review"] .callout-content')
  )) {
    const only = content.children.length === 1 ? content.firstElementChild : null;
    content.classList.toggle(REVIEW_EMPTY_CLASS, only?.tagName === "P" && only.childNodes.length === 0);
  }
}

// ---- the "still open" page ----

/** The one marker line that makes a note this page. */
export const OPEN_ISSUES_MARKER = "<!-- vam-book-open-issues:v1 -->";
export const isOpenIssuesNote = (content: string): boolean =>
  content
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .find(line => line.trim())
    ?.trim() === OPEN_ISSUES_MARKER;
/** The file name the page is meant to have (no folder), spelled in the note language so the bar can find it. */
export const openIssuesFileName = (language: ContentLanguage, copy = 1): string =>
  `${translateNote(language, "ui.book_open_title")}${copy > 1 ? ` (${copy})` : ""}.md`;
/** The usual name when no such file exists or the file there is this page; a same-named note without the marker is never overwritten (the next free name is used). */
export function chooseOpenIssuesFile(
  language: ContentLanguage,
  read: (name: string) => string | undefined
): string | undefined {
  for (let copy = 1; copy <= 20; copy++) {
    const name = openIssuesFileName(language, copy);
    const existing = read(name);
    if (existing === undefined || isOpenIssuesNote(existing)) return name;
  }
  return undefined;
}
const pageLine = (text: string, max: number): string =>
  escapeMarkdownText(text, max)
    .replace(/={2,}/g, run => "＝".repeat(run.length))
    .replace(/:\/\//g, ":／／");
export interface OpenIssuesInput {
  bookTitle: string;
  language: ContentLanguage;
  /** The N of "checked N items": the chapters' applied proof notes plus the open ones. */
  checked: number;
  issues: readonly EditorIssue[];
  /** Chapters that still need a look (`needs-review`), by title. */
  attention: readonly string[];
  titleOf(chapterId: string): string;
}
/** The page text: marker, title, one summary line, one bullet per open item. "All solved" only when nothing is open. */
export function composeOpenIssuesNote(input: OpenIssuesInput): string {
  const { language, issues } = input;
  const n = Math.max(0, Math.trunc(input.checked));
  const zh = instructionLanguageOf(language) === "zh";
  const colon = zh ? "：" : ": ";
  const counted = (k: number, one: TranslationKey, many: TranslationKey): string =>
    k === 1 ? translate(language, one) : translate(language, many, k);
  const aiSummary = issues.length
    ? n === 1
      ? translate(language, "ui.book_open_some_open_one_0", issues.length)
      : translate(language, "ui.book_open_some_open_0_1", n, issues.length)
    : n > 0
      ? counted(n, "ui.book_open_all_solved_one", "ui.book_open_all_solved_0")
      : input.attention.length
        ? ""
        : translate(language, "ui.book_open_nothing");
  const summary = [
    aiSummary,
    input.attention.length
      ? counted(input.attention.length, "ui.book_open_chapter_status_one", "ui.book_open_chapter_status_0")
      : ""
  ]
    .filter(Boolean)
    .join(" ");
  const out = [
    OPEN_ISSUES_MARKER,
    "",
    `# ${pageLine(input.bookTitle, 120)}${zh ? "\u3000" : " - "}${translate(language, "ui.book_open_title")}`,
    "",
    summary
  ];
  if (issues.length || input.attention.length) out.push("");
  for (const issue of issues) {
    const where = `${pageLine(input.titleOf(issue.chapterId), 120)}${colon}`;
    const problem = issue.problem ? `${pageLine(issue.problem, 300)}${colon}` : "";
    out.push(`- ${where}${problem}${translate(language, "ui.book_open_ai_not_fixed")}`);
  }
  for (const title of input.attention)
    out.push(`- ${pageLine(title, 120)}${colon}${translate(language, "ui.book_open_ch_proof_unmet")}`);
  return `${out.join("\n")}\n`;
}

export interface OpenIssuesVault {
  /** A file's text, or undefined when there is no such file. */
  read(path: string): Promise<string | undefined>;
  create(path: string, content: string): Promise<void>;
  modify(path: string, content: string): Promise<void>;
}
const join = (folder: string, name: string): string => (folder ? `${folder.replace(/\/+$/, "")}/${name}` : name);
/** Writes the page into the book's folder. A same-named file without the marker is somebody's note: never touched. With `existingOnly` only an earlier page is rewritten. */
export async function writeOpenIssuesFile(
  vault: OpenIssuesVault,
  folder: string,
  language: ContentLanguage,
  content: string,
  existingOnly = false
): Promise<{ ok: true; path: string } | { ok: false }> {
  try {
    const seen = new Map<string, string | undefined>();
    for (let copy = 1; copy <= 20; copy++) {
      const name = openIssuesFileName(language, copy);
      seen.set(name, await vault.read(join(folder, name)));
      if (chooseOpenIssuesFile(language, key => seen.get(key)) === name) break;
    }
    const name = chooseOpenIssuesFile(language, key => seen.get(key));
    if (name === undefined || !seen.has(name)) return { ok: false };
    const path = join(folder, name);
    if (seen.get(name) === undefined) {
      if (existingOnly) return { ok: true, path: "" };
      await vault.create(path, content);
    } else await vault.modify(path, content);
    return { ok: true, path };
  } catch {
    return { ok: false };
  }
}
/** The page for the book as the engine sees it now (the open issues and the chapters that need a look). */
export function openIssuesFor(view: BookView, bookTitle: string, language: ContentLanguage): OpenIssuesInput {
  const chapters = view.data?.chapters ?? {};
  const issues = view.open ?? [];
  return {
    bookTitle,
    language,
    checked: issues.length,
    issues,
    attention: Object.values(chapters)
      .filter(c => c.state === "needs-review")
      .map(c => c.title),
    titleOf: id => chapters[id]?.title ?? ""
  };
}

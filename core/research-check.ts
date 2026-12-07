import { appendUpdateLog } from "../ai/note-writeback";
import type { DetailTemplate } from "../ai/detail-templates";
import type { NoteLanguage } from "../i18n";
import { matchesAiHash } from "./detail-ai-hash";
import { checkProofReply, type ProofAppliedEdit, type ProofCheckResult, type ProofListReason } from "./research-proof";
import type { ProofIssue, ResearchProofReply, ResearchProofRequest } from "./steps/research-proof/step";
import type { StructureSuggestion } from "./structure-review-service";

/**
 * The post-research check of one tree: what the proofreader found, and what the user did with it. Lives in the plugin
 * (memory only), one entry per tree of a map. Nothing here writes a note: only {@link applyIssue}, on the user's press.
 */
export interface ResearchCheck {
  mapPath: string;
  /** The identity of the map the check was made for: a press on another map writes nothing. */
  mapId: string;
  rootId: string;
  state: "running" | "done" | "failed";
  controller: AbortController;
  request?: ResearchProofRequest;
  reply?: ResearchProofReply;
  /** Card id -> the summary the plugin wrote last. A note whose summary is anything else was edited since. */
  own: Map<string, string>;
  /** Indexes of the issues of `reply` that were applied. */
  applied: Set<number>;
  /** The ids of the cards that applied duplicates point to: handed to every later check. */
  pointedAt: string[];
  structure: StructureSuggestion[];
  structureApplied: Set<number>;
  /** Card id -> the structure version of the card when the batch ended. */
  structureVersions: Map<string, string>;
}

// ---------------------------------------------------------------------------------------------------------------------
// Showing text that is not ours: invisible characters and whitespace-only changes are made visible.
// ---------------------------------------------------------------------------------------------------------------------

/** Ranges of code points that have no visible shape (controls, zero width, direction and line controls, tags, lone surrogates). */
const HIDDEN: ReadonlyArray<readonly [number, number]> = [
  [0x0000, 0x0008],
  [0x000b, 0x000c],
  [0x000e, 0x001f],
  [0x007f, 0x009f],
  [0x00ad, 0x00ad],
  [0x034f, 0x034f],
  [0x061c, 0x061c],
  [0x115f, 0x1160],
  [0x17b4, 0x17b5],
  [0x180b, 0x180f],
  [0x200b, 0x200f],
  [0x2028, 0x202e],
  [0x2060, 0x206f],
  [0x3164, 0x3164],
  [0xd800, 0xdfff],
  [0xfeff, 0xfeff],
  [0xffa0, 0xffa0],
  [0xfff9, 0xfffc],
  [0xe0000, 0xe0fff],
  // The marks themselves: a note that holds them must not be able to pass as one of ours.
  [0x27e6, 0x27e7]
];
const mark = (code: number): string => `⟦U+${code.toString(16).toUpperCase().padStart(4, "0")}⟧`;
const isHidden = (code: number): boolean => HIDDEN.some(([from, to]) => code >= from && code <= to);

/** The text as plain characters with every invisible one written as `⟦U+200B⟧`. Line ends and tabs stay; a lone CR is marked. */
export function visibleText(text: string): string {
  let out = "";
  const chars = Array.from(text);
  chars.forEach((char, at) => {
    const code = char.codePointAt(0) as number;
    if (code === 0x0d && chars[at + 1] !== "\n") out += mark(code);
    else if (isHidden(code)) out += mark(code);
    else out += char;
  });
  return out;
}

const WHITESPACE_ONLY_MARKS = new Set(["·", "→", "↵"]);
/** Whitespace shown as symbols: space `·`, tab `→`, line end `↵` (the line still breaks). Other white space and the symbols themselves as marks. */
function visibleWhitespace(text: string): string {
  let out = "";
  for (const char of visibleText(text)) {
    if (char === " ") out += "·";
    else if (char === "\t") out += "→";
    else if (char === "\n") out += "↵\n";
    else if (/\s/u.test(char) || WHITESPACE_ONLY_MARKS.has(char)) out += mark(char.codePointAt(0) as number);
    else out += char;
  }
  return out;
}
const withoutWhitespace = (text: string): string => text.replace(/\s/gu, "");

export interface ShownEdit {
  card: string;
  field: "summary" | "detail";
  /** Plain text to put in a text node, never rendered as Markdown. */
  before: string;
  after: string;
  /** The two differ only in white space: both are shown with symbols for it. */
  whitespaceOnly: boolean;
  footnote: ProofAppliedEdit["footnote"];
}

/** What the user reads for one edit: invisible characters as marks; a white-space-only change with the white space as symbols. */
export function shownEdit(edit: ProofAppliedEdit): ShownEdit {
  const whitespaceOnly = edit.before !== edit.after && withoutWhitespace(edit.before) === withoutWhitespace(edit.after);
  const show = whitespaceOnly ? visibleWhitespace : visibleText;
  return {
    card: edit.card,
    field: edit.field,
    before: show(edit.before),
    after: show(edit.after),
    whitespaceOnly,
    footnote: edit.footnote
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Why an issue is only listed: the 21 internal reasons as the five sentences the user reads.
// ---------------------------------------------------------------------------------------------------------------------

/** The suffix of `ui.research_check_reason_<key>`. */
export type CheckReasonKey = "unsure" | "changed" | "not_found" | "protected" | "too_many";

const REASON: Record<ProofListReason, CheckReasonKey> = {
  unresolved: "unsure",
  "no-edits": "unsure",
  shape: "unsure",
  overlap: "unsure",
  "self-link": "unsure",
  cited: "unsure",
  "empty-result": "unsure",
  card: "changed",
  "read-only": "changed",
  "not-found": "not_found",
  ambiguous: "not_found",
  "not-shown": "not_found",
  marker: "protected",
  protected: "protected",
  "new-number": "protected",
  "new-url": "protected",
  "new-footnote": "protected",
  "new-link": "protected",
  limit: "too_many",
  "too-many-edits": "too_many",
  "lost-reported": "protected"
};
export const userReason = (reason: ProofListReason): CheckReasonKey => REASON[reason];

// ---------------------------------------------------------------------------------------------------------------------
// Preview: one issue checked alone against the texts the notes hold now.
// ---------------------------------------------------------------------------------------------------------------------

/** What the notes hold now, for a card the preview may touch. A card missing from the map was deleted. */
export interface PreviewCardState {
  summary: string;
  detail: string;
  detailAiHash?: string;
  locked: boolean;
}
export type PreviewStates = ReadonlyMap<string, PreviewCardState | null | undefined>;

export type IssuePreview =
  | {
      kind: "edit";
      index: number;
      issue: ProofIssue;
      result: ProofCheckResult;
      /** All edits of this issue alone, as the check made them. */
      edits: ProofAppliedEdit[];
      shown: ShownEdit[];
      /** Some edit changes a sentence that had a source: ask the user to confirm. */
      confirmSource: boolean;
    }
  | { kind: "look"; index: number; issue: ProofIssue; reason: CheckReasonKey; listed: ProofListReason };

const look = (index: number, issue: ProofIssue, listed: ProofListReason): IssuePreview => ({
  kind: "look",
  index,
  issue,
  reason: userReason(listed),
  listed
});

/**
 * One issue, checked alone ({@link checkProofReply} with only this issue, the current texts and the pointers so far). A card
 * that was edited since the run (Detail no longer what the AI wrote, summary not the one the plugin wrote), is locked or is gone
 * is read-only. A passing issue lists every edit; anything else is only listed with the reason in the user's words.
 */
export function previewIssue(check: ResearchCheck, index: number, states: PreviewStates): IssuePreview {
  const issue = check.reply?.issues[index];
  if (!check.request || !issue) throw new Error("There is no such suggestion.");
  const request: ResearchProofRequest = {
    ...check.request,
    cards: check.request.cards.map(card => {
      const state = states.get(card.id);
      const stillOurs =
        !!state &&
        !state.locked &&
        matchesAiHash({ detail: state.detail, detailAiHash: state.detailAiHash }) &&
        check.own.get(card.id) === state.summary;
      return card.editable && !stillOurs ? { ...card, editable: false } : card;
    })
  };
  const current = new Map<string, { summary: string; detail: string }>();
  for (const [id, state] of states) if (state) current.set(id, { summary: state.summary, detail: state.detail });
  const result = checkProofReply(request, { issues: [issue] }, current, { pointedAt: check.pointedAt });
  if (!result.applied.length) return look(index, issue, result.listed[0]?.reason ?? "no-edits");
  // What is written must all be on screen: a card or a field that no listed edit shows is never written.
  const shownKeys = new Set(result.edits.map(edit => `${edit.card}\u0000${edit.field}`));
  const written = result.cards.flatMap(change =>
    (["summary", "detail"] as const)
      .filter(field => change[field] !== undefined)
      .map(field => `${change.id}\u0000${field}`)
  );
  if (!result.cards.length || !written.length || written.some(key => !shownKeys.has(key)))
    return look(index, issue, "protected");
  return {
    kind: "edit",
    index,
    issue,
    result,
    edits: result.edits,
    shown: result.edits.map(shownEdit),
    confirmSource: result.edits.some(edit => edit.footnote !== "none")
  };
}

/** The previews of every suggestion not applied yet: recomputed after each apply, as the notes and the pointers changed. */
export function previewAll(check: ResearchCheck, states: PreviewStates): Map<number, IssuePreview> {
  const out = new Map<number, IssuePreview>();
  (check.reply?.issues ?? []).forEach((_, index) => {
    if (!check.applied.has(index)) out.set(index, previewIssue(check, index, states));
  });
  return out;
}

/** The suggestions still open: note suggestions not applied (the "please take a look" ones too) and structure ones still valid. */
export function openSuggestionCount(
  check: ResearchCheck,
  structureStale: (suggestion: StructureSuggestion) => boolean = () => false
): number {
  const notes =
    check.state === "done" ? (check.reply?.issues ?? []).filter((_, index) => !check.applied.has(index)).length : 0;
  const structure = check.structure.filter(
    (suggestion, index) => !check.structureApplied.has(index) && !structureStale(suggestion)
  ).length;
  return notes + structure;
}

// ---------------------------------------------------------------------------------------------------------------------
// Apply: the seven steps of one suggestion, through ports.
// ---------------------------------------------------------------------------------------------------------------------

/** A card as read from its note for an apply. */
export interface CheckCardSnapshot extends PreviewCardState {
  id: string;
  title: string;
  /** Where the note is now (a rename moves it; the card is found by id). */
  path: string;
  /** The whole file, byte for byte: what the backup holds and what a restore puts back. */
  raw: string;
  template: DetailTemplate;
}
export type BackupOutcome = { ok: true; path: string } | { ok: false };
export interface WriteOptions {
  /** The file must still be exactly this text; otherwise nothing is written. */
  expectedContent: string;
  /** `rejectAiCard: true` and the card's own note style go with it in the host. */
  detailTemplate: DetailTemplate;
  /** Called inside the commit: false (map switched, card busy) means nothing is written. */
  authorize: () => boolean;
}
export type WriteOutcome = { outcome: "written"; written: string } | { outcome: "discarded" };

export interface ApplyPorts {
  /** Runs `work` under the plugin's single writer (`plugin.mutate`): the result goes out through the closure. */
  mutate(work: () => Promise<void>): Promise<void>;
  /** The identity of the map on screen now. */
  mapId(): string;
  now(): Date;
  /** The language and the text of the update-log line (`note.research_check_log`). */
  log: { language: NoteLanguage; text: string };
  /** AI is using the card (running, task, quick expand pending, queued). */
  isBusy(id: string): boolean;
  /** The card's note as it is now; found by id (a rename does not matter); null when the card or note is gone. */
  readCard(id: string): Promise<CheckCardSnapshot | null>;
  /** Copies the whole note first (`backupNote`); never throws. */
  backup(card: { id: string; title: string; path: string; content: string }): Promise<BackupOutcome>;
  /** `updateNoteGuarded` with `aiDetail: "follow-up"`; `written` is the file text the commit produced. */
  write(
    card: CheckCardSnapshot,
    patch: { summary?: string; detail: string; aiDetail: "follow-up" },
    options: WriteOptions
  ): Promise<WriteOutcome>;
  /** `updateNoteRawGuarded(path, () => original, { expectedContent: written })`: "discarded" when the file is not `written` any more. */
  restore(card: CheckCardSnapshot, written: string): Promise<"written" | "discarded">;
}

/** One card an apply changed, for the host's undo step: the values before and after, the hash read back. */
export interface AppliedCard {
  id: string;
  title: string;
  path: string;
  backupPath: string;
  before: { summary: string; detail: string; detailAiHash?: string };
  after: { summary: string; detail: string; detailAiHash?: string };
}
export interface RestoreBlocked {
  id: string;
  title: string;
  path: string;
  /** The backup made before the first write: the note as it was. */
  backupPath: string;
}

export type ApplyOutcome =
  | { status: "applied"; cards: AppliedCard[] }
  /** Another map is on screen, or the suggestion is not there any more. */
  | { status: "not-available" }
  /** A card is gone. */
  | { status: "card-gone" }
  /** AI started to use a card. */
  | { status: "busy" }
  /** The check now says the suggestion cannot be applied (a note was edited or locked, a sentence changed): shown with `preview.reason`. */
  | { status: "not-applicable"; preview: IssuePreview }
  /** The edits are not the ones on screen: show `preview` and ask for another press. Nothing was written. */
  | { status: "preview-changed"; preview: IssuePreview }
  | { status: "backup-failed" }
  /** A write or the read-back failed. `restored`: every written note is back as it was; else `blocked` lists the notes not put back. */
  | { status: "write-failed"; restored: boolean; blocked: RestoreBlocked[] };

const sameEdits = (a: readonly ProofAppliedEdit[], b: readonly ProofAppliedEdit[]): boolean =>
  a.length === b.length &&
  a.every(
    (edit, at) =>
      edit.card === b[at].card &&
      edit.field === b[at].field &&
      edit.before === b[at].before &&
      edit.after === b[at].after &&
      edit.footnote === b[at].footnote
  );

/**
 * Applies one suggestion in the order the plan fixes: (1) read its cards again, refusing a switched map, a missing, locked or busy
 * card; (2) check again, and stop when the edits are not the ones shown; (3) back up every card, and write nothing if one backup
 * fails; (4) write the cards in the order of the result, each guarded by the text read in (1), the update-log line added to
 * Detail; (5) read every card back and verify; (6) on any failure put the written cards back, never over a newer edit;
 * (7) record the new summaries, the applied index and the pointers. Returns the result; it does not throw.
 */
export async function applyIssue(
  ports: ApplyPorts,
  check: ResearchCheck,
  index: number,
  shownEdits: readonly ProofAppliedEdit[]
): Promise<ApplyOutcome> {
  let outcome: ApplyOutcome | undefined;
  try {
    await ports.mutate(async () => {
      outcome = await run(ports, check, index, shownEdits);
    });
  } catch {
    outcome ??= { status: "write-failed", restored: false, blocked: [] };
  }
  return outcome ?? { status: "write-failed", restored: false, blocked: [] };
}

async function run(
  ports: ApplyPorts,
  check: ResearchCheck,
  index: number,
  shownEdits: readonly ProofAppliedEdit[]
): Promise<ApplyOutcome> {
  const issue = check.reply?.issues[index];
  if (check.state !== "done" || !issue || check.applied.has(index) || ports.mapId() !== check.mapId)
    return { status: "not-available" };
  // 1. Read again.
  const ids = [...new Set(issue.edits.map(edit => edit.card))].filter(Boolean);
  const states = new Map<string, CheckCardSnapshot | null>();
  for (const id of ids) states.set(id, await readSafe(ports, id));
  if (ids.some(id => !states.get(id))) return { status: "card-gone" };
  if (ids.some(id => ports.isBusy(id))) return { status: "busy" };
  // 2. Check again on what is there now.
  const preview = previewIssue(check, index, states);
  if (preview.kind === "look") return { status: "not-applicable", preview };
  if (!sameEdits(preview.edits, shownEdits)) return { status: "preview-changed", preview };
  // 3. Back up every card before the first write.
  const backups = new Map<string, string>();
  for (const change of preview.result.cards) {
    const card = states.get(change.id) as CheckCardSnapshot;
    const backup = await safely(() =>
      ports.backup({ id: card.id, title: card.title, path: card.path, content: card.raw })
    );
    if (!backup?.ok) return { status: "backup-failed" };
    backups.set(card.id, backup.path);
  }
  // 4. Write, in the order of the result.
  const expected = new Map<string, { summary: string; detail: string }>();
  const done: Array<{ card: CheckCardSnapshot; written: string }> = [];
  let failed = false;
  for (const change of preview.result.cards) {
    const card = states.get(change.id) as CheckCardSnapshot;
    const summary = change.summary ?? card.summary;
    const detail = appendUpdateLog(change.detail ?? card.detail, {
      template: card.template,
      language: ports.log.language,
      now: ports.now(),
      text: ports.log.text
    });
    expected.set(card.id, { summary, detail });
    const result = await safely(() =>
      ports.write(
        card,
        { ...(change.summary !== undefined ? { summary } : {}), detail, aiDetail: "follow-up" },
        {
          expectedContent: card.raw,
          detailTemplate: card.template,
          authorize: () => ports.mapId() === check.mapId && !ports.isBusy(card.id)
        }
      )
    );
    if (result?.outcome !== "written") {
      failed = true;
      break;
    }
    done.push({ card, written: result.written });
  }
  // 5. Read back and verify.
  const after = new Map<string, CheckCardSnapshot>();
  if (!failed) {
    for (const { card } of done) {
      const now = await readSafe(ports, card.id);
      const want = expected.get(card.id) as { summary: string; detail: string };
      if (!now || now.summary !== want.summary || now.detail !== want.detail || !matchesAiHash(now)) {
        failed = true;
        break;
      }
      after.set(card.id, now);
    }
  }
  // 6. Put the written cards back, newest first; a card changed since our write is never overwritten.
  if (failed) {
    const blocked: RestoreBlocked[] = [];
    for (const { card, written } of [...done].reverse()) {
      const back = await safely(() => ports.restore(card, written));
      if (back !== "written")
        blocked.push({ id: card.id, title: card.title, path: card.path, backupPath: backups.get(card.id) ?? "" });
    }
    return { status: "write-failed", restored: blocked.length === 0, blocked };
  }
  // 7. Remember.
  const cards: AppliedCard[] = done.map(({ card }) => {
    const now = after.get(card.id) as CheckCardSnapshot;
    check.own.set(card.id, now.summary);
    return {
      id: card.id,
      title: card.title,
      path: now.path,
      backupPath: backups.get(card.id) ?? "",
      before: { summary: card.summary, detail: card.detail, detailAiHash: card.detailAiHash },
      after: { summary: now.summary, detail: now.detail, detailAiHash: now.detailAiHash }
    };
  });
  check.applied.add(index);
  check.pointedAt = [...preview.result.pointedAt];
  return { status: "applied", cards };
}

async function safely<T>(work: () => Promise<T>): Promise<T | undefined> {
  try {
    return await work();
  } catch {
    return undefined;
  }
}
const readSafe = (ports: ApplyPorts, id: string): Promise<CheckCardSnapshot | null> =>
  safely(() => ports.readCard(id)).then(card => card ?? null);

import { withBooksOf } from "../../core/book-pipeline/books";
import type { ChatView } from "./chat-view";
import { type ChatReplyStep } from "./merge-drafts";
import { withVerifiedNoteHistory, type TransactionEntry } from "./map-transaction";
import { type ChatRun } from "./chat-action-writer";
import { t } from "../../i18n";
import { errorMessage } from "../../core/error-message";
import { type App, type Editor, Notice, TFile, parseYaml } from "obsidian";
import { type MapChatOrigin } from "./map-chat";
import { MapChatTurnRecord } from "./map-chat-turn-record";
import type VisualAgentMapPlugin from "../../main";
import type { MapSession } from "./session/map-session";
import type { ChatTurnState } from "./chat-turn-state";
import type { ChatPicture } from "./chat-picture";
import type { ChatRequest } from "./chat-request";
import { cardVault } from "../../core/card-vault";

/**
 * Frontmatter keys that only stamp when a note was last written. Any write sets `updated` anew, the undo of a later step too
 * (an undone research leaves the note as it was, with a new time), so they are not something the user changed.
 */
const WRITE_TIMES = ["updated", "research-retrieved-at"];
/**
 * A card note as the reply's undo compares it: its frontmatter as data, without the write times and in no particular key
 * order (a rewrite of the frontmatter may order its keys anew), and its body exactly. A word typed by hand still differs.
 */
function comparableNoteText(text: string): string {
  const head = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!head) return text;
  let data: unknown;
  try {
    data = parseYaml(head[1]);
  } catch {
    return text;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return text;
  const fields = data as Record<string, unknown>;
  const keys = Object.keys(fields)
    .filter(key => !WRITE_TIMES.includes(key))
    .sort();
  return JSON.stringify([keys.map(key => [key, fields[key]]), text.slice(head[0].length)]);
}

/** What undoing a chat reply needs from the map view. */
export interface ChatUndoHost {
  app(): App;
  plugin(): Pick<VisualAgentMapPlugin, "repo" | "mutate" | "logs">;
  session(): MapSession;
  chatTurn(): ChatTurnState;
  chatPicture(): Pick<ChatPicture, "chatSelectedImage">;
  chatRequest(): Pick<ChatRequest, "foundForReply" | "notesForReply">;
  chat(): Pick<ChatView, "markTurn"> | null;
  applying(): boolean;
  travelBackTo(step: TransactionEntry): Promise<void>;
  closed(): boolean;
  readChatFile(path: string): Promise<{ file: TFile; text: string; editor: Editor | null } | null>;
}

/** A written reply becomes one undo step of the view; this keeps that step and reports on it. */
export class ChatUndo {
  constructor(private readonly host: ChatUndoHost) {}
  private get plugin(): ReturnType<ChatUndoHost["plugin"]> {
    return this.host.plugin();
  }
  private get chatTurn(): ChatTurnState {
    return this.host.chatTurn();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  private get app(): App {
    return this.host.app();
  }
  private get path(): string {
    return this.host.session().path;
  }
  private get history(): MapSession["history"] {
    return this.host.session().history;
  }
  private get chatPicture(): ReturnType<ChatUndoHost["chatPicture"]> {
    return this.host.chatPicture();
  }
  private get chatRequest(): ReturnType<ChatUndoHost["chatRequest"]> {
    return this.host.chatRequest();
  }
  /** The undo step of the reply applied last (undefined when it wrote nothing): the chat's "undo this reply" button acts on it. */
  chatReplyEntry(): TransactionEntry | undefined {
    return this.chatTurn.chatReplyStep?.entry;
  }
  /** True when undoing takes back exactly that reply, with the diagrams VAM added to its notes, and nothing else. */
  private isNewestUndoStep(entry: TransactionEntry): boolean {
    return this.history.stepsBackTo(entry) > 0;
  }
  /** Where the undo step of a written reply is now (see the chat's "Undo this reply" button). */
  chatReplyUndoState(entry: TransactionEntry): "top" | "undone" | "other" {
    if (this.isNewestUndoStep(entry)) return "top";
    return this.history.undone(entry) ? "undone" : "other";
  }
  /** Undoes exactly the reply when it is the newest undo step; otherwise nothing changes and the Notice says how to undo in order. */
  async undoChatReply(entry: TransactionEntry): Promise<"undone" | "later"> {
    const later = (): "later" => {
      if (this.chatReplyUndoState(entry) !== "undone") new Notice(t("ui.map_chat_undo_reply_later"));
      return "later";
    };
    if (this.host.applying() || !this.isNewestUndoStep(entry)) return later();
    // Through the write queue like Mod+Z: an undo outside it saves Map.md as an outside edit, and changed() clears the history.
    let undone = false;
    await this.plugin.mutate(async () => {
      if (this.host.applying() || !this.isNewestUndoStep(entry)) return;
      await this.host.travelBackTo(entry);
      undone = true;
    });
    return undone ? "undone" : later();
  }
  /** What the finished turn tells the panel: the cards of other maps VAM found for it, and the picture it sent ("AI looked at this picture"). */
  markChatTurn(origin: MapChatOrigin, request: { imageDataUrl?: string; context?: object }): void {
    // The cards VAM found are named only now that the request went through (a failed or stopped one tells nothing).
    const found = request.context ? this.chatTurn.chatFound.get(request.context) : undefined;
    if (found && request.context) {
      this.chatTurn.chatFound.delete(request.context);
      this.host.chat()?.markTurn({ foundCards: this.chatRequest.foundForReply(found) });
    }
    const read = request.context ? this.chatTurn.chatSourcesRead.get(request.context) : undefined;
    const readNotes = read && this.chatRequest.notesForReply(read);
    if (request.context) this.chatTurn.chatSourcesRead.delete(request.context);
    if (readNotes) this.host.chat()?.markTurn({ readNotes });
    if (!request.imageDataUrl) return;
    const picture = this.chatPicture.chatSelectedImage(origin.imageId);
    const note = (picture?.selected.note ?? "").trim();
    const name = picture ? (picture.path.split("/").pop() ?? picture.path) : "";
    this.host.chat()?.markTurn({ seenImage: { note: note || name } });
  }
  /** The text of a Markdown file as the user sees it (an open editor first), or null when there is no such file. */
  async chatFileText(path: string): Promise<string | null> {
    return (await this.host.readChatFile(path))?.text ?? null;
  }
  chatUndoRefusal(): Error {
    return Object.assign(new Error(t("ui.map_chat_undo_files_changed")), { kind: "stale" as const });
  }
  /**
   * What a reply's undo step checks before it touches anything: the structure of Map.md (positions and viewport are layout,
   * as in every map transaction), every note the reply wrote (see {@link comparableNoteText}: the write times of a later step that
   * was undone do not count), and the whole text of every Markdown file it edited or created.
   */
  private async chatReplyFingerprint(
    mapPath: string,
    noteIds: ReadonlySet<string>,
    files: ReadonlySet<string>,
    parked: ReadonlySet<string> = new Set(),
    snapshots?: Map<TFile, string>,
    /** The reply changed no book's record: what a running book saves in it since does not count. */
    keepsBooks = false
  ): Promise<string> {
    const map = await this.plugin.repo.readMap(mapPath);
    const notes: [string, string | null][] = [];
    for (const node of map.nodes)
      if (noteIds.has(node.id)) {
        const file = this.app.vault.getAbstractFileByPath(node.path);
        const text = file instanceof TFile ? await cardVault(this.app).read(file) : null;
        notes.push([node.id, text === null ? null : comparableNoteText(text)]);
        if (file instanceof TFile && text !== null) snapshots?.set(file, text);
      }
    const texts: [string, string | null][] = [];
    for (const path of files) texts.push([path, await this.chatFileText(path)]);
    // Cards the reply deleted are not in the map any more; their notes, where they were parked, count like the others.
    for (const path of parked) {
      const file = this.app.vault.getAbstractFileByPath(path);
      const text = await this.chatFileText(path);
      texts.push([path, text === null ? null : comparableNoteText(text)]);
      if (file instanceof TFile && text !== null) snapshots?.set(file, text);
    }
    return JSON.stringify({
      map: {
        ...(keepsBooks ? withBooksOf(map, {}) : map),
        viewport: null,
        nodes: map.nodes.map(node => ({ ...node, x: null, y: null }))
      },
      notes,
      texts
    });
  }
  /**
   * Turns the entries a reply pushed into one undo step labelled as the AI chat's. Undo and redo first compare every file the
   * reply touched with what it left (or what the last undo left): any difference refuses the whole step and nothing is
   * touched. Then the entries run like one (newest first for undo); a failure part-way puts back what already ran.
   */
  private async pushChatReplyEntry(
    entries: TransactionEntry[],
    mapPath: string,
    noteIds: ReadonlySet<string>,
    files: ReadonlySet<string>,
    parked: ReadonlySet<string> = new Set(),
    /** The turn's conversation record (switch on): undo, redo and a refused undo are written to it. */
    record: MapChatTurnRecord | null = null
  ): Promise<ChatReplyStep | undefined> {
    if (!entries.length) return undefined;
    const keepsBooks = (): boolean => entries.every(entry => entry.onBookSave === "keep");
    // Where the map is now: a reply that renamed the map moves it, and its undo or redo moves it back.
    let at = mapPath;
    const fingerprint = (snapshots?: Map<TFile, string>): Promise<string> =>
      this.chatReplyFingerprint(at, noteIds, files, parked, snapshots, keepsBooks());
    let expected = await fingerprint();
    const run = async (redo: boolean): Promise<void> => {
      const snapshots = new Map<TFile, string>();
      if ((await fingerprint(snapshots)) !== expected) {
        record?.event("undo_refused");
        throw this.chatUndoRefusal();
      }
      const list = redo ? entries : [...entries].reverse();
      await withVerifiedNoteHistory(this.plugin.repo, snapshots, async scoped => {
        const done: TransactionEntry[] = [];
        try {
          for (const entry of list) {
            await (redo ? entry.redo(scoped) : entry.undo(scoped));
            done.push(entry);
          }
        } catch (error) {
          try {
            for (const entry of done.reverse()) await (redo ? entry.undo(scoped) : entry.redo(scoped));
          } catch (rollback) {
            // best effort; the original error is what the user sees
            this.plugin.logs.appendLog("error", `Map chat undo was not put back: ${errorMessage(rollback)}`);
          }
          throw error;
        }
      });
      at = this.path;
      expected = await fingerprint();
      record?.event(redo ? "redo" : "undo");
    };
    // Solo: a job that began before the reply ended (an expand) must not fold the reply into its own step.
    const step: TransactionEntry = {
      undo: () => run(false),
      redo: () => run(true),
      label: t("ui.map_chat_undo_label"),
      get onBookSave() {
        return keepsBooks() ? ("keep" as const) : undefined;
      }
    };
    this.history.pushSolo(step);
    this.history.noteWrites(
      step,
      (this.host.session().map?.nodes ?? []).filter(node => noteIds.has(node.id)).map(node => node.path)
    );
    return {
      entry: step,
      absorb: async (entry: TransactionEntry): Promise<void> => {
        entries.push(entry);
        expected = await fingerprint();
      },
      intact: async () => (await fingerprint()) === expected
    };
  }
  /**
   * The writes of one reply become one undo step of this view. Each was a map transaction (or a guarded file write) like a manual edit,
   * so undo checks the files instead of writing an old snapshot over them. Another view of the same map keeps no entry
   * that would not know about these writes: its history is cleared, as for any change made outside it.
   * `ownsReply`: the reply is the map chat's own (a topic chat's is not the one "Undo this reply" points at).
   */
  async closeReply(
    run: ChatRun,
    anchorPath: string,
    touched: ReadonlySet<string>,
    record: MapChatTurnRecord | null,
    ownsReply: boolean,
    wrote: boolean
  ): Promise<void> {
    const entries = this.history.closeGroup();
    if (ownsReply) this.chatTurn.chatReplyStep = undefined;
    if (wrote) {
      try {
        if (!this.closed && this.path === anchorPath) {
          const step = await this.pushChatReplyEntry(
            entries,
            anchorPath,
            run.notes ?? new Set(),
            run.files ?? new Set(),
            run.parked ?? new Set(),
            record
          );
          if (ownsReply) this.chatTurn.chatReplyStep = step;
        }
      } catch (error) {
        // The check could not be read: the writes stay, without an undo step (never a half one).
        this.plugin.logs.appendLog("error", `Map chat reply has no undo step: ${errorMessage(error)}`);
        new Notice(t("ui.map_chat_undo_missing"));
      }
    }
  }
}

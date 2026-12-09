import { errorMessage } from "../../../core/error-message";
import { type ChatReplyStep } from "../merge-drafts";
import { withVerifiedNoteHistory, type TransactionEntry } from "../map-transaction";
import { t } from "../../../i18n";
import { Notice, TFile } from "obsidian";
import { isManagedMapPath } from "../../../repository";
import {
  MapChatPanel,
  type MapChatOrigin,
  type MapChatSavedTurn,
  type MapChatTurnHandle,
  settledLine
} from "../map-chat";
import {
  chatNoteName,
  transcriptMarkdown,
  type TranscriptRef,
  type TranscriptTurn
} from "../../../core/map-chat-transcript";
import { basisSummary } from "../../../core/map-chat-basis";
import type { MapChatRequest } from "../../../core/map-chat-service";
import { pickLatest, restoreConversation, type RecordTurnStatus } from "../../../core/map-chat-records";
import { MapChatRecordWriter, type MapChatRecordTarget } from "../map-chat-record-writer";
import { type MapChatRecordSessionPorts } from "../map-chat-record-session";
import { MapChatTurnRecord, type TurnEndFields } from "../map-chat-turn-record";
import type { VisualAgentMapView } from "../view";

/** Map chat: turn records, transcript, reply undo and carry-over. Moved out of view.ts (PR #276). */
export class MapChatRecords {
  constructor(private readonly view: VisualAgentMapView) {}

  /** True while the conversation itself switches maps (create_map, open_map): the conversation goes along instead of restarting. */
  chatCarryOver = false;
  /** The step of the reply that is applying or just applied; the chat's merge hands it to its task. */
  chatReplyStep: ChatReplyStep | undefined;
  // The session's writer and newest turn record, under their old names (the `?.` is for fixtures that never ran the constructor).
  get chatRecords(): MapChatRecordWriter | null {
    return this.view.chatRecordSession?.writer ?? null;
  }
  set chatRecords(writer: MapChatRecordWriter | null) {
    this.view.chatRecordSession.writer = writer;
  }
  get chatLastRecord(): MapChatTurnRecord | null {
    return this.view.chatRecordSession?.last ?? null;
  }
  set chatLastRecord(record: MapChatTurnRecord | null) {
    this.view.chatRecordSession.last = record;
  }
  /** The undo step of the reply applied last (undefined when it wrote nothing): the chat's "undo this reply" button acts on it. */
  chatReplyEntry(): TransactionEntry | undefined {
    return this.chatReplyStep?.entry;
  }
  /** Where the undo step of a written reply is now (see the chat's "Undo this reply" button). */
  chatReplyUndoState(entry: TransactionEntry): "top" | "undone" | "other" {
    if (this.view.isNewestUndoStep(entry)) return "top";
    return (this.view.history.redoEntry as unknown) === entry ? "undone" : "other";
  }
  /** Undoes exactly the reply when it is the newest undo step; otherwise nothing changes and the Notice says how to undo in order. */
  async undoChatReply(entry: TransactionEntry): Promise<"undone" | "later"> {
    const later = (): "later" => {
      if (this.chatReplyUndoState(entry) !== "undone") new Notice(t("ui.map_chat_undo_reply_later"));
      return "later";
    };
    if (this.view.chatApply.chatApplying || !this.view.isNewestUndoStep(entry)) return later();
    // Through the write queue like Mod+Z: an undo outside it saves Map.md as an outside edit, and changed() clears the history.
    let undone = false;
    await this.view.plugin.mutate(async () => {
      if (this.view.chatApply.chatApplying || !this.view.isNewestUndoStep(entry)) return;
      await this.view.travel(false);
      undone = true;
    });
    return undone ? "undone" : later();
  }
  // ---- conversation records (the settings switch "save map AI conversations") -----------------------------------------

  chatRecordTarget(): MapChatRecordTarget {
    const managed = isManagedMapPath(this.view.plugin.settings, this.view.path);
    return {
      root: managed ? this.view.plugin.repo.topicRoot(this.view.path) : null,
      mapPath: this.view.path,
      mapId: this.view.map?.id ?? ""
    };
  }
  /** What the record session reads from this view and the plugin (all lazily: the view's app may not exist yet when it is built). */
  chatRecordPorts(): MapChatRecordSessionPorts {
    const adapter = () => this.view.plugin.repo.app.vault.adapter;
    const app = () => this.view.app;
    return {
      enabled: () => this.view.plugin.settings.mapChatRecords === true,
      closed: () => this.view.closed,
      createWriter: () => {
        const writer = new MapChatRecordWriter({
          app: this.view.plugin.repo.app,
          log: (level, message) => this.view.plugin.logs.appendLog(level, message),
          disposed: () => this.view.plugin.repo.isDisposed(),
          // The writer calls this once per conversation; the chat itself goes on.
          onFailure: () => {
            new Notice(t("ui.map_chat_record_failed"));
          },
          pluginVersion: this.view.plugin.manifest?.version ?? "0.0.0",
          configDir: this.view.app.vault.configDir
        });
        return writer;
      },
      register: writer => this.view.plugin.registerMapChatRecordWriter(writer),
      disposed: () => this.view.plugin.repo.isDisposed(),
      target: () => this.chatRecordTarget(),
      log: message => this.view.plugin.logs.appendLog("error", `Map chat record: ${message}`),
      files: {
        exists: path => adapter().exists(path),
        list: dir => adapter().list(dir),
        read: path => adapter().read(path)
      },
      get configDir() {
        return app().vault.configDir;
      }
    };
  }
  /** The settings switch for conversation records was flipped: the panel shows or hides what depends on it. */
  refreshChatRecordsSwitch(): void {
    this.view.chat?.refreshNewButton();
  }
  /** Closing the view loses nothing: the switch is on, no write failed, and the record has every finished turn. */
  chatRecordSaved(): boolean {
    return this.view.chatRecordSession.saved(this.view.chat?.completedTurns());
  }
  /** The view closes: the writer takes no new line (what is queued still runs), or none at all once the plugin is unloading. */
  closeChatRecords(): void {
    this.view.chatRecordSession.close();
  }
  /** Ends the running turn's record (a no-op when there is none or it already ended). */
  endChatRecord(status: RecordTurnStatus, fields?: TurnEndFields): void {
    this.view.chatRecordSession.end(status, fields);
  }
  /**
   * The request went out: writes the turn's start (and, for a conversation that began while the switch was off, its finished
   * turns first). Returns the turn's record, or null with the switch off.
   */
  beginChatRecord(
    chat: MapChatPanel,
    turn: MapChatTurnHandle,
    request: MapChatRequest,
    origin: MapChatOrigin
  ): MapChatTurnRecord | null {
    if (!this.view.chatRecordSession.ensure()) return null;
    try {
      const record = this.view.chatRecordSession.begin(chat, turn, request, origin, this.view.chatApply.chatAutoApply);
      // Research began while the record was off: the mark goes in with the first turn written after it came back on.
      this.view.researchCtl.markResearchRecorded(record);
      this.view.markSourcesRecorded(record);
      this.view.markFoundRecorded(record, request);
      this.view.markOwnFilesRecorded(record);
      return record;
    } catch (error) {
      this.view.plugin.logs.appendLog("error", `Map chat record: ${errorMessage(error)}`);
      return null;
    }
  }
  /** The conversation left its map (or the view just opened): a new record conversation, and the map's latest one comes back. */
  startChatRecords(): void {
    this.view.chatRecordSession.restart();
    this.view.chiefOpened.clear();
    const seq = ++this.view.chatSend.chatRestoreSeq;
    if (this.view.plugin.settings.mapChatRecords !== true) {
      this.view.syncChiefEditor();
      return;
    }
    // The opening waits until the record is back: a restore only runs on an empty conversation, and it knows the openings already said.
    this.view.chatRestoring = true;
    void this.restoreChatRecords().finally(() => {
      if (seq !== this.view.chatSend.chatRestoreSeq) return;
      this.view.chatRestoring = false;
      this.view.syncChiefEditor();
    });
  }
  /**
   * Shows the map's latest saved conversation again and goes on writing to its file. Nothing happens when the file's version is
   * unknown (the next send opens a new file and this one is left as it is), or when the conversation moved on while the files were read.
   */
  async restoreChatRecords(): Promise<void> {
    const chat = this.view.chat;
    const map = this.view.map;
    if (!chat || !map || !isManagedMapPath(this.view.plugin.settings, this.view.path)) return;
    if (!this.view.chatRecordSession.ensure()) return;
    const epoch = this.view.chatRecordSession.epoch;
    const mapPath = this.view.path;
    let latest: ReturnType<typeof pickLatest>;
    try {
      latest = await this.view.chatRecordSession.readLatest(this.view.plugin.repo.topicRoot(mapPath));
    } catch (error) {
      this.view.plugin.logs.appendLog("error", `Map chat record: ${errorMessage(error)}`);
      return;
    }
    if (
      !latest ||
      latest.parsed.unrecoverable ||
      this.view.closed ||
      epoch !== this.view.chatRecordSession.epoch ||
      chat !== this.view.chat ||
      chat.hasMessages ||
      chat.isBusy ||
      this.view.chatApply.chatApplying ||
      this.view.path !== mapPath ||
      this.view.map?.id !== map.id
    )
      return;
    const restored = restoreConversation(latest.id, latest.parsed.lines);
    chat.restore(restored);
    if (chat.conversationId !== restored.id) return;
    for (const opening of restored.openings) this.view.chiefOpened.add(opening.key);
    // The file says this conversation started research: its turns keep the allow-list (an older file has no mark: false).
    if (restored.startedResearch) {
      this.view.researchCtl.chatStartedResearch = true;
      this.view.researchCtl.chatResearchMarkedIn = restored.id;
    }
    // Likewise for the sources: the restored conversation's turns stay untrusted and its writes behind the plan (an older file: false).
    if (restored.readsSources) {
      this.view.chatReadsSources = true;
      this.view.chatSourcesMarkedIn = restored.id;
    }
    const handle = this.view.plugin.repo.app.vault.getAbstractFileByPath(latest.path ?? "");
    this.view.chatRecordSession.resume(latest, restored, handle instanceof TFile ? handle : (latest.path ?? ""));
    this.view.chatFiles.restore(restored.id, restored.ownFiles, restored.attachedFiles);
    for (const item of chat.completedTurns()) this.view.chatRecordSession.markLogged(item.answer);
    this.view.chatPanel.relocateMapChat();
  }
  chatUndoRefusal(): Error {
    return Object.assign(new Error(t("ui.map_chat_undo_files_changed")), { kind: "stale" as const });
  }
  /**
   * What a reply's undo step checks before it touches anything: the structure of Map.md (positions and viewport are layout,
   * as in every map transaction), the whole text of every note the reply wrote, and of every Markdown file it edited or created.
   */
  async chatReplyFingerprint(
    mapPath: string,
    noteIds: ReadonlySet<string>,
    files: ReadonlySet<string>,
    parked: ReadonlySet<string> = new Set(),
    snapshots?: Map<TFile, string>
  ): Promise<string> {
    const map = await this.view.plugin.repo.readMap(mapPath);
    const notes: [string, string | null][] = [];
    for (const node of map.nodes)
      if (noteIds.has(node.id)) {
        const file = this.view.app.vault.getAbstractFileByPath(node.path);
        const text = file instanceof TFile ? await this.view.app.vault.read(file) : null;
        notes.push([node.id, text]);
        if (file instanceof TFile && text !== null) snapshots?.set(file, text);
      }
    const texts: [string, string | null][] = [];
    for (const path of files) texts.push([path, await this.view.chatMapActions.chatFileText(path)]);
    // Cards the reply deleted are not in the map any more; their notes, where they were parked, count like the others.
    for (const path of parked) {
      const file = this.view.app.vault.getAbstractFileByPath(path);
      const text = await this.view.chatMapActions.chatFileText(path);
      texts.push([path, text]);
      if (file instanceof TFile && text !== null) snapshots?.set(file, text);
    }
    return JSON.stringify({
      map: { ...map, viewport: null, nodes: map.nodes.map(node => ({ ...node, x: null, y: null })) },
      notes,
      texts
    });
  }
  /**
   * Turns the entries a reply pushed into one undo step labelled as the AI chat's. Undo and redo first compare every file the
   * reply touched with what it left (or what the last undo left): any difference refuses the whole step and nothing is
   * touched. Then the entries run like one (newest first for undo); a failure part-way puts back what already ran.
   */
  async pushChatReplyEntry(
    entries: TransactionEntry[],
    mapPath: string,
    noteIds: ReadonlySet<string>,
    files: ReadonlySet<string>,
    parked: ReadonlySet<string> = new Set(),
    /** The turn's conversation record (switch on): undo, redo and a refused undo are written to it. */
    record: MapChatTurnRecord | null = null
  ): Promise<ChatReplyStep | undefined> {
    if (!entries.length) return undefined;
    // Where the map is now: a reply that renamed the map moves it, and its undo or redo moves it back.
    let at = mapPath;
    const fingerprint = (snapshots?: Map<TFile, string>): Promise<string> =>
      this.chatReplyFingerprint(at, noteIds, files, parked, snapshots);
    let expected = await fingerprint();
    const run = async (redo: boolean): Promise<void> => {
      const snapshots = new Map<TFile, string>();
      if ((await fingerprint(snapshots)) !== expected) {
        record?.event("undo_refused");
        throw this.chatUndoRefusal();
      }
      const list = redo ? entries : [...entries].reverse();
      await withVerifiedNoteHistory(this.view.plugin.repo, snapshots, async scoped => {
        const done: TransactionEntry[] = [];
        try {
          for (const entry of list) {
            await (redo ? entry.redo(scoped) : entry.undo(scoped));
            done.push(entry);
          }
        } catch (error) {
          try {
            for (const entry of done.reverse()) await (redo ? entry.undo(scoped) : entry.redo(scoped));
          } catch {
            // best effort; the original error is what the user sees
          }
          throw error;
        }
      });
      at = this.view.path;
      expected = await fingerprint();
      record?.event(redo ? "redo" : "undo");
    };
    // Solo: a job that began before the reply ended (an expand) must not fold the reply into its own step.
    const step: TransactionEntry = {
      undo: () => run(false),
      redo: () => run(true),
      label: t("ui.map_chat_undo_label")
    };
    this.view.history.pushSolo(step);
    return {
      entry: step,
      absorb: async (entry: TransactionEntry): Promise<void> => {
        entries.push(entry);
        expected = await fingerprint();
      }
    };
  }
  /** What the chat window gets of a saved turn: the vault paths of the cards and notes it named, and the picture candidates. */
  chatTranscriptTurn(turn: MapChatSavedTurn): TranscriptTurn {
    const { question, answer } = turn;
    const refs: TranscriptRef[] = [];
    const seen = new Set<string>();
    const topic = (id: string): void => {
      if (seen.has(id)) return;
      seen.add(id);
      const node = this.view.map?.nodes.find(item => item.id === id);
      if (node) refs.push({ kind: "topic", path: node.path, title: this.view.notes.get(id)?.title ?? node.path });
    };
    for (const chip of question.origin?.chips ?? []) {
      if (chip.kind === "topic") topic(chip.id);
      else if (chip.kind === "file") refs.push({ kind: "file", path: chip.path, title: "" });
      else refs.push({ kind: "snippet", path: chip.path, title: "", text: chip.text });
    }
    for (const id of question.origin?.selectedIds ?? []) topic(id);
    // What the cards of the turn were built from: one plain line per distinct basis (escaped when the note is written).
    const basisLabels = {
      research: t("ui.map_chat_note_basis_research_0", "{0}"),
      note: t("ui.map_chat_note_basis_note_0", "{0}"),
      outline: t("ui.map_chat_note_basis_outline")
    };
    const basis = [
      ...new Set(answer.lines.flatMap(line => (line.basis ? [basisSummary(line.basis, basisLabels)] : [])))
    ];
    return {
      question: question.text,
      ...(question.auto ? { auto: true } : {}),
      ...(basis.length ? { basis } : {}),
      steers: (question.steers ?? []).filter(steer => steer.state === "live").map(steer => steer.text),
      refs,
      answer: answer.text,
      lines: answer.lines.map(line => settledLine(line).text),
      ...(answer.plan ? { plan: answer.plan.state } : {}),
      images: (answer.images ?? []).map(block => ({
        nodeTitle: block.nodeTitle,
        query: block.query,
        state: block.state,
        ...(block.reason ? { reason: block.reason } : {}),
        items: block.items.map(entry => ({
          title: entry.candidate.title,
          source: entry.candidate.source,
          ...(entry.inserted ? { inserted: entry.inserted } : {})
        }))
      }))
    };
  }
  /**
   * "Save as a note": writes the finished turns to `<map folder>/Chats/<date> <first sentence>.md`, a new file every time
   * (the repository's unique name adds " 2", " 3"; `vault.create` never overwrites). The folder is the one of the map in view
   * when the button is pressed. The note is built by {@link transcriptMarkdown} from a whitelist, never from the raw text.
   */
  async saveChatTranscript(
    turns: MapChatSavedTurn[]
  ): Promise<{ ok: true; path: string } | { ok: false; reason: string }> {
    const map = this.view.map;
    if (this.view.closed || !map || !turns.length) return { ok: false, reason: t("ui.map_chat_save_unavailable") };
    const mapPath = this.view.path;
    const savedAt = new Date();
    const first = turns[0].question;
    const name = chatNoteName(first.origin?.text ?? first.text, savedAt, t("ui.map_chat_save_default_name"));
    const markdown = transcriptMarkdown({
      mapTitle: map.title,
      mapPath,
      savedAt,
      labels: {
        title: t("ui.map_chat_note_title"),
        map: t("ui.map_chat_note_map"),
        saved: t("ui.map_chat_note_saved"),
        you: t("ui.map_chat_role_you"),
        auto: t("ui.map_chat_role_auto"),
        steer: t("ui.map_chat_note_steer"),
        ai: t("ui.map_chat_role_ai"),
        references: t("ui.map_chat_note_references"),
        results: t("ui.map_chat_note_results"),
        planPending: t("ui.map_chat_note_plan_pending"),
        planApplied: t("ui.map_chat_note_plan_applied"),
        planCancelled: t("ui.map_chat_note_plan_cancelled"),
        images: t("ui.map_chat_note_images_0", "{0}"),
        imagesSearching: t("ui.map_chat_note_images_searching_0", "{0}"),
        imagesNone: t("ui.map_chat_note_images_none"),
        imagesFailed: t("ui.map_chat_note_images_failed_0", "{0}"),
        imagesStopped: t("ui.map_chat_note_images_stopped"),
        inserted: t("ui.map_chat_note_inserted_0", "{0}")
      },
      turns: turns.map(turn => this.chatTranscriptTurn(turn))
    });
    const written: { path: string; error?: unknown } = { path: "" };
    try {
      await this.view.plugin.mutate(async () => {
        // A failure is carried out as a result, not thrown: mutate() would show its own Notice for a throw, and this is the second.
        try {
          const folder = `${this.view.plugin.repo.topicRoot(mapPath)}/Chats`;
          await this.view.plugin.repo.folder(folder);
          const path = this.view.plugin.repo.unique(folder, name);
          await this.view.app.vault.create(path, markdown);
          written.path = path;
        } catch (error) {
          written.error = error;
        }
      });
    } catch (error) {
      written.error = error;
    }
    if (written.error !== undefined) {
      const reason = t("ui.map_chat_save_failed_0", errorMessage(written.error));
      new Notice(reason);
      return { ok: false, reason };
    }
    new Notice(t("ui.map_chat_saved_0", written.path));
    return { ok: true, path: written.path };
  }
}

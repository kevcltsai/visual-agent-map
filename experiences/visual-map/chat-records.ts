import { movedPaths } from "../../core/moved-paths";
import type { ChatView } from "./chat-view";
import { justDoneOf } from "./just-done";
import { errorMessage } from "../../core/error-message";
import type { CorpusCard } from "./cross-map-corpus";
import { t } from "../../i18n";
import { Notice, TFile } from "obsidian";
import { type MapDocument } from "../../map-model";
import { isManagedMapPath, type Note } from "../../repository";
import { reviewRun } from "./book-plan-chat";
import { type MapChatOrigin, type MapChatSavedTurn, type MapChatTurnHandle, settledLine } from "./map-chat";
import {
  chatNoteName,
  transcriptMarkdown,
  type TranscriptRef,
  type TranscriptTurn
} from "../../core/map-chat-transcript";
import { basisSummary } from "../../core/map-chat-basis";
import { MapChatFiles } from "../../core/map-chat-files";
import type { MapChatRequest } from "../../core/map-chat-service";
import { writeTags } from "../../core/note-tags";
import { pickLatest, restoreConversation, type RecordTurnStatus } from "../../core/map-chat-records";
import { buildResumeSummary, type ResumeSummary } from "../../core/map-chat-resume";
import { MapChatRecordWriter, type MapChatRecordTarget } from "./map-chat-record-writer";
import { MapChatRecordSession, type MapChatRecordSessionPorts } from "./map-chat-record-session";
import { MapChatTurnRecord, type TurnEndFields } from "./map-chat-turn-record";
import type { App } from "obsidian";
import type VisualAgentMapPlugin from "../../main";
import type { MapChatHost } from "./map-chat-types";

/** 「保存對話」 as the chat window reads and turns it. */
export const chatRecordsSwitch = (
  plugin: VisualAgentMapPlugin
): Required<Pick<MapChatHost, "recordsEnabled" | "setRecords">> => ({
  recordsEnabled: () => plugin.settings.mapChatRecords === true,
  setRecords: on => plugin.setMapChatRecords(on)
});

/** What the conversation records need from the map view. */
export interface ChatRecordsHost {
  app(): App;
  plugin(): VisualAgentMapPlugin;
  map(): MapDocument | null;
  path(): string;
  closed(): boolean;
  chat(): ChatView | null;
  notes(): Map<string, Note>;
  files(): MapChatFiles;
  autoApply(): boolean;
  /** The cards VAM found for a request, when it found any. */
  found(context: object): { cards: CorpusCard[]; cut: boolean; byWords: boolean } | undefined;
  /** What this conversation may have done (its turns keep the allow-list): read for the marks, set again by a restore. */
  flags: {
    startedResearch(): boolean;
    readsSources(): boolean;
    restore(flag: "startedResearch" | "readsSources"): void;
    /** What the user typed in the restored conversation. */
    typed(texts: readonly string[]): void;
  };
  applying(): boolean;
  /** The map the chat was last moved to. */
  shownMapId(): string | undefined;
  relocate(): void;
}

/** Saved map conversations: the record file of the open conversation, what is marked in it, and saving a chat as a note. */
export class ChatRecords {
  /**
   * Conversation records (the settings switch "save map AI conversations"). The writer exists only after the switch was on at a use
   * (send, open); with the switch off nothing here runs.
   */
  readonly session: MapChatRecordSession;
  /** The record conversation whose file already carries the `research_started` mark (kept apart from the flag: the record may have been off when research began). */
  private researchMarkedIn: string | null = null;
  /** The record conversation whose file already carries the `sources_read` mark. */
  sourcesMarkedIn: string | null = null;
  /** The plans (`runId:phaseStartedAt` of the gate) whose chief editor opening this conversation has; in memory, for a conversation with no record. */
  private readonly chiefOpened = new Set<string>();
  private chatRestoring = false;
  private chatRestoreSeq = 0;
  constructor(private readonly host: ChatRecordsHost) {
    this.session = new MapChatRecordSession(this.ports());
  }
  private get app(): App {
    return this.host.app();
  }
  private get plugin(): ReturnType<ChatRecordsHost["plugin"]> {
    return this.host.plugin();
  }
  private get map(): MapDocument | null {
    return this.host.map();
  }
  private get path(): string {
    return this.host.path();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  private get chat(): ChatView | null {
    return this.host.chat();
  }
  /** "New conversation": the next send starts a new file. */
  newFile(): void {
    this.session.restart();
    this.chiefOpened.clear();
    this.syncChiefEditor();
  }
  target(): MapChatRecordTarget {
    const managed = isManagedMapPath(this.plugin.settings, this.path);
    return {
      root: managed ? this.plugin.repo.topicRoot(this.path) : null,
      mapPath: this.path,
      mapId: this.map?.id ?? ""
    };
  }
  /** What the record session reads from this view and the plugin (all lazily: the view's app may not exist yet when it is built). */
  private ports(): MapChatRecordSessionPorts {
    const adapter = () => this.plugin.repo.app.vault.adapter;
    const app = () => this.app;
    return {
      enabled: () => this.plugin.settings.mapChatRecords === true,
      closed: () => this.closed,
      createWriter: () => {
        const writer = new MapChatRecordWriter({
          app: this.plugin.repo.app,
          log: (level, message) => this.plugin.logs.appendLog(level, message),
          disposed: () => this.plugin.repo.isDisposed(),
          // The writer calls this once per conversation; the chat itself goes on.
          onFailure: () => {
            new Notice(t("ui.map_chat_record_failed"));
          },
          pluginVersion: this.plugin.manifest?.version ?? "0.0.0",
          configDir: this.app.vault.configDir
        });
        return writer;
      },
      register: writer => this.plugin.registerMapChatRecordWriter(writer),
      disposed: () => this.plugin.repo.isDisposed(),
      target: () => this.target(),
      log: message => this.plugin.logs.appendLog("error", `Map chat record: ${message}`),
      files: {
        exists: path => adapter().exists(path),
        list: dir => adapter().list(dir),
        read: path => adapter().read(path),
        modified: async path => {
          try {
            return (await adapter().stat(path))?.mtime ?? null;
          } catch {
            return null;
          }
        }
      },
      get configDir() {
        return app().vault.configDir;
      }
    };
  }
  /** Closing the view loses nothing: the switch is on, no write failed, and the record has every finished turn. */
  saved(): boolean {
    return this.session.saved(this.chat?.completedTurns());
  }
  /** The view closes: the writer takes no new line (what is queued still runs), or none at all once the plugin is unloading. */
  close(): void {
    this.session.close();
  }
  /** Ends the running turn's record (a no-op when there is none or it already ended). */
  end(status: RecordTurnStatus, fields?: TurnEndFields): void {
    this.session.end(status, fields);
  }
  /**
   * The request went out: writes the turn's start (and, for a conversation that began while the switch was off, its finished
   * turns first). Returns the turn's record, or null with the switch off.
   */
  begin(
    chat: ChatView,
    turn: MapChatTurnHandle,
    request: MapChatRequest,
    origin: MapChatOrigin
  ): MapChatTurnRecord | null {
    if (!this.session.ensure()) return null;
    try {
      const record = this.session.begin(chat, turn, request, origin, this.host.autoApply());
      // Research began while the record was off: the mark goes in with the first turn written after it came back on.
      this.markResearchRecorded(record);
      this.markSourcesRecorded(record);
      this.markFoundRecorded(record, request);
      this.markOwnFilesRecorded(record);
      return record;
    } catch (error) {
      this.plugin.logs.appendLog("error", `Map chat record: ${errorMessage(error)}`);
      return null;
    }
  }
  /** Writes a `cards_found` line: the cards (title and map) VAM found and sent with this message, and that they were shortened. */
  markFoundRecorded(record: MapChatTurnRecord | null, request: { context: object }): void {
    const found = this.host.found(request.context);
    if (!record || !found) return;
    record.event("cards_found", {
      topics: found.cards.map(card => ({ id: card.mapTitle, title: card.title })),
      ...(found.cut || found.byWords
        ? { reason: [found.cut ? "cut" : "", found.byWords ? "ranked by words" : ""].filter(Boolean).join(", ") }
        : {})
    });
  }
  /** Writes the `sources_read` mark once per record conversation (the sources were sent: a reopened conversation keeps its writes behind the plan). */
  markSourcesRecorded(record: MapChatTurnRecord | null): void {
    const writer = this.session.writer;
    if (!this.host.flags.readsSources() || !record || !writer || this.plugin.settings.mapChatRecords !== true) return;
    if (writer.conversationId !== record.conversationId || this.sourcesMarkedIn === record.conversationId) return;
    this.sourcesMarkedIn = record.conversationId;
    record.event("sources_read");
  }
  /** Writes a `file_written` line for each version of an own file the record does not hold yet (the record may have been off, or new). */
  markOwnFilesRecorded(record: MapChatTurnRecord | null): void {
    const writer = this.session.writer;
    if (!record || !writer || this.plugin.settings.mapChatRecords !== true) return;
    if (writer.conversationId !== record.conversationId) return;
    for (const mark of this.host.files().marksFor(record.conversationId))
      record.event(mark.kind, { path: mark.path, hash: mark.hash });
  }
  /** A `read_md_file` of the chat: the file ledger decides (see {@link MapChatFiles.acceptRead}); the record gets the `file_read` line. */
  async acceptChatRead(path: string, record: MapChatTurnRecord | null): Promise<boolean> {
    const accepted = await this.host.files().acceptRead(path);
    if (!accepted) return false;
    record?.event("file_read", { path: accepted.path, chars: accepted.chars });
    return true;
  }
  /** Writes the `research_started` mark once per record conversation, and only while the record is on (otherwise the next turn writes it). */
  markResearchRecorded(record: MapChatTurnRecord | null): void {
    const writer = this.session.writer;
    if (!this.host.flags.startedResearch() || !record || !writer || this.plugin.settings.mapChatRecords !== true)
      return;
    if (writer.conversationId !== record.conversationId || this.researchMarkedIn === record.conversationId) return;
    this.researchMarkedIn = record.conversationId;
    record.event("research_started");
  }
  /** The conversation left its map (or the view just opened): a new record conversation, and the map's latest one comes back. */
  start(): void {
    this.session.restart();
    this.chiefOpened.clear();
    const seq = ++this.chatRestoreSeq;
    if (this.plugin.settings.mapChatRecords !== true) {
      this.syncChiefEditor();
      return;
    }
    // The opening waits until the record is back: a restore only runs on an empty conversation, and it knows the openings already said.
    this.chatRestoring = true;
    void this.restore().finally(() => {
      if (seq !== this.chatRestoreSeq) return;
      this.chatRestoring = false;
      this.syncChiefEditor();
    });
  }
  /**
   * The chat speaks as the chief editor while the plan waits for the author, and says the opening once per conversation and plan.
   * `phaseStartedAt` (set each time the run enters gate 1) is the plan's stable mark. The opening is the model's `planOpening`, or a fixed line.
   */
  syncChiefEditor(): void {
    const chat = this.chat;
    if (!chat) return;
    // The toolbar renders before the chat mounts for a new map: until then this conversation is still the old map's.
    if (this.host.shownMapId() !== this.map?.id) return;
    chat.refreshSpeaker();
    const data = reviewRun(this.map);
    if (!data || this.chatRestoring) return;
    const key = `${data.runId}:${data.phaseStartedAt}`;
    if (this.chiefOpened.has(key)) return;
    this.chiefOpened.add(key);
    const text = data.planOpening ?? t("ui.book_editor_opening_fallback");
    chat.addOpening(text);
    if (this.plugin.settings.mapChatRecords === true && isManagedMapPath(this.plugin.settings, this.path))
      this.session.openingSaid(key, text);
  }
  /** "Resume summary": built from this map's saved records only; nothing is written, no provider is called. */
  async resumeSummary(): Promise<ResumeSummary> {
    const map = this.map;
    if (!map || this.plugin.settings.mapChatRecords !== true || !isManagedMapPath(this.plugin.settings, this.path))
      return { state: "empty", items: [] };
    try {
      const files = await this.session.readAll(this.plugin.repo.topicRoot(this.path));
      return buildResumeSummary(files, map.id);
    } catch (error) {
      this.plugin.logs.appendLog("error", `Map chat resume: ${errorMessage(error)}`);
      return { state: "failed", items: [] };
    }
  }
  /**
   * Shows the map's latest saved conversation again and goes on writing to its file. Nothing happens when the file's version is
   * unknown (the next send opens a new file and this one is left as it is), or when the conversation moved on while the files were read.
   */
  async restore(): Promise<void> {
    const chat = this.chat;
    const map = this.map;
    if (!chat || !map || !isManagedMapPath(this.plugin.settings, this.path)) return;
    if (!this.session.ensure()) return;
    const epoch = this.session.epoch;
    const mapPath = this.path;
    let latest: ReturnType<typeof pickLatest>;
    try {
      latest = await this.session.readLatest(this.plugin.repo.topicRoot(mapPath));
    } catch (error) {
      this.plugin.logs.appendLog("error", `Map chat record: ${errorMessage(error)}`);
      return;
    }
    if (
      !latest ||
      latest.parsed.unrecoverable ||
      this.closed ||
      epoch !== this.session.epoch ||
      chat !== this.chat ||
      chat.hasMessages ||
      chat.isBusy ||
      this.host.applying() ||
      !movedPaths.same(this.path, mapPath) ||
      this.map?.id !== map.id
    )
      return;
    const restored = restoreConversation(latest.id, latest.parsed.lines);
    chat.restore(restored);
    if (chat.conversationId !== restored.id) return;
    for (const opening of restored.openings) this.chiefOpened.add(opening.key);
    this.host.flags.typed(restored.typed);
    // The file says this conversation started research: its turns keep the allow-list (an older file has no mark: false).
    if (restored.startedResearch) {
      this.host.flags.restore("startedResearch");
      this.researchMarkedIn = restored.id;
    }
    // Likewise for the sources: the restored conversation's turns stay untrusted and its writes behind the plan (an older file: false).
    if (restored.readsSources) {
      this.host.flags.restore("readsSources");
      this.sourcesMarkedIn = restored.id;
    }
    const handle = this.plugin.repo.app.vault.getAbstractFileByPath(latest.path ?? "");
    this.session.resume(latest, restored, handle instanceof TFile ? handle : (latest.path ?? ""));
    this.host.files().restore(restored.id, restored.ownFiles, restored.attachedFiles);
    for (const item of chat.completedTurns()) this.session.readBack(item.answer);
    this.host.relocate();
  }
  /** What the chat window gets of a saved turn: the vault paths of the cards and notes it named, and the picture candidates. */
  transcriptTurn(turn: MapChatSavedTurn): TranscriptTurn {
    const { question, answer } = turn;
    const refs: TranscriptRef[] = [];
    const seen = new Set<string>();
    const topic = (id: string): void => {
      if (seen.has(id)) return;
      seen.add(id);
      const node = this.map?.nodes.find(item => item.id === id);
      if (node) refs.push({ kind: "topic", path: node.path, title: this.host.notes().get(id)?.title ?? node.path });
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
  async saveTranscript(turns: MapChatSavedTurn[]): Promise<{ ok: true; path: string } | { ok: false; reason: string }> {
    const map = this.map;
    if (this.closed || !map || !turns.length) return { ok: false, reason: t("ui.map_chat_save_unavailable") };
    const mapPath = this.path;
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
      turns: turns.map(turn => this.transcriptTurn(turn))
    });
    const told = justDoneOf(this.plugin);
    told.tellSaved(map.id, null);
    const written: { path: string; error?: unknown } = { path: "" };
    try {
      await this.plugin.mutate(
        async () => {
          // A failure is carried out as a result, not thrown: it is told at the top left.
          try {
            const folder = `${this.plugin.repo.topicRoot(mapPath)}/Chats`;
            await this.plugin.repo.folder(folder);
            const path = this.plugin.repo.unique(folder, name);
            await this.app.vault.create(path, writeTags(markdown, "unsure"));
            written.path = path;
          } catch (error) {
            written.error = error;
          }
        },
        { told: true }
      );
    } catch (error) {
      written.error = error;
    }
    // A note that is there is saved, also when only the reading back after it failed.
    if (!written.path) {
      const why = errorMessage(written.error);
      told.tellSaved(map.id, { failed: "chat", why });
      return { ok: false, reason: t("ui.map_chat_save_failed_0", why) };
    }
    told.tellSaved(map.id, { path: written.path });
    return { ok: true, path: written.path };
  }
}

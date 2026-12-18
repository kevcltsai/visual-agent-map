import { outputLanguageForMap } from "../../core/content-language";
import { ResearchLevels } from "./research-levels";
import {
  plainDetailSafe,
  plainSourceHash,
  plainStoredText,
  readPlain,
  readPlainDetail,
  writePlain,
  writePlainDetail
} from "../../core/plain-language/note-store";
import { PLAIN_USER_HASH, askPlainEdit, editNote } from "./plain-edit";
import { PlainDetailReader, plainDetailState } from "./plain-detail-reader";
import { PlainDetailRun, originalDetailOf } from "./plain-detail-run";
import { PlainView } from "./plain-view";
import { PlainTabBar } from "./plain-tab-bar";
import type { MapLayout } from "./map-layout";
import type { MapCanvas } from "./map-canvas";
import { ResearchAllControl } from "./research-all-control";
import { CardTaskContext } from "./card-task-context";
import { TreeAlignment } from "./tree-alignment";
import { MapWrite } from "./map-write";
import { NoteWriteRecord } from "./note-write-record";
import { RunAvailability } from "./run-availability";
import { CardRuns } from "./card-runs";
import { t } from "../../i18n";
import { Notice, TFile, type Component } from "obsidian";
import { ResearchAllRuns } from "./research-all";
import { MapSession } from "./session/map-session";
import { noteUndoStep, sameForUndo } from "./note-undo";
import { type MapDocument, type MapNode } from "../../map-model";
import { joinCardUndo, type CardUndoItem } from "../../map-history";
import { type Note } from "../../repository";
import { detailAiHash, summaryLeftByProof, summaryOwner, writtenBy } from "../../core/detail-ai-hash";
import { errorNotice } from "./note-style-picker";
import { runTreeProofs, type NotChangedReason, type ProofCard } from "./tree-proof-run";
import { currentAlignment, hashOf } from "./tree-changes";
import type VisualAgentMapPlugin from "../../main";

/** What 全部校對 needs from the map view. */
export interface TreeProofControlHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  cardContext(): CardTaskContext;
  runAvailability(): RunAvailability;
  researchAll(): ResearchAllControl;
  cardRuns(): CardRuns;
  noteRecord(): NoteWriteRecord;
  mapWrite(): MapWrite;
  treeAlignment(): TreeAlignment;
  researchAllRuns(): ResearchAllRuns;
  /** What the 白話 tabs need of the view: the layout, the canvas, and whether a presentation is open. */
  plainPorts(): { mapLayout: MapLayout; mapCanvas: MapCanvas; presentation: boolean; focus(node: MapNode): void };
  render(): void;
  closed(): boolean;
  updateHistoryButtons(): void;
  /** The view as the origin of its own note writes. */
  owner(): object;
}

/** The words of the tags 全部校對 puts on the cards . */
export const PROOF_TAGS = {
  checking: "ui.tree_proof_tag_checking",
  checked: "ui.tree_proof_tag_checked",
  answer: "ui.tree_proof_answer_changed",
  outdated: "ui.tree_proof_tag_outdated"
} as const;

/** 全部校對 on this map, in memory only: the progress, and the tags on the cards. */
export interface ProofState {
  path: string;
  done: number;
  total: number;
  tags: Map<string, keyof typeof PROOF_TAGS>;
}

/** The reasons a proofread leaves a card as it is every time: the card is marked "needs you", not "changed". */
const MANUAL_REASONS = ["calc", "source", "refused", "own"] as const;
export type ManualReason = (typeof MANUAL_REASONS)[number];
const isManualReason = (reason: NotChangedReason): reason is ManualReason =>
  (MANUAL_REASONS as readonly NotChangedReason[]).includes(reason);

/** A "needs you" card as the last proofread left it, with the key it was judged on (its text and its basis's text, see `cardKeys`). */
interface ManualRecord {
  reason: ManualReason;
  key: string;
}
/** The device storage slot of a map's "needs you" cards: kept across closing the map, like the baseline of the marks. */
const manualSlot = (mapId: string): string => `vam-proof-manual:${mapId}`;

/** The records read back from the device; anything else counts as none. */
function readManual(raw: unknown): Map<string, ManualRecord> {
  const entries = Object.entries(raw && typeof raw === "object" ? raw : {});
  return new Map(
    entries.flatMap(([id, value]): Array<[string, ManualRecord]> => {
      const record = value as Partial<ManualRecord> | null;
      return record &&
        typeof record === "object" &&
        MANUAL_REASONS.includes(record.reason as ManualReason) &&
        typeof record.key === "string"
        ? [[id, { reason: record.reason as ManualReason, key: record.key }]]
        : [];
    })
  );
}

/** 全部校對 on this map: its menu label, the run over the picked trees, its stop and what it leaves on the cards. */
export class TreeProofControl {
  readonly proofRuns = new ResearchAllRuns();
  /** The current or last run's state. Null: none. */
  proof: ProofState | null = null;
  /** 全部研究大綱 and 全部研究預覽: whole-tree runs too, over the same parts of the view. */
  readonly levels: ResearchLevels;
  /** The "needs you" records of the map on screen, read from the device once per map. */
  private manualCache: { mapId: string; records: Map<string, ManualRecord> } | null = null;
  /** The keys of the cards, made from the change list they were read with (the same object while nothing changed). */
  private keysCache: { of: unknown; keys: Map<string, string> } | null = null;
  /** The tab each knowledge tree shows: the tree itself or a 白話 tab (plain-view.ts), and the bar that switches them. */
  readonly plain: PlainView;
  /** What the card actions run that belong to a 白話 tree or its research levels. */
  get cardActions(): ResearchLevels["cardActions"] & PlainView["cardActions"] {
    return { ...this.levels.cardActions, ...this.plain.cardActions };
  }
  readonly plainBar: PlainTabBar;
  /** The 白話 Detail of one card (plain-detail-run.ts). */
  readonly detailRun: PlainDetailRun;
  constructor(private readonly host: TreeProofControlHost) {
    this.levels = new ResearchLevels(host);
    this.detailRun = new PlainDetailRun(host);
    const backup = async (path: string, raw: string): Promise<boolean> => {
      try {
        return (await host.noteRecord().bookBackupNote(path, raw)).ok;
      } catch {
        return false;
      }
    };
    const saved = (title: string, ok: boolean): void => {
      new Notice(t(ok ? "ui.plain_edit_saved_0" : "ui.plain_edit_not_saved_0", title));
    };
    /** The user changes the plain summary and preview of one card: the old text is backed up and the card then shows 「你改過」. */
    const editText = async (tab: { id: string; name: string }, cardId: string): Promise<void> => {
      const map = host.session().map;
      const node = map?.nodes.find(item => item.id === cardId);
      if (!map || !node) return;
      const title = host.session().notes.get(cardId)?.title ?? node.path;
      const vault = host.noteRecord().vault();
      const file = vault.getAbstractFileByPath(node.path);
      if (!(file instanceof TFile)) return;
      const old = readPlain(await vault.read(file), tab.id);
      const answer = await askPlainEdit(host.plugin().app, t("ui.plain_edit_title_0_1", title, tab.name), [
        { label: t("ui.plain_edit_summary"), value: old?.summary ?? "", rows: 5 },
        { label: t("ui.plain_edit_preview"), value: old?.preview ?? "", rows: 8 }
      ]);
      const summary = answer?.[0]?.trim() ?? "";
      if (!answer || !summary) return;
      const original = await host
        .plugin()
        .repo.readNote(node.path, map)
        .catch(() => null);
      const text = plainStoredText({ summary, preview: answer[1] ?? "" });
      const ok = await editNote(
        vault,
        node.path,
        raw =>
          writePlain(
            raw,
            tab.id,
            {
              ...text,
              source: old?.source || plainSourceHash(original?.summary ?? "", original?.previewSection ?? ""),
              hash: PLAIN_USER_HASH
            },
            t("ui.plain_heading_0", tab.name)
          ),
        backup
      );
      saved(title, ok);
      this.plain.changed(cardId);
    };
    /** The user changes the content of one card in a tab: backed up, then it shows 「你改過」. */
    const editContent = async (
      _rootId: string,
      tab: { id: string; name: string },
      cardId: string
    ): Promise<boolean> => {
      const map = host.session().map;
      const node = map?.nodes.find(item => item.id === cardId);
      if (!map || !node) return false;
      const title = host.session().notes.get(cardId)?.title ?? node.path;
      const vault = host.noteRecord().vault();
      const file = vault.getAbstractFileByPath(node.path);
      if (!(file instanceof TFile)) return false;
      const old = readPlainDetail(await vault.read(file), tab.id);
      const answer = await askPlainEdit(host.plugin().app, t("ui.plain_edit_title_0_1", title, tab.name), [
        { label: t("ui.plain_edit_content"), value: old?.text ?? "", rows: 16 }
      ]);
      const body = plainDetailSafe(answer?.[0] ?? "");
      if (!answer || !body) return false;
      const ok = await editNote(
        vault,
        node.path,
        raw =>
          writePlainDetail(
            raw,
            tab.id,
            { text: body, source: old?.source ?? "", hash: PLAIN_USER_HASH },
            t("ui.plain_detail_heading_0", tab.name)
          ),
        backup
      );
      saved(title, ok);
      return ok;
    };
    this.plain = new PlainView({
      session: () => host.session(),
      mapWrite: () => host.mapWrite(),
      mapLayout: () => host.plainPorts().mapLayout,
      mapCanvas: () => host.plainPorts().mapCanvas,
      vault: () => host.noteRecord().vault(),
      startRun: (rootId, tabId, redo, draft, cards) =>
        this.levels.start("plain", [rootId], { tabId, redo, draft, ...(cards ? { cards } : {}) }),
      originalOf: async path => {
        const map = host.session().map;
        const note = map
          ? await host
              .plugin()
              .repo.readNote(path, map)
              .catch(() => null)
          : null;
        return note ? { summary: note.summary, preview: note.previewSection ?? "", usable: !note.aiLocked } : null;
      },
      openDetail: (rootId, tab, cardId) => {
        const map = host.session().map;
        const node = map?.nodes.find(item => item.id === cardId);
        if (!map || !node) return;
        const title = host.session().notes.get(cardId)?.title ?? node.path;
        const read = async () => {
          const vault = host.noteRecord().vault();
          const file = vault.getAbstractFileByPath(node.path);
          const raw = file instanceof TFile ? await vault.read(file) : "";
          const note = await host
            .plugin()
            .repo.readNote(node.path, map)
            .catch(() => null);
          const plain = readPlainDetail(raw, tab.id);
          return {
            state: plainDetailState(plain, originalDetailOf(note?.detail ?? "")),
            text: plain?.text ?? ""
          };
        };
        const reader = (): void =>
          void new PlainDetailReader(
            host.plugin().app,
            host.owner() as Component,
            title,
            tab.name,
            node.path,
            read,
            () => this.detailRun.run(rootId, tab.id, cardId),
            () => editContent(rootId, tab, cardId)
          ).open();
        // A card with no content of this tab yet: the button starts the research (after its confirmation); otherwise it shows the content.
        void read().then(async view => {
          if (view.state !== "none") return reader();
          if (await this.detailRun.run(rootId, tab.id, cardId)) reader();
        });
      },
      editText: (_rootId, tab, cardId) => void editText(tab, cardId),
      focus: node => host.plainPorts().focus(node),
      failureOf: id => this.levels.plainRun.failures.get(id),
      render: () => host.render(),
      closed: () => host.closed()
    });
    this.plainBar = new PlainTabBar({
      app: () => host.plugin().app,
      plainView: () => this.plain,
      editable: () => !host.closed() && !host.plainPorts().presentation && !!host.session().map
    });
  }
  private get session(): MapSession {
    return this.host.session();
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get cardContext(): CardTaskContext {
    return this.host.cardContext();
  }
  private get runAvailability(): RunAvailability {
    return this.host.runAvailability();
  }
  private get researchAll(): ResearchAllControl {
    return this.host.researchAll();
  }
  private get cardRuns(): CardRuns {
    return this.host.cardRuns();
  }
  private get noteRecord(): NoteWriteRecord {
    return this.host.noteRecord();
  }
  private get mapWrite(): MapWrite {
    return this.host.mapWrite();
  }
  private get treeAlignment(): TreeAlignment {
    return this.host.treeAlignment();
  }
  private get researchAllRuns(): ResearchAllRuns {
    return this.host.researchAllRuns();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  private render(): void {
    this.host.render();
  }
  private updateHistoryButtons(): void {
    this.host.updateHistoryButtons();
  }
  /** What an AI run does to this card now (see CardFitHost.workOn). Waiting in a batch counts as running: the card says so in a row of its own. */
  workOn(id: string): { writing: boolean; running: boolean } {
    const node = this.session.map?.nodes.find(item => item.id === id);
    return {
      writing: this.levels.isWriting(id),
      running:
        !!node &&
        (this.cardRuns.holds(node, "write") ||
          this.cardRuns.holds(node, "merge") ||
          !!this.plugin.expansionCoordinator?.isQueued(node.path))
    };
  }
  treeProofLabel(): string {
    const count = this.treeAlignment.treeChanges().changed.size;
    return count ? t("ui.tree_proof_all_0", count) : t("ui.tree_proof_all");
  }
  /** The stop button of 全部校對: what is written stays, nothing more is written. */
  stopTreeProof(): void {
    this.proofRuns.stop(this.researchAll.treeProofKey());
  }
  /** Closing the view or another map: the run stops and its tags are gone (the notes keep what was written). */
  leaveTreeProof(): void {
    this.stopTreeProof();
    this.proof = null;
  }
  /** 全部研究 and 全部校對 never run on a map together; says so (and why) when one is on. */
  treeProofBlocked(): boolean {
    const batches = this.plugin.expansionBatches;
    if (
      this.researchAllRuns.isRunning(this.runAvailability.researchAllKey()) ||
      this.runAvailability.researchAllBatchKeys().some(key => batches.get(key)?.status === "running")
    ) {
      new Notice(t("ui.tree_proof_blocked_by_research"));
      return true;
    }
    if (this.proofRuns.isRunning(this.researchAll.treeProofKey())) {
      new Notice(t("ui.tree_proof_already_running"));
      return true;
    }
    return false;
  }
  /** 全部校對 of the picked trees (all of them when none is given): one proofread per family, one undo step for the whole run. */
  async startTreeProof(roots?: readonly string[]): Promise<void> {
    const map = this.session.map;
    if (!map || this.closed || !this.researchAll.zonesAllowed() || this.treeProofBlocked()) return;
    const key = this.researchAll.treeProofKey();
    const controller = this.proofRuns.begin(key);
    if (!controller) return;
    this.dropTreeProof();
    const path = this.session.path;
    const state: ProofState = { path, done: 0, total: 0, tags: new Map() };
    this.proof = state;
    const live = (): boolean =>
      !this.closed && this.proof === state && this.session.path === path && this.session.map?.id === map.id;
    this.render();
    let ran = false;
    try {
      await this.plugin.confirmAiUsage(this.runAvailability.currentModelId(), async () => {
        ran = true;
        await this.runTreeProof({ map, roots, state, signal: controller.signal, live });
      });
    } catch (error) {
      errorNotice(error);
    } finally {
      this.proofRuns.end(key, controller);
      if (!ran && this.proof === state) this.proof = null;
      if (live() || (!ran && !this.closed && this.session.path === path)) this.render();
    }
  }
  /** Why a proofread left this card as it is, while the card still reads as it did then; null otherwise (a changed text counts again). */
  manualReasonOf(id: string): ManualReason | null {
    const map = this.session.map;
    const record = map ? this.manualRecords(map).get(id) : undefined;
    return record && this.cardKeys().get(id) === record.key ? record.reason : null;
  }
  /** Each card's key now: its own text and the text of the cards it is built on, so either changing makes the key differ. */
  private cardKeys(): Map<string, string> {
    const changes = this.treeAlignment.treeChanges();
    if (this.keysCache?.of === changes) return this.keysCache.keys;
    const cards = this.treeAlignment.treeCardList();
    const byId = new Map(cards.map(card => [card.id, card]));
    const keys = new Map(cards.map(card => [card.id, `${hashOf(card)}|${currentAlignment(card, byId).join(";")}`]));
    this.keysCache = { of: changes, keys };
    return keys;
  }
  /** The records kept for this map, without those of cards no longer on it. */
  private manualRecords(map: MapDocument): Map<string, ManualRecord> {
    if (this.manualCache?.mapId !== map.id) {
      const ids = new Set(map.nodes.map(node => node.id));
      const raw = this.treeAlignment.loadDeviceValue(manualSlot(map.id));
      this.manualCache = { mapId: map.id, records: new Map([...readManual(raw)].filter(([id]) => ids.has(id))) };
    }
    return this.manualCache.records;
  }
  /**
   * Keeps what this proofread left as "needs you" and stores it on this device. The cards it judged take what it found now; the
   * records whose card is gone or whose text changed since are dropped, so the store does not grow.
   */
  private saveManual(
    map: MapDocument,
    judged: ReadonlySet<string>,
    notChanged: ReadonlyArray<{ card: string; reason: NotChangedReason }>
  ): void {
    const keys = this.cardKeys();
    const kept = new Map(this.manualRecords(map));
    for (const id of judged) kept.delete(id);
    for (const { card, reason } of notChanged) {
      const key = keys.get(card);
      if (isManualReason(reason) && key) kept.set(card, { reason, key });
    }
    for (const [id, record] of [...kept]) if (keys.get(id) !== record.key) kept.delete(id);
    this.manualCache = { mapId: map.id, records: kept };
    this.treeAlignment.saveDeviceValue(manualSlot(map.id), kept.size ? Object.fromEntries(kept) : null);
  }
  /** Removes the tags of the last 全部校對 (a new run starts). */
  dropTreeProof(): void {
    this.proof = null;
  }
  async runTreeProof(run: {
    map: MapDocument;
    roots: readonly string[] | undefined;
    state: ProofState;
    signal: AbortSignal;
    live: () => boolean;
  }): Promise<void> {
    const { map, roots, state, signal, live } = run;
    const repo = this.plugin.repo;
    const runs = this.plugin.topicRuns;
    const nodeOf = (id: string): MapNode | undefined => map.nodes.find(item => item.id === id);
    const titleOf = (id: string): string => this.session.notes.get(id)?.title ?? nodeOf(id)?.path ?? id;
    const parents = new Map(map.nodes.map(node => [node.id, node.parentId ?? null]));
    const rootOf = (id: string): string => {
      let at = id;
      for (let steps = map.nodes.length; parents.get(at) && steps > 0; steps--) at = parents.get(at)!;
      return at;
    };
    const cards: ProofCard[] = this.treeAlignment.treeCardList().map(card => ({
      ...card,
      title: titleOf(card.id),
      path: nodeOf(card.id)?.path,
      file: nodeOf(card.id)?.path.split("/").pop()?.replace(/\.md$/, ""),
      kind: this.researchAll.isQuestionRootId(rootOf(card.id)) ? "question" : "knowledge"
    }));
    const scope = new Set(cards.filter(card => !roots || roots.includes(rootOf(card.id))).map(card => card.id));
    const base = this.cardContext.planRequestBase(
      this.runAvailability.currentModelId(),
      this.cardContext.batchLanguageSource()
    );
    const request = {
      ...(base.usageMapPath ? { usageMapPath: base.usageMapPath } : {}),
      language: outputLanguageForMap(
        this.cardContext.batchLanguageSource() ?? map,
        this.plugin.settings.language,
        map.title
      ),
      model: base.model,
      reasoning: base.reasoning
    };
    /** Each card the run changed: the note before its first change and as the run left it (the undo is built from these). */
    type Touch = { path: string; before: Note; after: Note };
    const touched = new Map<string, Touch[]>();
    /** The note as the run last left it joins the card's last entry; text the user changed since starts an entry of its own, so no undo reaches over it. */
    const record = (id: string, path: string, before: Note, after: Note): void => {
      const list = touched.get(id) ?? [];
      const last = list[list.length - 1];
      if (last && sameForUndo(last.after, before)) last.after = after;
      else list.push({ path, before, after });
      touched.set(id, list);
    };
    /** Heads of the families that took no aligned-to (they never show 已校對). */
    const unaligned = new Set<string>();
    const result = await runTreeProofs(
      {
        read: async id => {
          const node = nodeOf(id);
          if (!node) return null;
          try {
            const note = await repo.readNote(node.path, map);
            const by = summaryLeftByProof(note) ? "user" : summaryOwner(note) === "ai" ? "ai" : undefined;
            return {
              summary: note.summary,
              detail: note.detail,
              researched: note.status !== "idea" && note.status !== "error",
              locked: note.aiLocked === true,
              detailBy: writtenBy(note.detailAiHash, detailAiHash(note.detail)),
              preview: note.preview,
              ...(by ? { summaryBy: by } : {})
            };
          } catch {
            return null;
          }
        },
        isBusy: id => {
          const node = nodeOf(id);
          return !node || this.cardRuns.holds(node, "write") || !!this.plugin.expansionCoordinator?.isQueued(node.path);
        },
        backup: async id => {
          const node = nodeOf(id);
          if (!node) return false;
          try {
            const raw = await this.noteRecord.writebackHooks().readRaw!(node.path);
            return (await this.noteRecord.bookBackupNote(node.path, raw)).ok;
          } catch {
            return false;
          }
        },
        write: async (id, read, next, stop, edits) => {
          const node = nodeOf(id);
          if (!node) return "failed";
          return runs.proof.writeTreeCard({
            path: node.path,
            read,
            next,
            edits,
            map,
            origin: this.host.owner(),
            signal: stop,
            onWritten: ({ before, after }) => {
              record(id, node.path, before, after);
              if (live()) this.session.notes.set(id, after);
            }
          });
        },
        ask: (asked, stop) => runs.proof.treeProof({ ...request, ...asked }, stop),
        lookUp: (about, stop) => runs.lookUpTree({ about, title: map.title, ...request }, stop),
        writeAligned: async (id, alignedTo) => {
          const node = nodeOf(id);
          if (!node) return undefined;
          // A locked or AI head never takes aligned-to: that is expected, not a failure of the family.
          const own = this.session.notes.get(id);
          if (own && own.aiLocked) return "skipped";
          const before = await repo.readNote(node.path, map);
          // The view's own write (it skips a card another run holds); the run is told when the value did not go in.
          const outcome = await this.treeAlignment.writeAlignedTo(id, alignedTo);
          if (outcome === "skipped") throw new Error("aligned-to was not written");
          if (outcome === "written")
            record(id, node.path, before, { ...before, alignedTo: alignedTo.length ? [...alignedTo] : undefined });
          return undefined;
        },
        progress: event => {
          if (!live()) return;
          if (event.phase === "checked" && event.head)
            event.notChecked?.includes(event.head) ? unaligned.add(event.head) : unaligned.delete(event.head);
          for (const id of event.cards) {
            if (event.phase === "checked") {
              // A head with no aligned-to stays affected, whatever the family above it finds.
              if (event.notChecked?.includes(id) || unaligned.has(id)) state.tags.delete(id);
              else state.tags.set(id, "checked");
            } else if (!state.tags.has(id)) state.tags.set(id, "checking");
          }
          state.done = event.done;
          state.total = event.total;
          try {
            this.render();
          } catch (error) {
            // A paint that fails must not end the run: its undo step is made when it ends.
            console.error("Visual Agent Map: the proofread progress was not shown", error);
          }
        }
      },
      { cards, scope },
      signal
    );
    if (!live()) return;
    this.saveManual(map, scope, result.notChanged);
    // A run that changed no sentence leaves only its aligned-to bookkeeping: no undo step for that.
    const items: CardUndoItem[] = (result.changed.length ? [...touched] : [])
      .flatMap(([id, list]) => list.map(entry => [id, entry] as const))
      .map(([id, entry]) => {
        const step = noteUndoStep({ repo: this.plugin.repo, ...entry, label: t("ui.tree_proof_all") });
        return { name: titleOf(id), undo: step.undo, redo: step.redo };
      });
    const step = items.length ? joinCardUndo(items, t("ui.tree_proof_all")) : null;
    if (step) {
      this.session.history.pushSolo(step);
      this.updateHistoryButtons();
    }
    for (const [id, tag] of state.tags) if (tag === "checking") state.tags.delete(id);
    for (const id of result.answerChanged) state.tags.set(id, "answer");
    for (const id of result.outdated) state.tags.set(id, "outdated");
    await this.mapWrite.hydrate();
    if (!live()) return;
    this.render();
  }
}

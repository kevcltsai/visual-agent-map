import { outputLanguageForMap } from "../../../core/content-language";

import { t } from "../../../i18n";
import { Notice } from "obsidian";
import {
  type MapDocument,
  type MapNode,
  joinCardUndo,
  reverseCardUndo,
  runCardUndo,
  type CardUndoItem
} from "../../../map-model";
import { type Note } from "../../../repository";
import { detailAiHash, summaryAiHash, writtenBy } from "../../../core/detail-ai-hash";
import { errorNotice } from "../note-style-picker";
import { isAiCard } from "../prompt-run";
import { openTreeProofPanel } from "../tree-proof-panel";
import { runTreeProofs, type ProofCard, type TreeProofResult } from "../tree-proof-run";
import type { VisualAgentMapView } from "../view";

/** What a card's undo takes back after 全部校對: the text and the preview that follows it, and what the card saw. */
const PROOF_UNDO_FIELDS: (keyof Note)[] = [
  "summary",
  "detail",
  "detailAiHash",
  "summaryAiHash",
  "previewSection",
  "previewInitialized",
  "previewAutoHash",
  "alignedTo"
];

/** Tree proofread on the map: start, stop, menu, result. Moved out of view.ts (PR #276). */
export class TreeProofController {
  constructor(private readonly view: VisualAgentMapView) {}

  treeProofKey(): string {
    return `tree-proof:${this.view.path}`;
  }
  treeProofLabel(): string {
    const count = this.view.treeChanges().changed.size;
    return count ? t("ui.tree_proof_all_0", count) : t("ui.tree_proof_all");
  }
  /** The arrow beside 全部研究: a menu with 全部校對 (it can be pressed with nothing changed). */
  openTreeProofMenu(event: MouseEvent, anchor: HTMLElement): void {
    const menu = this.view.newMenu();
    menu.addItem(item =>
      item
        .setTitle(this.treeProofLabel())
        .setIcon("check-check")
        .onClick(() => this.view.researchCtl.pressResearchAll(anchor, true))
    );
    menu.showAtMouseEvent(event);
  }
  /** The stop button of 全部校對: what is written stays, nothing more is written; the result panel still opens. */
  stopTreeProof(): void {
    this.view.proofRuns.stop(this.treeProofKey());
  }
  /** Closing the view or another map: the run stops and its tags and panel are gone (the notes keep what was written). */
  leaveTreeProof(): void {
    this.stopTreeProof();
    const proof = this.view.proof;
    this.view.proof = null;
    proof?.panel?.close();
  }
  /** 全部研究 and 全部校對 never run on a map together; says so (and why) when one is on. */
  treeProofBlocked(): boolean {
    const batches = this.view.plugin.expansionBatches;
    if (
      this.view.researchAllRuns.isRunning(this.view.researchCtl.researchAllKey()) ||
      this.view.researchCtl.researchAllBatchKeys().some(key => batches.get(key)?.status === "running")
    ) {
      new Notice(t("ui.tree_proof_blocked_by_research"));
      return true;
    }
    if (this.view.proofRuns.isRunning(this.treeProofKey())) {
      new Notice(t("ui.tree_proof_already_running"));
      return true;
    }
    return false;
  }
  /** 全部校對 of the picked trees (all of them when none is given): one proofread per family, one undo step for the whole run. */
  async startTreeProof(roots?: readonly string[]): Promise<void> {
    const map = this.view.map;
    if (!map || this.view.closed || !this.view.zonesAllowed() || this.treeProofBlocked()) return;
    const key = this.treeProofKey();
    const controller = this.view.proofRuns.begin(key);
    if (!controller) return;
    this.dropTreeProof();
    const path = this.view.path;
    const state: NonNullable<VisualAgentMapView["proof"]> = { path, done: 0, total: 0, tags: new Map(), panel: null };
    this.view.proof = state;
    const live = (): boolean =>
      !this.view.closed && this.view.proof === state && this.view.path === path && this.view.map?.id === map.id;
    this.view.render();
    let ran = false;
    try {
      await this.view.plugin.confirmAiUsage(this.view.currentModelId(), async () => {
        ran = true;
        await this.runTreeProof({ map, roots, state, signal: controller.signal, live });
      });
    } catch (error) {
      errorNotice(error);
    } finally {
      this.view.proofRuns.end(key, controller);
      if (!ran && this.view.proof === state) this.view.proof = null;
      if (live() || (!ran && !this.view.closed && this.view.path === path)) this.view.render();
    }
  }
  /** Removes the tags and the panel of the last 全部校對 (a new run, or the panel's close). */
  dropTreeProof(): void {
    const proof = this.view.proof;
    this.view.proof = null;
    proof?.panel?.close();
  }
  async runTreeProof(run: {
    map: MapDocument;
    roots: readonly string[] | undefined;
    state: NonNullable<VisualAgentMapView["proof"]>;
    signal: AbortSignal;
    live: () => boolean;
  }): Promise<void> {
    const { map, roots, state, signal, live } = run;
    const repo = this.view.plugin.repo;
    const runs = this.view.plugin.topicRuns;
    const nodeOf = (id: string): MapNode | undefined => map.nodes.find(item => item.id === id);
    const titleOf = (id: string): string => this.view.notes.get(id)?.title ?? nodeOf(id)?.path ?? id;
    const parents = new Map(map.nodes.map(node => [node.id, node.parentId ?? null]));
    const rootOf = (id: string): string => {
      let at = id;
      for (let steps = map.nodes.length; parents.get(at) && steps > 0; steps--) at = parents.get(at)!;
      return at;
    };
    const cards: ProofCard[] = this.view.treeCardList().map(card => ({
      ...card,
      title: titleOf(card.id),
      path: nodeOf(card.id)?.path,
      file: nodeOf(card.id)?.path.split("/").pop()?.replace(/\.md$/, ""),
      kind: this.view.isQuestionRootId(rootOf(card.id)) ? "question" : "knowledge"
    }));
    const scope = new Set(cards.filter(card => !roots || roots.includes(rootOf(card.id))).map(card => card.id));
    const base = this.view.planRequestBase(this.view.currentModelId(), this.view.batchLanguageSource());
    const request = {
      ...(base.usageMapPath ? { usageMapPath: base.usageMapPath } : {}),
      language: outputLanguageForMap(
        this.view.batchLanguageSource() ?? map,
        this.view.plugin.settings.language,
        map.title
      ),
      model: base.model,
      reasoning: base.reasoning
    };
    /** Each card the run changed: the note before its first change and as the run left it (the undo is built from these). */
    type Touch = { path: string; before: Note; after: Note };
    const touched = new Map<string, Touch[]>();
    /** The note as the run last left it joins the card's last entry; text the user changed since starts an entry of its own, so no undo reaches over it. */
    const sameForUndo = (a: Note, b: Note): boolean =>
      PROOF_UNDO_FIELDS.every(field => JSON.stringify(a[field]) === JSON.stringify(b[field]));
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
            return {
              summary: note.summary,
              detail: note.detail,
              researched: note.status !== "idea" && note.status !== "error",
              locked: note.aiLocked === true,
              ai: isAiCard(note),
              detailBy: writtenBy(note.detailAiHash, detailAiHash(note.detail)),
              preview: note.preview,
              summaryBy: writtenBy(note.summaryAiHash, summaryAiHash(note.summary))
            };
          } catch {
            return null;
          }
        },
        isBusy: id => {
          const node = nodeOf(id);
          return !node || this.view.cardBusy(node) || !!this.view.plugin.expansionCoordinator?.isQueued(node.path);
        },
        backup: async id => {
          const node = nodeOf(id);
          if (!node) return false;
          try {
            const raw = await this.view.writebackHooks().readRaw!(node.path);
            return (await this.view.bookCtl.bookBackupNote(node.path, raw)).ok;
          } catch {
            return false;
          }
        },
        write: async (id, read, next, stop, edits) => {
          const node = nodeOf(id);
          if (!node) return "failed";
          return runs.writeTreeCard({
            path: node.path,
            read,
            next,
            edits,
            map,
            origin: this.view,
            signal: stop,
            onWritten: ({ before, after }) => {
              record(id, node.path, before, after);
              if (live()) this.view.notes.set(id, after);
            }
          });
        },
        ask: (asked, stop) => runs.treeProof({ ...request, ...asked }, stop),
        lookUp: (about, stop) => runs.lookUpTree({ about, title: map.title, ...request }, stop),
        writeAligned: async (id, alignedTo) => {
          const node = nodeOf(id);
          if (!node) return undefined;
          // A locked or AI head never takes aligned-to: that is expected, not a failure of the family.
          const own = this.view.notes.get(id);
          if (own && (own.aiLocked || isAiCard(own))) return "skipped";
          const before = await repo.readNote(node.path, map);
          // The view's own write (it skips a card another run holds); the run is told when the value did not go in.
          const outcome = await this.view.writeAlignedTo(id, alignedTo);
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
            this.view.render();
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
    // A run that changed no sentence leaves only its aligned-to bookkeeping: no undo step (and no 全部復原) for that.
    const items: CardUndoItem[] = (result.changed.length ? [...touched] : [])
      .flatMap(([id, list]) => list.map(entry => [id, entry] as const))
      .map(([id, entry]) => {
        const step = this.view.noteUndoStep(
          entry.path,
          entry.before,
          entry.after,
          PROOF_UNDO_FIELDS,
          t("ui.tree_proof_all")
        );
        return { name: titleOf(id), undo: step.undo, redo: step.redo };
      });
    const step = items.length ? joinCardUndo(items, t("ui.tree_proof_all")) : null;
    if (step) {
      this.view.history.pushSolo(step);
      this.view.updateHistoryButtons();
    }
    for (const [id, tag] of state.tags) if (tag === "checking") state.tags.delete(id);
    for (const id of result.answerChanged) state.tags.set(id, "answer");
    for (const id of result.outdated) state.tags.set(id, "outdated");
    await this.view.hydrate();
    if (!live()) return;
    this.view.render();
    this.showTreeProofResult(state, result, items, step, titleOf);
  }
  /** The result list beside the map. 全部復原 takes the run's changes back as one step, which can itself be undone. */
  showTreeProofResult(
    state: NonNullable<VisualAgentMapView["proof"]>,
    result: TreeProofResult,
    items: readonly CardUndoItem[],
    step: ReturnType<typeof joinCardUndo> | null,
    titleOf: (id: string) => string
  ): void {
    const host = this.view.contentEl.querySelector?.<HTMLElement>(".vam-canvas-overlay") ?? this.view.contentEl;
    // Where the focus was (a card of the map): it goes back there when the panel closes.
    const returnTo = (host.ownerDocument?.activeElement as HTMLElement | null | undefined) ?? null;
    state.panel = openTreeProofPanel(host, {
      result,
      titleOf,
      onUndo: async () => {
        const { done, skipped } = await runCardUndo(items);
        if (step && done.length) {
          this.view.history.remove(step);
          this.view.history.pushSolo(joinCardUndo(done.map(reverseCardUndo), t("ui.tree_proof_all")));
          this.view.updateHistoryButtons();
        }
        await this.view.hydrate();
        this.view.render();
        if (!done.length && items.length) throw new Error("nothing could be undone");
        return [...new Set(skipped)];
      },
      onFocusCard: id => {
        const node = this.view.map?.nodes.find(item => item.id === id);
        if (node) this.view.focusNode(node);
      },
      onClose: () => {
        if (this.view.proof !== state) return;
        this.view.proof = null;
        if (!this.view.closed) this.view.render();
        if (this.view.closed) return;
        if (returnTo && returnTo.isConnected !== false) returnTo.focus?.();
        else this.view.restoreMapFocus(this.view.lastMapFocus);
      }
    });
    state.panel.el.addClass("vam-tree-proof-overlay");
    state.panel.el.focus();
  }
  recordProofFix(path: string, before: Note, after: Note): void {
    this.view.recordNoteWrite(
      path,
      before,
      after,
      ["summary", "detail", "detailAiHash", "summaryAiHash", "previewSection", "previewInitialized", "previewAutoHash"],
      t("ui.proof_fix")
    );
  }
}

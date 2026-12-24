/**
 * 「AI 配合新位置改寫」: a branch that was moved under another card says things for its old place. Moving changes no text; when the user
 * asks, the AI rewrites the sentences that no longer connect, in the whole branch, as one undo step.
 */
import { Notice, type Menu } from "obsidian";
import { closeHints, hintsClosed, reopenHints } from "../../../core/closed-hints";
import { outputLanguageForMap } from "../../../core/content-language";
import type { RefitCard, RefitPlace } from "../../../core/steps/branch-refit/step";
import { t } from "../../../i18n";
import { joinCardUndo } from "../../../map-history";
import type { MapDocument, MapNode } from "../../../map-model";
import type { Note } from "../../../repository";
import { backgroundResultNotice } from "../../../ui/background-run";
import { errorNotice } from "../note-style-picker";
import { noteUndoStep } from "../note-undo";
import type { Action, MapSession } from "../session/map-session";
import type { HeldRun, TreeProofControlHost } from "../tree-proof-control";
import { branchMovesOf, type BranchMoves } from "./branch-moves";
import { RefitChangesModal, type RefitChangedCard } from "./refit-changes";
import { runBranchRefit, type RefitChange, type RefitResult } from "./refit-run";

type Written = { id: string; before: Note; after: Note };
interface RefitRun extends HeldRun {
  /** The moved cards themselves. */
  ids: readonly string[];
  cards: readonly RefitCard[];
  place: RefitPlace;
  parent: MapNode;
}
const LABEL = "ui.refit_action";
/** Kept with the other closed hints (core/closed-hints.ts). */
const OFFER = "offer:branch-refit";

export class BranchRefit {
  constructor(
    private readonly host: TreeProofControlHost,
    private readonly begin: (run: (held: HeldRun) => Promise<void>) => void
  ) {}
  private get session(): MapSession {
    return this.host.session();
  }

  private get moves(): BranchMoves {
    return branchMovesOf(this.host.plugin());
  }
  /** The card was moved under another card: its branch may still speak for the old place. */
  moved(node: MapNode): boolean {
    const { map } = this.session;
    return !!map && !map.aim && !!this.moves.from(map, node);
  }
  /** The toolbar offers it after a move, unless the user put the offer away. */
  offered(node: MapNode): boolean {
    return this.moved(node) && !hintsClosed(this.host.plugin(), [OFFER]);
  }
  /** The row of a moved card's menus that puts the offer away, or brings it back. */
  addOfferRow(menu: Menu, node: MapNode): void {
    if (!this.moved(node)) return;
    const plugin = this.host.plugin();
    const away = hintsClosed(plugin, [OFFER]);
    menu.addItem(item =>
      item
        .setTitle(t(away ? "ui.refit_offer_show" : "ui.refit_offer_hide"))
        .setIcon(away ? "eye" : "eye-off")
        .onClick(() => {
          (away ? reopenHints : closeHints)(plugin, [OFFER]);
          this.host.render();
        })
    );
  }

  /** Fits the branch of this card, and of the cards that were moved here with it. */
  start(node: MapNode): void {
    const map = this.session.map;
    const parent = map?.nodes.find(item => item.id === node.parentId);
    if (!map || !parent) return;
    const roots = [
      node,
      ...(this.moved(node)
        ? map.nodes.filter(item => item.id !== node.id && item.parentId === parent.id && this.moved(item))
        : [])
    ];
    const place = this.placeOf(map, node, new Set(roots.map(root => root.id)));
    const cards = roots.flatMap(root => this.cardsOf(map, root));
    if (!cards.some(card => !card.locked)) return void new Notice(t("ui.refit_nothing"));
    const ids = roots.map(root => root.id);
    this.begin(held => this.run({ ...held, ids, cards, place, parent }));
  }
  private titleOf(id: string): string {
    return this.session.notes.get(id)?.title ?? "";
  }
  private placeOf(map: MapDocument, node: MapNode, moving: ReadonlySet<string>): RefitPlace {
    const parents = new Map(map.nodes.map(item => [item.id, item.parentId]));
    const above: string[] = [];
    for (let at = node.parentId; at && !above.includes(at); at = parents.get(at) ?? null) above.unshift(at);
    const named = (id: string): boolean => !!this.titleOf(id);
    return {
      now: above
        .filter(named)
        .map(id => ({ title: this.titleOf(id), summary: this.session.notes.get(id)?.summary ?? "" })),
      before: (this.moves.from(map, node)?.above ?? []).filter(named).map(id => this.titleOf(id)),
      beside: map.nodes
        .filter(item => item.parentId === node.parentId && !moving.has(item.id) && named(item.id))
        .slice(0, 20)
        .map(item => this.titleOf(item.id))
    };
  }
  /** The cards of a branch that say something, each after the one above it. */
  private cardsOf(map: MapDocument, root: MapNode): RefitCard[] {
    const cards: RefitCard[] = [];
    const add = (node: MapNode, parentId: string | null): void => {
      const note = this.session.notes.get(node.id);
      if (note && `${note.summary}${note.detail}`.trim())
        cards.push({
          id: node.id,
          title: note.title,
          parentId,
          summary: note.summary,
          detail: note.detail,
          locked: note.aiLocked === true || this.host.cardRuns().holds(node, "write")
        });
      for (const child of map.nodes) if (child.parentId === node.id) add(child, node.id);
    };
    add(root, null);
    return cards;
  }

  private async run({ map, ids, cards, place, parent, state, signal, live, stop }: RefitRun): Promise<void> {
    const plugin = this.host.plugin();
    const context = this.host.cardContext();
    const source = context.batchLanguageSource();
    const { model, reasoning, usageMapPath } = context.planRequestBase(
      this.host.runAvailability().currentModelId(),
      source
    );
    const request = {
      ...(usageMapPath ? { usageMapPath } : {}),
      language: outputLanguageForMap(source ?? map, plugin.settings.language, map.title),
      model,
      reasoning,
      place
    };
    // Moved on (or the move undone) while the AI was thinking: the new sentences are for a place it has left.
    const here = (): boolean => {
      const now = this.session.map;
      return now?.id !== map.id || ids.every(id => now.nodes.find(node => node.id === id)?.parentId === parent.id);
    };
    const written: Written[] = [];
    state.total = cards.length;
    for (const card of cards) if (!card.locked) state.tags.set(card.id, "refitting");
    this.host.render();
    const result = await runBranchRefit(
      {
        ask: (part, signal) => plugin.topicRuns.proof.refit({ ...request, cards: part }, signal),
        backup: id => this.backup(map, id),
        write: async (id, read, next, edits, signal) => {
          if (here()) return this.write(map, id, read, next, edits, signal, change => written.push(change));
          stop();
          return false;
        },
        progress: (done, checked) => {
          state.done = done;
          for (const id of checked) state.tags.delete(id);
          if (live()) this.host.render(true);
        }
      },
      cards,
      signal
    );
    state.tags.clear();
    await this.host.treeAlignment().followSummaries(map, written);
    // Stopped, or every card failed: nothing was judged, so the offer stays.
    const settle = (): (() => void) =>
      result.stopped || result.failed.length === cards.length ? () => {} : this.moves.settled(map, ids);
    const unsettle = settle();
    const previous = this.session.history.undoEntry;
    if (written.length && live()) this.pushUndo(map, written, { undone: unsettle, redone: settle });
    this.tell(map, result, this.titleOf(parent.id), previous, live());
    if (!live()) return;
    await this.host.mapWrite().hydrate();
    if (live()) this.host.render();
  }
  private async backup(map: MapDocument, id: string): Promise<boolean> {
    const path = map.nodes.find(node => node.id === id)?.path;
    const record = this.host.noteRecord();
    try {
      return !!path && (await record.bookBackupNote(path, await record.writebackHooks().readRaw!(path))).ok;
    } catch {
      return false;
    }
  }
  private async write(
    map: MapDocument,
    id: string,
    read: { summary: string; detail: string },
    next: { summary: string; detail: string },
    edits: readonly RefitChange[],
    signal: AbortSignal,
    onWritten: (change: Written) => void
  ): Promise<boolean> {
    const path = map.nodes.find(node => node.id === id)?.path;
    if (!path) return false;
    const wrote = await this.host.plugin().topicRuns.proof.writeTreeCard({
      path,
      read,
      next,
      edits,
      map,
      origin: this.host.owner(),
      signal,
      onWritten: change => {
        onWritten({ id, ...change });
        if (this.session.map?.id === map.id) this.session.notes.set(id, change.after);
      }
    });
    return wrote === "written";
  }
  /** One undo step for the cards; the marks of the cards built on them go back and forth with the texts. */
  private pushUndo(
    map: MapDocument,
    written: readonly Written[],
    offer?: { undone: () => void; redone: () => void }
  ): void {
    const repo = this.host.plugin().repo;
    const label = t(LABEL);
    const step = joinCardUndo(
      written.map(({ id, before, after }) => {
        const path = map.nodes.find(node => node.id === id)!.path;
        const { undo, redo } = noteUndoStep({ repo, path, before, after, label });
        return { name: this.titleOf(id), undo, redo };
      }),
      label
    );
    const { undo, redo } = step;
    const back = written.map(({ id, before, after }) => ({ id, before: after, after: before }));
    step.undo = async scope => {
      await undo(scope);
      await this.host.treeAlignment().followSummaries(map, back, scope);
      offer?.undone();
    };
    step.redo = async scope => {
      await redo(scope);
      await this.host.treeAlignment().followSummaries(map, written, scope);
      offer?.redone();
    };
    this.session.history.pushSolo(
      step,
      written.map(({ id }) => id)
    );
    this.host.updateHistoryButtons();
  }

  // ---- What it did ----

  private tell(
    map: MapDocument,
    result: RefitResult,
    parent: string,
    previous: Action | undefined,
    live: boolean
  ): void {
    const { changed, failed, stopped } = result;
    const names = failed.slice(0, 3).map(id => this.titleOf(id));
    const text = [
      changed.length
        ? stopped
          ? t("ui.refit_stopped_0", changed.length)
          : t("ui.refit_done_0_1", changed.length, parent)
        : t(stopped ? "ui.refit_stopped_same" : failed.length ? "ui.refit_failed" : "ui.refit_same_0", parent),
      failed.length && changed.length
        ? t("ui.refit_left_0_1", failed.length, names.join(t("ui.list_separator")) + (failed.length > 3 ? "…" : ""))
        : ""
    ]
      .filter(Boolean)
      .join(" ");
    // Another map is open: its history does not hold this step.
    if (!changed.length || !live) return void backgroundResultNotice(text, undefined, 12000);
    const cards = changed.map(({ id, edits }) => ({ id, title: this.titleOf(id), edits }));
    this.host
      .noteRecord()
      .undoNotice(text, previous, 0, [{ label: t("ui.refit_changes"), open: () => this.openChanges(map, cards) }]);
  }
  private openChanges(map: MapDocument, cards: readonly RefitChangedCard[]): void {
    const { app } = this.host.plugin();
    new RefitChangesModal(app, cards, (id, edit, on) => this.setOne(map, id, edit, on)).open();
  }
  /** One sentence of a card taken back, or put in again: only while the card still says the other one. */
  private async setOne(map: MapDocument, id: string, edit: RefitChange, on: boolean): Promise<boolean> {
    const path = map.nodes.find(node => node.id === id)?.path;
    if (!path || this.host.closed() || this.session.map?.id !== map.id) return false;
    const [from, to] = on ? [edit.old, edit.new] : [edit.new, edit.old];
    const note = await this.host.plugin().repo.readNote(path, map);
    const swap = (text: string): string | null => {
      const parts = text.split(from);
      return parts.length === 2 ? parts.join(to) : null;
    };
    const summary = swap(note.summary);
    const detail = swap(note.detail);
    if ((summary === null) === (detail === null)) return false;
    const written: Written[] = [];
    try {
      const done = await this.write(
        map,
        id,
        note,
        { summary: summary ?? note.summary, detail: detail ?? note.detail },
        [{ ...edit, old: from, new: to }],
        new AbortController().signal,
        change => written.push(change)
      );
      if (!done) return false;
    } catch (error) {
      errorNotice(error);
      return false;
    }
    await this.host.treeAlignment().followSummaries(map, written);
    this.pushUndo(map, written);
    await this.host.mapWrite().hydrate();
    this.host.render();
    return true;
  }
}

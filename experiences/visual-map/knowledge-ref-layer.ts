import {
  appendKnowledgeRef,
  checkAddKnowledgeRef,
  moveKnowledgeRef,
  readKnowledgeRefs,
  refreshPathHints,
  removeKnowledgeRef,
  resolveKnowledgeRefs,
  visibleKnowledgeRefs,
  homeRefOf,
  type KnowledgeRef,
  rawKnowledgeRefs,
  type RefResolution
} from "./knowledge-refs";
import { isSplitRef } from "./branch-split/split-ref";
import { refCardLook, refPlace } from "./ref-cards";
import { isMarkedMap } from "../../core/map-file-in";
import { cardSummary } from "../../core/deep-summary";
import { boxOf, MapCanvas } from "./map-canvas";
import { MapLayout } from "./map-layout";
import { MapWrite } from "./map-write";
import { BranchSplit } from "./branch-split/branch-split";
import { LinkedBranches, splitPlace } from "./branch-split/linked-branches";
import type { CardActionHost } from "./card-actions";
import type { CrossMapPaste } from "./cross-map-paste";
import type { LevelView } from "./levels/level-view";
import type { NoteWriteRecord } from "./note-write-record";
import type { JumpGoal, RelatedJumps } from "./related-cards/related-jumps";
import type { TopicSelection } from "./topic-selection";
import { RunAvailability } from "./run-availability";
import { type PresentationState } from "./presentation-mode";
import { relationPathData, type RelationBox } from "./relation-geometry";
import type VisualAgentMapPlugin from "../../main";
import { t } from "../../i18n";
import { Modal, Notice, TFile, type App, type Menu } from "obsidian";
import { followPointerDrag } from "./pointer-drag";
import { MapSession } from "./session/map-session";
import { type MapDocument, type MapNode } from "../../map-model";
import { CARD_WIDTH } from "../../map-graph";
import { DEFAULT_CARD_HEIGHT } from "../../map-layout";
import { sessionFor } from "./clipboard-session";

/** The parts of the view that take a branch to its own map, show it there and lead to it. */
export interface BranchParts {
  crossMapPaste(): CrossMapPaste;
  noteRecord(): NoteWriteRecord;
  selection(): TopicSelection;
  levels(): LevelView;
  relatedJumps(): RelatedJumps;
  newMenu(): Menu;
}

/** What the references to other-map cards need from the map view. */
export interface KnowledgeRefLayerHost {
  /** True when one of these cards stands on a tab (a tab changes no tree); it says so. */
  offTab(ids: readonly string[]): boolean;
  render(): void;
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  mapCanvas(): MapCanvas;
  mapWrite(): MapWrite;
  mapLayout(): MapLayout;
  runAvailability(): RunAvailability;
  closed(): boolean;
  presentation(): PresentationState | null;
  enqueue(work: () => Promise<void>): void;
  drawEdges(): void;
  canvasNodes(): MapNode[];
  clipboardReadOnly(): boolean;
  branches(): BranchParts;
}

/** The references to other-map cards: reading what they point at, drawing, dragging, copying, pasting and removing them. */
export class KnowledgeRefLayer {
  /** What the references said when they were last drawn. */
  private refPainted = "";
  /** 「拆成另一張心智圖」, and the branches that already are one, as 逐層看 shows them. */
  readonly split: BranchSplit;
  readonly linked: LinkedBranches;
  constructor(private readonly host: KnowledgeRefLayerHost) {
    this.split = new BranchSplit({
      ...host,
      ...host.branches(),
      plugin: () => host.plugin(),
      follow: id => this.follow(id)
    });
    this.linked = new LinkedBranches({
      refs: () => (this.map ? visibleKnowledgeRefs(this.map) : []),
      resolved: id => this.refResolved.get(id),
      follow: id => this.follow(id)
    });
  }
  get cardActions(): Pick<CardActionHost, "copyKnowledgeRef" | "pasteKnowledgeRef" | "splitOff"> {
    return {
      copyKnowledgeRef: card => this.copyAsKnowledgeRef(card),
      pasteKnowledgeRef: card => this.pasteKnowledgeRef(card.id),
      splitOff: card => this.split.start(card)
    };
  }
  /** What a relation line that ends at a reference calls it: its title and its map, or the unavailable text. Resolved data only. */
  label(id: string): string | null {
    // Any stored entry counts, shown or not (a hidden or malformed one still never reaches the user as its id).
    if (!this.map || !rawKnowledgeRefs(this.map).some(raw => (raw as { id?: unknown } | null)?.id === id)) return null;
    const found = this.refResolved.get(id);
    if (!found?.ok) return t("ui.knowledge_ref_unavailable");
    return `${found.title} · ${isSplitRef(id) ? splitPlace(found) : t("ui.knowledge_ref_from_0", found.mapTitle)}`;
  }
  /** Goes to the card a split-off branch starts with, with the way back to the card it hung under. */
  private follow(id: string): void {
    const found = this.refResolved.get(id);
    const ref = this.map ? readKnowledgeRefs(this.map).find(item => item.id === id) : undefined;
    if (!ref) return;
    if (found && !found.ok) return void new Notice(t("ui.split_ref_gone"));
    void this.goalOf(ref).then(goal =>
      goal ? this.host.branches().relatedJumps().follow(goal, ref.parentId) : void new Notice(t("ui.split_ref_gone"))
    );
  }
  /** The card a reference points at, read now. One that moved on to yet another map is looked for there: it kept its id. */
  private async goalOf(ref: KnowledgeRef): Promise<JumpGoal | null> {
    const io = this.plugin.repo.knowledgeRefIO();
    const found = (await resolveKnowledgeRefs([ref], io)).get(ref.id);
    if (found?.ok)
      return {
        card: { mapId: ref.mapId, mapPath: found.mapPath, notePath: found.notePath },
        nodeId: ref.nodeId,
        title: found.title
      };
    for (const mapPath of await io.mapPaths()) {
      const map = await io.readMap(mapPath);
      const node = map?.nodes.find(item => item.id === ref.nodeId);
      const note = node && (await io.readNote(node.path));
      if (map && node && note)
        return { card: { mapId: map.id, mapPath, notePath: node.path }, nodeId: node.id, title: note.title };
    }
    return null;
  }
  /** Where this map was split off, once it was read: the way back at its edge. */
  home: JumpGoal | null = null;
  private homeOf: string | null = null;
  private readHome(): void {
    const map = this.map;
    if (map && this.homeOf === map.id) return;
    this.home = null;
    this.homeOf = map?.id ?? null;
    const ref = map && homeRefOf(map);
    if (!ref) return;
    void this.goalOf(ref).then(goal => {
      if (this.closed || this.map?.id !== map.id) return;
      this.home = goal;
      this.host.branches().levels().redraw();
      this.host.branches().relatedJumps().paintBack();
    });
  }
  private get session(): MapSession {
    return this.host.session();
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get mapWrite(): MapWrite {
    return this.host.mapWrite();
  }
  private get mapLayout(): MapLayout {
    return this.host.mapLayout();
  }
  private get runAvailability(): RunAvailability {
    return this.host.runAvailability();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  private get presentation(): PresentationState | null {
    return this.host.presentation();
  }
  private get map(): MapDocument | null {
    return this.session.map;
  }
  private get path(): string {
    return this.session.path;
  }
  private get app(): App {
    return this.plugin.app;
  }
  private enqueue(work: () => Promise<void>): void {
    return this.host.enqueue(work);
  }
  private drawEdges(): void {
    return this.host.drawEdges();
  }
  private canvasNodes(): MapNode[] {
    return this.host.canvasNodes();
  }
  private clipboardReadOnly(): boolean {
    return this.host.clipboardReadOnly();
  }
  /** The right-click list of a reference: open it, or take it off the map. */
  openRefMenu(event: MouseEvent, id: string | undefined): void {
    const ref = this.map ? readKnowledgeRefs(this.map).find(item => item.id === id) : undefined;
    if (!ref) return;
    event.preventDefault();
    const menu = this.host.branches().newMenu();
    if (this.refResolved.get(ref.id)?.ok)
      menu.addItem(item =>
        item
          .setTitle(t("ui.knowledge_ref_open"))
          .setIcon("external-link")
          .onClick(() => void this.openKnowledgeRef(ref))
      );
    if (this.canEditKnowledgeRefs())
      menu.addItem(item =>
        item
          .setTitle(t("ui.knowledge_ref_remove"))
          .setIcon("trash-2")
          .setWarning(true)
          .onClick(() => this.enqueue(() => this.removeKnowledgeRefById(ref.id)))
      );
    menu.showAtMouseEvent(event);
  }
  /** What the references on this map resolved to the last time they were read (memory only; never saved). */
  refResolved = new Map<string, RefResolution>();
  private refLayerEl: HTMLElement | null = null;
  /** The drawn references that resolved (an unavailable or orphan one is not here): a relation line may end at one (V3.3 P4.4). */
  readonly refEls = new Map<string, HTMLElement>();
  /** Every drawn reference card (loading, unavailable or resolved) with its parent card, and the connector line drawn to it (F01-x). */
  readonly refCardEls = new Map<string, { el: HTMLElement; parentId: string }>();
  readonly refConnectorEls = new Map<string, SVGPathElement>();
  private refResolveSeq = 0;
  private refResolveTimer: number | null = null;
  /** The changes reported while the references are being read (undefined: any file); null while they are not. */
  private changedWhileResolving: (string | undefined)[] | null = null;
  /** True when this map's references may be changed here: the branch-edit gate (not AIM, not picking, not loading). */
  canEditKnowledgeRefs(): boolean {
    if (!this.plugin?.settings) return false;
    return !this.presentation && !this.map?.aim && !this.clipboardReadOnly();
  }
  /**
   * A change in the vault: what the references resolved to is dropped (only the ones read from `path`, when it is given) and read
   * again once. Nothing is written; the next paint shows the original as it is now.
   */
  invalidateKnowledgeRefs(path?: string): void {
    this.changedWhileResolving?.push(path);
    if (this.closed || !this.map || !this.refResolved.size) return;
    if (path !== undefined) {
      const used = [...this.refResolved.values()].some(
        // An unavailable one says not what it was read from. Its note may just have been renamed, with the other map saved a
        // moment later: any other map that is written has it read again.
        item => (item.ok ? item.mapPath === path || item.notePath === path : path !== this.path && this.isMapPath(path))
      );
      if (!used) return;
    }
    this.refResolved = new Map();
    this.scheduleKnowledgeRefResolve();
  }
  /** A map keeps its mark when the user renamed its file. */
  private isMapPath(path: string): boolean {
    const file = this.app.vault.getAbstractFileByPath(path);
    return path.endsWith("/Map.md") || (file instanceof TFile && isMarkedMap(this.app, file));
  }
  private scheduleKnowledgeRefResolve(): void {
    if (this.refResolveTimer !== null) return;
    this.refResolveTimer = window.setTimeout(() => {
      this.refResolveTimer = null;
      void this.resolveKnowledgeRefsNow();
    }, 0);
  }
  /** Reads every visible reference of the open map against the vault now; repaints the reference layer when it is done. */
  private async resolveKnowledgeRefsNow(): Promise<void> {
    const map = this.map;
    if (!map || this.closed) return;
    const refs = visibleKnowledgeRefs(map);
    const seq = ++this.refResolveSeq;
    this.changedWhileResolving = null;
    if (!refs.length) {
      this.refResolved = new Map();
      return;
    }
    const changed: (string | undefined)[] = (this.changedWhileResolving = []);
    let found: Map<string, RefResolution>;
    try {
      found = await resolveKnowledgeRefs(refs, this.plugin.repo.knowledgeRefIO(), {
        withSummary: refs.some(ref => isSplitRef(ref.id))
      });
    } catch {
      found = new Map(refs.map(ref => [ref.id, { ok: false, reason: "missing" }]));
    }
    if (seq !== this.refResolveSeq) return;
    this.changedWhileResolving = null;
    if (this.closed || this.map?.id !== map.id) return;
    // Any rename or delete in the vault asks again: a map that got the same answer is not drawn again for each of them.
    const same = JSON.stringify([...found]) === this.refPainted;
    this.refResolved = found;
    if (same && this.refLayerEl) {
      for (const path of changed) this.invalidateKnowledgeRefs(path);
      return;
    }
    this.paintKnowledgeRefs();
    // The connector to a reference, and a relation line to one, are redrawn once the reference has resolved.
    this.drawEdges();
    if (refs.some(ref => isSplitRef(ref.id))) this.host.branches().levels().redraw();
    // What changed during the read may have been read before it changed.
    for (const path of changed) this.invalidateKnowledgeRefs(path);
  }
  /**
   * Draws the references of the open map in a layer after the cards. They are not cards of the map: they live in
   * `map.knowledgeRefs`, hang at an offset from their parent card, and show what the original says only while it is usable.
   */
  paintKnowledgeRefs(): void {
    this.refLayerEl?.remove();
    this.refLayerEl = null;
    this.refEls.clear();
    this.refCardEls.clear();
    this.refPainted = JSON.stringify([...this.refResolved]);
    const stage = this.mapCanvas.stageEl,
      map = this.map;
    this.readHome();
    if (!stage || !map) return;
    const refs = visibleKnowledgeRefs(map);
    if (!refs.length) return;
    const shown = new Map(this.canvasNodes().map(node => [node.id, node]));
    const layer = stage.createDiv("vam-knowledge-refs");
    layer.setAttr("role", "group");
    layer.setAttr("aria-label", t("ui.knowledge_ref_group"));
    this.refLayerEl = layer;
    const editable = this.canEditKnowledgeRefs();
    let missing = false;
    for (const ref of refs) {
      const parent = shown.get(ref.parentId);
      if (!parent) continue;
      const found = this.refResolved.get(ref.id);
      if (!found) missing = true;
      // A branch that became a map of its own: it says what the branch says, and a click goes there.
      const split = isSplitRef(ref.id);
      const open = (): void => (split ? this.follow(ref.id) : void this.openKnowledgeRef(ref));
      const look = refCardLook({
        state: !found ? "reading" : found.ok ? "ready" : "unavailable",
        split,
        // The title and the map name come from other files: they only ever go in as text.
        source: !found?.ok ? "" : split ? splitPlace(found) : t("ui.knowledge_ref_from_0", found.mapTitle),
        title: !found ? t("ui.knowledge_ref_loading") : found.ok ? found.title : t("ui.knowledge_ref_unavailable"),
        ...(split && found?.ok && found.summary ? { line: cardSummary(found.summary) } : {})
      });
      const el = layer.createDiv(look.classes);
      el.dataset.refId = ref.id;
      this.refCardEls.set(ref.id, { el, parentId: ref.parentId });
      if (found?.ok) this.refEls.set(ref.id, el);
      el.setAttr("role", "note");
      el.tabIndex = 0;
      Object.assign(el.style, refPlace(parent, ref.x, ref.y));
      for (const part of look.parts)
        el.createDiv({ cls: part.cls, text: part.text, ...(part.auto ? { attr: { dir: "auto" } } : {}) });
      el.setAttr(
        "aria-label",
        !found?.ok
          ? t("ui.knowledge_ref_aria_unavailable")
          : split
            ? t("ui.split_ref_aria_0_1", found.title, found.mapTitle)
            : t("ui.knowledge_ref_aria_0", found.title)
      );
      if (found?.ok) {
        el.addEventListener("click", open);
      } else if (found && editable) {
        const remove = el.createEl("button", {
          cls: "vam-knowledge-ref-remove",
          text: t("ui.knowledge_ref_remove"),
          attr: { type: "button" }
        });
        remove.addEventListener("click", event => {
          event.stopPropagation();
          this.enqueue(() => this.removeKnowledgeRefById(ref.id));
        });
      }
      el.addEventListener("keydown", event => {
        if (event.target !== el || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
        if (event.key === "Enter" && found?.ok) {
          event.preventDefault();
          event.stopPropagation();
          open();
          return;
        }
        if (!editable) return;
        if (event.key === "Delete" || event.key === "Backspace") {
          event.preventDefault();
          event.stopPropagation();
          this.enqueue(() => this.removeKnowledgeRefById(ref.id));
          return;
        }
        const step = event.shiftKey ? 50 : 10,
          arrow = (
            { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<
              string,
              [number, number]
            >
          )[event.key];
        if (!arrow) return;
        event.preventDefault();
        event.stopPropagation();
        this.enqueue(() => this.moveKnowledgeRefBy(ref.id, arrow[0], arrow[1]));
      });
      if (editable) this.enableKnowledgeRefDrag(el, ref);
    }
    if (missing) this.scheduleKnowledgeRefResolve();
  }
  /** A drag of a reference: the offset from its parent card is written as one undo step. A press that does not move opens it. */
  private enableKnowledgeRefDrag(el: HTMLElement, ref: KnowledgeRef): void {
    el.addEventListener("pointerdown", event => {
      if (event.button !== 0 || !this.map || (event.target as Element).closest("button")) return;
      const start = { x: event.clientX, y: event.clientY },
        zoom = this.map.viewport.zoom || 1,
        from = { left: el.style.left, top: el.style.top };
      const origin = { x: parseFloat(from.left), y: parseFloat(from.top) };
      let dx = 0,
        dy = 0;
      el.setPointerCapture?.(event.pointerId);
      const move = (e: PointerEvent): void => {
        dx = (e.clientX - start.x) / zoom;
        dy = (e.clientY - start.y) / zoom;
        this.mapCanvas.byHand = true;
        el.style.left = `${origin.x + dx}px`;
        el.style.top = `${origin.y + dy}px`;
        this.placeRefConnector(ref.id);
      };
      followPointerDrag(el, {
        move,
        release: (): void => {
          if (Math.hypot(dx, dy) < 1) return;
          event.stopPropagation();
          el.addClass("is-dragged"); // the click that follows a drag must not open it
          window.setTimeout(() => el.removeClass("is-dragged"), 0);
          this.enqueue(() => this.moveKnowledgeRefBy(ref.id, Math.round(dx), Math.round(dy)));
        },
        cancel: (): void => {
          el.style.left = from.left;
          el.style.top = from.top;
          this.placeRefConnector(ref.id);
        }
      });
    });
    el.addEventListener(
      "click",
      event => {
        if (el.hasClass("is-dragged")) event.stopImmediatePropagation();
      },
      true
    );
  }
  /** Moves a reference by an offset: one undo step, written through the map transaction; refused while cards are locked. */
  private async moveKnowledgeRefBy(id: string, dx: number, dy: number): Promise<void> {
    const map = this.map;
    const ref = map ? readKnowledgeRefs(map).find(item => item.id === id) : undefined;
    if (!map || !ref || !this.canEditKnowledgeRefs() || !this.runAvailability.mergeUnlocked([ref.parentId])) return;
    if (this.host.offTab([ref.parentId])) return this.host.render();
    await this.mapWrite.mapChange(change => {
      const current = readKnowledgeRefs(change).find(item => item.id === id);
      if (current) moveKnowledgeRef(change, id, current.x + dx, current.y + dy);
    }, false);
  }
  /** The paths each resolved reference was read from, in memory only: written to a map file only inside a reference transaction. */
  private knownRefPaths(): Map<string, string> {
    return new Map(
      [...this.refResolved].flatMap(([id, item]) => (item.ok ? [[id, item.mapPath] as [string, string]] : []))
    );
  }
  async removeKnowledgeRefById(id: string): Promise<void> {
    const map = this.map;
    const ref = map ? readKnowledgeRefs(map).find(item => item.id === id) : undefined;
    if (!map || !ref || !this.canEditKnowledgeRefs() || !this.runAvailability.mergeUnlocked([ref.parentId])) return;
    if (this.host.offTab([ref.parentId])) return this.host.render();
    const paths = this.knownRefPaths();
    await this.mapWrite.mapChange(change => {
      if (removeKnowledgeRef(change, id)) refreshPathHints(change, paths);
    }, false);
  }
  /** Re-reads the original now (with its text) and shows it in a read-only window; says why when it cannot be used. */
  async openKnowledgeRef(ref: KnowledgeRef): Promise<void> {
    const result = (await resolveKnowledgeRefs([ref], this.plugin.repo.knowledgeRefIO(), { withBody: true })).get(
      ref.id
    );
    if (this.closed) return;
    if (!result?.ok) {
      new Notice(t(result?.reason === "ambiguous" ? "ui.knowledge_ref_ambiguous" : "ui.knowledge_ref_unusable"));
      this.invalidateKnowledgeRefs();
      return;
    }
    new (class extends Modal {
      onOpen(): void {
        this.modalEl.addClass("vam-topic-modal", "vam-knowledge-ref-modal");
        this.contentEl.createEl("h3", { text: result.title });
        this.contentEl.createDiv({
          cls: "vam-knowledge-ref-source",
          text: t("ui.knowledge_ref_from_0", result.mapTitle)
        });
        this.contentEl.createEl("p", { cls: "vam-knowledge-ref-hint", text: t("ui.knowledge_ref_modal_hint") });
        if (result.summary) this.contentEl.createEl("p", { cls: "vam-knowledge-ref-summary", text: result.summary });
        if (result.detail) this.contentEl.createDiv({ cls: "vam-knowledge-ref-detail", text: result.detail });
      }
    })(this.app).open();
  }
  /** "Copy as reference": only the identity of this card is remembered (in memory); the clipboard text is not used. */
  copyAsKnowledgeRef(node: MapNode): void {
    const map = this.map;
    if (!map) return;
    sessionFor(this.plugin).recordReference({ mapId: map.id, nodeId: node.id, mapPath: this.path });
    new Notice(t("ui.knowledge_ref_copied"));
  }
  /** The one entry for adding a reference under `parentId` (the menu paste today; the cross-map search later). */
  async addKnowledgeRef(target: { mapId: string; nodeId: string; mapPath: string }, parentId: string): Promise<void> {
    const map = this.map;
    if (!map) return;
    if (this.clipboardReadOnly()) {
      new Notice(t("ui.clipboard_paste_readonly"));
      return;
    }
    if (!this.canEditKnowledgeRefs()) return;
    if (!this.runAvailability.mergeUnlocked([parentId])) return;
    if (this.host.offTab([parentId])) return;
    const check = checkAddKnowledgeRef(map, { mapId: target.mapId, nodeId: target.nodeId, parentId });
    if (check === "self") {
      new Notice(t("ui.knowledge_ref_self"));
      return;
    }
    if (check === "duplicate") {
      new Notice(t("ui.knowledge_ref_duplicate"));
      return;
    }
    if (check !== "ok") return;
    // The remembered card is read again now: a card that cannot be used is not referenced.
    const probe = (
      await resolveKnowledgeRefs(
        [{ id: "probe", mapId: target.mapId, nodeId: target.nodeId, pathHint: target.mapPath }],
        this.plugin.repo.knowledgeRefIO()
      )
    ).get("probe");
    if (this.closed || !this.map || this.map.id !== map.id) return;
    if (!probe?.ok) {
      new Notice(t(probe?.reason === "ambiguous" ? "ui.knowledge_ref_ambiguous" : "ui.knowledge_ref_unusable"));
      return;
    }
    const shown = this.canvasNodes();
    const parent = shown.find(node => node.id === parentId);
    const siblings = visibleKnowledgeRefs(map).filter(ref => ref.parentId === parentId).length;
    // Right of the parent card; when it already has child cards, in their column just below the lowest one.
    const kids = parent ? shown.filter(node => node.parentId === parentId) : [];
    const below = kids.length
      ? {
          x: Math.min(...kids.map(kid => kid.x)) - parent!.x,
          y:
            Math.max(...kids.map(kid => kid.y + (this.mapLayout.cardHeightOf(kid.id) ?? DEFAULT_CARD_HEIGHT))) -
            parent!.y +
            24
        }
      : null;
    const at = {
      x: below?.x ?? (parent ? this.mapLayout.topicBox(parent).w : CARD_WIDTH) + 40,
      y: (below?.y ?? 0) + siblings * 90
    };
    if (parent) {
      // Then down, past whatever card or reference it would cover (a reference counts as 260×60, its widest).
      const byId = new Map(shown.map(node => [node.id, node]));
      const roots = this.mapLayout.rootsOf(map);
      const boxes = [
        ...shown.map(node => this.mapLayout.topicBox(node, DEFAULT_CARD_HEIGHT, map, roots)),
        ...visibleKnowledgeRefs(map).flatMap(item => {
          const owner = byId.get(item.parentId);
          return owner ? [{ x: owner.x + item.x, y: owner.y + item.y, w: 260, h: 60 }] : [];
        })
      ];
      for (let step = 0; step <= boxes.length; step++) {
        const x = parent.x + at.x,
          y = parent.y + at.y;
        const hit = boxes.find(box => x < box.x + box.w && box.x < x + 260 && y < box.y + box.h && box.y < y + 60);
        if (!hit) break;
        at.y = hit.y + hit.h + 24 - parent.y;
      }
    }
    const ref: KnowledgeRef = {
      id: `ref-${crypto.randomUUID()}`,
      mapId: target.mapId,
      nodeId: target.nodeId,
      parentId,
      x: at.x,
      y: at.y,
      pathHint: probe.mapPath,
      ...(probe.revision ? { revision: probe.revision } : {})
    };
    const paths = this.knownRefPaths();
    paths.set(ref.id, probe.mapPath);
    await this.mapWrite.mapChange(change => {
      if (checkAddKnowledgeRef(change, { mapId: ref.mapId, nodeId: ref.nodeId, parentId }) !== "ok") return;
      appendKnowledgeRef(change, ref);
      refreshPathHints(change, paths);
    }, false);
    this.refResolved.set(ref.id, probe);
    this.paintKnowledgeRefs();
    this.drawEdges();
  }
  /** "Paste reference" under a card: uses only what "Copy as reference" remembered. */
  pasteKnowledgeRef(parentId: string | null): void {
    const target = sessionFor(this.plugin).getReference();
    if (!target) return;
    if (!parentId) {
      new Notice(t("ui.knowledge_ref_need_card"));
      return;
    }
    this.enqueue(() => this.addKnowledgeRef(target, parentId));
  }
  /** Re-aims a reference's connector at where its card (or its parent, when `parentBox` is given) now is, while either is dragged. */
  placeRefConnector(refId: string, parentBox?: RelationBox): void {
    const path = this.refConnectorEls.get(refId),
      ref = this.refCardEls.get(refId),
      parent = ref ? this.mapCanvas.cardEls.get(ref.parentId) : undefined;
    if (!path || !ref || !parent) return;
    path.setAttribute("d", relationPathData(parentBox ?? boxOf(parent), boxOf(ref.el)));
  }
}

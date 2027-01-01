import { type MapSession } from "./session/map-session";
import { type CardTextEdit } from "./card-text-edit";
import { type CardTaskContext } from "./card-task-context";
import { type TopicSelection } from "./topic-selection";
import { type MapWrite } from "./map-write";
import { type MapQueue } from "./map-queue";
import { type MapLayout } from "./map-layout";
import { type MapCamera } from "./map-camera";
import { type MapCanvas } from "./map-canvas";
import { type KeyboardNav } from "./keyboard-nav";
import { type MapDocument, type MapNode } from "../../map-model";
import { type PendingCard } from "./session/staged-edit";
import { type TopicKind, type HypothesisLeaning, type HypothesisStrength } from "../../note-values";
import { isManagedMapPath, type ModelSource, type NewNoteInitial } from "../../repository";
import { Notice } from "obsidian";
import { t } from "../../i18n";
import { uniqueDefaultName } from "../../core/default-names";
import { sanitizeGeneratedTitle } from "../../core/title-safety";
import { treeTextNodes } from "./canvas-items";
import { DEFAULT_CARD_HEIGHT, LAYOUT_GAP } from "../../map-layout";
import type VisualAgentMapPlugin from "../../main";

export interface TopicCreateHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  cardTextEdit(): CardTextEdit;
  cardContext(): CardTaskContext;
  selection(): TopicSelection;
  mapWrite(): MapWrite;
  mapQueue(): MapQueue;
  mapLayout(): MapLayout;
  mapCamera(): MapCamera;
  mapCanvas(): MapCanvas;
  keyboardNav(): KeyboardNav;
  whenEditing(action: () => void, ids: readonly string[]): void;
  /** The card open for reading, or null. */
  readingId(): string | null;
}

/** Makes topic cards and puts them where they belong. */
export class TopicCreate {
  constructor(private readonly host: TopicCreateHost) {}
  private get session(): MapSession {
    return this.host.session();
  }
  private get map(): MapDocument | null {
    return this.session.map;
  }
  private get path(): string {
    return this.session.path;
  }
  private get notes(): MapSession["notes"] {
    return this.session.notes;
  }
  private get history(): MapSession["history"] {
    return this.session.history;
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get cardTextEdit(): CardTextEdit {
    return this.host.cardTextEdit();
  }
  private get cardContext(): CardTaskContext {
    return this.host.cardContext();
  }
  private get selection(): TopicSelection {
    return this.host.selection();
  }
  private get mapWrite(): MapWrite {
    return this.host.mapWrite();
  }
  private get mapQueue(): MapQueue {
    return this.host.mapQueue();
  }
  private get mapLayout(): MapLayout {
    return this.host.mapLayout();
  }
  private get mapCamera(): MapCamera {
    return this.host.mapCamera();
  }
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get keyboardNav(): KeyboardNav {
    return this.host.keyboardNav();
  }
  /**
   * Where the user is now; answers later whether they went to another card since. A new card is written after what waits before it
   * (many cards being researched), which can take seconds.
   */
  private leaving(...own: (string | undefined)[]): () => boolean {
    const place = (): (string | null)[] => [this.host.readingId(), this.selection.state.selected];
    const [reading, selected] = place();
    return () => {
      const [readingNow, selectedNow] = place();
      const other = (id: string | null, before: string | null): boolean =>
        id !== before && !own.includes(id ?? undefined);
      return other(readingNow, reading) || (!!selectedNow && other(selectedNow, selected));
    };
  }
  /** A card the user asks for. It opens for its name, unless the user went to another card while it had to wait. */
  ask(parent: MapNode | null, kind?: TopicKind, afterTextId?: string): Promise<void> {
    const left = this.leaving(parent?.id);
    return new Promise(done =>
      this.mapQueue.enqueue(async () => {
        try {
          const stays = !left();
          if (afterTextId) await this.addNode(parent, undefined, true, stays, kind, false, {}, afterTextId);
          else await this.addNode(parent, undefined, true, stays, kind);
        } finally {
          done();
        }
      })
    );
  }
  /** True from the click on an edge entry until its topic is made: a second click (or an old button) adds nothing. */
  private edgeAddPending = false;
  addTopicFromEdge(node: MapNode | null, afterTextId?: string): void {
    if (this.edgeAddPending || this.cardTextEdit.inlineName?.created) return;
    this.host.whenEditing(
      () => {
        this.edgeAddPending = true;
        void this.ask(node, undefined, afterTextId).then(() => (this.edgeAddPending = false));
      },
      node ? [node.id] : []
    );
  }
  /**
   * `focus` false leaves the camera to the caller (a batch frames the whole branch once it is laid out).
   * `keyboardFocus` also hands DOM focus to the new card; only the name dialog's save asks for it, because other
   * callers (the structure review dialog stays open) must not pull focus out from under their own UI.
   */
  async addNode(...args: Parameters<TopicCreate["createNode"]>): Promise<void> {
    const [, suggestedTitle, , focus = true] = args;
    const release =
      suggestedTitle === undefined && focus && !this.cardTextEdit.inlineName
        ? this.cardTextEdit.holdEarlyNameKeys()
        : null;
    try {
      await this.createNode(...args);
    } finally {
      release?.();
    }
  }
  /**
   * The note of a card that did not reach the map goes to Unassigned (never deleted): left in Notes/ it would belong to no
   * map and could come back later as a card nobody added. Nothing is moved when the map lists it or cannot be read.
   */
  private async parkUnlisted(node: MapNode, mapPath: string, mapId: string): Promise<void> {
    const repo = this.plugin.repo;
    try {
      if ((await repo.readMap(mapPath)).nodes.some(item => item.id === node.id)) return;
      this.notes.delete(node.id);
      if (!repo.app.vault.getAbstractFileByPath(node.path)) return;
      const parked = await repo.moveUnique(node.path, repo.topicFolder(mapPath, "Unassigned"));
      await repo.setLifecycle(parked, mapId, "", "unassigned");
      await this.plugin.rebuildDerivedData({ roots: [], paths: [parked] });
    } catch {
      // The caller reports why the card was not made.
    }
  }
  /** Makes a topic card (see `addNode`); returns it as placed, or undefined when none was made. */
  async createNode(
    parentNode: MapNode | null,
    suggestedTitle?: string,
    rebuildDerivedData = true,
    focus = true,
    kind: TopicKind = "topic",
    keyboardFocus = false,
    hypothesisStart: { leaning?: HypothesisLeaning; strength?: HypothesisStrength } = {},
    /** The text block (on `parentNode`) the new topic follows: it is laid out after the block and drawn with its line from it. */
    afterTextId?: string,
    /** A titled card's finished summary: it is part of the note when the note is made (never a second write). */
    start: {
      summary?: string;
      /** A final question's brief (the note's prompt), written in the same creation. */
      prompt?: string;
      /** True once the reply this card belongs to gave up: the write goes no further. */ refused?: () => boolean;
    } = {}
  ): Promise<MapNode | undefined> {
    if (!this.map) return undefined;
    const typed = kind !== "topic" && this.cardContext.relationsEnabled();
    // Saved coordinates come from the node in the map, not from the caller's copy.
    const parent = (parentNode && this.map.nodes.find(item => item.id === parentNode.id)) || parentNode;
    // No name given (the "+", the toolbar, the keys): the card appears with a default name and its title opens for typing.
    const interactive = suggestedTitle === undefined;
    // A card given its title has no note until the map transaction that lists it makes one; one named in its field is a note
    // at once.
    const deferred = !interactive;
    const waiting = new Set(this.session.staging?.cards.map(card => card.node.path));
    const model = this.plugin.currentModelChoice().model;
    if (!isManagedMapPath(this.plugin.settings, this.path)) {
      new Notice(t("ui.legacy_map_view_only"));
      return undefined;
    }
    const defaultName = uniqueDefaultName(
      t("ui.new_topic"),
      this.map.nodes.map(item => this.notes.get(item.id)?.title ?? "")
    );
    const title = sanitizeGeneratedTitle(suggestedTitle?.trim() ?? "").trim() || defaultName;
    const modelSource: ModelSource = parent ? "inherited" : "workspace";
    // A new topic starts in Research mode: the web is available and the AI decides whether to search (no web choice in the UI).
    const initial: NewNoteInitial = {
      researchMode: "research",
      ...(typed ? { topicKind: kind } : {}),
      ...(typed && kind === "hypothesis"
        ? {
            ...(hypothesisStart.leaning ? { hypothesisLeaning: hypothesisStart.leaning } : {}),
            ...(hypothesisStart.strength ? { hypothesisStrength: hypothesisStart.strength } : {})
          }
        : {}),
      ...(deferred && (start.summary || start.prompt)
        ? {
            complete: {
              patch: {
                // Only a chat reply starts a card with a summary: the text is the AI's.
                ...(start.summary ? { summary: start.summary, aiDetail: "result" as const } : {}),
                ...(start.prompt ? { prompt: start.prompt } : {})
              },
              // The question went through the chat's own check; a picture's is the user's own message.
              ...(start.prompt ? { options: { stood: start.prompt } } : {})
            }
          }
        : {})
    };
    const mapPath = this.path,
      mapId = this.map.id;
    let node: MapNode;
    let preview: string | undefined;
    let left = (): boolean => false;
    if (deferred) {
      const shown = this.plugin.repo.previewNote(title, model, this.map, this.path, modelSource, initial, waiting);
      node = shown.node;
      preview = shown.content;
    } else node = await this.plugin.repo.createNote(title, model, this.map, this.path, modelSource, initial);
    node.parentId = parent?.id ?? null;
    // Provisional spot; the real one is laid out against measured card heights inside the history entry below.
    node.x = parent ? parent.x + 340 : 80;
    node.y = parent?.y ?? 80;
    const repo = this.plugin.repo;
    try {
      if (!this.map) throw new Error("changed-target");
      const shownMap = { ...this.map, nodes: [...this.map.nodes, node] };
      const preparedNote =
        preview !== undefined
          ? await repo.noteFromContent(node.path, preview, shownMap)
          : await repo.readNote(node.path, shownMap);
      this.notes.set(node.id, preparedNote);
      // A batch card (focus false) leaves the selection to its caller.
      if (focus) this.selection.setSelected(node.id);
      left = this.leaving(node.id);
      // Set before the repaint that shows the card, so the card is drawn with its title field.
      if (interactive && focus && !this.cardTextEdit.inlineName)
        this.cardTextEdit.inlineName = {
          target: "card",
          id: node.id,
          draft: this.notes.get(node.id)?.title ?? defaultName,
          fresh: true,
          created: true,
          left
        };
      if (start.refused?.()) {
        this.notes.delete(node.id);
        throw new Error("batch-timeout");
      }
      await this.mapWrite.mapChangeSnapshots(
        map => {
          const owner = parent ? map.nodes.find(n => n.id === parent.id) : undefined;
          // The parent is gone from the map being written (another write took it): the card would not read back.
          if (parent && !owner) throw new Error("changed-target");
          map.nodes.push(node);
          // Only a block that hangs on this very topic can be followed; anything else adds an ordinary child.
          const follows =
            owner && afterTextId
              ? treeTextNodes(
                  map.canvasItems ?? [],
                  map.nodes.map(n => n.id)
                ).attached.find(text => text.id === afterTextId && text.parentId === owner.id)
              : undefined;
          if (follows) node.afterTextId = follows.id;
          else delete node.afterTextId;
          if (owner) {
            owner.collapsed = false;
            // A new sibling goes after the existing ones (not into a gap above them); collisions are then resolved from there.
            // A topic after a block is only a sibling of the other topics after it; the layout puts it after the block.
            const siblings = map.nodes.filter(
              n => n.parentId === owner.id && n.id !== node.id && n.afterTextId === node.afterTextId
            );
            const minTop = siblings.length
              ? Math.max(...siblings.map(n => n.y + (this.mapLayout.cardHeightOf(n.id) ?? DEFAULT_CARD_HEIGHT))) +
                LAYOUT_GAP
              : undefined;
            // Grown from the block itself, so the block and the topics already after it stay where they are.
            this.mapLayout.arrangeBranch(
              map,
              node.afterTextId ? node.afterTextId : owner.id,
              new Set([node.id]),
              minTop,
              undefined,
              !focus
            );
          } else if (!parent) {
            const roots = map.nodes.filter(n => n.id !== node.id && !n.parentId);
            if (roots.length)
              node.y =
                Math.max(...roots.map(n => n.y + (this.mapLayout.cardHeightOf(n.id) ?? DEFAULT_CARD_HEIGHT))) +
                LAYOUT_GAP;
          }
        },
        rebuildDerivedData,
        deferred ? [] : [node.path],
        undefined,
        undefined,
        deferred ? [{ node, title, model, modelSource, initial }] : []
      );
      // The step that made the topic (pushed by the change above): Esc in its name field takes it back.
      const naming = this.cardTextEdit.inlineName;
      if (naming?.id === node.id) {
        naming.createdStep = this.history.undoEntry;
        if (left()) this.cardTextEdit.inlineName = null;
        delete naming.left;
      }
    } catch (error) {
      if (this.cardTextEdit.inlineName?.id === node.id) this.cardTextEdit.inlineName = null;
      if (deferred) this.notes.delete(node.id);
      else await this.parkUnlisted(node, mapPath, mapId);
      throw error;
    }
    if (!focus || left()) return this.map?.nodes.find(n => n.id === node.id) ?? node;
    // The camera pans to the new card and keeps the user's zoom (V3.3 B28 fix: a 0.7 floor here threw a zoomed-out map back to 70%).
    const placed = this.map?.nodes.find(n => n.id === node.id) ?? node;
    // The camera follows in memory only: a saved camera would be a second Map.md write about 300 ms after the card's
    // own (B30, one write per new card); the next pan or zoom saves it.
    this.mapCamera.focusNode(placed, false);
    // focusNode only moves the camera; the dialog handed DOM focus back to the old card, so give it to the new one.
    if (keyboardFocus && !this.cardTextEdit.inlineName && this.mapCanvas.cardEls.has(placed.id))
      this.keyboardNav.moveKeyboardFocus(placed);
    this.cardTextEdit.focusInlineName();
    return placed;
  }
  /**
   * Makes several titled cards under cards of the open map, after `change`, as one write and one undo step. The selection and the
   * view stay where they are. Called inside the write queue; returns the ids of the new cards.
   */
  async addMany(
    adds: readonly { parentId: string; title: string }[],
    change: (map: MapDocument) => void
  ): Promise<string[]> {
    if (!this.map || !isManagedMapPath(this.plugin.settings, this.path)) throw new Error(t("ui.legacy_map_view_only"));
    const repo = this.plugin.repo;
    const model = this.plugin.currentModelChoice().model;
    const initial: NewNoteInitial = { researchMode: "research" };
    const taken = new Set<string>();
    const cards: PendingCard[] = [];
    try {
      for (const { parentId, title: wanted } of adds) {
        const title = sanitizeGeneratedTitle(wanted.trim()).trim() || t("ui.new_topic");
        const { node, content } = repo.previewNote(title, model, this.map, this.path, "inherited", initial, taken);
        node.parentId = parentId;
        taken.add(node.path);
        cards.push({ node, title, model, modelSource: "inherited", initial });
        this.notes.set(node.id, await repo.noteFromContent(node.path, content, this.map));
      }
    } catch (error) {
      for (const card of cards) this.notes.delete(card.node.id);
      throw error;
    }
    const heightOf = (id: string): number => this.mapLayout.cardHeightOf(id) ?? DEFAULT_CARD_HEIGHT;
    await this.mapWrite.mapChangeSnapshots(
      map => {
        change(map);
        for (const parentId of new Set(adds.map(add => add.parentId))) {
          const owner = map.nodes.find(node => node.id === parentId);
          if (!owner) throw new Error("changed-target");
          const siblings = map.nodes.filter(node => node.parentId === parentId && !node.afterTextId);
          const fresh = cards.flatMap(card => (card.node.parentId === parentId ? [card.node] : []));
          map.nodes.push(...fresh);
          owner.collapsed = false;
          this.mapLayout.arrangeBranch(
            map,
            parentId,
            new Set(fresh.map(node => node.id)),
            siblings.length ? Math.max(...siblings.map(node => node.y + heightOf(node.id))) + LAYOUT_GAP : undefined,
            undefined,
            true
          );
        }
      },
      true,
      [],
      undefined,
      undefined,
      cards
    );
    return cards.map(card => card.node.id);
  }
}

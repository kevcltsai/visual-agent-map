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
import { type TopicKind, type HypothesisLeaning, type HypothesisStrength } from "../../note-values";
import { type LivingConfigSave, saveLivingConfig } from "./living-node-runtime";
import { isManagedMapPath, type ModelSource, type NewNoteInitial } from "../../repository";
import { Notice, type TFile, type App } from "obsidian";
import { t } from "../../i18n";
import { uniqueDefaultName } from "../../core/default-names";
import { sanitizeGeneratedTitle } from "../../core/title-safety";
import { treeTextNodes } from "./canvas-items";
import { DEFAULT_CARD_HEIGHT, LAYOUT_GAP } from "../../map-layout";
import { isTransactionError } from "./map-transaction";
import { isLinked } from "./attachment-store";
import { fitViewport } from "./viewport-inset";
import type VisualAgentMapPlugin from "../../main";

export interface TopicCreateHost {
  session(): MapSession;
  app(): App;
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
  render(): void;
  whenEditing(action: () => void): void;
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
  private get app(): App {
    return this.host.app();
  }
  private render(): void {
    this.host.render();
  }
  private whenEditing(action: () => void): void {
    this.host.whenEditing(action);
  }
  /** True from the click on an edge entry until its topic is made: a second click (or an old button) adds nothing. */
  private edgeAddPending = false;
  addTopicFromEdge(node: MapNode): void {
    if (this.edgeAddPending || this.cardTextEdit.inlineName?.created) return;
    this.whenEditing(() => {
      this.edgeAddPending = true;
      this.mapQueue.enqueue(async () => {
        try {
          await this.addNode(node);
        } finally {
          this.edgeAddPending = false;
        }
      });
    });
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
    livingConfig?: {
      prompt: string;
      current: () => boolean;
      allowSource?: (path: string) => boolean;
      onSaved: (saved: LivingConfigSave) => void;
    },
    /** A titled card's finished summary: it is part of the note when the note is made (never a second write). */
    start: {
      summary?: string;
      /** A final question's brief (the note's prompt), written in the same creation. */
      prompt?: string;
      /** True once the reply this card belongs to gave up: the write goes no further. */ refused?: () => boolean;
    } = {}
  ): Promise<MapNode | undefined> {
    if (!this.map || (livingConfig && !livingConfig.current())) return undefined;
    const creationMapPath = this.path;
    const creationMapId = this.map.id;
    const typed = kind !== "topic" && this.cardContext.relationsEnabled();
    // Saved coordinates come from the node in the map, not from the caller's copy.
    const parent = (parentNode && this.map.nodes.find(item => item.id === parentNode.id)) || parentNode;
    // No name given (the "+", the toolbar, the keys): the card appears with a default name and its title opens for typing.
    const interactive = suggestedTitle === undefined;
    // One resolution: a manual ancestor's model is inherited, otherwise the current model.
    // A card given its title has no note until the map transaction that lists it makes one; one named in its field (and a
    // Living card, which is configured first) is a note at once.
    const deferred = !livingConfig && !interactive;
    // A card still waiting for its note has no file to resolve from: the model comes from its nearest card that has one.
    const waiting = new Set(this.session.staging?.cards.map(card => card.node.path));
    let modelParent = parent;
    while (modelParent && waiting.has(modelParent.path)) {
      const above: string | null = modelParent.parentId;
      modelParent = (above && this.map.nodes.find(item => item.id === above)) || null;
    }
    // The cards of one staged reply under the same parent settle the same model: read the parent note once for the reply.
    let model: string;
    if (!modelParent) model = this.plugin.currentModelChoice().model;
    else if (this.session.staging?.on && this.session.staging.models.has(modelParent.path))
      model = this.session.staging.models.get(modelParent.path)!;
    else {
      model = (await this.plugin.repo.resolveTopicModel(modelParent.path, this.map ?? undefined)).model;
      this.session.staging?.models.set(modelParent.path, model);
    }
    if (livingConfig && !livingConfig.current()) return undefined;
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
                ...(start.summary ? { summary: start.summary } : {}),
                ...(start.prompt ? { prompt: start.prompt } : {})
              }
            }
          }
        : {})
    };
    let node: MapNode;
    let preview: string | undefined;
    if (deferred) {
      const shown = this.plugin.repo.previewNote(title, model, this.map, this.path, modelSource, initial, waiting);
      node = shown.node;
      preview = shown.content;
    } else node = await this.plugin.repo.createNote(title, model, this.map, this.path, modelSource, initial);
    // The child is inherited: its reasoning is resolved at read time (manual ancestor, else current), never written.
    node.parentId = parent?.id ?? null;
    // Provisional spot; the real one is laid out against measured card heights inside the history entry below.
    node.x = parent ? parent.x + 340 : 80;
    node.y = parent?.y ?? 80;
    const repo = this.plugin.repo;
    let provisionalFile: TFile | undefined;
    let provisionalText: string | undefined;
    let configured: LivingConfigSave | undefined;
    let configurationGraph: string | undefined;
    const previousSelection = this.selection.state.selected;
    const graph = (map: MapDocument): string =>
      JSON.stringify(map.nodes.map(item => [item.id, item.path, item.parentId]));
    try {
      if (livingConfig) {
        // Configure the new note before publishing its card. The ordinary creation
        // transaction then owns one history entry; redo restores the configured note.
        provisionalFile = repo.file(node.path);
        provisionalText = await this.app.vault.read(provisionalFile);
        if (!livingConfig.current()) throw new Error("changed-target");
        const disk = await repo.readMap(creationMapPath);
        if (disk.id !== creationMapId || (parent && !disk.nodes.some(item => item.id === parent.id)))
          throw new Error("changed-target-identity");
        configurationGraph = graph(disk);
        configured = await saveLivingConfig(
          this.app,
          repo,
          { ...disk, nodes: [...disk.nodes, node] },
          node.id,
          livingConfig.prompt,
          undefined,
          undefined,
          livingConfig.current,
          livingConfig.allowSource
        );
        provisionalText = configured.after;
        if (!livingConfig.current()) throw new Error("changed-target");
      }
      if (!this.map) throw new Error("changed-target");
      const shownMap = { ...this.map, nodes: [...this.map.nodes, node] };
      const preparedNote =
        preview !== undefined
          ? await repo.noteFromContent(node.path, preview, shownMap)
          : await repo.readNote(node.path, shownMap);
      if (livingConfig && !livingConfig.current()) throw new Error("changed-target");
      this.notes.set(node.id, preparedNote);
      // A batch card (focus false) leaves the selection to its caller.
      if (focus) this.selection.setSelected(node.id);
      // Set before the repaint that shows the card, so the card is drawn with its title field.
      if (interactive && focus && !this.cardTextEdit.inlineName)
        this.cardTextEdit.inlineName = {
          target: "card",
          id: node.id,
          draft: this.notes.get(node.id)?.title ?? defaultName,
          fresh: true,
          created: true
        };
      if (start.refused?.()) {
        this.notes.delete(node.id);
        throw new Error("batch-timeout");
      }
      await this.mapWrite.mapChangeSnapshots(
        map => {
          if (livingConfig && (map.id !== creationMapId || graph(map) !== configurationGraph))
            throw new Error("changed-target-identity");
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
        livingConfig ? false : rebuildDerivedData,
        deferred ? [] : [node.path],
        undefined,
        livingConfig?.current,
        deferred ? [{ node, title, model, modelSource, initial }] : []
      );
      if (livingConfig && configured) {
        livingConfig.onSaved(configured);
        // Derived data is recoverable and is not part of the authoritative commit.
        try {
          if (rebuildDerivedData) await this.plugin.rebuildDerivedData();
          if (livingConfig.current()) await this.mapWrite.refreshAfterSavedChange();
        } catch {
          if (livingConfig.current()) new Notice(t("ui.change_saved_refresh_failed"));
        }
        if (!livingConfig.current()) return node;
      }
      // The step that made the topic (pushed by the change above): Esc in its name field takes it back.
      if (this.cardTextEdit.inlineName?.id === node.id)
        this.cardTextEdit.inlineName.createdStep = this.history.undoEntry;
    } catch (error) {
      if (this.cardTextEdit.inlineName?.id === node.id) this.cardTextEdit.inlineName = null;
      if (deferred) this.notes.delete(node.id);
      if (
        livingConfig &&
        provisionalFile &&
        provisionalText !== undefined &&
        !isTransactionError(error, "rollback-failed")
      ) {
        try {
          const disk = await repo.readMap(creationMapPath);
          // Never remove a published note, a replacement, or a note edited since creation.
          if (
            disk.id === creationMapId &&
            !disk.nodes.some(item => item.id === node.id || item.path === node.path) &&
            this.app.vault.getAbstractFileByPath(node.path) === provisionalFile &&
            (await this.app.vault.read(provisionalFile)) === provisionalText &&
            provisionalFile.path === node.path &&
            !isLinked(this.app, node.path)
          ) {
            await this.app.fileManager.trashFile(provisionalFile);
          }
          if (
            this.path === creationMapPath &&
            this.map?.id === creationMapId &&
            !disk.nodes.some(item => item.id === node.id)
          ) {
            this.notes.delete(node.id);
            if (this.selection.state.selected === node.id) this.selection.setSelected(previousSelection);
            this.render();
          }
        } catch (cleanupError) {
          throw new AggregateError([error, cleanupError], "Living Node creation rollback failed");
        }
      }
      throw error;
    }
    if (!focus) return this.map?.nodes.find(n => n.id === node.id) ?? node;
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
  /** Camera on the parent and its new children (current zoom kept, or smaller if they do not fit), saved like a pan. */
  frameBranch(ids: string[]): void {
    if (!this.map || !this.mapCanvas.viewportEl || this.mapCamera.holdCamera(() => this.frameBranch(ids))) return;
    const shown = this.map.nodes.filter(node => ids.includes(node.id));
    if (!shown.length) return;
    const roots = this.mapLayout.rootsOf(this.map);
    const boxes = shown.map(n => this.mapLayout.topicBox(n, 180, this.map, roots));
    const bounds = {
      minX: Math.min(...boxes.map(b => b.x)),
      maxX: Math.max(...boxes.map(b => b.x + b.w)),
      minY: Math.min(...boxes.map(b => b.y)),
      maxY: Math.max(...boxes.map(b => b.y + b.h))
    };
    this.map.viewport = fitViewport(
      bounds,
      { width: this.mapCanvas.viewportEl.clientWidth, height: this.mapCanvas.viewportEl.clientHeight },
      this.mapCamera.canvasInset(),
      Math.max(0.25, Math.min(1.2, this.map.viewport.zoom))
    );
    this.mapCamera.saveViewport();
  }
}

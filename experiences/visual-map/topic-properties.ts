import { Notice, type App } from "obsidian";
import type VisualAgentMapPlugin from "../../main";
import { type MapQueue } from "./map-queue";
import { type CardTaskContext } from "./card-task-context";
import { type CardMarks } from "./card-marks";
import { type MapCanvas } from "./map-canvas";
import { type MapLayout } from "./map-layout";
import { type MapWrite } from "./map-write";
import { type TopicSelection } from "./topic-selection";
import { type TopicMarker } from "../../topic-markers";
import { TOPIC_COLORS, branchNoteIds, readTopicStyle, type TopicColor, type TopicStyle } from "../../topic-colors";
import { t } from "../../i18n";
import { type MapSession } from "./session/map-session";
import { clone, type MapDocument, type MapNode } from "../../map-model";
import { CARD_WIDTH, clampCardHeight, clampCardWidth } from "../../map-graph";
import { type Note } from "../../repository";
import { openTopicStyleChooser } from "./note-style-picker";
import { type HypothesisLeaning, type HypothesisStrength, type TopicKind } from "../../note-values";
import { actionsFor, type CardActionContext } from "./card-actions";
import { type BatchSizeChange } from "./batch-popover";

/** What the topic properties need from the map view. */
export interface TopicPropertiesHost {
  /** True when one of these cards stands on a tab (a tab changes no tree); it says so. */
  offTab(ids: readonly string[]): boolean;
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  app(): App;
  cardContext(): CardTaskContext;
  cardMarks(): CardMarks;
  mapWrite(): MapWrite;
  mapQueue(): MapQueue;
  mapCanvas(): MapCanvas;
  mapLayout(): MapLayout;
  selection(): TopicSelection;
  presentation(): boolean;
  cardActionContext(ids: readonly string[]): CardActionContext;
  drawCardSize(ids: ReadonlySet<string>, change: BatchSizeChange): Set<string>;
  /** 逐層看 draws this card, at a size of its own. */
  inLevels(id: string): boolean;
}

/** Sets (or, with undefined, clears) a card's custom width and/or height in place: only the keys present change. */
export function applyCardSize(node: MapNode, change: BatchSizeChange): void {
  if ("width" in change) {
    if (change.width === undefined || change.width === CARD_WIDTH) delete node.width;
    else node.width = clampCardWidth(change.width);
  }
  if ("height" in change) {
    const height = change.height === undefined ? undefined : clampCardHeight(change.height);
    if (height === undefined) delete node.height;
    else node.height = height;
  }
}

/** A topic's properties: its type, hypothesis verdict, markers, colour, styles, note style and the batch colour and size. */
export class TopicProperties {
  constructor(private readonly host: TopicPropertiesHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get path(): string {
    return this.host.session().path;
  }
  private get notes(): Map<string, Note> {
    return this.host.session().notes;
  }
  private get history(): MapSession["history"] {
    return this.host.session().history;
  }
  private get app(): App {
    return this.host.app();
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get cardContext(): CardTaskContext {
    return this.host.cardContext();
  }
  private get cardMarks(): CardMarks {
    return this.host.cardMarks();
  }
  private get mapWrite(): MapWrite {
    return this.host.mapWrite();
  }
  private get mapQueue(): MapQueue {
    return this.host.mapQueue();
  }
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get mapLayout(): MapLayout {
    return this.host.mapLayout();
  }
  private get selection(): TopicSelection {
    return this.host.selection();
  }
  /** Sets a hypothesis's strength: the note's frontmatter and Map.md in one undoable step (undo writes the old note text back). */
  async changeHypothesisStrength(node: MapNode, strength: HypothesisStrength): Promise<void> {
    if (!this.map || !this.host.cardContext().relationsEnabled() || !this.cardContext.isHypothesis(node.id)) return;
    const viewport = clone(this.map.viewport);
    const entry = await this.mapWrite
      .beginMapTransaction()
      .rewriteNote(node.path, (path, _attachment, scoped) => scoped.writeHypothesisStrength(path, strength))
      .editMap(this.path, map => {
        map.viewport = clone(viewport);
      })
      .commit({ deferRebuild: true, label: t("ui.hypothesis_strength") });
    this.history.push(entry);
    await this.mapWrite.refreshAfterSavedChange();
  }
  /** Sets a hypothesis's leaning: the note's frontmatter (plus a weak strength when a none must lift) and Map.md in one undoable step. */
  async changeHypothesisLeaning(node: MapNode, leaning: HypothesisLeaning): Promise<void> {
    if (!this.map || !this.host.cardContext().relationsEnabled() || !this.cardContext.isHypothesis(node.id)) return;
    const viewport = clone(this.map.viewport);
    const entry = await this.mapWrite
      .beginMapTransaction()
      .rewriteNote(node.path, (path, _attachment, scoped) => scoped.writeHypothesisLeaning(path, leaning))
      .editMap(this.path, map => {
        map.viewport = clone(viewport);
      })
      .commit({ deferRebuild: true, label: t("ui.hypothesis_leaning") });
    this.history.push(entry);
    await this.mapWrite.refreshAfterSavedChange();
  }
  /** Sets a topic's type: the note's `topic-kind` and Map.md (viewport only) in one undoable step. Id, parent and relations are not touched. */
  async changeTopicKind(node: MapNode, kind: TopicKind): Promise<void> {
    if (!this.map || !this.host.cardContext().relationsEnabled() || this.cardContext.topicKindOf(node.id) === kind)
      return;
    const viewport = clone(this.map.viewport);
    const entry = await this.mapWrite
      .beginMapTransaction()
      .rewriteNote(node.path, (path, _attachment, scoped) => scoped.writeTopicKind(path, kind))
      .editMap(this.path, map => {
        map.viewport = clone(viewport);
      })
      .commit({ deferRebuild: true, label: t("ui.topic_type") });
    this.history.push(entry);
    await this.mapWrite.refreshAfterSavedChange();
  }
  /** Markers can be edited only on an ordinary editable map: not an AIM map or the select mode. */
  markersEditable(node: MapNode): boolean {
    return this.host.cardContext().relationsEnabled() && !this.selection.state.multiSelectMode;
  }
  /** Toggles one marker: the note's `topic-markers` and Map.md (viewport only) in one undoable step. */
  async changeTopicMarker(node: MapNode, id: TopicMarker): Promise<void> {
    if (!this.map || !this.markersEditable(node)) return;
    const viewport = clone(this.map.viewport);
    const entry = await this.mapWrite
      .beginMapTransaction()
      .rewriteNote(node.path, (path, _attachment, scoped) => scoped.writeTopicMarkers(path, id))
      .editMap(this.path, map => {
        map.viewport = clone(viewport);
      })
      .commit({ deferRebuild: true, label: t("ui.topic_markers") });
    this.history.push(entry);
    await this.mapWrite.refreshAfterSavedChange();
  }
  /**
   * Sets (or, with null, clears) the topic colour of one topic, or of the topic and all its descendants (folded ones too),
   * in one undoable step. Only the notes whose colour really changes are written; Map.md changes only its viewport. A
   * child never inherits: a branch is just several writes in the same transaction.
   */
  async changeTopicColor(node: MapNode, color: TopicColor | null, branch = false): Promise<void> {
    if (!this.map || !this.markersEditable(node)) return;
    await this.recolorTopics(branch ? branchNoteIds(this.map.nodes, node.id) : [node.id], color);
  }
  /**
   * The one colour write of changeTopicColor and changeSelectionColor (their callers check the gates): only the notes whose
   * colour really changes get topic-color, in one undoable map transaction; Map.md changes only its viewport.
   */
  private async recolorTopics(ids: readonly string[], color: TopicColor | null): Promise<void> {
    if (!this.map) return;
    const targets = ids
      .map(id => this.map!.nodes.find(item => item.id === id))
      .filter((item): item is MapNode => !!item && !!this.notes.get(item.id))
      .filter(item => (TOPIC_COLORS.find(id => id === this.notes.get(item.id)?.color) ?? null) !== color);
    if (!targets.length) return;
    const viewport = clone(this.map.viewport);
    let transaction = this.mapWrite.beginMapTransaction();
    for (const target of targets)
      transaction = transaction.rewriteNote(target.path, (path, _attachment, scoped) =>
        scoped.writeTopicColor(path, color)
      );
    const entry = await transaction
      .editMap(this.path, map => {
        map.viewport = clone(viewport);
      })
      .commit({ deferRebuild: true, label: t("ui.topic_color") });
    this.history.push(entry);
    await this.mapWrite.refreshAfterSavedChange();
  }
  /**
   * Sets the whitelisted styles of one topic, or of the topic and all its descendants (folded ones too), in one undoable
   * step. Only the notes whose styles really change are written (unknown frontmatter values stay); Map.md changes only
   * its viewport. A child never inherits.
   */
  async changeTopicStyle(node: MapNode, styles: readonly TopicStyle[], branch = false): Promise<void> {
    if (!this.map || !this.markersEditable(node)) return;
    const wanted = readTopicStyle({ "topic-style": styles });
    const ids = branch ? branchNoteIds(this.map.nodes, node.id) : [node.id];
    const targets = ids
      .map(id => this.map!.nodes.find(item => item.id === id))
      .filter((item): item is MapNode => !!item && !!this.notes.get(item.id))
      .filter(item => this.cardMarks.styleOf(item.id).join() !== wanted.join());
    if (!targets.length) return;
    const viewport = clone(this.map.viewport);
    let transaction = this.mapWrite.beginMapTransaction();
    for (const target of targets)
      transaction = transaction.rewriteNote(target.path, (path, _attachment, scoped) =>
        scoped.writeTopicStyle(path, { set: wanted })
      );
    const entry = await transaction
      .editMap(this.path, map => {
        map.viewport = clone(viewport);
      })
      .commit({ deferRebuild: true, label: t("ui.topic_style") });
    this.history.push(entry);
    await this.mapWrite.refreshAfterSavedChange();
  }
  /**
   * Sets (or, with null, clears) the colour of every selected topic in one undoable step (P1.9). It rechecks the Color
   * button's gates first (presentation, loading notes, an AI-locked or merging card; not the picture-book locks, a colour
   * is neither card AI nor structure): a refused write says why and writes nothing. Only the notes whose colour really changes are written; Map.md changes only
   * its viewport. Not changeTopicColor: that one is for a single card outside selection mode (markersEditable).
   */
  async changeSelectionColor(ids: readonly string[], color: TopicColor | null): Promise<void> {
    if (!this.map) return;
    const ctx = this.host.cardActionContext(ids);
    const availability = actionsFor("toolbar", ctx).find(entry => entry.action.id === "batch-color")?.availability;
    if (!availability?.ok) {
      if (availability) new Notice(t(availability.reasonKey, ...(availability.reasonArgs ?? [])));
      return;
    }
    await this.recolorTopics(ids, color);
  }
  /**
   * Sets (or, with undefined, resets) the width and/or height of every selected card in one Map.md write and one undo step
   * (P1.9): only the keys in `change`, as resizeCard; an old AIM card is left out. It rechecks the Size button's gates first
   * (presentation, loading notes, an AI-locked or merging card, an AIM map): a refused write says why and writes nothing.
   */
  async changeSelectionSize(ids: readonly string[], change: BatchSizeChange): Promise<void> {
    if (!this.map) return;
    const ctx = this.host.cardActionContext(ids);
    const availability = actionsFor("toolbar", ctx).find(entry => entry.action.id === "batch-size")?.availability;
    if (!availability?.ok) {
      if (availability) new Notice(t(availability.reasonKey, ...(availability.reasonArgs ?? [])));
      return;
    }
    const changed = (node: MapNode): boolean => {
      const next = { ...node };
      applyCardSize(next, change);
      return next.width !== node.width || next.height !== node.height;
    };
    const roots = this.mapLayout.rootsOf(this.map);
    const targets = new Set(
      this.map.nodes
        .filter(node => ids.includes(node.id) && !node.aimKind && !roots.has(node.id) && changed(node))
        .map(node => node.id)
    );
    if (!targets.size) return;
    const grew = this.host.drawCardSize(targets, change);
    await this.mapWrite.mapChange(map => {
      for (const node of map.nodes) if (targets.has(node.id)) applyCardSize(node, change);
      if (grew.size) this.mapLayout.tidyAfterResize(map, grew);
    }, false);
    // 逐層看 lays its cards out itself: nothing on the screen would show that anything happened.
    if ([...targets].some(id => this.host.inLevels(id))) new Notice(t("ui.level_size_in_all"));
  }
  /**
   * The topic's note style picker (right-click "Note style…", or the Notice above). Apply writes `note-style` only; "Follow
   * the topic type" removes it with the old `detail-template` and `tone`. One undoable step for the topic file; choosing alone,
   * Cancel and Esc write nothing.
   */
  async chooseTopicStyle(node: MapNode): Promise<void> {
    if (!this.map || this.host.presentation() || this.host.offTab([node.id])) return;
    const path = node.path;
    const note = await this.plugin.repo.readNote(path, this.map);
    const refocus = (): void => this.mapCanvas.cardEls.get(node.id)?.focus?.();
    await openTopicStyleChooser(this.app, this.plugin, {
      note,
      kind: note.topicKind ?? "topic",
      anchor: this.mapCanvas.cardEls.get(node.id),
      dismissed: refocus,
      write: ref =>
        this.mapQueue.enqueue(async () => {
          if (!this.map) return;
          const viewport = clone(this.map.viewport);
          const entry = await this.mapWrite
            .beginMapTransaction()
            .rewriteNote(path, (target, _attachment, scoped) => scoped.writeNoteStyle(target, ref))
            .editMap(this.path, map => {
              map.viewport = clone(viewport);
            })
            .commit({ deferRebuild: true, label: t("ui.note_style") });
          this.history.push(entry);
          await this.mapWrite.refreshAfterSavedChange();
          refocus();
        })
    });
  }
}

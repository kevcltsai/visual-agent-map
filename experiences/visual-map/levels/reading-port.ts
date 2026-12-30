// What the reading screen of 逐層看 needs from Obsidian and from the map around it: its texts, their links, and who has the keyboard.
import { getLinkpath, ItemView, Keymap, MarkdownRenderer, Notice } from "obsidian";
import type VisualAgentMapPlugin from "../../../main";
import type { CardCoverLayer } from "../card-cover-layer";
import type { CardMarks } from "../card-marks";
import { previewCoverOf } from "../hover-card";
import { justDoneOf } from "../just-done";
import type { MapCanvas } from "../map-canvas";
import type { SelectionState } from "../selection-state";
import type { TopicSelection } from "../topic-selection";
import type { TreeProofControl } from "../tree-proof-control";
import { pictureReading } from "../picture-reading";
import type { NoteLoading } from "../note-loading";
import { LevelCards } from "./level-cards";
import type { MapCamera } from "../map-camera";
import type { LevelViewHost } from "./level-host";

export type ReadingPort = Pick<
  LevelViewHost,
  | "cards"
  | "titleBefore"
  | "pictureOf"
  | "watchPictures"
  | "light"
  | "say"
  | "cardMarks"
  | "markdown"
  | "linkTarget"
  | "openLink"
  | "picks"
  | "pick"
  | "endPicks"
  | "selectNone"
  | "reveal"
  | "showAll"
  | "readPicking"
  | "keysAreLoose"
  | "reportFailure"
  | "pictures"
>;

export function readingPort(
  view: ItemView & {
    readonly cardMarks: CardMarks;
    readonly cardCoverLayer: CardCoverLayer;
    readonly mapCamera: Pick<MapCamera, "showAll" | "reveal">;
    readonly noteLoading: Pick<NoteLoading, "preReadTitle">;
    readonly treeProof: Pick<TreeProofControl, "pictureTones" | "pictureTabs">;
  },
  mapCanvas: Pick<MapCanvas, "mapWindowIsActive" | "cardEls">,
  selection: Pick<
    TopicSelection,
    "state" | "isPureHighlight" | "cmdClick" | "toggleByClick" | "exitMultiSelect" | "setSelected"
  >,
  selectionState: Pick<SelectionState, "applySelectionChange" | "canSelectTopics">,
  plugin: VisualAgentMapPlugin
): ReadingPort {
  const { app } = view;
  return {
    cards: (...of) => new LevelCards(...of),
    titleBefore: node => view.noteLoading.preReadTitle(node),
    pictures: () => pictureReading(app, view.treeProof.pictureTones, view.treeProof.pictureTabs),
    showAll: () => view.mapCamera.showAll(),
    pictureOf: node => {
      const cover = view.cardCoverLayer.coverPictureOf(node);
      if (!cover) return null;
      const { src, path, frame } = cover;
      const found = previewCoverOf(app, node.path);
      const from = found?.file.path === path ? { credit: found.credit, source: found.source } : {};
      return { src, key: path, frame, ...from };
    },
    watchPictures: changed => view.registerEvent(app.metadataCache.on("changed", file => changed(file.path))),
    light: ({ map, notes }, faces) => {
      if (map) justDoneOf(plugin).paint(map.id, map.nodes, notes, faces);
    },
    say: text => void new Notice(text),
    cardMarks: () => view.cardMarks,
    markdown: (text, into, path) => MarkdownRenderer.render(app, text, into, path, view),
    linkTarget: (href, from) => app.metadataCache.getFirstLinkpathDest(getLinkpath(href), from)?.path,
    openLink: (href, from, event) => void app.workspace.openLinkText(href, from, Keymap.isModEvent(event)),
    picks: () => {
      const { multiSelectMode: on, multiSelected, selected } = selection.state;
      // What the AI only points at is not ticked.
      return { on, ids: selection.isPureHighlight() ? new Set<string>() : multiSelected, selected };
    },
    pick: (id, reading) => {
      const { multiSelectMode, multiSelected } = selection.state;
      // The card read last is still the map's selected one, but nobody picked it: picking starts with the card that is pressed.
      if (!multiSelectMode && !multiSelected.size) selectionState.applySelectionChange(selection.setSelected(null));
      const canMultiSelect = selectionState.canSelectTopics();
      const change = multiSelectMode ? selection.toggleByClick(id) : selection.cmdClick(id, { canMultiSelect });
      if (reading) selection.setSelected(reading);
      selectionState.applySelectionChange(change);
    },
    endPicks: () => void selection.exitMultiSelect("emptyMap"),
    reveal: card => view.mapCamera.reveal(card),
    selectNone: () => selectionState.applySelectionChange(selection.setSelected(null), { keepChatImage: true }),
    readPicking: id => void selection.setSelected(id),
    // The map's own card knows every reason and its raw text: its button does it.
    reportFailure: id => {
      const button = mapCanvas.cardEls.get(id)?.querySelector<HTMLElement>(":scope > .vam-card-error-report");
      return button ? () => button.click() : undefined;
    },
    keysAreLoose: () => {
      const active = view.contentEl.ownerDocument?.activeElement;
      const loose = active === view.contentEl || active === active?.ownerDocument.body;
      return loose && app.workspace.getActiveViewOfType(ItemView) === view && mapCanvas.mapWindowIsActive();
    }
  };
}

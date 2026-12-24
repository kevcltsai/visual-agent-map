// What the reading screen of 逐層看 needs from Obsidian and from the map around it: its texts, their links, and who has the keyboard.
import { getLinkpath, ItemView, Keymap, MarkdownRenderer } from "obsidian";
import type { CardMarks } from "../card-marks";
import type { MapCanvas } from "../map-canvas";
import type { SelectionState } from "../selection-state";
import type { TopicSelection } from "../topic-selection";
import type { LevelViewHost } from "./level-view";

export type ReadingPort = Pick<
  LevelViewHost,
  "cardMarks" | "markdown" | "linkTarget" | "openLink" | "picks" | "pick" | "endPicks" | "readPicking" | "keysAreLoose"
>;

export function readingPort(
  view: ItemView & { readonly cardMarks: CardMarks },
  mapCanvas: Pick<MapCanvas, "mapWindowIsActive">,
  selection: Pick<
    TopicSelection,
    "state" | "isPureHighlight" | "cmdClick" | "toggleByClick" | "exitMultiSelect" | "setSelected"
  >,
  selectionState: Pick<SelectionState, "applySelectionChange" | "canSelectTopics">
): ReadingPort {
  const { app } = view;
  return {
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
    readPicking: id => void selection.setSelected(id),
    keysAreLoose: () => {
      const active = view.contentEl.ownerDocument?.activeElement;
      const loose = active === view.contentEl || active === active?.ownerDocument.body;
      return loose && app.workspace.getActiveViewOfType(ItemView) === view && mapCanvas.mapWindowIsActive();
    }
  };
}

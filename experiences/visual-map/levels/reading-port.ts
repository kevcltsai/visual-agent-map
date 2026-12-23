// What the reading screen of 逐層看 needs from Obsidian and from the map around it: its texts, their links, and who has the keyboard.
import { getLinkpath, ItemView, Keymap, MarkdownRenderer } from "obsidian";
import type { MapCanvas } from "../map-canvas";
import type { SelectionState } from "../selection-state";
import type { TopicSelection } from "../topic-selection";
import type { LevelViewHost } from "./level-view";

export type ReadingPort = Pick<LevelViewHost, "markdown" | "linkTarget" | "openLink" | "pick" | "keysAreLoose">;

export function readingPort(
  view: ItemView,
  mapCanvas: Pick<MapCanvas, "mapWindowIsActive">,
  selection: Pick<TopicSelection, "cmdClick">,
  selectionState: Pick<SelectionState, "applySelectionChange" | "canSelectTopics">
): ReadingPort {
  const { app } = view;
  return {
    markdown: (text, into, path) => MarkdownRenderer.render(app, text, into, path, view),
    linkTarget: (href, from) => app.metadataCache.getFirstLinkpathDest(getLinkpath(href), from)?.path,
    openLink: (href, from, event) => void app.workspace.openLinkText(href, from, Keymap.isModEvent(event)),
    pick: id => {
      const canMultiSelect = selectionState.canSelectTopics();
      selectionState.applySelectionChange(selection.cmdClick(id, { canMultiSelect }));
    },
    keysAreLoose: () => {
      const active = view.contentEl.ownerDocument?.activeElement;
      const loose = active === view.contentEl || active === active?.ownerDocument.body;
      return loose && app.workspace.getActiveViewOfType(ItemView) === view && mapCanvas.mapWindowIsActive();
    }
  };
}

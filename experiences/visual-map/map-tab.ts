import { View, type WorkspaceLeaf } from "obsidian";
import type VisualAgentMapPlugin from "../../main";
import { VIEW_TYPE, VisualAgentMapView } from "./view";

/** See VisualAgentMapPlugin.openMapInNewTab. */
export async function openMapTab(plugin: VisualAgentMapPlugin, path: string): Promise<VisualAgentMapView | null> {
  const workspace = plugin.app.workspace;
  const activeLeaf = (): WorkspaceLeaf | undefined => workspace.getActiveViewOfType(View)?.leaf;
  let leaf = plugin.findMapLeaf(path);
  const fresh = !leaf;
  let inFront = false;
  if (!leaf) {
    leaf = workspace.getLeaf("tab");
    // In front already (Obsidian's "focus new tab"): it is not brought there again when its map has loaded, seconds later behind a
    // long write. Whoever went back to another tab meanwhile stays there.
    inFront = activeLeaf() === leaf;
    // Obsidian opens the view (onOpen) before it hands it the state, so the tab is told which map it is for up front.
    plugin.pendingTabMaps.set(leaf, path);
    try {
      await leaf.setViewState({ type: VIEW_TYPE, state: { file: path }, active: !inFront });
    } finally {
      plugin.pendingTabMaps.delete(leaf);
    }
  }
  const view = leaf.view instanceof VisualAgentMapView ? leaf.view : null;
  // setViewState swallows a failed setState (the queue has already shown its Notice): a new tab that did not end up on the map is closed, not left blank.
  if (!view || (fresh && view.targetPath() !== path)) {
    if (fresh) leaf.detach();
    return null;
  }
  if (inFront && activeLeaf() !== leaf) return view;
  await plugin.showLeaf(leaf);
  // The map drew while the tab was still being set up; the opening screen's input takes the keyboard now that it is shown.
  view.focusChatHero();
  return view;
}

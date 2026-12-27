import type { CanvasChrome } from "../canvas-chrome";
import type { LayoutControls } from "../layout-controls";
import type { LevelView } from "../levels/level-view";
import type { MapSession } from "../session/map-session";
import type { FeatureGuideHost } from "./guide";

type Port = "plugin" | "contentEl" | "map" | "legend" | "levels" | "titleOf" | "readTop" | "showTop" | "hideHint";

/** What the yellow dots ask of a map view for its places on the screen. */
export function guidePort(
  view: {
    readonly contentEl: HTMLElement;
    readonly layoutControls: LayoutControls;
    readonly levels: LevelView;
    readonly canvasChrome: CanvasChrome;
    revealPath(path: string): Promise<boolean>;
  },
  now: () => {
    plugin: ReturnType<FeatureGuideHost["plugin"]>;
    session: Pick<MapSession, "map" | "notes">;
    cardEls: ReadonlyMap<string, HTMLElement>;
  }
): Pick<FeatureGuideHost, Port> {
  const map: FeatureGuideHost["map"] = () => now().session.map;
  return {
    plugin: () => now().plugin,
    contentEl: () => view.contentEl,
    map,
    titleOf: id => now().session.notes.get(id)?.title ?? "",
    legend: () => view.layoutControls.legend,
    levels: () => view.levels,
    readTop: () => {
      const shown = new Set(view.levels.ids());
      const top = map()?.nodes.find(node => !node.parentId && shown.has(node.id));
      return !!top && view.levels.open(top.id);
    },
    showTop: async () => {
      const top = map()?.nodes.find(node => !node.parentId);
      if (!top || !(await view.revealPath(top.path))) return null;
      return now().cardEls.get(top.id) ?? null;
    },
    hideHint: () => {
      view.canvasChrome.hintEl?.remove();
      view.canvasChrome.hintEl = null;
    }
  };
}

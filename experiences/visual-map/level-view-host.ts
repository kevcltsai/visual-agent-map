import { MarkdownRenderer } from "obsidian";
import type { LevelViewHost } from "./levels/level-view";
import type { VisualAgentMapView } from "./view";

/** The map view, seen by 閱讀模式. Kept out of view.ts so that file stays within its line pin. */
export function levelViewHost(view: VisualAgentMapView): LevelViewHost {
  return {
    cardKey: (event, el, node) => view.cardKeys.onCardKeydown(event, el, node, view.notes.get(node.id)),
    session: () => view.session,
    plugin: () => view.plugin,
    mapCanvas: () => view.mapCanvas,
    edgeLayer: () => view.edgeLayer,
    mapLayout: () => view.mapLayout,
    canvasNodes: () => view.keyboardNav.canvasNodes(),
    suspended: () =>
      !!view.presentationSession.presentation ||
      !!view.branchFocusView.branchFocus ||
      view.selection.state.multiSelectMode ||
      !!(view.textNodes.linkingTextId || view.imageAnchors.placing || view.imageAnchors.picking) ||
      view.planPreview.showsCards(),
    plain: () => view.treeProof.plain,
    transform: () => view.mapCamera.transform(),
    render: () => view.render(),
    select: node => {
      view.selectionState.selectMapNode(node);
      if (view.plugin.detailsShown() && !view.noteLoading.notesLoading()) view.openDetails(node, "follow");
    },
    reading: on => view.layoutControls.legend.setReading(on),
    markdown: (text, into, path) => MarkdownRenderer.render(view.app, text, into, path, view),
    relatedJumps: () => view.relatedJumps,
    cardToolbar: () => view.cardToolbar,
    cardMarks: () => view.cardMarks,
    cardMenu: () => view.cardMenu,
    cardTextEdit: () => view.cardTextEdit,
    researchAgain: id => view.researchStatus.researchAgain(id),
    askAi: id => view.askLevelAi(id),
    rememberPlace: () =>
      view.levelHistory.remember(
        view.leaf as typeof view.leaf & {
          history?: { pushState(state: unknown): void };
          getHistoryState?: () => unknown;
        }
      ),
    fitMap: () => view.mapCamera.fit(),
    selected: () => view.selection.state.selected,
    focus: node => view.mapCamera.focusNode(node, false),
    path: () => view.path ?? ""
  };
}

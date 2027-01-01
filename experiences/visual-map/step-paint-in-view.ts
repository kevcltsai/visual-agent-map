import type VisualAgentMapPlugin from "../../main";
import { type CanvasHold } from "./canvas-hold";
import { type NoteLoading } from "./note-loading";
import { type SelectionState } from "./selection-state";
import { type PresentationSession } from "./presentation-session";
import { type MapSearchControl } from "./map-search-control";
import { type CardTextEdit } from "./card-text-edit";
import { type TextNodeLayer } from "./text-node-layer";
import { type Summaries } from "./summaries";
import { type ImageAnchors } from "./image-anchors";
import { type CanvasImageLayer } from "./canvas-image-layer";
import { type CardStyle } from "./card-style";
import { type TreeProofMenu } from "./tree-proof-menu";
import { type TopicChatRequest } from "./topic-chat-request";
import { type MapLevels } from "./levels/map-levels";
import { type BranchFocus } from "./branch-focus";
import { type TopicLinks } from "./topic-links";
import { type HoverCard } from "./hover-card";
import { type CardFit } from "./card-fit";
import { type TopicRemoval } from "./topic-removal";
import { type KnowledgeRefLayer } from "./knowledge-ref-layer";
import { type PlanPreview } from "./chat-plan-overlay";
import { type EdgeLayer } from "./edge-layer";
import { type MapCamera } from "./map-camera";
import { type FeatureGuide } from "./guide/guide";
import { type MapChatPanel } from "./map-chat";
import { type MapCanvas } from "./map-canvas";
import { mapSignature } from "./layout-preview";
import { StepPaint, type StepPaintHost } from "./step-paint";

/** What a step draws or compares anyway of a map (step-paint.ts); a change of anything else asks for a full redraw. */
const FOLLOWED_PARTS: ReadonlySet<string> = new Set([
  "nodes",
  "canvasItems",
  "viewport",
  "topicRelations",
  "removedBranches",
  "bookPipeline",
  "bookPipelines"
]);
/** The parts of the view a step has to look at or to draw again. */
export interface StepPaintParts {
  canvasHold: CanvasHold;
  noteLoading: NoteLoading;
  picks: SelectionState;
  presentation: PresentationSession;
  mapFind: MapSearchControl;
  cardTextEdit: CardTextEdit;
  textNodes: TextNodeLayer;
  summaries: Summaries;
  imageAnchors: ImageAnchors;
  images: CanvasImageLayer;
  cardStyle: CardStyle;
  treeProofMenu: TreeProofMenu;
  topicChatRequest: TopicChatRequest;
  levels: MapLevels;
  branchFocus: BranchFocus;
  topicLinks: TopicLinks;
  hoverPreview: HoverCard;
  cardFit: CardFit;
  topicRemoval: TopicRemoval;
  knowledgeRefs: KnowledgeRefLayer;
  planPreview: PlanPreview;
  edges: EdgeLayer;
  camera: MapCamera;
  guide: FeatureGuide;
  chat: MapChatPanel | null;
}
export interface StepPaintInViewHost extends Pick<
  StepPaintHost,
  "session" | "closed" | "mapCanvas" | "cardPaintPass" | "cardCoverLayer" | "canvasNodes" | "renderNode" | "header"
> {
  plugin(): VisualAgentMapPlugin;
  /** A redraw of the whole map is owed already. */
  waits(): boolean;
  title(): string;
  parts(): StepPaintParts;
  /** The whole map is drawn when its tab is shown again. */
  drawLater(): void;
  /** What lists the cards elsewhere follows. */
  outline(): void;
  /** What follows the cards once they stand on the map. */
  afterPaint(): void;
}

/** The keyboard goes to the card a change asked for. */
export function focusAsked(canvas: MapCanvas, hold: CanvasHold): void {
  const { focusNodeId, stageEl } = canvas;
  if (focusNodeId) {
    canvas.restoringFocus = true;
    try {
      stageEl
        ?.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(focusNodeId)}"]`)
        ?.focus({ preventScroll: true });
    } finally {
      canvas.restoringFocus = false;
    }
    canvas.focusNodeId = null;
  }
  hold.keepCanvasOnFieldRestore = false;
}

/** Steps of a run as this view shows them (step-paint.ts): when they can be followed, and what follows the cards. */
export function stepPaintIn(host: StepPaintInViewHost): StepPaint {
  /** What hangs on the cards: the bar of a removed branch, the references, a plan's cards and the lines. */
  const drawAround = (): void => {
    const { topicRemoval, knowledgeRefs, planPreview, edges } = host.parts();
    topicRemoval.paintRemovedBranch();
    knowledgeRefs.paintKnowledgeRefs();
    planPreview.paintGhosts();
    edges.drawEdges();
  };
  return new StepPaint({
    session: host.session,
    closed: host.closed,
    mapCanvas: host.mapCanvas,
    cardPaintPass: host.cardPaintPass,
    cardCoverLayer: host.cardCoverLayer,
    canvasNodes: host.canvasNodes,
    renderNode: host.renderNode,
    header: host.header,
    calm: () => {
      const is = host.parts(),
        { map } = host.session();
      return (
        !host.waits() &&
        !host.mapCanvas().hiddenTab() &&
        !is.canvasHold.dragging &&
        !is.noteLoading.noteLoad &&
        !is.presentation.presentation &&
        !is.mapFind.mapSearch &&
        is.cardTextEdit.inlineName?.target !== "map" &&
        !host.mapCanvas().focusResizeNodeId &&
        !is.cardTextEdit.inlineSummary &&
        !is.textNodes.editingTextId &&
        !is.textNodes.linkingTextId &&
        !is.summaries.drawing &&
        !is.imageAnchors.placing &&
        !is.imageAnchors.picking &&
        !is.images.noteEdit &&
        !is.cardStyle.styleOpen &&
        !is.treeProofMenu.treePicker &&
        !is.topicChatRequest.topicChatOpen &&
        // The branches a search opened stay open only for the map they were opened on.
        (!is.mapFind.searchOpen || (!!map && is.mapFind.searchOpen.signature === mapSignature(map)))
      );
    },
    frame: () => {
      const is = host.parts();
      return JSON.stringify([
        Object.entries(host.session().map ?? {})
          .filter(([key]) => !FOLLOWED_PARTS.has(key))
          .sort(([a], [b]) => (a < b ? -1 : 1)),
        host.title(),
        is.levels.showing,
        is.picks.selection.state.multiSelectMode,
        is.branchFocus.focusMode,
        is.mapFind.searchOpen?.signature,
        host.plugin().settings.canvasHintSeen
      ]);
    },
    items: () => {
      host.mapCanvas().textEls.clear();
      host.mapCanvas().summaryEls.clear();
      host.parts().images.renderCanvasItems();
    },
    checks: () => host.parts().picks.cardChecks,
    moved: () => drawAround(),
    members: nodes => {
      host.parts().topicLinks.closeTopicLinkMenu();
      host.parts().levels.settle();
      host.parts().picks.selection.prune(new Set([...nodes.map(node => node.id), ...host.parts().levels.ids()]));
      host.parts().picks.selection.resetTabStop(nodes.map(node => ({ id: node.id, parentId: node.parentId ?? null })));
    },
    membersDrawn: () => host.parts().levels.paint(),
    focusAsked: () => focusAsked(host.mapCanvas(), host.parts().canvasHold),
    naming: () => {
      const { inlineName, inlineNameInput: input } = host.parts().cardTextEdit;
      if (inlineName?.target !== "card") return null;
      const card = host.mapCanvas().cardEls.get(inlineName.id);
      const live = !!input && !!card?.contains(input);
      // The user went to another card before this one was drawn: they are not taken back to it.
      if (!live && inlineName.left?.()) {
        host.parts().cardTextEdit.inlineName = null;
        return null;
      }
      return { id: inlineName.id, live };
    },
    focusName: () => host.parts().cardTextEdit.focusInlineName(),
    placed: () => {
      host.parts().hoverPreview.close();
      host.parts().levels.hideCards();
      host.parts().cardFit.holdPainted(false);
    },

    behind: () => {
      host.drawLater();
      // As a whole redraw: not from half-read notes, and no keyboard kept for when the tab is shown.
      if (!host.parts().noteLoading.noteLoad) host.outline();
      host.mapCanvas().focusNodeId = null;
      host.afterPaint();
    },
    finish: () => {
      const { camera, guide, chat } = host.parts();
      host.outline();
      drawAround();
      camera.painted();
      guide.refresh();
      host.parts().picks.refreshBar();
      // The names of the cards the next message is about.
      chat?.refreshSelection();
      host.afterPaint();
    }
  });
}

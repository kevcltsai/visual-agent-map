// The one place that decides when 「摘要全開」 stands in for 逐層看 although the user chose 逐層看.

/**
 * Tools the user starts by hand and that work on the map's own cards. 逐層看 steps aside while one is on and comes back by itself.
 * Nothing the AI or a background run does may be added here: what it makes is shown inside 逐層看 (planned-cards.ts), and the user
 * stays where they read (Kevin, 2026-12-24). tests/steps-reading-stays.cjs holds this list.
 */
export interface MapTools {
  presenting: boolean;
  /** Only one branch is shown. */
  oneBranch: boolean;
  /** The name of a frame or the text of a bracket is being typed. */
  frameText: boolean;
  /** The next card pressed is joined to a text block. */
  linkingText: boolean;
  /** A point on a picture is being chosen. */
  pictureAnchor: boolean;
}

/** The parts of the map that own those tools. */
export interface MapToolOwners {
  presentationSession: { presentation: unknown };
  branchFocusView: { branchFocus: unknown };
  summaries: { drawing: boolean };
  textNodes: { linkingTextId: string | null };
  imageAnchors: { placing: unknown; picking: unknown };
}
export const mapTools = (map: MapToolOwners): MapTools => ({
  presenting: !!map.presentationSession.presentation,
  oneBranch: !!map.branchFocusView.branchFocus,
  frameText: map.summaries.drawing,
  linkingText: !!map.textNodes.linkingTextId,
  pictureAnchor: !!(map.imageAnchors.placing || map.imageAnchors.picking)
});

export const usesMapCards = (map: MapToolOwners): boolean => Object.values(mapTools(map)).some(Boolean);

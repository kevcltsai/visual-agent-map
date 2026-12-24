// The height ledger (experiences/visual-map/height-ledger.ts) of a view under test, set through its own look instead of its fields.
/** The map is seen for the first time again, as by a new view of it. The view's own card fitting (and what a test put in its host) stays. */
exports.newLook = view => {
  const old = view.cardFit;
  const next = Object.create(Object.getPrototypeOf(old));
  Object.assign(next, old, { heights: new old.constructor(old.host).heights });
  view.cardFitState = next;
};
/** The open map was looked at with these card heights, and nothing before that. */
exports.sawHeights = (view, heights) => {
  exports.newLook(view);
  const cards = new Map(Object.entries(heights).map(([id, height]) => [id, { height }]));
  view.cardFit.heights.look({ cards, zoomed: false, long: () => new Set(), pictured: () => new Map() });
};

interface PreviewMetrics {
  min: number;
  max: number;
  height: number;
  image: string;
  title: string;
  body: string;
  labelSize: string;
  table: string;
  line: string;
  padding: string;
}

export function clampPreviewScale(value: unknown): number {
  const scale = typeof value === "number" ? value : Number(value);
  return Number.isFinite(scale) ? Math.max(80, Math.min(240, Math.round(scale))) : 120;
}

export function legacyPreviewScale(value: unknown): number {
  return value === "small" ? 90 : value === "large" ? 160 : 120;
}

export function previewMetrics(scaleValue: number): PreviewMetrics {
  const scale = clampPreviewScale(scaleValue) / 120;
  return {
    min: Math.round(240 * scale),
    max: Math.round(320 * scale),
    height: Math.round(420 * scale),
    image: `${Math.round(150 * scale)}px`,
    title: `${Math.round(15 * scale)}px`,
    body: `${Math.round(13 * scale)}px`,
    labelSize: `${Math.round(11 * scale)}px`,
    table: `${Math.round(11 * scale)}px`,
    line: String(Math.max(1.3, Math.min(1.75, 1.45 + (scale - 1) * 0.18))),
    padding: `${Math.round(14 * scale)}px ${Math.round(16 * scale)}px`
  };
}

/** The custom properties `.vam-hover-card` in styles.css takes its sizes from. */
export function previewProperties(size: PreviewMetrics): Record<string, string> {
  return {
    "--vam-hover-image-max": size.image,
    "--vam-hover-title-size": size.title,
    "--vam-hover-body-size": size.body,
    "--vam-hover-label-size": size.labelSize,
    "--vam-hover-table-size": size.table,
    "--vam-hover-line-height": size.line,
    "--vam-hover-padding": size.padding
  };
}
/** How long the pointer (or the focus) rests on a card before its preview shows, and how long the preview stays after it left (ms). */
export const PREVIEW_AFTER = 700;
export const PREVIEW_STAYS = 220;

interface PreviewBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Where the hover preview goes, in the canvas's own coordinates (`host` is its size, `card` the hovered card's rectangle
 * relative to it). Tries the right of the card, then the left, below and above, and takes the first spot that lies fully
 * inside the canvas (with `margin` to spare) and does not overlap the card. Null when no side has room: no preview.
 * The right side keeps the preview's top aligned with the card's top (clamped into the canvas), as it always did.
 * `keepClear` are further rectangles the preview must not cover (the card's own tool row); below and above clear their
 * union with the card, and the right and left spots start beyond the ones that share their rows. `avoid` are rectangles it should not cover when some other side is free (the selected card's
 * tools and resize handles); if every side covers one, the first side that clears the card and `keepClear` wins.
 */
export function placeHoverPreview(
  host: { width: number; height: number },
  card: PreviewBox,
  preview: { width: number; height: number },
  margin = 12,
  options: { keepClear?: PreviewBox[]; avoid?: PreviewBox[] } = {}
): { left: number; top: number } | null {
  const keepClear = [card, ...(options.keepClear ?? [])];
  const avoid = options.avoid ?? [];
  const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, Math.max(low, high)));
  const topAligned = clamp(card.top, margin, host.height - preview.height - margin);
  const leftAligned = clamp(card.left, margin, host.width - preview.width - margin);
  const bottom = Math.max(...keepClear.map(box => box.bottom));
  const top = Math.min(...keepClear.map(box => box.top));
  // A tool row wider than the card sticks out past its side: the beside spots start beyond whatever shares their rows.
  const sharesRows = keepClear.filter(box => topAligned < box.bottom && box.top < topAligned + preview.height);
  const rightEdge = Math.max(card.right, ...sharesRows.map(box => box.right));
  const leftEdge = Math.min(card.left, ...sharesRows.map(box => box.left));
  const candidates = [
    { left: rightEdge + margin, top: topAligned },
    { left: leftEdge - margin - preview.width, top: topAligned },
    { left: leftAligned, top: bottom + margin },
    { left: leftAligned, top: top - margin - preview.height }
  ];
  const overlaps = (spot: { left: number; top: number }, box: PreviewBox) =>
    spot.left < box.right &&
    box.left < spot.left + preview.width &&
    spot.top < box.bottom &&
    box.top < spot.top + preview.height;
  const clear = candidates.filter(spot => {
    const inside =
      spot.left >= margin &&
      spot.top >= margin &&
      spot.left + preview.width <= host.width - margin &&
      spot.top + preview.height <= host.height - margin;
    return inside && !keepClear.some(box => overlaps(spot, box));
  });
  return clear.find(spot => !avoid.some(box => overlaps(spot, box))) ?? clear[0] ?? null;
}

/** Lowest preview the shrink path accepts below or above the card: the title and a few lines. */
const MIN_SHRUNK_PREVIEW_HEIGHT = 120;

/** Narrowest preview width the shrink path accepts: the same floor the view gives a preview (180px). */
export const MIN_SHRUNK_PREVIEW_WIDTH = 180;

/**
 * Used when `placeHoverPreview` finds no full-size side (a narrow pane with a large preview size): the preview is made
 * narrower, beside the card on whichever side has more room, and never covers the card or `keepClear`. With no room
 * beside it, the preview is made lower instead (it scrolls), below or above, whichever has more room. Null when that
 * does not fit either, so the caller shows no preview.
 */
export function shrinkHoverPreview(
  host: { width: number; height: number },
  card: PreviewBox,
  preview: { width: number; height: number },
  margin = 12,
  options: { keepClear?: PreviewBox[]; avoid?: PreviewBox[] } = {}
): { left: number; top: number; width: number; height: number } | null {
  const keepClear = [card, ...(options.keepClear ?? [])];
  const avoid = options.avoid ?? [];
  const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, Math.max(low, high)));
  const top = clamp(card.top, margin, host.height - preview.height - margin);
  // As in placeHoverPreview: beside spots start beyond whatever shares their rows (a wider tool row).
  const sharesRows = keepClear.filter(box => top < box.bottom && box.top < top + preview.height);
  const rightEdge = Math.max(card.right, ...sharesRows.map(box => box.right));
  const leftEdge = Math.min(card.left, ...sharesRows.map(box => box.left));
  const sides = [
    { left: rightEdge + margin, room: host.width - margin - (rightEdge + margin) },
    { left: margin, room: leftEdge - margin - margin }
  ];
  const overlaps = (spot: { left: number; width: number }, box: PreviewBox) =>
    spot.left < box.right && box.left < spot.left + spot.width && top < box.bottom && box.top < top + preview.height;
  const fits = sides
    .map(side => ({ left: side.left, top, width: Math.min(preview.width, side.room) }))
    .filter(spot => spot.width >= MIN_SHRUNK_PREVIEW_WIDTH)
    .map(spot => ({ spot, blocked: avoid.some(box => overlaps(spot, box)) }))
    .sort((a, b) => Number(a.blocked) - Number(b.blocked) || b.spot.width - a.spot.width);
  if (fits[0]) return { ...fits[0].spot, height: preview.height };
  const left = clamp(card.left, margin, host.width - preview.width - margin);
  const width = Math.min(preview.width, host.width - 2 * margin);
  const below = Math.max(...keepClear.map(box => box.bottom)) + margin;
  const above = Math.min(...keepClear.map(box => box.top)) - margin;
  const belowRoom = host.height - margin - below;
  const aboveRoom = above - margin;
  const height = Math.min(preview.height, Math.max(belowRoom, aboveRoom));
  if (width < MIN_SHRUNK_PREVIEW_WIDTH || height < MIN_SHRUNK_PREVIEW_HEIGHT) return null;
  return { left, top: belowRoom >= aboveRoom ? below : above - height, width, height };
}

/** Where the preview of `card` goes in the canvas and how large it is there; null when nothing beside the card has room. `selected`: the other cards that are selected. */
export function fitHoverPreview(
  canvas: HTMLElement,
  card: HTMLElement,
  selected: readonly HTMLElement[],
  size: PreviewMetrics
): { left: number; top: number; width: number; height: number } | null {
  const host = canvas.getBoundingClientRect();
  const availableWidth = Math.max(180, host.width - 24);
  const width = Math.min(size.max, Math.max(Math.min(size.min, availableWidth), availableWidth));
  const height = Math.min(size.height, Math.max(180, host.height - 24));
  const local = (el: HTMLElement): PreviewBox => {
    const box = el.getBoundingClientRect();
    return {
      left: box.left - host.left,
      top: box.top - host.top,
      right: box.right - host.left,
      bottom: box.bottom - host.top
    };
  };
  // The hovered card's own tool row stays uncovered; so do the tools and resize handles of a selected card beside it.
  const toolsOf = (el: HTMLElement): HTMLElement | null => el.querySelector<HTMLElement>(".vam-node-tools");
  const tools = toolsOf(card);
  const placement = {
    keepClear: tools && tools.getBoundingClientRect().width > 0 ? [local(tools)] : [],
    avoid: selected.flatMap(other => [other, toolsOf(other)]).flatMap(el => (el ? [local(el)] : []))
  };
  // The first side of the card that clears it (right, left, below, above). No full-size side clear (a narrow pane with a large
  // preview size): the preview is made narrower or lower to fit.
  const spot = placeHoverPreview(host, local(card), { width, height }, 12, placement);
  return spot ? { ...spot, width, height } : shrinkHoverPreview(host, local(card), { width, height }, 12, placement);
}

/**
 * Whether an event target is a node of the given DOM type, in any window. A popout window has its own Node, Element and
 * HTMLElement classes, so `target instanceof Element` is false there; Obsidian's Node#instanceOf checks across windows.
 * Outside Obsidian (unit-test sandboxes) the plain check is the only one available.
 */
export function targetIs<T extends Node>(
  target: EventTarget | null | undefined,
  type: abstract new (...args: never[]) => T
): target is T {
  if (!target) return false;
  const node = target as Partial<Node>;
  if (typeof node.instanceOf === "function") return node.instanceOf(type as unknown as new () => T);
  return target instanceof type;
}

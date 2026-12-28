// The arrangement, the text blocks, the brackets and the references of the file, checked: only what can be drawn is kept.
import type { MapNode } from "../../../map-graph";
import { isLayoutKind, isStoredLayoutSpacing, type LayoutKind, type MapLayout } from "../../../map-layout";
import type { BracketSide } from "../../visual-map/summary-bracket-geometry";
import type { ShareRefPayload, ShareSummaryPayload, ShareTextNodePayload } from "../share-format";

export interface ViewerText {
  id: string;
  parentId: string | null;
  text: string;
  dx: number;
  dy: number;
  width?: number;
  links: string[];
}
export interface ViewerRef {
  id: string;
  parentId: string;
  title: string | null;
  dx: number;
  dy: number;
}

/** Text nodes (tree-text-node): plain text only. One hung under a topic keeps its offset from that topic; an orphan stays at its own spot. */
export function readTexts(value: ShareTextNodePayload[] | undefined, byId: ReadonlyMap<string, MapNode>): ViewerText[] {
  const texts: ViewerText[] = [];
  if (!Array.isArray(value)) return texts;
  const seenText = new Set<string>();
  for (const item of value) {
    if (!item || typeof item.id !== "string" || seenText.has(item.id) || typeof item.text !== "string") continue;
    if (!item.text.trim() || !Number.isFinite(item.x) || !Number.isFinite(item.y)) continue;
    seenText.add(item.id);
    const parent = typeof item.parentId === "string" ? byId.get(item.parentId) : undefined;
    texts.push({
      id: item.id,
      parentId: parent ? parent.id : null,
      text: item.text,
      dx: parent ? item.x - parent.x : item.x,
      dy: parent ? item.y - parent.y : item.y,
      ...(typeof item.width === "number" && item.width > 0 && item.width <= 5000 ? { width: item.width } : {}),
      links:
        !parent && Array.isArray(item.links)
          ? Array.from(new Set(item.links.filter((id): id is string => typeof id === "string" && byId.has(id))))
          : []
    });
  }
  return texts;
}

/** Knowledge references: a title and a "reference" mark, or the unavailable mark when there is no title. Never a path or text. */
export function readRefs(value: ShareRefPayload[] | undefined, byId: ReadonlyMap<string, MapNode>): ViewerRef[] {
  const refs: ViewerRef[] = [];
  if (!Array.isArray(value)) return refs;
  const seenRef = new Set<string>();
  for (const item of value) {
    if (!item || typeof item.id !== "string" || seenRef.has(item.id) || typeof item.parentId !== "string") continue;
    const parent = byId.get(item.parentId);
    if (!parent || !Number.isFinite(item.x) || !Number.isFinite(item.y)) continue;
    seenRef.add(item.id);
    refs.push({
      id: item.id,
      parentId: parent.id,
      title: typeof item.title === "string" && item.title.trim() ? item.title : null,
      dx: item.x - parent.x,
      dy: item.y - parent.y
    });
  }
  return refs;
}

export interface ViewerSummary {
  id: string;
  members: string[];
  side: BracketSide | "free";
  text: string;
}
const sideOf = (value: unknown): ViewerSummary["side"] | null =>
  value === "free" || value === "right" || value === "left" || value === "down" || value === "up" ? value : null;

/** Summary brackets (summary-bracket): plain text and one SVG path per bracket; the run is the payload's member list. */
export function readSummaries(
  value: ShareSummaryPayload[] | undefined,
  byId: ReadonlyMap<string, MapNode>
): ViewerSummary[] {
  const summaries: ViewerSummary[] = [];
  if (!Array.isArray(value)) return summaries;
  const seen = new Set<string>();
  for (const item of value) {
    const side = sideOf(item?.side);
    if (!item || typeof item.id !== "string" || seen.has(item.id) || !side) continue;
    if (typeof item.text !== "string" || !item.text.trim() || !Array.isArray(item.members)) continue;
    const members = Array.from(
      new Set(item.members.filter((id): id is string => typeof id === "string" && byId.has(id)))
    );
    if (!members.length) continue;
    seen.add(item.id);
    summaries.push({ id: item.id, members, side, text: item.text });
  }
  return summaries;
}

/** The map's arrangement (direction and spacing); a file without one, or with a value the viewer does not know, is "right". */
export function readLayout(value: unknown): MapLayout {
  const stored = (value ?? {}) as { direction?: unknown; spacing?: unknown };
  const direction: LayoutKind = isLayoutKind(stored.direction) ? stored.direction : "right";
  return isStoredLayoutSpacing(stored.spacing) ? { direction, spacing: stored.spacing } : { direction };
}

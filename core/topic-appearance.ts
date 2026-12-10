import { changeTopicStyles, readTopicColor, type TopicColor, type TopicStyle } from "../topic-colors";
import { changeTopicMarkers, type TopicMarker } from "../topic-markers";

/** What a map chat reply changes in a topic's appearance; used by the repository writer and chat planning. */
export interface TopicAppearanceChange {
  /** A colour, null to remove it; absent keeps it. */
  color?: TopicColor | null;
  addMarkers?: readonly TopicMarker[];
  removeMarkers?: readonly (TopicMarker | "all")[];
  addStyles?: readonly TopicStyle[];
  removeStyles?: readonly (TopicStyle | "all")[];
}
/** The frontmatter keys an appearance change writes: only those whose value really changes (null removes a key). */
export function topicAppearanceValues(
  fm: Record<string, unknown>,
  change: TopicAppearanceChange
): Record<string, string | string[] | null> {
  const values: Record<string, string | string[] | null> = {};
  const same = (next: unknown, raw: unknown): boolean =>
    JSON.stringify(next) === JSON.stringify(raw === undefined ? null : raw);
  if (change.color !== undefined && (readTopicColor(fm) ?? null) !== change.color) values["topic-color"] = change.color;
  if (change.addMarkers?.length || change.removeMarkers?.length) {
    const next = changeTopicMarkers(fm["topic-markers"], change.addMarkers ?? [], change.removeMarkers ?? []);
    if (!same(next, fm["topic-markers"])) values["topic-markers"] = next;
  }
  if (change.addStyles?.length || change.removeStyles?.length) {
    const next = changeTopicStyles(fm["topic-style"], change.addStyles ?? [], change.removeStyles ?? []);
    if (!same(next, fm["topic-style"])) values["topic-style"] = next;
  }
  return values;
}

/**
 * The Living Node editor's unsaved draft, kept in the plugin's data.json (never in a note) so that closing the map by any
 * route does not lose it. It is offered back when the same card's editor opens again; it never writes the card by itself.
 */
export interface LivingEditorDraft {
  title: string;
  question: string;
  sources: string[];
  reconfirm: string[];
  /** The saved card's values (as the editor compares them) when the draft was kept: a different one now means the card changed since. */
  base: string;
  at: number;
}

export const MAX_EDITOR_DRAFTS = 30;

export const editorDraftKey = (mapId: string, nodeId: string): string => `${mapId}|${nodeId}`;

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

/** What data.json held: a missing or damaged field is an empty set, a damaged entry is dropped. */
export function normalizeEditorDrafts(value: unknown): Record<string, LivingEditorDraft> {
  const out: Record<string, LivingEditorDraft> = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    if (typeof item.question !== "string" || typeof item.base !== "string") continue;
    out[key] = {
      title: typeof item.title === "string" ? item.title : "",
      question: item.question,
      sources: strings(item.sources),
      reconfirm: strings(item.reconfirm),
      base: item.base,
      at: typeof item.at === "number" && Number.isFinite(item.at) ? item.at : 0
    };
  }
  capEditorDrafts(out);
  return out;
}

/** Keeps the newest MAX_EDITOR_DRAFTS (a deleted map leaves nothing that grows without bound). */
export function capEditorDrafts(drafts: Record<string, LivingEditorDraft>): void {
  const keys = Object.keys(drafts);
  if (keys.length <= MAX_EDITOR_DRAFTS) return;
  keys.sort((a, b) => drafts[b].at - drafts[a].at);
  for (const key of keys.slice(MAX_EDITOR_DRAFTS)) delete drafts[key];
}

/** Drops the drafts of cards this map no longer has; true when something went. */
export function pruneEditorDrafts(
  drafts: Record<string, LivingEditorDraft>,
  mapId: string,
  nodeIds: ReadonlySet<string>
): boolean {
  let changed = false;
  const prefix = `${mapId}|`;
  for (const key of Object.keys(drafts))
    if (key.startsWith(prefix) && !nodeIds.has(key.slice(prefix.length))) {
      delete drafts[key];
      changed = true;
    }
  return changed;
}

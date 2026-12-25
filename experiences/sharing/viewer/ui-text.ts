import { TOPIC_COLORS } from "../../../topic-colors";
import type { TopicMarker } from "../../../topic-markers";
import { SHARE_VIEWER_UI_DEFAULT, type ShareViewerUi } from "../share-viewer-ui";

export function readJson(doc: Document, id: string): unknown {
  const text = doc.getElementById(id)?.textContent;
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

export const fill = (template: string, value: string | number): string => template.replace("{0}", String(value));

/** Files edited by hand may miss strings; fall back to English per field. */
export function uiFrom(raw: unknown): ShareViewerUi {
  const ui: ShareViewerUi = { ...SHARE_VIEWER_UI_DEFAULT };
  if (raw && typeof raw === "object")
    for (const key of Object.keys(ui) as (keyof ShareViewerUi)[]) {
      const value = (raw as Record<string, unknown>)[key];
      if (typeof value === "string") (ui as unknown as Record<string, string>)[key] = value;
    }
  const names = raw && typeof raw === "object" ? (raw as Record<string, unknown>).markerNames : undefined;
  if (names && typeof names === "object") {
    ui.markerNames = { ...SHARE_VIEWER_UI_DEFAULT.markerNames };
    for (const id of Object.keys(ui.markerNames) as TopicMarker[]) {
      const value = (names as Record<string, unknown>)[id];
      if (typeof value === "string" && value.trim()) ui.markerNames[id] = value;
    }
  }
  const colors = raw && typeof raw === "object" ? (raw as Record<string, unknown>).colorNames : undefined;
  ui.colorNames = { ...SHARE_VIEWER_UI_DEFAULT.colorNames };
  if (colors && typeof colors === "object")
    for (const id of TOPIC_COLORS) {
      const value = (colors as Record<string, unknown>)[id];
      if (typeof value === "string" && value.trim()) ui.colorNames[id] = value;
    }
  const nameMap = (field: string, fallback: Record<string, string>): Record<string, string> => {
    const out = { ...fallback };
    const given = raw && typeof raw === "object" ? (raw as Record<string, unknown>)[field] : undefined;
    if (given && typeof given === "object")
      for (const id of Object.keys(fallback)) {
        const value = (given as Record<string, unknown>)[id];
        if (typeof value === "string" && value.trim()) out[id] = value;
      }
    return out;
  };
  ui.kindNames = nameMap("kindNames", SHARE_VIEWER_UI_DEFAULT.kindNames);
  ui.relationNames = nameMap("relationNames", SHARE_VIEWER_UI_DEFAULT.relationNames);
  ui.leaningNames = nameMap("leaningNames", SHARE_VIEWER_UI_DEFAULT.leaningNames);
  ui.strengthNames = nameMap("strengthNames", SHARE_VIEWER_UI_DEFAULT.strengthNames);
  ui.treeKindNames = nameMap("treeKindNames", SHARE_VIEWER_UI_DEFAULT.treeKindNames);
  ui.levels = nameMap("levels", SHARE_VIEWER_UI_DEFAULT.levels);
  return ui;
}

/** The interface text per language and the language names of a translated file (absent in a plain one). */
export function readUiExtras(doc: Document): { sets: Map<string, ShareViewerUi>; names: Record<string, string> } {
  const raw = readJson(doc, "vam-ui") as
    { uiByLanguage?: Record<string, unknown>; languageNames?: Record<string, unknown> } | undefined;
  const sets = new Map<string, ShareViewerUi>();
  const names: Record<string, string> = {};
  if (raw && typeof raw === "object") {
    if (raw.uiByLanguage && typeof raw.uiByLanguage === "object")
      for (const [language, value] of Object.entries(raw.uiByLanguage)) sets.set(language, uiFrom(value));
    if (raw.languageNames && typeof raw.languageNames === "object")
      for (const [language, value] of Object.entries(raw.languageNames))
        if (typeof value === "string" && value) names[language] = value;
  }
  return { sets, names };
}

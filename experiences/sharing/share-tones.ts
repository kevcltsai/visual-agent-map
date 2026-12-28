// The tone tabs beside a tree (experiences/visual-map/plain-view.ts), for the exported page.
import type { MapDocument } from "../../map-model";
import { tonedTrees, type MapTones } from "../visual-map/plain-texts";
import type { ToneText } from "../visual-map/picture-tone-places";
import type { ShareTonePayload, ShareToneText } from "./share-format";
import { previewMarkdown } from "./share-preview";

/** The tabs of the trees in the file, with the one each tree stood on. */
export function shareTones(
  map: MapDocument,
  tones: MapTones | undefined,
  plain: (text: string) => string
): ShareTonePayload[] {
  return tonedTrees(map).flatMap(({ rootId, ids, tabs }) =>
    tabs.map((tab): ShareTonePayload => {
      const folds = ids.flatMap(id => {
        const fold = tones?.folds.get(id);
        return fold === undefined ? [] : [[id, fold] as const];
      });
      return {
        root: rootId,
        id: tab.id,
        name: plain(tab.name),
        ...(tones?.shown.get(rootId) === tab.id
          ? { shown: true as const, ...(folds.length ? { folds: Object.fromEntries(folds) } : {}) }
          : {})
      };
    })
  );
}

/** The preview and the content of a card in each tab, rendered by `draw`. */
export async function renderTones(
  texts: Readonly<Record<string, ToneText>> | undefined,
  draw: (markdown: string) => Promise<string>
): Promise<Record<string, ShareToneText> | undefined> {
  if (!texts) return undefined;
  const out: Record<string, ShareToneText> = {};
  for (const [id, text] of Object.entries(texts)) {
    const preview = previewMarkdown(text, false);
    out[id] = {
      ...(preview ? { previewHtml: preview.split(await draw(preview.text)) } : {}),
      ...(text.detail ? { detailHtml: await draw(text.detail) } : {})
    };
  }
  return out;
}

/** What the file carries of a card's tabs: the summary as it stands on the card, and the rendered texts with only the pictures it takes along. */
export function carriedTones(
  texts: Readonly<Record<string, ToneText>> | undefined,
  rendered: Readonly<Record<string, ShareToneText>> | undefined,
  plain: (text: string) => string,
  carried: (html: string) => string
): Record<string, ShareToneText> | undefined {
  if (!texts) return undefined;
  const one = (id: string, summary: string): ShareToneText => ({
    summary: plain(summary),
    previewHtml: carried(rendered?.[id]?.previewHtml ?? ""),
    detailHtml: carried(rendered?.[id]?.detailHtml ?? "")
  });
  return Object.fromEntries(Object.entries(texts).map(([id, { summary }]) => [id, one(id, summary)]));
}

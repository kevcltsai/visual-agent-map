// A picture explained by cards, read on the exported page: its file, and its tones as the file carries them (share-levels.ts). A tone is
// chosen for the whole picture, as in the map (experiences/visual-map/picture-tones.ts); making and rewriting one is the map's.
import type { MapNode } from "../../../map-model";
import type { CanvasItem } from "../../visual-map/canvas-items";
import type { LevelViewHost, PictureReading } from "../../visual-map/levels/level-host";
import { pictureTree } from "../../visual-map/levels/picture-tree";
import { toneText } from "../../visual-map/picture-tone-places";
import { stepOf } from "../../visual-map/plain-tab-column";
import type { ShareNodePayload, SharePictureTone, ShareToneText } from "../share-format";
import type { LevelTexts, LevelTextsHost, LevelTextsOf } from "./level-texts";

export interface PictureReadingHost extends LevelTextsHost {
  nodes: readonly MapNode[];
  items(): CanvasItem[];
  srcOf(imageId: string): string | undefined;
}
type Tone = Omit<SharePictureTone, "places"> & { places: Array<{ owner: string; tabId: string }> };

function readTones(value: unknown): Tone[] {
  return (Array.isArray(value) ? (value as Partial<SharePictureTone>[]) : []).flatMap(tone => {
    if (!tone || typeof tone.image !== "string" || typeof tone.name !== "string" || !Array.isArray(tone.places))
      return [];
    const places = (tone.places as unknown[]).flatMap(place =>
      Array.isArray(place) && typeof place[0] === "string" && typeof place[1] === "string"
        ? [{ owner: place[0], tabId: place[1] }]
        : []
    );
    const reading = tone.reading && typeof tone.reading === "object" ? { reading: tone.reading } : {};
    return places.length ? [{ image: tone.image, name: tone.name, places, ...reading }] : [];
  });
}

export function createPictureReading(told: unknown, page: PictureReadingHost, textsOf: LevelTextsOf) {
  const all = readTones(told);
  /** Picture -> the tone it is read in; one read in its original is absent. */
  const chosen = new Map<string, Tone>();
  let texts: LevelTexts | null = null;
  let draw = (): void => {};
  // The tones are written in the map's own language.
  const shownOf = (id: string): Tone | undefined => (page.translated() ? undefined : chosen.get(id));

  function cardsOf(imageId: () => string): Partial<LevelTextsHost> {
    const own = (
      item: ShareNodePayload
    ): ReturnType<LevelTextsHost["textOf"]> & Pick<ShareNodePayload, "detailHtml"> => {
      if (page.translated()) return page.textOf(item);
      const tone = shownOf(imageId());
      const at = tone && pictureTree(page.items(), page.nodes, [], imageId());
      const { title, summary, previewHtml, detailHtml } = item;
      if (!tone || !at) return { title, summary, previewHtml, detailHtml };
      const said = toneText<keyof ShareToneText>(at, tone, item.id, tab => item.tones?.[tab]);
      return {
        title,
        summary: said("summary") ?? summary,
        previewHtml: said("previewHtml") ?? previewHtml,
        detailHtml: said("detailHtml") ?? detailHtml
      };
    };
    return {
      textOf: own,
      toned: () => false, // `readingOf` knows it for each tone
      readingOf: item => shownOf(imageId())?.reading?.[item.id],
      fillNote: (into, id) => {
        const item = page.info.get(id);
        if (page.translated() || !item) return page.fillNote(into, id);
        const { detailHtml } = own(item);
        if (typeof detailHtml === "string") page.fillHtml(into, detailHtml);
      }
    };
  }
  const pictures: PictureReading & { texts(): LevelTexts | null } = {
    /** What the cards of the picture being read say. */
    texts: () => texts,
    srcOf: ({ id }) => page.srcOf(id),
    wordsOf: (imageId, host) => {
      const own: Partial<LevelViewHost> = { cards: (_host, treeOf) => (texts = textsOf(treeOf, cardsOf(imageId))) };
      return Object.assign(Object.create(host) as LevelViewHost, own);
    },
    stamp: id => JSON.stringify([page.language(), all.indexOf(shownOf(id)!)]),
    look: () => Promise.resolve(false),
    rewriting: () => false,
    attach: given => (draw = given),
    paintTones: (into, id) => {
      const tones = all.filter(tone => tone.image === id);
      if (!tones.length || page.translated()) return;
      const row = page.make("div", "vam-plain-row");
      row.setAttribute("role", "tablist");
      row.setAttribute("aria-label", page.ui().tonesLabel);
      const list = [undefined, ...tones];
      const choose = (tone: Tone | undefined): void => {
        if (tone) chosen.set(id, tone);
        else chosen.delete(id);
        draw();
      };
      for (const [colour, tone] of list.entries()) {
        const on = shownOf(id) === tone;
        const button = page.make("button", `vam-plain-tab vam-plain-c${colour}${on ? " is-active" : ""}`);
        button.type = "button";
        button.tabIndex = on ? 0 : -1;
        button.setAttribute("role", "tab");
        button.setAttribute("aria-selected", String(on));
        button.append(page.make("span", "vam-plain-label", tone?.name ?? page.ui().toneOriginal));
        button.addEventListener("click", () => choose(tone));
        button.addEventListener("keydown", event => {
          const next = stepOf(event, colour, list.length);
          if (next === null) return;
          choose(list[next]);
          into.ownerDocument.querySelector<HTMLElement>(".vam-plain-row .is-active")?.focus({ preventScroll: true });
        });
        row.append(button);
      }
      into.append(row);
    }
  };
  return pictures;
}

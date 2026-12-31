// The words on the map outside its cards (text blocks, brackets, frames, relations, pictures, references) in the language on screen.
import type { ShareNodePayload, SharePayload } from "../share-format";
import type { ViewerImage } from "./image-data";
import { plainLine, type ViewerFrame, type ViewerRelation } from "./relation-data";
import type { ViewerRef, ViewerSummary, ViewerText } from "./text-data";

interface MapParts {
  texts: ViewerText[];
  summaries: ViewerSummary[];
  frames: ViewerFrame[];
  relations: ViewerRelation[];
  images: ViewerImage[];
  refs: ViewerRef[];
}

/** What a card says when the book leaves it out, in `language` or (undefined) as it was. */
export function cardWord(item: ShareNodePayload, language?: string): string | undefined {
  const word: unknown = language ? item.translations?.[language]?.outOfBook : undefined;
  return typeof word === "string" && word.trim() ? word : item.outOfBook;
}

/** Puts the words of a language, or (undefined) those of the original, into the parts the page draws from. */
export function mapWords(
  data: Pick<SharePayload, "translations">,
  parts: MapParts,
  first?: string
): (language?: string) => void {
  const places: Array<{ text: string; set: (text: string) => void }> = [];
  const place = <K extends string>(items: ReadonlyArray<{ [key in K]: string | null }>, key: K): void => {
    for (const item of items) {
      const text = item[key];
      if (text) places.push({ text, set: value => (item[key] = value) });
    }
  };
  place(parts.texts, "text");
  place(parts.summaries, "text");
  place(parts.frames, "label");
  place(parts.relations, "description");
  place(parts.images, "note");
  for (const image of parts.images) {
    place(image.anchors, "note");
    place(image.links, "description");
  }
  place(parts.refs, "title");
  const show = (language?: string): void => {
    const known = new Map<string, string>();
    const texts: unknown = language ? data.translations?.[language]?.texts : undefined;
    if (texts && typeof texts === "object")
      for (const [text, translated] of Object.entries(texts))
        if (typeof translated === "string" && translated.trim()) {
          // The file's reader cuts a one-line text (relation-data.ts, image-data.ts); its translation is shown whole.
          const line = translated.replace(/\s+/g, " ").trim();
          known.set(plainLine(text), line);
          // Cut: inside, only finds which original this is (image-data.ts cuts there); the translation stays whole
          known.set(text.replace(/\s+/g, " ").trim().slice(0, 500), line);
          known.set(text, translated);
        }
    for (const { text, set } of places) set(known.get(text) ?? text);
  };
  if (first) show(first);
  return show;
}

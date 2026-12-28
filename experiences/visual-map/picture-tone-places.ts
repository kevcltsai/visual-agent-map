// Where the tones of a picture explained by cards are kept (core/plain-language/picture-tabs.ts), for the map and for the exported page.
import { pictureTones, type PictureTone } from "../../core/plain-language/picture-tabs";
import type { Note } from "../../repository";
import type { PictureTree } from "./levels/picture-tree";

/** Where the texts of a card may stand, nearest first: the tabs of its part, of the topic, of the picture. */
export function toneOwners(at: PictureTree, card: string): string[] {
  const [, part] = [...at.tree.above(card), card];
  const own = part && at.parts.has(part) ? [part] : [];
  return [...new Set([...own, at.topic, at.image.id].flatMap(each => each ?? []))];
}
/** Every tone of the picture, whoever of these it is stored under. */
export const tonesOf = (
  at: PictureTree,
  stored: unknown,
  titleOf: (id: string) => string,
  separator: string
): PictureTone[] =>
  pictureTones(
    stored,
    [
      { id: at.image.id },
      ...(at.topic ? [{ id: at.topic }] : []),
      ...[...at.parts.keys()].map(id => ({ id, title: titleOf(id) }))
    ],
    separator
  );

export interface ToneText {
  summary: string;
  preview: string;
  detail: string;
}
/** What a card says in a tone: each part from the nearest place that has it; undefined where only the original does. */
export function toneText<Part extends string>(
  at: PictureTree,
  { places }: Pick<PictureTone, "places">,
  card: string,
  textOf: (tabId: string) => Readonly<Partial<Record<Part, string>>> | undefined
): (part: Part) => string | undefined {
  const found = toneOwners(at, card).flatMap(owner =>
    places.flatMap(place => (place.owner === owner ? (textOf(place.tabId) ?? []) : []))
  );
  return part => found.find(text => text[part]?.trim())?.[part];
}
/** The note as a tone has it (`toneText`); what is not rewritten yet is the original's. */
export function tonedNote(note: Note, own: (part: keyof ToneText) => string | undefined): Note {
  const detail = own("detail");
  return {
    ...note,
    summary: own("summary") ?? note.summary,
    preview: own("preview") ?? note.preview,
    ...(detail === undefined ? {} : { detail, detailLead: "" })
  };
}

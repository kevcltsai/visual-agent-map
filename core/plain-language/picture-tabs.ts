import { PLAIN_TABS_MAX, putPlainTabs, storedPlainTabs, type PlainTab } from "./tabs";

/**
 * The tones of a picture explained by cards, read as one set. New ones are stored under the id of the picture, where nothing that draws
 * the ring looks. A picture may have older ones: each part without a parent was a tree of its own with its own tabs. Those are the
 * user's, so all of them are listed, wherever they are stored; none is moved.
 */
export interface ToneOwner {
  /** What the tabs are stored under in `MapDocument.plainTabs`. */
  id: string;
  /** The name of the part; the picture itself and its topic have none. */
  title?: string;
}
/** One stored tab: whose it is, and which. */
export interface TonePlace {
  owner: string;
  tabId: string;
}
export interface PictureTone {
  /** Its first place: the same while that one is there. */
  key: string;
  /** What the button says: the name, with the parts it is of where another tone has the same name. */
  label: string;
  name: string;
  instruction: string;
  places: readonly TonePlace[];
}

export const toneKey = ({ owner, tabId }: TonePlace): string => `${owner}/${tabId}`;

/** Every tone of these owners, in their order. Tabs of several owners with the same name and the same instruction are one. */
export function pictureTones(stored: unknown, owners: readonly ToneOwner[], separator = ", "): PictureTone[] {
  const tones: Array<{ tab: PlainTab; at: Array<TonePlace & { title?: string }> }> = [];
  for (const { id: owner, title } of owners)
    for (const tab of storedPlainTabs(stored, owner)) {
      const same = tones.find(
        tone =>
          tone.tab.name === tab.name &&
          tone.tab.instruction === tab.instruction &&
          !tone.at.some(place => place.owner === owner)
      );
      const place = { owner, tabId: tab.id, title };
      if (same) same.at.push(place);
      else tones.push({ tab, at: [place] });
    }
  return tones.map(({ tab: { name, instruction }, at }) => {
    const parts = at.flatMap(({ title }) => title ?? []);
    const alike = tones.filter(tone => tone.tab.name === name).length > 1;
    return {
      key: toneKey(at[0]),
      label: alike && parts.length ? `${name} · ${parts.join(separator)}` : name,
      name,
      instruction,
      places: at.map(({ owner, tabId }) => ({ owner, tabId }))
    };
  });
}

/** Older pictures may have more; another one is only added below the limit. */
export const mayAddTone = (tones: readonly PictureTone[]): boolean => tones.length < PLAIN_TABS_MAX;

/** The stored tabs with one place changed: `to` null takes it out. The others keep their order. */
export function changeTone(stored: unknown, { owner, tabId }: TonePlace, to: Omit<PlainTab, "id"> | null): unknown {
  const tabs = storedPlainTabs(stored, owner).flatMap(tab =>
    tab.id !== tabId ? [tab] : to ? [{ id: tabId, name: to.name, instruction: to.instruction }] : []
  );
  return putPlainTabs(stored, owner, tabs);
}

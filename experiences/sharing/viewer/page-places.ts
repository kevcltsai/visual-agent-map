// The places of an exported page that the browser's own way back goes through (page-history.ts): a card or its text, the pages beside a
// picture, all cards, the reading page of a book, and on a phone the note and the contents that lie over them.
import type { LevelPlace } from "../../visual-map/levels/level-place";
import type { Levels } from "./levels";
import { createPageHistory, type PageHistory } from "./page-history";

export type { PageHistory };

const NOTE = "note:",
  CARD = "card:",
  TEXT = "text:",
  PICTURE = "picture:",
  MENU = "menu",
  BOOK = "book",
  ALL = "all";

export function followPlaces(
  view: Window,
  levels: Levels,
  page: {
    phone(): boolean;
    /** The reading page of a book is on the screen. */
    reads(): boolean;
    read(on: boolean): void;
    menu(): boolean;
    openMenu(on: boolean): void;
    /** The card whose note is open. */
    note(): string | null;
    openNote(id: string | null): void;
  }
): PageHistory {
  /** Pages read beside a picture, as they were left: a card alone does not say which picture. */
  const besidePicture = new Map<string, LevelPlace>();
  return createPageHistory(view, {
    on: () => page.phone(),
    here: () => {
      if (page.reads()) return BOOK;
      // On a wide screen the note and the contents stand beside the map.
      if (page.phone() && page.menu()) return MENU;
      const note = page.phone() && page.note();
      if (note) return NOTE + note;
      const at = levels.place();
      if (at?.picture) {
        const key = `${PICTURE}${at.picture}:${at.show}:${at.id}`;
        besidePicture.set(key, at);
        return key;
      }
      return at ? (at.show === "text" ? TEXT : CARD) + at.id : levels.showing ? "" : ALL;
    },
    lies: place => place === MENU || place.startsWith(NOTE),
    passing: place => place === MENU,
    go: place => {
      if (place === BOOK) return page.read(true);
      if (page.reads()) page.read(false);
      const id = place.slice(place.indexOf(":") + 1);
      const text = place.startsWith(TEXT);
      if (page.phone()) page.openMenu(place === MENU);
      if (place === MENU) return;
      if (place.startsWith(NOTE)) return page.openNote(id);
      page.openNote(null);
      if (place.startsWith(PICTURE)) {
        const left = besidePicture.get(place);
        return left && levels.restore(left);
      }
      if (levels.place()?.picture) levels.back(true);
      if (place === ALL) {
        if (levels.showing) levels.choose("all");
        return;
      }
      if (!levels.showing) levels.choose("levels");
      if (place) levels.open(id, true, { back: true, text, group: !text });
      else levels.back(true);
    }
  });
}

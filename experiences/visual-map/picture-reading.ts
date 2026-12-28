// What reading a picture (levels/picture-reader.ts) needs from Obsidian and the map: the picture's file, its cards in the tone that shows, and
// the row of buttons that chooses it. The exported page has its own (experiences/sharing/viewer/).
import { TFile, type App } from "obsidian";
import { isPlaceholder, type Note } from "../../repository";
import type { LevelViewHost, PictureReading } from "./levels/level-host";
import type { PictureTones } from "./picture-tones";
import type { TabRow } from "./plain-tab-buttons";

export function pictureReading(app: App, tones: PictureTones, row: TabRow): PictureReading {
  return {
    srcOf: image => {
      const file = app.vault.getAbstractFileByPath(image.path);
      return file instanceof TFile ? app.vault.getResourcePath(file) : undefined;
    },
    wordsOf: (imageId, host) => {
      const session = (): ReturnType<LevelViewHost["session"]> => {
        const { map, notes, path } = host.session();
        const get = (id: string): Note | undefined => {
          const note = notes.get(id);
          return note && tones.note(imageId(), id, note);
        };
        return { map, path, notes: Object.assign(Object.create(notes) as typeof notes, { get }) };
      };
      // The tab a tree shows on the map is not asked here: the picture has its own choice.
      const plain: ReturnType<LevelViewHost["plain"]> = {
        previewNote: (_id, note) => note,
        lacksSummary: (_id, summary) => !summary.trim() || isPlaceholder(summary)
      };
      return Object.assign(Object.create(host) as LevelViewHost, { session, plain: () => plain });
    },
    stamp: id => `${tones.version(id)}${row.stamp(id)}`,
    look: id => tones.look(id),
    rewriting: id => row.rewriting(id),
    paintTones: (into, id) => row.paint(into, id),
    attach: (draw, reading) => {
      tones.onChange = draw;
      tones.reading = reading;
    }
  };
}

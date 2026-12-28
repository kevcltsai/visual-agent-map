import { summaryOwner } from "./detail-ai-hash";
import { KeyedTextStore } from "./keyed-text-store";
import { isOwnCheck } from "./research-checked";
import { unsourcedHash } from "./research-unsourced";
import type { Note } from "./repository-note-types";
import type { CardText } from "./text-change";
import { webBasisNow } from "./web-basis";

/** About 1,500 cards of 3,000 letters. */
// Cut: inside, without the kept text a changed card falls back to the lower level, as before; the text on the card stays
const MOST = 5_000_000;
export const CHECKED_TEXTS_FILE = "checked-texts.txt";

function readText(stored: string): CardText | undefined {
  try {
    const [summary, detail] = JSON.parse(stored) as unknown[];
    return typeof summary === "string" && typeof detail === "string" ? { summary, detail } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The text of a card as it was when it was held against its pages, by the hash the card's record has of it (`research-checked`,
 * `web-basis`). With it the program can tell what the user changed since: other words, or what is stated. Kept in the plugin's own
 * folder, never in the note. Without an entry (another computer) any change counts as one of what is stated.
 */
export class CheckedTexts {
  private readonly store = new KeyedTextStore(MOST, stored => !!readText(stored));
  readonly load = this.store.load.bind(this.store);
  readonly flush = this.store.flush.bind(this.store);

  /** The note with the text it was checked with, when that is known. */
  with(note: Note): Note {
    const checkedText = this.of(note);
    return checkedText ? { ...note, checkedText } : note;
  }

  /** The checked text the card was made from, newest first; a card that still has it is kept here for later. */
  private of(note: Note): CardText | undefined {
    const records: Array<{ hash: string; own?: boolean; now: () => boolean }> = (note.researchChecked ?? []).map(
      item => {
        const hash = item.split(" ")[0];
        return { hash, own: isOwnCheck(item), now: () => unsourcedHash(note) === hash };
      }
    );
    if (note.webBasis?.startsWith("cards "))
      records.push({ hash: note.webBasis.split(" ")[1], now: () => webBasisNow(note) === "cards" });
    for (const { hash, own, now } of records.reverse()) {
      const stored = this.store.get(hash);
      if (stored) return readText(stored);
      // A conclusion that is the user's own was never the checked one's, but for a 核對, which reads that too.
      if (now() && (own || summaryOwner(note) !== "user")) {
        this.store.putText(hash, JSON.stringify([note.summary, note.detail]));
        return { summary: note.summary, detail: note.detail };
      }
    }
    return undefined;
  }
}

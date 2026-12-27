/**
 * Which sentences of each AI-written Detail the AI wrote, kept in the plugin's own folder: a note carries nothing for the program but the
 * `detail-ai-hash` it always had, which names the entry here. The text that hash was made from never changes, so an entry cannot be out of
 * date, and it goes along when a card is renamed, moved, copied or undone. Without an entry (another computer, a new install) nobody knows
 * who wrote a sentence of a changed card, and an AI write then keeps all of them.
 */
import { KeyedTextStore } from "./keyed-text-store";
import { readWordsRecord, storedWords, type WordsRecord } from "./user-words";

/** About 8,000 AI writes; only what no card names any more is likely to be that old. */
const MOST = 6_000_000;

export const USER_WORDS_FILE = "ai-words.txt";

export class UserWordsStore extends KeyedTextStore {
  constructor() {
    super(MOST, stored => !!readWordsRecord(stored));
  }
  put(hash: string, record: WordsRecord): void {
    this.putText(hash, storedWords(record));
  }
}

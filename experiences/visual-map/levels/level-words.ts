// The words 「閱讀」 puts on the screen, and how it knows the headings that open the sources or the log of a note. The dictionaries stay outside:
// the map gives them (level-cards.ts), and the exported page, which has none, brings the few words it needs in the file (sharing/viewer/levels.ts).
import type { TranslationKey } from "../../../i18n";

export interface LevelWords {
  t(key: TranslationKey, ...values: unknown[]): string;
  /** Which end part of a note a heading opens. */
  endPart(heading: string): "sources" | "log" | null;
  /** One spelling of a heading, whatever is bold in it. */
  headingKey(text: string): string;
}
let words: LevelWords | undefined;
export const setLevelWords = (given: LevelWords): void => void (words = given);

export const t: LevelWords["t"] = (key, ...values) => words!.t(key, ...values);
export const endPart: LevelWords["endPart"] = heading => words!.endPart(heading);
export const headingKey: LevelWords["headingKey"] = text => words!.headingKey(text);

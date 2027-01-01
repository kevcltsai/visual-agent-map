import { NOTE_LANGUAGES, translate } from "../i18n";
import { safeName } from "./repository-names";

/** The file names VAM gives a card nobody named yet, in every interface language; the last two are of older versions. */
const names = (): Set<string> =>
  new Set([
    ...NOTE_LANGUAGES.flatMap(language => [
      safeName(translate(language, "ui.new_topic")),
      safeName(translate(language, "ui.new_subtopic"))
    ]),
    "新的子議題",
    "新的子卡片"
  ]);
let known: Set<string> | undefined;

/** Whether a file still has the name VAM gave it (「新卡片」, 「新卡片 2」), not one the user chose. */
export const isDefaultNoteName = (basename: string): boolean =>
  (known ??= names()).has(basename.replace(/(?<! \d+)(?: \d+)+$/, ""));

/** Whether a file is named after `title`: by it alone, or with the number a second file of the same name gets. */
export const isNamedAfter = (basename: string, title: string): boolean => {
  const name = safeName(title);
  return basename === name || (basename.startsWith(`${name} `) && /^(?: \d+)+$/.test(basename.slice(name.length)));
};

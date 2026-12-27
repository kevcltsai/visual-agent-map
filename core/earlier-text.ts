import { NOTE_LANGUAGES, translateNote } from "../i18n";

/**
 * The folded box at the end of a Detail with the sentences of an older version nobody knows the writer of (core/user-words.ts puts them
 * there). It is no part of the text: the AI does not get it, and a Detail that is all the AI's stays that with the box in it.
 */
const heads = (): Set<string> =>
  new Set(NOTE_LANGUAGES.map(language => `> [!note]- ${translateNote(language, "note.words_of_before")}`));

export function withoutEarlierText(detail: string): string {
  if (!detail.includes("> [!note]- ")) return detail;
  const titles = heads();
  const out: string[] = [];
  let inside = false;
  let cut = false;
  for (const line of detail.split("\n")) {
    if (titles.has(line.trimEnd())) inside = cut = true;
    else if (inside && !line.startsWith(">")) {
      inside = false;
      // The blank line that came with the box.
      if (!line.trim()) continue;
    }
    if (!inside) out.push(line);
  }
  return cut ? out.join("\n").trimEnd() : detail;
}

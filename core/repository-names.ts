import { tNote } from "../i18n";
import { graphemes } from "./graphemes";

const SAFE_NAME_LIMIT = 80;

/** `text` with no sign that cannot be seen and, when a plugin would run code in it, without the backticks around that. */
function withoutCode(text: string): string {
  const plain = text.replace(/\u200b/g, "");
  return /`[\s>]*\$?=/.test(plain) ? plain.replace(/`/g, "") : plain;
}

/** The path an AI gave a new file, with nothing in its name that a plugin would run where the name is written (a map, a link). */
export const plainPath = (path: string): string => withoutCode(path).replace(/<%|%>/g, "%");

/**
 * A file or folder name for a NEW note or map. Never applied to existing paths (a stored path is never renamed).
 * Cuts at 80 UTF-16 units on a grapheme boundary, and never leaves a leading dot (hidden file) or a trailing dot or space.
 * A title with code in it that a plugin would run (or that was made text by a zero-width space) gives its name without the
 * backticks: a file name holds no sign that cannot be seen, and it is written into the map and into links.
 */
export function safeName(title: string): string {
  const cleaned = withoutCode(title)
    .replace(/[\\/:*?"<>|#^[\]]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s.]+/, "");
  let cut = cleaned;
  if (cleaned.length > SAFE_NAME_LIMIT) {
    cut = "";
    for (const part of graphemes(cleaned)) {
      if (cut.length + part.length > SAFE_NAME_LIMIT) break;
      cut += part;
    }
  }
  return cut.replace(/(?<![\s.])[\s.]+$/, "") || tNote("note.untitled_topic");
}

/** Case- and form-insensitive name used to detect a collision on a case-insensitive file system. */
function foldName(value: string): string {
  return value.normalize("NFC").toLowerCase().replace(/ς/g, "σ");
}

/** Folds a file name without its extension, so a final sigma before ".md" folds as it does inside the name. */
export function foldEntryName(name: string, isFile: boolean): string {
  const dot = isFile ? name.lastIndexOf(".") : -1;
  return dot > 0 ? `${foldName(name.slice(0, dot))}.${name.slice(dot + 1).toLowerCase()}` : foldName(name);
}

/** A link alias safe inside `[[path|alias]]` and a YAML list item: no brackets, pipe, backtick or line breaks. */
export function linkAlias(title: string, fallback: string): string {
  const alias = title
    .replace(/[[\]|`\r\n]/g, " ")
    .replace(/%{2,}/g, "%")
    .replace(/\s+/g, " ")
    .trim();
  return alias || fallback;
}

/** Folder name of a map, used as the link alias when the map title has nothing usable in it. */
export function aliasFallback(mapPath: string): string {
  return mapPath.split("/").at(-2) || mapPath;
}

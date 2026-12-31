/**
 * Which language a reader sees first (pure, no DOM). Order: the language the reader picked before (stored), the file's
 * `defaultLanguage`, the browser's language list, the original. Only languages the file carries can win.
 */
import type { SharePayload } from "../share-format";

const sameTag = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
const findTag = (languages: readonly string[], tag: string): string | undefined => languages.find(l => sameTag(l, tag));

/** The language of `languages` a browser language tag stands for, or undefined when the file has none. */
export function matchBrowserLanguage(tag: string, languages: readonly string[]): string | undefined {
  if (typeof tag !== "string" || !tag.trim()) return undefined;
  const exact = findTag(languages, tag.trim());
  if (exact) return exact;
  const parts = tag.trim().toLowerCase().split(/[-_]/);
  const primary = parts[0];
  if (primary === "zh") {
    const traditional = parts.slice(1).some(part => part === "hant" || part === "tw" || part === "hk" || part === "mo");
    // Traditional script and the regions that use it map to the TW tag; zh-Hans, zh-CN, zh-SG and a bare "zh" to CN.
    const region = traditional ? "TW" : "CN";
    return findTag(languages, `${primary}-${region}`);
  }
  return languages.find(l => l.toLowerCase().split(/[-_]/)[0] === primary);
}

export interface PickLanguageInput {
  /** The file's languages, the original first. */
  languages: readonly string[];
  /** What the reader chose last time (may be missing, or a language this file does not carry). */
  stored?: string | null;
  defaultLanguage?: string;
  /** `navigator.languages`, most preferred first. */
  browser: readonly string[];
}

export function pickShareLanguage(input: PickLanguageInput): string {
  const { languages } = input;
  const original = languages[0];
  if (typeof input.stored === "string") {
    const hit = findTag(languages, input.stored);
    if (hit) return hit;
  }
  if (typeof input.defaultLanguage === "string") {
    const hit = findTag(languages, input.defaultLanguage);
    if (hit) return hit;
  }
  for (const tag of input.browser) {
    const hit = matchBrowserLanguage(tag, languages);
    if (hit) return hit;
  }
  return original;
}

/**
 * Where a reader's language choice is remembered: one key per shared file (its map id), so a choice in one file never
 * changes another. The old shared key is never read. A file without a map id remembers nothing (undefined).
 */
export function shareLanguageKey(mapId: unknown): string | undefined {
  return typeof mapId === "string" && mapId.trim() !== "" ? `vam-share-language:${mapId}` : undefined;
}

/**
 * Where the chapter a reader got to is remembered: one key per shared file, made from a hash of its map id and export time,
 * so the key carries no name or path. A file without a map id remembers nothing (undefined).
 */
export function shareReadKey(mapId: unknown, exportedAt: unknown): string | undefined {
  if (typeof mapId !== "string" || mapId.trim() === "") return undefined;
  let hash = 0x811c9dc5; // FNV-1a over the two strings
  for (const char of `${mapId}\u0000${typeof exportedAt === "string" ? exportedAt : ""}`) {
    hash = Math.imul(hash ^ char.codePointAt(0)!, 0x01000193) >>> 0;
  }
  return `vam-read-pos:${hash.toString(16).padStart(8, "0")}`;
}

/** The name of the map in the language on screen, or as it was written; empty when the file gives none. */
export function mapTitle(data: Pick<SharePayload, "title" | "translations">, language: string | undefined): string {
  const translated: unknown = language ? data.translations?.[language]?.title : undefined;
  for (const title of [translated, data.title]) if (typeof title === "string" && title.trim()) return title.trim();
  return "";
}

/** Whether the file shows a picture, its own or one from the web: only then is there text in pictures to speak of. */
export const hasPictures = (data: {
  assets?: SharePayload["assets"];
  nodes: ReadonlyArray<{ detailHtml?: string }>;
}): boolean =>
  Object.values(data.assets ?? {}).some(value => typeof value === "string" && value.startsWith("data:image/")) ||
  data.nodes.some(node => /<img\b[^>]*\ssrc="https?:/i.test(String(node?.detailHtml ?? "")));

/** Who translated the page (`from`: the original's language, "" when unknown) and, where there are pictures, that they keep their text. */
export function aiNotice(
  ui: Record<"aiTranslated" | "aiTranslatedUnknown" | "imageTextUntranslated", string>,
  data: Parameters<typeof hasPictures>[0],
  from: string
): string {
  const notice = from ? ui.aiTranslated.replace("{0}", () => from) : ui.aiTranslatedUnknown;
  return hasPictures(data) ? `${notice} ${ui.imageTextUntranslated}` : notice;
}

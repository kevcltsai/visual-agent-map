/**
 * The address of `[label](https://host/path)` or `[label](<https://host/path>)`, with at most one level of balanced brackets. Only an
 * address whose host is closed by a slash, with no space or backslash: what stands after its bracket can never be part of it.
 */
const INLINE_WEB_LINK =
  /\]\((https?:\/\/[^\s()<>\\/?#]+\/(?:[^\s()<>\\]|\([^\s()<>\\]*\))*|<https?:\/\/[^\s<>\\/?#]+\/[^\s<>\\]*>)\)/gi;

/** A line that is one picture and nothing else. */
const PICTURE_LINE = /^[ \t]*(?:!\[[^\]\n]*\]\([^)\n]*\)|!\[\[[^\]\n]*\]\])[ \t]*$/gm;
export const withoutPictures = (text: string): string =>
  text
    .replace(PICTURE_LINE, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
/** `text` with each picture line as `[P1]`: the AI keeps its place, and the original's own line, never the AI's, comes back there. */
export const shortPictures = (text: string, pictures: string[]): string =>
  text.replace(PICTURE_LINE, line => `[P${pictures.push(line)}]`);
export const longPictures = (text: string, pictures: readonly string[]): string =>
  text.replace(/^[ \t]*\[P(\d+)\][ \t]*$/gm, (name, at: string) => pictures[Number(at) - 1] ?? name);

/** `text` with each such address as a short name (`L1`), which the AI copies without a mistake; {@link longLinks} puts them back. */
export function shortLinks(text: string, addresses: string[]): string {
  return text.replace(INLINE_WEB_LINK, (_, address: string) => {
    if (!addresses.includes(address)) addresses.push(address);
    return `](L${addresses.indexOf(address) + 1})`;
  });
}
export const longLinks = (text: string, addresses: readonly string[]): string =>
  text.replace(/\]\(L(\d+)\)/g, (name, at: string) =>
    addresses[Number(at) - 1] ? `](${addresses[Number(at) - 1]})` : name
  );

/**
 * What in `text` could send the reader somewhere or hide where: every link, reference definition, autolink, address of any scheme,
 * HTML link attribute and character entity. Each is taken whole (an {@link INLINE_WEB_LINK} up to its bracket, the rest up to the next
 * space: Chinese prose has no space after a link) and must stand word for word in the original, so the AI can keep the original's links
 * and add none; an unreadable construct is judged by what it looks like.
 */
export function newDestinations(original: string, text: string): string[] {
  // Read the way a renderer would: no quote or list prefixes at the start of a line.
  const unprefixed = (source: string): string =>
    source
      .split("\n")
      .map(line => line.replace(/^(?:\s*(?:>|[-*+]|\d{1,9}[.)]))+\s*/, ""))
      .join("\n");
  const trim = (item: string): string => item.replace(/[.,;:!?。，；：！？)）」』>]+$/u, "");
  // A link or definition with nothing readable after it is counted as "(empty)": it is never one the original had.
  const parts = (source: string): string[] => {
    const inline: string[] = [];
    const rest = source.replace(INLINE_WEB_LINK, (_, address: string) => {
      inline.push(address.replace(/^<|>$/g, ""));
      return " ";
    });
    return [...inline, ...strictParts(unprefixed(rest).replace(/\\([^\w\s])/g, "$1"))].map(
      item => trim(item) || "(empty)"
    );
  };
  const strictParts = (source: string): string[] => [
    ...(source.match(/[a-z][a-z0-9+.-]*:\/\/\S+/gi) ?? []),
    ...(source.match(/\b(?:mailto|obsidian|file|javascript|data|tel|vbscript):\S+/gi) ?? []),
    ...[...source.matchAll(/\]\(\s*(?:<([^>\n]*)>?|(\S*))/g)].map(match => match[1] ?? match[2] ?? "(empty)"),
    ...[...source.matchAll(/\]:\s*(?:<([^>\n]*)>?|(\S*))/g)].map(match => match[1] ?? match[2] ?? "(empty)"),
    ...(source.match(/<[a-z][a-z0-9+.-]*:[^\s>]*>|<[^\s<>@]+@[^\s<>]+>/gi) ?? []),
    ...(source.match(/\b(?:href|src)\s*=\s*\S+/gi) ?? []),
    ...(source.match(/&#?[a-z0-9]+;/gi) ?? [])
  ];
  const known = new Set(parts(original));
  // An angle-bracket destination can hide where it ends (spaces, escapes): it is kept only when the very same line stands in the original.
  const angled = (source: string): string[] =>
    unprefixed(source.replace(INLINE_WEB_LINK, " ")).match(/(?:\]\(|\]:)\s*<[^\n]*/g) ?? [];
  const sameAngles = new Set(angled(original));
  return [
    ...new Set([...parts(text).filter(item => !known.has(item)), ...angled(text).filter(item => !sameAngles.has(item))])
  ];
}

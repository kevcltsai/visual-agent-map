/**
 * What in `text` could send the reader somewhere or hide where: every link, reference definition, autolink, address of any scheme,
 * HTML link attribute and character entity. Each is taken whole (up to the next space) and must stand word for word in the
 * original, so the AI can keep the original's links and add none; an unreadable construct is judged by what it looks like.
 */
export function newDestinations(original: string, text: string): string[] {
  // Read the way a renderer would: no backslash escapes, no quote or list prefixes at the start of a line.
  const unprefixed = (source: string): string =>
    source
      .split("\n")
      .map(line => line.replace(/^(?:\s*(?:>|[-*+]|\d{1,9}[.)]))+\s*/, ""))
      .join("\n");
  const plain = (source: string): string => unprefixed(source).replace(/\\([^\w\s])/g, "$1");
  const trim = (item: string): string => item.replace(/[.,;:!?。，；：！？)）」』>]+$/u, "");
  // A link or definition with nothing readable after it is counted as "(empty)": it is never one the original had.
  const parts = (source: string): string[] =>
    [
      ...(source.match(/[a-z][a-z0-9+.-]*:\/\/\S+/gi) ?? []),
      ...(source.match(/\b(?:mailto|obsidian|file|javascript|data|tel|vbscript):\S+/gi) ?? []),
      ...[...source.matchAll(/\]\(\s*(?:<([^>\n]*)>?|(\S*))/g)].map(match => match[1] ?? match[2] ?? "(empty)"),
      ...[...source.matchAll(/\]:\s*(?:<([^>\n]*)>?|(\S*))/g)].map(match => match[1] ?? match[2] ?? "(empty)"),
      ...(source.match(/<[a-z][a-z0-9+.-]*:[^\s>]*>|<[^\s<>@]+@[^\s<>]+>/gi) ?? []),
      ...(source.match(/\b(?:href|src)\s*=\s*\S+/gi) ?? []),
      ...(source.match(/&#?[a-z0-9]+;/gi) ?? [])
    ].map(item => trim(item) || "(empty)");
  const known = new Set(parts(plain(original)));
  // An angle-bracket destination can hide where it ends (spaces, escapes): it is kept only when the very same line stands in the original.
  const angled = (source: string): string[] => source.match(/(?:\]\(|\]:)\s*<[^\n]*/g) ?? [];
  const sameAngles = new Set(angled(unprefixed(original)));
  return [
    ...new Set([
      ...parts(plain(text)).filter(item => !known.has(item)),
      ...angled(unprefixed(text)).filter(item => !sameAngles.has(item))
    ])
  ];
}

/**
 * The destinations of `text` that are not a plain http(s) address (an obsidian:, file:, javascript: or mail address, an angle-bracket
 * destination, an entity or a link attribute, each read the way `newDestinations` reads them). Written research of a tab card may
 * name new web sources but nothing else, so a reply with any of these is not written.
 */
export const nonWebDestinations = (text: string): string[] =>
  // Fail closed: an item runs up to the next space, so a second link glued to it ("](", ")[") shows as a bracket and fails.
  newDestinations("", text).filter(item => !/^https?:\/\/[^\s<>"'\\[\]]+$/i.test(item));

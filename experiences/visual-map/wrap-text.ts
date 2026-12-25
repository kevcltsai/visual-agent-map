/** Marks that close what stands before them: like the screen, a line never starts with one. */
const CLOSING = "，。、；：！？）」』】》〉〕…,.;:!?)\\]}";

/** Lays a title out in lines no wider than `maxWidth` px (wide characters count 13, the rest 7). A latin word moves whole to the next line; only a word wider than a line is cut, as the screen's `overflow-wrap: anywhere` does. */
export function wrapText(text: string, maxWidth: number): string[] {
  const WIDE = "\u1100-\u11ff\u2e80-\ua4cf\uac00-\ud7af\uf900-\ufaff\uff00-\uffef";
  const wide = new RegExp(`[${WIDE}]`);
  const tokens = new RegExp(`[${WIDE}]|\\s+|[^\\s${WIDE}]+`, "gu");
  const closes = new RegExp(`^[${CLOSING}]$`, "u");
  // The last character and the marks behind it: they go down together, so that the new line does not start with a mark.
  const tail = new RegExp(`\\S.*?((?![${CLOSING}])[${WIDE}][${CLOSING}]*)$`, "u");
  const widthOf = (token: string): number => Array.from(token).reduce((sum, ch) => sum + (wide.test(ch) ? 13 : 7), 0);
  const lines: string[] = [];
  for (const paragraph of String(text ?? "").split(/\r?\n/)) {
    let line = "";
    let used = 0;
    const flush = (): void => {
      lines.push(line);
      line = "";
      used = 0;
    };
    for (const token of paragraph.match(tokens) ?? []) {
      const w = widthOf(token);
      if (used + w <= maxWidth || (!line && w <= maxWidth)) {
        line += token;
        used += w;
        continue;
      }
      if (w <= maxWidth) {
        // Whitespace that would overflow stays at the line's end; a word starts the next line.
        if (/^\s+$/.test(token)) {
          line += token;
          continue;
        }
        const carry = closes.test(token) ? (tail.exec(line)?.[1] ?? "") : "";
        line = line.slice(0, line.length - carry.length);
        if (line) flush();
        line = carry + token;
        used = widthOf(line);
        continue;
      }
      // A word wider than a whole line: cut it by character.
      for (const ch of Array.from(token)) {
        const cw = wide.test(ch) ? 13 : 7;
        if (used + cw > maxWidth && line) flush();
        line += ch;
        used += cw;
      }
    }
    lines.push(line);
  }
  return lines;
}

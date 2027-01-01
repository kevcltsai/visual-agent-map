/**
 * Styles in a shared file: only what loads nothing is kept. The text is read the way a browser reads it (escapes, comments,
 * strings that end or do not), so one reading decides, not one pattern per way of writing. No obsidian import.
 */

const FORBIDDEN_SCHEMES = /(?:app|obsidian|file|capacitor):\/\//i;
/** What may hold a text in quotes without loading it; a text in any other function counts as an address. */
const TEXT_FUNCTIONS = new Set([
  ...["not", "is", "where", "has", "host", "host-context", "slotted", "lang", "dir", "nth-child", "nth-last-child"],
  ...["counter", "counters", "symbols", "attr", "format", "tech", "local", "string", "var", "env", "path", "style"]
]);
/** What takes a picture from an address, also one that stands in a variable. `url(#arrow)` is checked by itself. */
const LOADERS = /^(?:-[a-z]+-)?(?:image-set|image|cross-fade|src|url-prefix)$/;
/** Browsers differ in which other letters may stand in a name; taken as the end of one, `\u00d7url(` is still an address. */
const NAME = /[\w-]/;
const SPACE = /[ \t\n]/;
const HEX = /[\da-f]/i;

/** A piece of a style as the browser takes it, and where the next one begins. */
interface Piece {
  text: string;
  next: number;
}

/** `\75 ` is `u`, `\-` is `-`. */
function escaped(css: string, at: number): Piece {
  let end = at + 1;
  while (end < css.length && end < at + 7 && HEX.test(css[end])) end++;
  if (end === at + 1) return { text: css[end] ?? "\ufffd", next: end + 1 };
  const code = parseInt(css.slice(at + 1, end), 16);
  const text = !code || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) ? "\ufffd" : String.fromCodePoint(code);
  return { text, next: SPACE.test(css[end] ?? "") ? end + 1 : end };
}

/** A text in quotes. It also ends at a line break or at the end of the style, as in a browser. */
function quoted(css: string, at: number): Piece {
  const mark = css[at];
  let text = "";
  let next = at + 1;
  while (next < css.length && css[next] !== mark && css[next] !== "\n") {
    if (css[next] !== "\\") text += css[next++];
    else if (css[next + 1] === "\n") next += 2;
    else {
      const piece = escaped(css, next);
      text += piece.text;
      next = piece.next;
    }
  }
  return { text, next: css[next] === mark ? next + 1 : next };
}

function word(css: string, at: number): Piece {
  let text = "";
  let next = at;
  while (next < css.length) {
    if (NAME.test(css[next])) text += css[next++];
    else if (css[next] === "\\" && css[next + 1] !== "\n") {
      const piece = escaped(css, next);
      text += piece.text;
      next = piece.next;
    } else break;
  }
  return { text: text.toLowerCase(), next };
}

/** The address in `url(…)`, from behind the bracket. */
function address(css: string, at: number): Piece {
  let next = at;
  while (SPACE.test(css[next] ?? "")) next++;
  if (css[next] === '"' || css[next] === "'") return quoted(css, next);
  let text = "";
  while (next < css.length && css[next] !== ")") {
    if (css[next] !== "\\") text += css[next++];
    else {
      const piece = escaped(css, next);
      text += piece.text;
      next = piece.next;
    }
  }
  return { text, next };
}

/** A style that fetches or runs nothing. A place on the page itself (`url(#arrow)`) is the only address it may name. */
export function cssIsInert(style: string): boolean {
  const css = style.replace(/\r\n?|\f/g, "\n");
  const open: string[] = [];
  let read = "";
  for (let at = 0; at < css.length;) {
    const sign = css[at];
    if (css.startsWith("/*", at)) {
      const end = css.indexOf("*/", at + 2);
      at = end < 0 ? css.length : end + 2;
      read += " ";
    } else if (sign === '"' || sign === "'") {
      const piece = quoted(css, at);
      const inside = open[open.length - 1];
      if (inside && !TEXT_FUNCTIONS.has(inside)) return false;
      read += piece.text;
      at = piece.next;
    } else if (NAME.test(sign) || (sign === "\\" && css[at + 1] !== "\n")) {
      const name = word(css, at);
      read += name.text;
      at = name.next;
      if (css[at] !== "(") continue;
      at++;
      read += "(";
      if (LOADERS.test(name.text)) return false;
      if (name.text === "url") {
        const target = address(css, at);
        if (!target.text.startsWith("#")) return false;
        at = target.next;
      }
      open.push(name.text);
    } else {
      if (sign === "(") open.push("");
      else if (sign === ")") open.pop();
      read += sign;
      at++;
    }
  }
  const lower = read.toLowerCase();
  return !(
    /@import|expression\(|javascript:|-moz-binding|behavior\s*:/.test(lower) ||
    FORBIDDEN_SCHEMES.test(lower) ||
    FORBIDDEN_SCHEMES.test(css)
  );
}

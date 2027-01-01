/**
 * Small cuts for the shared page and the ebook. They run in the reader's own browser, where an older Safari refuses a whole script over
 * one `(?<!…)`, and a pattern without it reads a long row of blanks again from every blank. So these are written out.
 */

const UNVERIFIED = "(source not verified)";
const BLANK = /[^\S\n]/;

/** The text without an open bracket at its end and the blanks before it; `instead` takes their place. */
export const withoutOpenBracket = (text: string, instead = ""): string =>
  text.endsWith("(") ? text.slice(0, -1).trimEnd() + instead : text;

/** Writes `instead` for every "(source not verified)". The blanks before it stay only when `instead` is in such brackets itself. */
export function withoutUnverified(text: string, instead = ""): string {
  const parts = text.split(UNVERIFIED);
  const last = parts.pop() ?? "";
  return parts.map(part => (instead.startsWith("(") ? part : part.trimEnd()) + instead).join("") + last;
}

/** Each link `[words](address)` as its words, with one blank before them. */
export function linkWords(text: string): string {
  let out = "",
    from = 0;
  // What opens at a bracket and is no link is none from a later bracket before the same end either.
  for (const match of text.matchAll(/\[([^\]]*)(\]\([^)]*\))?/g)) {
    if (!match[2]) continue;
    let end = match.index;
    while (end > from && BLANK.test(text[end - 1])) end--;
    out += `${text.slice(from, end)} ${match[1]}`;
    from = match.index + match[0].length;
  }
  return out + text.slice(from);
}

/** What a part of the status line says, without the dots and blanks around it. */
export const statusWords = (text: string): string => text.replace(/^[\s·・]+/, "").trimEnd();

/** A whole number with a comma before every three digits, counted from the end: 8000 as 8,000. */
export function withCommas(text: string): string {
  let first = text.length;
  while (first > 0 && text[first - 1] >= "0" && text[first - 1] <= "9") first--;
  // A letter right before the digits belongs to the same word, so the first digit may get a comma too.
  if (!/\w/.test(text[first - 1] ?? "")) first++;
  let out = "",
    end = text.length;
  for (; end - 3 >= first; end -= 3) out = `,${text.slice(end - 3, end)}${out}`;
  return text.slice(0, end) + out;
}

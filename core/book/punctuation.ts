/**
 * Chinese books use full-width punctuation: a half-width `, : ? ! ;` that follows a Han character (or a full-width closing mark) becomes
 * the full-width one. Code fences, inline code, HTML comments, URLs, callout lines and frontmatter are never touched; digits and Latin
 * text around the mark (1,000, 12:30, http:) are left alone because the mark must follow a Han character.
 */
const PROTECTED = /```[\s\S]*?```|`[^`\n]*`|<!--[\s\S]*?-->|https?:\/\/\S+|^[ \t]{0,3}>[ \t]?\[!.*$/gm;
const FULL: Record<string, string> = { ",": "，", ":": "：", "?": "？", "!": "！", ";": "；" };
const AFTER_HAN = /([\p{Script=Han}」』）》”’])([,:?!;])[ \t]?/gu;

const fix = (piece: string): string =>
  piece.replace(AFTER_HAN, (_m, before: string, mark: string) => before + FULL[mark]);

export function fullWidthPunctuation(text: string): string {
  const front = /^---\n[\s\S]*?\n---\n/.exec(text)?.[0] ?? "";
  return front + body(text.slice(front.length));
}
function body(text: string): string {
  let out = "";
  let at = 0;
  for (const m of text.matchAll(PROTECTED)) {
    out += fix(text.slice(at, m.index)) + m[0];
    at = m.index + m[0].length;
  }
  return out + fix(text.slice(at));
}

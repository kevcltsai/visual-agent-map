import { wikimediaThumbnail } from "../core/image-candidates";
import { youtubeVideoId } from "../core/video-embeds";
import { ACTIVE_MATH_COMMAND, neutralizeMathCommands } from "../core/title-safety";
import { webUrlsIn } from "../core/web-sources";
import { applyChanges, codeChanges, inertCode, type TextChange } from "../core/inert-code";

/**
 * Code block languages that only display: highlighted code, plain text, or a mermaid chart (checked by the intake). Any other
 * language may be one a plugin runs or queries (Dataview, JS Engine, Templater, Buttons, Meta Bind, …), so it becomes `text`.
 */
const DISPLAY_FENCE_LANGUAGES = new Set([
  "text",
  "txt",
  "plain",
  "plaintext",
  "md",
  "markdown",
  "mermaid",
  "json",
  "yaml",
  "yml",
  "toml",
  "ini",
  "xml",
  "html",
  "css",
  "scss",
  "js",
  "javascript",
  "jsx",
  "ts",
  "typescript",
  "tsx",
  "python",
  "py",
  "bash",
  "sh",
  "shell",
  "zsh",
  "console",
  "powershell",
  "sql",
  "csv",
  "diff",
  "c",
  "cpp",
  "csharp",
  "cs",
  "java",
  "kotlin",
  "go",
  "rust",
  "ruby",
  "php",
  "swift",
  "r"
]);
/**
 * A code block fence line, also inside a blockquote, callout or list item and at any indent, with the rest of the line (its
 * info string, if any). An opening whose language is not in DISPLAY_FENCE_LANGUAGES keeps its prefix and fence and becomes
 * `text`.
 */
const FENCE_LINE = /^((?:[ \t]*(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t])))*[ \t]*)(`{3,}(?!`)|~{3,}(?!~))(.*)$/gm;
/**
 * The only info strings kept: a display language as the first word, after ASCII spaces only (any other leading space,
 * such as a no-break space, is not trusted to be read the same way by every plugin).
 */
const DISPLAY_INFO = /^[ \t]*(?:\{[ \t]*)?([A-Za-z0-9+#.-]+)(?=$|[ \t}])/;
/**
 * A backtick run followed (after any spaces, line breaks or `>` container marks) by `=` or `$=`: it may open an inline
 * Dataview query or script, so it always gets a zero-width space before the `=`. No exception, not even a setext `===`
 * line under a line ending in a backtick (that one then reads as text, not a heading).
 */
const INLINE_QUERY = /(?<!`)(`+)([\s>]*)(?=\$?=)/g;
/**
 * Inline HTML tags that only format text. Only bare ones stay HTML: with any attribute (style, background, …) they are text.
 * Not `<code>`: Dataview runs a code element whose text starts with `=` or `$=`, however it was written.
 */
const PLAIN_HTML_TAGS = new Set([
  "b",
  "br",
  "del",
  "details",
  "em",
  "i",
  "kbd",
  "mark",
  "s",
  "small",
  "span",
  "strong",
  "sub",
  "summary",
  "sup",
  "u"
]);
/** Tags that load, embed, run or style something: written as text wherever they appear, before the formatting rule. */
const ACTIVE_HTML =
  /<(\/?)(script|iframe|frame|frameset|object|embed|img|picture|source|video|audio|svg|math|style|link|meta|base|form|input|button|textarea|select|template|portal)\b/gi;
/** A raw HTML tag start, open or close, and its end when the tag is bare (`<sup>`, `</sup>`, `<br />`). */
const HTML_TAG = /<(\/?)([A-Za-z][A-Za-z0-9-]*)(?=[\s/>]|$)(\s*\/?>)?/g;
/** A link tag with only an `href` to a web or mail address, as the inline link guard writes it (`<a href="url">`). */
const PLAIN_LINK_TAG = /^<a href="(?:https?|mailto):[^"<>\s]*">/i;
/** Every line end a JavaScript `$`/`.` sees other than "\n" and "\r\n". */
const TOPIC_LINE_ENDS = /\r(?!\n)|[\u0085\u2028\u2029]/g;
/**
 * A topic card's line ends as neutralizeAiMarkdown reads them ("\r\n" kept), for a step that must see the same lines
 * before it (the mermaid safety check).
 */
export const topicLineEnds = (text: string): string => text.replace(TOPIC_LINE_ENDS, "\n");
/** A Markdown image start `![` (not a wiki embed), with the backslashes before it. */
const IMAGE_START = /(?<!\\)(\\*)!\[(?!\[)/g;

/** A web target of a wiki embed: a scheme or a `//host` start. */
const WEB_TARGET = /:|^\s*\/\//;

/**
 * A wiki embed stays only for a vault target (no `:` or `//`); a web one becomes a link, or, when a `!` or backslash stands
 * right before it or a picture start earlier on its line (either could join the link into a picture), or it holds a bracket or space, `!` + U+200B + `[[…]]`: text that loads
 * nothing and holds no `![` for code that looks for one. Unless `webImages`, no Markdown image stays an image either: its `!` is escaped, so it reads as `!` and a link.
 */
function neutralizeImages(text: string, webImages: boolean): string {
  const links = text.replace(
    /(?<![!\\])!\[\[([^[\]()\\`<>\s|]+)(?:\|([^[\]()\\`<>\s|]*))?\]\]/g,
    (match, target: string, alias: string | undefined, at: number) =>
      WEB_TARGET.test(target) && !text.slice(text.lastIndexOf("\n", at) + 1, at).includes("![")
        ? `[${alias || target}](${target})`
        : match
  );
  // Each other `![[` is judged alone, by its own text up to a `|`, a `]` or the line end, so no start inside another hides one.
  const embeds = links.replace(/(?<!\\)(\\*)!\[\[(?=([^\]|\n]*))/g, (match, slashes: string, target: string) =>
    slashes.length % 2 || !WEB_TARGET.test(target) ? match : `${slashes}!\u200b[[`
  );
  return webImages
    ? embeds
    : embeds.replace(IMAGE_START, (match, slashes: string) => (slashes.length % 2 ? match : `${slashes}\\![`));
}

/**
 * Web pages can steer what the model writes, and AI output is plain Markdown in the note, so nothing in it may run when
 * Obsidian shows it: a code block in a language that is not display-only becomes a plain text block, an inline Dataview
 * query or script (`= …`, `$= …`) gets a zero-width space after its backtick, raw HTML other than a bare formatting tag (so
 * any tag with a style or other attribute) and Templater tags are written as text, and a wiki embed of a web address
 * becomes a link. A Markdown image is written as `!` and a link, except for a `topicCard`: its research embeds web
 * pictures and videos on purpose (such a URL can still carry text to its host), its links may be `<a href="url">` (web
 * or mail address, no other attribute) and `</a>`, and its text-only `<` is `<` and a zero-width space. Every rule applies to every line, inside
 * code too: no fence or code span state is tracked, so none can be confused. A math command that makes MathJax load an address
 * (`\style`, `\mmlToken`, `\U`) is written as text too: a zero-width space after its backslash. That
 * does not close formulas: other commands can build those names, and a Mermaid label decodes its text before it draws a formula.
 * Idempotent.
 */
export function neutralizeAiMarkdown(text: string, options: { topicCard?: boolean } = {}): string {
  const topicCard = options.topicCard === true;
  // A topic card's `<` that would open a tag gets a zero-width space after it instead of becoming `&lt;`: no tag starts
  // that way, and it still reads as `<` inside a code block, where `&lt;` would show as it is (code samples, fetched full text).
  const lt = topicCard ? "<\u200b" : "&lt;";
  return neutralizeImages(
    neutralizeMathCommands(text)
      // Every character a JavaScript `$`/`.` treats as a line end becomes "\n", so a fence line is read whole; a topic card
      // keeps its "\r\n" (`.` stops at its "\r" too).
      .replace(topicCard ? TOPIC_LINE_ENDS : /\r\n?|[\u0085\u2028\u2029]/g, "\n")
      .replace(FENCE_LINE, (line, prefix: string, fence: string, info: string) => {
        // A closing fence has no info string; a backtick line whose info string holds a backtick is inline code.
        if (/^[ \t]*$/.test(info) || (fence.startsWith("`") && info.includes("`"))) return line;
        const language = DISPLAY_INFO.exec(info)?.[1]?.toLowerCase();
        return language && DISPLAY_FENCE_LANGUAGES.has(language) ? line : `${prefix}${fence}text`;
      })
      .replace(INLINE_QUERY, "$1$2\u200b")
      .replace(ACTIVE_HTML, `${lt}$1$2`)
      .replace(HTML_TAG, (tag, _close: string, name: string, end: string | undefined, at: number, all: string) => {
        const lower = name.toLowerCase();
        if (end !== undefined && PLAIN_HTML_TAGS.has(lower)) return tag;
        if (topicCard && lower === "a" && (end !== undefined || PLAIN_LINK_TAG.test(all.slice(at)))) return tag;
        return `${lt}${tag.slice(1)}`;
      })
      .replace(/<%/g, `${lt}%`),
    topicCard
  );
}

/** One complete tag at a position: its name, then attributes only as `name`, `name="…"` or `name='…'` (no `<` or `>` in a value). */
const TAG_AT = /<\/?[A-Za-z][A-Za-z0-9-]*(?:\s+[^\s"'<>=/]+(?:=(?:"[^"<>]*"|'[^'<>]*'))?)*\s*\/?>/y;
const BARE_OPEN = /<([A-Za-z][A-Za-z0-9-]*) *\/?>/y;
const BARE_CLOSE = /<\/([A-Za-z][A-Za-z0-9-]*) *>/y;
const LINK_OPEN = /<a href="(?:https?|mailto):[^"<>\s]*">/iy;
const AUTOLINK = /<(?:https?|mailto):[^\s"'<>\\]*>/iy;
/** An angle-bracket link destination `](<my note.md>)`: no `<`, quote, `=`, backtick or backslash inside. */
const ANGLE_DESTINATION = /<((?:https?|mailto):[^<>"'`\n]*|[^<>"'=`\\\n]+)>(?=\)|\s+["'])/iy;
const ACTIVE_NAME = new RegExp(ACTIVE_HTML.source, "i");
/** The `<` of every tag start: a letter, `/`, `!` or `?` follows. */
const TAG_START = /<(?=[A-Za-z/!?])/g;
const NOTHING_GIVEN: ReadonlySet<string> = new Set();
const FOLD_TAG = /<\/?(?:details|summary)(?=[\s/>])[^<>]*>?/iy;

function matchAt(pattern: RegExp, text: string, at: number): RegExpExecArray | null {
  pattern.lastIndex = at;
  return pattern.exec(text);
}

/** Every complete tag in `text`, each `<` read alone (an inner tag inside a broken outer one counts, a truncated one never). */
function completeTags(text: string): string[] {
  const tags: string[] = [];
  for (const start of text.matchAll(TAG_START)) {
    const tag = matchAt(TAG_AT, text, start.index ?? 0);
    if (tag) tags.push(tag[0]);
  }
  return tags;
}

/** True when the `<` at `at` opens a form that may stay as HTML (see guardGivenMedia). */
function keepsTag(text: string, at: number, given: ReadonlySet<string>, old: string | undefined): boolean {
  // A bare closing tag of any name carries no attribute and loads nothing.
  if (matchAt(BARE_CLOSE, text, at)) return true;
  const open = matchAt(BARE_OPEN, text, at);
  if (open && PLAIN_HTML_TAGS.has(open[1].toLowerCase())) return true;
  if (matchAt(LINK_OPEN, text, at) || matchAt(AUTOLINK, text, at)) return true;
  const tag = matchAt(TAG_AT, text, at)?.[0];
  if (tag && (given.has(tag) || old?.includes(tag))) return true;
  // A tag the user's own text already holds, up to its first `>` (quotes balanced, so no `>` inside a value), as it is.
  const whole = text.slice(at, text.indexOf(">", at) + 1);
  const count = (character: string): number => whole.split(character).length - 1;
  if (old && whole.length > 1 && count('"') % 2 === 0 && count("'") % 2 === 0 && old.includes(whole)) return true;
  const destination = text.slice(at - 2, at) === "](" ? matchAt(ANGLE_DESTINATION, text, at) : null;
  return !!destination && !ACTIVE_NAME.test(`<${destination[1].trim()}`);
}
/** True when the `<` at `at` of a summary would not read as text: see {@link summaryAsText}. */
function hidesText(text: string, at: number, old: string | undefined): boolean {
  // The program's own section markers are cut out of every field where it is saved.
  if (/^<!--\s*visual-agent-map:/.test(text.slice(at, at + 60))) return false;
  // A fold hides what follows it too, so it is no formatting tag here.
  const fold = matchAt(FOLD_TAG, text, at);
  if (fold) return !old?.includes(fold[0]);
  const close = matchAt(BARE_CLOSE, text, at);
  if (!close) return !keepsTag(text, at, NOTHING_GIVEN, old);
  const name = close[1].toLowerCase();
  return !PLAIN_HTML_TAGS.has(name) && name !== "a" && !old?.includes(close[0]);
}

/**
 * A summary an AI wrote, and every copy of it (the preview, the update log's line), as plain text: a tag of a web page that it
 * names (`<script>`, `<iframe>`, `<!--`) would hide the words behind it when Obsidian shows the note, so its `<` gets a
 * zero-width space behind it and reads as it was written. Bare formatting tags, links and what stands in `old` stay. `old`
 * never holds what an AI wrote there before: that is no reason to keep a tag. Code a
 * plugin would run is made text too ({@link inertCode}). Idempotent.
 */
export function summaryAsText(text: string, old?: string): string {
  const plain = inertCode(text, old);
  const changes = [...plain.matchAll(TAG_START)]
    .map(match => match.index ?? 0)
    .filter(at => hidesText(plain, at, old))
    .map(at => ({ start: at, end: at + 1, text: "<\u200b", from: at, to: at + 1 }));
  return applyChanges(plain, changes);
}

/**
 * The one picture form that may stay, as a whitelist: `![alt](dest)` or `![alt](dest "title")` on one line, ASCII spaces only
 * as separators and none right after `(`. Alt and title hold no bracket, backslash, backtick, `<`, `>`, line break or control
 * character; dest is one run of visible characters (no whitespace, control character, backslash, backtick, `<` or `>`) with
 * its parentheses balanced one level deep, or `<…>` with the same limits but ASCII spaces allowed. Anything else that starts
 * with `![` is written as text, so no other parser reading is ever relied on.
 */
const INLINE_IMAGE =
  /!\[([^\][\\`<>\p{Cc}\u2028\u2029]{0,500})\]\((<(?:[^\s<>\\`\p{Cc}]| ){1,1000}>|(?:[^()\s\\`<>\p{Cc}]|\([^()\s\\`<>\p{Cc}]*\))+)(?: +("[^"\][\\`<>\p{Cc}\u2028\u2029]*"|'[^'\][\\`<>\p{Cc}\u2028\u2029]*'))? *\)/uy;
/** Any `![`, with the backslashes before it (the wiki-embed case is decided by the guard itself). */
const ANY_IMAGE_START = /(?<!\\)(\\*)!\[/g;
/** A complete `![[target]]` embed: no bracket, backslash (but the table form `\|`), backtick, `<` or line break inside. */
const WIKI_AT = /!\[\[(?:[^\][\\`<\p{Cc}\u2028\u2029]|\\\|)*\]\]/uy;
/** A mark inside a `![[…]]` embed that can cut it. */
const EMBED_CUTTER = /==|\*|~~|%%|\$|\^\[/;
/** A character that a parser may read as something else inside an address (escape, code span, tag, entity). */
const AMBIGUOUS = /[\\`<]|&(?:#\w+|\w+);/;

/** The clean inline image that starts at `at` (a `!`): its text and its address without `<>`; null when it is not one. */
function inlineImageAt(text: string, at: number): { construct: string; address: string; title: string } | null {
  INLINE_IMAGE.lastIndex = at;
  const image = INLINE_IMAGE.exec(text);
  if (!image) return null;
  const angled = image[2].startsWith("<");
  const address = angled ? image[2].slice(1, -1) : image[2];
  // A `<…>` address with a space is a vault name only: no web address, however it is written.
  if (angled && address.includes(" ") && (!vaultAddress(address) || address.includes("//"))) return null;
  return AMBIGUOUS.test(address) ? null : { construct: image[0], address: address.trim(), title: image[3] ?? "" };
}

/** A mark in an address that Obsidian reads as the start or end of a span (highlight, emphasis, strike, comment, math, table cell, footnote, bracket). */
const ADDRESS_CUTTER = /\*|==|~~|%%|\$|\||\^|[[\]]/;
/** A mark in a title that may open or close a span. */
const TITLE_CUTTER = /[*_=~|$%^]/;
/** An underscore that is not between two letters or digits: it may open or close emphasis. */
const EDGE_UNDERSCORE = /(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/u;

/**
 * True when another mark in the paragraph could cut the picture at `start` (so a link definition anywhere would turn the
 * cut-off `![alt]` into a reference picture): a mark in its address or title, or an underscore at the edge of a word in its
 * address while any earlier underscore of the paragraph (outside the pictures kept before) could open emphasis that closes in it (Obsidian
 * lets an underscore inside a word open one too).
 */
function cuttable(
  text: string,
  start: number,
  image: { address: string; title: string },
  kept: readonly [number, number][]
): boolean {
  if (ADDRESS_CUTTER.test(image.address) || TITLE_CUTTER.test(image.title)) return true;
  if (!EDGE_UNDERSCORE.test(image.address)) return false;
  const from = paragraphStart(text, start);
  let before = "";
  let at = from;
  for (const [begin, end] of kept)
    if (begin >= from && end <= start) {
      before += text.slice(at, begin) + ")";
      at = end;
    }
  return (before + text.slice(at, start)).includes("_");
}

/** True when `part` is in `text` at a place a backslash does not escape (an escaped `\![x](u)` is not the live `![x](u)`; `!` + U+200B + `[x](u)` does not hold `![x](u)` at all). */
function hasLive(text: string, part: string): boolean {
  for (let at = text.indexOf(part); at >= 0; at = text.indexOf(part, at + 1)) {
    let slashes = 0;
    while (text[at - 1 - slashes] === "\\") slashes++;
    if (slashes % 2 === 0) return true;
  }
  return false;
}

/**
 * What the program itself gave an AI run to read, as the set `guardGivenMedia` trusts. `typed` is text the user wrote (their
 * words, the task, the addresses a search returned): every web address in it counts. `notes` is text an AI may have written
 * (a card's note, a reference document, a chat file): an address counts only where it is already a live picture there, so a
 * picture an earlier run wrote as text (`!\u200b[x](url)`, or the older `\![x](url)`) or a plain link is never promoted back. A Wikimedia thumbnail form of
 * each address and every picture tag written as such are in the set too. Never pass text a model wrote in this run (a reply,
 * condensed findings).
 */
export function mediaGiven(
  typed: readonly (string | undefined)[],
  notes: readonly (string | undefined)[] = []
): Set<string> {
  const given = new Set<string>();
  const add = (url: string): void => {
    given.add(url);
    given.add(wikimediaThumbnail(url));
  };
  for (const text of typed) {
    if (!text) continue;
    for (const url of webUrlsIn(text)) add(url);
    for (const tag of completeTags(text)) given.add(tag);
  }
  for (const text of notes) {
    if (!text) continue;
    for (const match of text.matchAll(ANY_IMAGE_START)) {
      if (match[1].length % 2) continue;
      const image = inlineImageAt(text, (match.index ?? 0) + match[1].length);
      if (image) add(image.address);
    }
    for (const tag of completeTags(text)) given.add(tag);
  }
  return given;
}

/** The only host whose picture address stays without being given: its request log is not readable by a page's author. */
function plainWikimedia(address: string): boolean {
  if (/[?#@&\\\s]/.test(address)) return false;
  try {
    const url = new URL(address);
    return (
      url.protocol === "https:" &&
      url.hostname === "upload.wikimedia.org" &&
      url.port === "" &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

/** A vault picture: no scheme, not `//host`, no entity or backslash (either could write a `:` or a second slash). */
const vaultAddress = (address: string): boolean => !/[:\\]|&[#\w]+;|^\s*(?:\/\/|&)/.test(address);

/** A picture address that may load: a vault picture, a given address, a YouTube address or a plain Wikimedia path. */
const allowedAddress = (address: string, given: ReadonlySet<string>): boolean =>
  vaultAddress(address) || given.has(address) || youtubeVideoId(address) !== null || plainWikimedia(address);

/** A reference-style picture: full `![a][r]`, collapsed `![r][]` or shortcut `![r]`; its labels hold no bracket, backslash, backtick, `<`, `>` or control character. */
const REFERENCE_IMAGE = /!\[([^\][\\`<>\p{Cc}]*)\](?:\[([^\][\\`<>\p{Cc}]*)\])?/uy;
const BLANK_LINE = /\n[ \t]*\n/;

/** The paragraphs of `text`: runs of whole lines between blank lines. */
const paragraphsOf = (text: string): string[] => text.split(new RegExp(BLANK_LINE, "g"));

/** The paragraph of `text` that holds `at`. */
function paragraphAt(text: string, at: number): string {
  let start = 0;
  for (const gap of text.slice(0, at).matchAll(new RegExp(BLANK_LINE, "g"))) start = (gap.index ?? 0) + gap[0].length;
  const stop = new RegExp(BLANK_LINE, "g");
  stop.lastIndex = at;
  const end = stop.exec(text);
  return text.slice(start, end ? end.index : text.length);
}

/** The end of the next line after the one that ends at `lineEnd` that is not blank (the text end when none). */
function nextLineEnd(text: string, lineEnd: number): number {
  for (let at = lineEnd; ;) {
    const newline = text.indexOf("\n", at + 1);
    const end = newline < 0 ? text.length : newline;
    if (end >= text.length || text.slice(at + 1, end).trim()) return end;
    at = end;
  }
}

function paragraphStart(text: string, at: number): number {
  const breaks = [...text.slice(0, at).matchAll(/\n[ \t]*\n/g)];
  const last = breaks[breaks.length - 1];
  return last ? last.index + last[0].length : 0;
}

/** The end of the paragraph that holds `at` (the first blank line after it, or the end of the text). */
function paragraphEnd(text: string, at: number): number {
  const stop = new RegExp(BLANK_LINE, "g");
  stop.lastIndex = at;
  const end = stop.exec(text);
  return end ? end.index : text.length;
}

/** The index after the bracket that closes the one opened just before `at`, nesting counted, within `limit`; -1 when none. */
function closeAfter(text: string, at: number, open: string, close: string, limit: number): number {
  let depth = 1;
  for (let i = at; i < limit; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === open) depth++;
    else if (text[i] === close && --depth === 0) return i + 1;
  }
  return -1;
}

/** Where the picture that starts at `start` (a `!`) ends: its `![alt]` and the `(…)` or `[…]` after it; the paragraph end when it never closes. */
function pictureEnd(text: string, start: number): number {
  const limit = paragraphEnd(text, start);
  WIKI_AT.lastIndex = start;
  const embed = WIKI_AT.exec(text);
  if (embed) {
    // A `(…)`, `[…]` or `:` right after it belongs to the construct: an edit that writes it is judged with the embed.
    const after = start + embed[0].length;
    if (text[after] === ":") return after + 1;
    if (text[after] !== "(" && text[after] !== "[") return after;
    const group = closeAfter(text, after + 1, text[after], text[after] === "(" ? ")" : "]", limit);
    return group < 0 ? limit : group;
  }
  const alt = closeAfter(text, start + 2, "[", "]", limit);
  if (alt < 0) return limit;
  const after = text[alt];
  const end =
    after === "("
      ? closeAfter(text, alt + 1, "(", ")", limit)
      : after === "["
        ? closeAfter(text, alt + 1, "[", "]", limit)
        : alt;
  return end < 0 ? limit : end;
}

/** Where the tag that starts at `at` (a `<`) ends: after its first `>`, or the paragraph end when it never closes. */
function tagEnd(text: string, at: number): number {
  const limit = paragraphEnd(text, at);
  const close = text.indexOf(">", at);
  return close >= 0 && close < limit ? close + 1 : limit;
}

/** `a[0` before its `]`: a definition's `[` opens a block, so one right after a letter or digit is never one (Python `if a[0]:`). */
const CODE_INDEX = /[\p{L}\p{N}_]\[[^[\]\\]*$/u;

/**
 * Where the math command that starts at `at` (its backslash) ends: after the `{…}` and `[…]` groups that follow it (for `\U` also
 * the letters between them, as in `\U{5C}style{…}`); the paragraph end when a group never closes.
 */
function mathCommandEnd(text: string, at: number, name: string): number {
  const limit = paragraphEnd(text, at);
  let end = at + 1 + name.length;
  for (;;) {
    let next = end;
    while (text[next] === " ") next++;
    const open = text[next];
    if (open === "{" || open === "[") {
      const close = closeAfter(text, next + 1, open, open === "{" ? "}" : "]", limit);
      if (close < 0) return limit;
      end = close;
    } else if (name === "U" && /[A-Za-z]/.test(open ?? "")) {
      while (/[A-Za-z]/.test(text[next] ?? "")) next++;
      end = next;
    } else return end;
  }
}

/** Every change the guard makes to `text`, each with the construct it belongs to (see {@link guardGivenMedia}). */
function guardChanges(text: string, given: ReadonlySet<string>, old: string | undefined): TextChange[] {
  const changes: TextChange[] = [];
  const keptPictures: [number, number][] = [];
  for (const match of text.matchAll(ANY_IMAGE_START)) {
    if (match[1].length % 2) continue;
    const start = (match.index ?? 0) + match[1].length;
    WIKI_AT.lastIndex = start;
    const embed = WIKI_AT.exec(text);
    // An empty `![[]]` is no embed to Obsidian: its target runs on to a later `]]`.
    const cutEmbed = !!embed && (EMBED_CUTTER.test(embed[0]) || !embed[0].slice(3, -2).trim());
    const webEmbed = !!embed && WEB_TARGET.test(embed[0].slice(3, -2).split("|")[0]);
    if (embed && !cutEmbed && !webEmbed && !/[([:]/.test(text[start + embed[0].length] ?? "")) continue;
    const image = cutEmbed || webEmbed ? null : inlineImageAt(text, start);
    let keep: boolean;
    if (image) {
      keep = allowedAddress(image.address, given) && !cuttable(text, start, image, keptPictures);
      if (keep) keptPictures.push([start, start + image.construct.length]);
      else keep = !!old && hasLive(old, image.construct);
    } else if (webEmbed && !cutEmbed && embed && !/[([:]/.test(text[start + embed[0].length] ?? ""))
      keep = !!old && hasLive(old, embed[0]);
    else {
      const reference = old ? matchAt(REFERENCE_IMAGE, text, start) : null;
      const after = text[start + (reference?.[0].length ?? 0)];
      // A reference picture of the user's stays when it is verbatim in `old`; every other form only when its whole paragraph is.
      keep =
        !!old &&
        (reference && !(reference[2] === undefined && (after === "(" || after === "["))
          ? hasLive(old, reference[0])
          : paragraphsOf(old).includes(paragraphAt(text, start)));
    }
    if (!keep)
      changes.push({
        start,
        end: start + 1,
        // `!` + U+200B, like the `<` of a blocked tag: no `![` is left in the text, so no code that looks for a picture (the preview, a
        // proofread, an export) can read it as one, and a backslash removed by an edit cannot wake it.
        text: "!\u200b",
        from: start,
        to: image ? start + image.construct.length : pictureEnd(text, start)
      });
  }
  for (const start of text.matchAll(TAG_START)) {
    const at = start.index ?? 0;
    if (keepsTag(text, at, given, old)) continue;
    changes.push({ start: at, end: at + 1, text: "<\u200b", from: at, to: tagEnd(text, at) });
  }
  // A math command that makes MathJax load an address is written as text unless the user's old text holds the same piece.
  const livePieces = (source: string): string[] =>
    [...source.matchAll(ACTIVE_MATH_COMMAND)].map(match =>
      source.slice(match.index ?? 0, mathCommandEnd(source, match.index ?? 0, match[0].slice(1)))
    );
  const oldPieces = new Set(old === undefined ? [] : livePieces(old));
  for (const match of text.matchAll(ACTIVE_MATH_COMMAND)) {
    const at = match.index ?? 0;
    const to = mathCommandEnd(text, at, match[0].slice(1));
    if (oldPieces.has(text.slice(at, to))) continue;
    changes.push({ start: at + 1, end: at + 1, text: "\u200b", from: at, to });
  }
  const oldLines = old === undefined ? null : new Set(old.split("\n"));
  // A link definition can give a reference-style picture its address: no `]:` is ever written as one (a footnote `[^name]:` at a line start is not a link definition, nor is an index such as `if a[0]:`).
  for (let lineStart = 0; lineStart <= text.length;) {
    const newline = text.indexOf("\n", lineStart);
    const lineEnd = newline < 0 ? text.length : newline;
    const line = text.slice(lineStart, lineEnd);
    const skip = /^\[\^[A-Za-z0-9_-]+\]:/.exec(line)?.[0].length ?? 0;
    // A whole line of the user's old text with an address on it stays (its label is on this line).
    const oldLine = !!oldLines?.has(line) && line.indexOf("[") >= 0;
    for (let at = line.indexOf("]:", skip); at >= 0; at = line.indexOf("]:", at + 2))
      if (!CODE_INDEX.test(line.slice(0, at)) && !(oldLine && line.slice(at + 2).trim()))
        changes.push({
          start: lineStart + at,
          end: lineStart + at + 2,
          text: "]\\:",
          // The label may start on an earlier line and the address may stand on the next one.
          from: line.lastIndexOf("[", at) >= 0 ? lineStart : paragraphStart(text, lineStart),
          to: line.slice(at + 2).trim() ? lineEnd : nextLineEnd(text, lineEnd)
        });
    if (newline < 0) break;
    lineStart = newline + 1;
  }
  return changes;
}

/**
 * AI Markdown that may load a picture when Obsidian shows it can carry text to a host the page's author reads
 * (`![x](https://host/?q=private)`). In a run that held private documents, a web picture stays a picture only when it is a
 * clean inline image (see INLINE_IMAGE) and its exact address is in `given`, or it is a YouTube address, or a plain
 * `https://upload.wikimedia.org/` path; a vault picture stays. Every other `![` (also a reference-style, multi-line, `![[a] b](…)`
 * or entity-encoded one) is written `!` + U+200B + `[` (no `![` is left in it), a web wiki embed becomes a link, and every other HTML tag but a bare formatting tag
 * or a plain link (`<img …>`, `<span style=…>`) that is not in `given` verbatim gets a zero-width space after its `<`. Every
 * `]:` is written `]\:` (a footnote `[^name]:` at a line start excepted), so no link definition of AI text gives any picture an
 * address, whatever the rest of the text holds. `old`, when set, is the text an edit starts from: a live picture, embed or tag
 * written there already (and, for a form this parser does not read, its whole paragraph) stays.
 */
export function guardGivenMedia(text: string, given: ReadonlySet<string>, old?: string): string {
  return applyChanges(text, guardChanges(text, given, old));
}

/**
 * An edit of a user's file: `next` is the text after the edit and [from, to) what the edit wrote. The guard changes only
 * characters inside that range, by the rules of {@link guardGivenMedia} (`old` is the text before the edit). A construct the edit
 * does not touch stays as it is, whatever form it has. A picture, tag or link definition that starts before the range and
 * reaches into it, or that the edit completes, is judged on the result; when it would have to change outside the range the
 * edit is not made: null, never a half-written result.
 */
export function guardEditedRange(
  next: string,
  from: number,
  to: number,
  given: ReadonlySet<string>,
  old: string
): string | null {
  const inside: TextChange[] = [];
  // Outside its range an edit may leave only what was already live in the old text: one that wakes something (the `\\` before a
  // blocked `![` deleted, say) is refused.
  const live = new Set(guardChanges(old, given, undefined).map(change => old.slice(change.from, change.to)));
  for (const change of guardChanges(next, given, old)) {
    if (change.start >= from && change.end <= to) inside.push(change);
    else if ((change.from < to && change.to > from) || !live.has(next.slice(change.from, change.to))) return null;
  }
  for (const change of codeChanges(next, old, { from, to })) {
    if (change.start < from || change.end > to) return null;
    inside.push(change);
  }
  return applyChanges(next, inside);
}

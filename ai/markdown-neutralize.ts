import { wikimediaThumbnail } from "../core/image-candidates";
import { youtubeVideoId } from "../core/video-embeds";
import { webUrlsIn } from "../core/web-sources";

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
const FENCE_LINE = /^((?:[ \t]*>|[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+)*[ \t]*)(`{3,}|~{3,})(.*)$/gm;
/**
 * The only info strings kept: a display language as the first word, after ASCII spaces only (any other leading space,
 * such as a no-break space, is not trusted to be read the same way by every plugin).
 */
const DISPLAY_INFO = /^[ \t]*\{?[ \t]*([A-Za-z0-9+#.-]+)(?=$|[ \t}])/;
/**
 * A backtick run followed (after any spaces, line breaks or `>` container marks) by `=` or `$=`: it may open an inline
 * Dataview query or script, so it always gets a zero-width space before the `=`. No exception, not even a setext `===`
 * line under a line ending in a backtick (that one then reads as text, not a heading).
 */
const INLINE_QUERY = /(`+)([\s>]*)(?=\$?=)/g;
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
/** A `![[…]]` embed. */
const WIKI_EMBED = /!\[\[([^\]\n]*)\]\]/g;
/** A Markdown image start `![` (not a wiki embed), with the backslashes before it. */
const IMAGE_START = /(\\*)!\[(?!\[)/g;

/**
 * A wiki embed stays only for a vault target (no `:` or `//`); any other becomes a link. Unless `webImages`, no Markdown
 * image stays an image either: its `!` is escaped, so it reads as `!` and a link and loads nothing.
 */
function neutralizeImages(text: string, webImages: boolean): string {
  const embeds = text.replace(WIKI_EMBED, (match, inner: string) => {
    const [target, ...alias] = inner.split("|");
    return /:|^\s*\/\//.test(target) ? `[${alias.join("|") || target.trim()}](${target.trim()})` : match;
  });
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
 * code too: no fence or code span state is tracked, so none can be confused. Idempotent.
 */
export function neutralizeAiMarkdown(text: string, options: { topicCard?: boolean } = {}): string {
  const topicCard = options.topicCard === true;
  // A topic card's `<` that would open a tag gets a zero-width space after it instead of becoming `&lt;`: no tag starts
  // that way, and it still reads as `<` inside a code block, where `&lt;` would show as it is (code samples, fetched full text).
  const lt = topicCard ? "<\u200b" : "&lt;";
  return neutralizeImages(
    text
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

/** A tag that loads a picture, sound, video or page; kept only when the very same tag is in the material the program gave. */
const MEDIA_TAG = /<(?:img|picture|source|video|audio|iframe|frame|embed|object|svg|link)\b[^>]*>/gi;
/** One inline image, `![alt](dest "title")`, read from the `!`: the destination in angle brackets or one run (one level of parentheses). */
const INLINE_IMAGE =
  /!\[[^\]\n[]{0,500}\]\(\s*(<[^>\n]{1,1000}>|(?:[^()\s]|\([^()\s]*\))+)(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)/y;

/**
 * What the program itself gave an AI run to read (the card's own text, the user's words, the original documents, the addresses
 * its search returned), as the set `guardGivenMedia` trusts: every web address in the texts (and the Wikimedia thumbnail form of
 * each) and every picture or embed tag in them, verbatim. Never pass text a model wrote (a reply, condensed findings): an
 * injected address would be laundered into "given".
 */
export function mediaGiven(texts: readonly (string | undefined)[]): Set<string> {
  const given = new Set<string>();
  for (const text of texts) {
    if (!text) continue;
    for (const url of webUrlsIn(text)) {
      given.add(url);
      given.add(wikimediaThumbnail(url));
    }
    for (const tag of text.match(MEDIA_TAG) ?? []) given.add(tag);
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

/**
 * AI Markdown that may load a picture when Obsidian shows it can carry text to a host the page's author reads
 * (`![x](https://host/?q=private)`). In a run that held private documents, a web picture stays a picture only when its exact
 * address is in `given`, or it is a YouTube address, or it is a plain `https://upload.wikimedia.org/` path; a vault picture stays.
 * Every other `![` is written `\![` (so a reference-style, multi-line or entity-encoded one loads nothing), a web wiki embed
 * becomes a link, and a loading HTML tag (`<img …>`) that is not in `given` verbatim gets a zero-width space after its `<`.
 * `old`, when set, is the text an edit starts from: a picture or tag written there already is left alone.
 */
export function guardGivenMedia(text: string, given: ReadonlySet<string>, old?: string): string {
  const allowed = (address: string): boolean => {
    const bare = address.trim().replace(/^<(.*)>$/s, "$1");
    return vaultAddress(bare) || given.has(bare) || youtubeVideoId(bare) !== null || plainWikimedia(bare);
  };
  const guarded = text
    .replace(WIKI_EMBED, (match, inner: string) => {
      const [target, ...alias] = inner.split("|");
      return /:|^\s*\/\//.test(target) ? `[${alias.join("|") || target.trim()}](${target.trim()})` : match;
    })
    .replace(IMAGE_START, (match, slashes: string, at: number, whole: string) => {
      if (slashes.length % 2) return match;
      INLINE_IMAGE.lastIndex = at + slashes.length;
      const image = INLINE_IMAGE.exec(whole);
      return image && (allowed(image[1]) || old?.includes(image[0])) ? match : `${slashes}\\![`;
    })
    .replace(MEDIA_TAG, tag => (given.has(tag) || old?.includes(tag) ? tag : `<\u200b${tag.slice(1)}`));
  return guarded;
}

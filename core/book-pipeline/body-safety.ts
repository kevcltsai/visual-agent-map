/**
 * The safety rules for a chapter body that holds model or web text: cleaning (tags, links, pictures), the public-address rule and
 * the exit checks run before a write. Pure string functions.
 */
import { safeHref as safeLinkHref } from "./proof";
import { escapeMarkdownText, unescapeMarkdownText } from "./text";
import { residualMarkerLines } from "./image-slots";
import { fencedLines, neutralizeText } from "./note-sections";

const DEFINITION = /^ {0,3}\[([^\]\n]+)\]:[ \t]*(?:<([^>\n]*)>|(\S+))[^\n]*(?:\n|$)/gm;
const WIKI_TARGET = /^[^[\]()!<>\r\n\\]+$/;
const SCHEME = /^\s*(?:[a-z][a-z0-9+.-]*:|\/\/)/i;
const frontmatterLength = (content: string): number =>
  /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(content)?.[0].length ?? 0;
const labelOf = (value: string): string => value.trim().replace(/\s+/g, " ").toLowerCase();
/** The target of a markdown link in angle brackets, `](<https://…>)`: written without them when {@link safeLinkHref} allows the address, so no `<` has to pass the cleaning. */
const CITATION = /\]\(<(https:[^<>\s]*)>\)/gi;
/** Every tag or comment start (also a `<` ending a chunk, which an image follows) becomes `&lt;`; only the note's own section markers (an exact comment with no payload) stay. */
const neutralize = (text: string): string =>
  text
    .replace(CITATION, (whole: string, raw: string) => {
      const href = safeLinkHref(raw);
      return href ? `](${href})` : whole;
    })
    .replace(/<(?=[A-Za-z/!?]|$)(?!!-- visual-agent-map:(?:detail|references|plan):(?:start|end) -->)/g, "&lt;");
/**
 * The machine line of a stored proof record (`<!-- book-proof:v1 {json} -->`, also as a `> ` quote line of the callout) must pass the
 * body cleaning byte for byte: a rerun's author step keeps the old records, and neutralize would turn their `<` into `&lt;`.
 * Only a line that is one comment with a JSON payload holding no `<` and no `-->` is held back; any other `<!--` is cleaned as before.
 */
const PROOF_LINE = /^(?:[ \t]{0,3}>[ \t]?)?<!-- book-proof:v1 (\{[^<]*\}) -->$/;
export function holdProofLines(
  content: string,
  known: ReadonlySet<string>
): { text: string; restore: (cleaned: string) => string } {
  const held: string[] = [];
  const token = `VAMPROOFLINE${Math.random().toString(36).slice(2)}X`;
  const text = content
    .split("\n")
    .map(line => {
      const m = PROOF_LINE.exec(line.replace(/\r$/, ""));
      // Only a line that was already in the card before the author ran: a record the author wrote is model text, never a stored proof.
      if (!m || m[1].includes("-->") || !known.has(line)) return line;
      try {
        JSON.parse(m[1]);
      } catch {
        return line;
      }
      held.push(line);
      return `${token}${held.length - 1}X`;
    })
    .join("\n");
  return {
    text,
    restore: cleaned => cleaned.replace(new RegExp(`${token}(\\d+)X`, "g"), (_, i: string) => held[Number(i)])
  };
}
/**
 * A strict source anchor `<a href="https://…">text</a>` (each `<`, `>` and `"` also as its entity, decoded one level only), with
 * `href` as the only attribute, one line, no tag inside. Anything else (another attribute, a nested or unclosed tag, `javascript:`,
 * `http:`, a doubled entity) does not match and stays plain text for the cleaning that follows.
 */
const ANCHOR =
  /(?:<|&lt;)a[ \t]+href=(?:"|&quot;)([^"<>\n]*?)(?:"|&quot;)[ \t]*(?:>|&gt;)([^<>\n]*?)(?:<|&lt;)\/a[ \t]*(?:>|&gt;)/gi;
/** The inline code spans of a line (a backtick run to the same run), as start and end. */
const codeSpans = (line: string): Array<[number, number]> =>
  [...line.matchAll(/(`+)(?!`).+?(?<!`)\1(?!`)/g)].map(m => [m.index, m.index + m[0].length]);
/** A link whose text is in double brackets, `[[text]](https://…)` (a note link to Obsidian): the address has no space, `<`, `>` or quote, one level of parentheses at most. */
const DOUBLE_BRACKET_LINK = /\[\[([^[\]\n]+)\]\]\((https:\/\/(?:[^()\s<>"]|\([^()\s<>"]*\))+)\)/gi;
/** An https address in angle brackets (`<https://…>`), not the target of a link (`](<…>)`) or a definition (`]: <…>`) and not escaped. */
const AUTOLINK = /(?<!\]\(|\]:[ \t]*|\\)<(https:\/\/[^<>\s"'`]+)>/gi;
/**
 * R1-6: the body (after the frontmatter) with every strict https anchor (and every {@link AUTOLINK}) written as the markdown link `[text](href)`: the address
 * must pass {@link safeLinkHref}, the text is escaped plain text, and a space goes before the link when a `!` or `\` precedes it (so
 * it can never become an image or an escape). The caller runs the picture scan and the tag cleaning on the result.
 */
export function convertSourceAnchors(content: string): string {
  const at = frontmatterLength(content);
  const lines = content.slice(at).split("\n");
  const fenced = fencedLines(lines);
  return (
    content.slice(0, at) +
    lines
      .map((line, index) => {
        if (fenced[index]) return line;
        // Inline code spans (a backtick run to the same run) are shown as written, so an anchor inside one stays.
        const spans = codeSpans(line);
        const anchored = line.replace(
          ANCHOR,
          (whole: string, rawHref: string, rawText: string, offset: number, all: string) => {
            if (spans.some(([from, to]) => offset >= from && offset < to)) return whole;
            if (/&(?:lt|gt|quot);/i.test(rawText) || /&(?:lt|gt|quot);/i.test(rawHref.replace(/&amp;/g, "")))
              return whole;
            const href = safeLinkHref(rawHref.replace(/&amp;/g, "&"));
            const text = escapeMarkdownText(rawText.replace(/&amp;/g, "&"), 200);
            if (!href || !text) return whole;
            // Nested: an earlier anchor on this line is still open, so this one sits inside it.
            const prefix = all.slice(0, offset);
            if ((prefix.match(/(?:<|&lt;)a[ \t]/gi)?.length ?? 0) > (prefix.match(/(?:<|&lt;)\/a/gi)?.length ?? 0))
              return whole;
            const before = all[offset - 1];
            return `${before === "!" || before === "\\" ? " " : ""}[${text}](${href})`;
          }
        );
        const shown = codeSpans(anchored);
        const linked = anchored.replace(
          DOUBLE_BRACKET_LINK,
          (whole: string, rawText: string, rawHref: string, offset: number, all: string) => {
            if (shown.some(([from, to]) => offset >= from && offset < to)) return whole;
            if (all[offset - 1] === "!" || all[offset - 1] === "\\") return whole;
            const href = safeLinkHref(rawHref);
            const text = escapeMarkdownText(rawText, 200);
            return href && text ? `[${text}](${href})` : whole;
          }
        );
        const after = codeSpans(linked);
        return linked.replace(AUTOLINK, (whole: string, raw: string, offset: number, all: string) => {
          if (after.some(([from, to]) => offset >= from && offset < to)) return whole;
          const prefix = all.slice(0, offset);
          // Inside the words of another link it stays text.
          if (prefix.lastIndexOf("[") > prefix.lastIndexOf("]")) return whole;
          const href = safeLinkHref(raw);
          const text = escapeMarkdownText(raw, 200);
          return href && text ? `${all[offset - 1] === "!" ? " " : ""}[${text}](${href})` : whole;
        });
      })
      .join("\n")
  );
}
const NO_PICTURE = "無圖：";
const PICTURE_REASONS: Record<string, [string, string]> = {
  unsafe: ["網址不安全", "unsafe address"],
  load_failed: ["無法載入", "could not load"],
  empty: ["空圖", "empty image"],
  timeout: ["逾時", "timed out"],
  aborted: ["已中止", "aborted"]
};
/** The "no picture" line for a probe reason code (a known code in the output language; anything else is escaped text). */
export function noPicture(language: string, reason: string): string {
  const known = Object.prototype.hasOwnProperty.call(PICTURE_REASONS, reason) ? PICTURE_REASONS[reason] : undefined;
  const zh = /^zh/i.test(language);
  const text = known ? known[zh ? 0 : 1] : escapeMarkdownText(reason, 60) || (zh ? "載入失敗" : "load failed");
  return zh ? `${NO_PICTURE}${text}` : `No picture: ${text}`;
}
/**
 * The one name rule for a public web host, for body images and picture requests alike (a front guard: an `<img>` that follows a redirect to an inner address is not stopped here). Refuses IP literals
 * (WHATWG parsing has already turned decimal / octal / hex forms into dotted IPv4), localhost, hosts ending in local, internal or lan, a one-label host,
 * credentials and a port other than 443.
 */
export function isPublicHost(url: URL): boolean {
  if (url.username || url.password || (url.port && url.port !== "443")) return false;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host || host.includes("@") || host.startsWith("[") || /^[\d.]+$/.test(host) || !host.includes(".")) return false;
  if (/^(0x[0-9a-f]*|\d+)(\.(0x[0-9a-f]*|\d+))*$/.test(host)) return false;
  return !/(^|[.])(localhost|local|internal|lan)$/.test(host);
}

/** An address that may be probed and written back: no whitespace, backslash, `<` or `>`; `new URL()` parses it as https with balanced parentheses. */
export function safeHref(raw: string): string | undefined {
  if (!raw || /[\s\\<>\p{Cc}]/u.test(raw)) return undefined;
  let href: string;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || !isPublicHost(url)) return undefined;
    href = url.href;
  } catch {
    return undefined;
  }
  let depth = 0;
  for (const c of href) {
    if (c === "(") depth++;
    else if (c === ")" && --depth < 0) return undefined;
  }
  return depth === 0 ? href : undefined;
}
type Resolve = (href: string) => string | undefined;
/** Parses an inline destination starting right after `(`; undefined when the form is not the plain `url "title"` shape. */
function inlineTarget(text: string, from: number): { raw: string; end: number } | undefined {
  let p = from;
  while (text[p] === " " || text[p] === "\t") p++;
  let raw: string;
  if (text[p] === "<") {
    const q = text.indexOf(">", p + 1);
    if (q < 0) return undefined;
    raw = text.slice(p + 1, q);
    if (/[\n<]/.test(raw)) return undefined;
    p = q + 1;
  } else {
    const start = p;
    let depth = 0;
    while (p < text.length && !/\s/.test(text[p])) {
      if (text[p] === "\\") p++;
      else if (text[p] === "(") depth++;
      else if (text[p] === ")" && depth-- === 0) {
        depth = 0;
        break;
      }
      p++;
    }
    raw = text.slice(start, p);
  }
  while (text[p] === " " || text[p] === "\t") p++;
  const quote = text[p] === '"' ? '"' : text[p] === "'" ? "'" : text[p] === "(" ? ")" : "";
  if (quote) {
    const q = text.indexOf(quote, p + 1);
    if (q < 0 || /\n/.test(text.slice(p, q))) return undefined;
    p = q + 1;
    while (text[p] === " " || text[p] === "\t") p++;
  }
  return text[p] === ")" ? { raw, end: p + 1 } : undefined;
}

/** Rebuilds every image of one stretch of plain text: whatever is understood is rewritten to the standard form (or a "no picture" line), whatever is not loses its `!`. */
function rebuildImages(text: string, defs: Map<string, string>, used: Set<string>, resolve: Resolve): string {
  let out = "";
  let plain = 0;
  let i = 0;
  const unsupported = (at: number): void => {
    out += neutralize(text.slice(plain, at)) + `${NO_PICTURE}形式不支援`;
    i = at + 1;
    plain = i;
  };
  for (let at = text.indexOf("![", i); at >= 0; at = text.indexOf("![", i)) {
    if (text[at + 2] === "[") {
      const end = text.indexOf("]]", at + 3);
      const target = end < 0 ? "" : text.slice(at + 3, end);
      if (end < 0 || !WIKI_TARGET.test(target) || SCHEME.test(target)) {
        unsupported(at);
        continue;
      }
      out += neutralize(text.slice(plain, at)) + `![[${target}]]`;
      i = end + 2;
      plain = i;
      continue;
    }
    let j = at + 2;
    while (j < text.length && text[j] !== "]" && text[j] !== "[" && text[j] !== "\n") j += text[j] === "\\" ? 2 : 1;
    if (text[j] !== "]") {
      unsupported(at);
      continue;
    }
    const alt = text.slice(at + 2, j);
    let raw: string | undefined;
    let end = j + 1;
    if (text[end] === "(") {
      const target = inlineTarget(text, end + 1);
      raw = target?.raw;
      end = target?.end ?? -1;
    } else {
      let label = alt;
      if (text[end] === "[") {
        const q = text.indexOf("]", end + 1);
        const inner = q < 0 ? "" : text.slice(end + 1, q);
        if (q < 0 || /[[\n]/.test(inner)) end = -1;
        else {
          if (inner.trim()) label = inner;
          end = q + 1;
        }
      }
      if (end >= 0) {
        const key = labelOf(label);
        raw = defs.get(key);
        if (raw !== undefined) used.add(key);
      }
    }
    if (end < 0 || raw === undefined) {
      unsupported(at);
      continue;
    }
    const href = safeHref(raw);
    const failure = href ? resolve(href) : `${NO_PICTURE}網址不安全`;
    out += neutralize(text.slice(plain, at));
    out += failure ?? `![${escapeMarkdownText(unescapeMarkdownText(alt), 200)}](${href})`;
    i = end;
    plain = i;
  }
  return out + neutralize(text.slice(plain));
}

/**
 * Allow-list rebuild of a note's body (the frontmatter stays as it is). Code is not exempt: in the whole body
 * every image (inline, reference or `![[...]]`) is parsed conservatively and written again in the standard form `![alt](href)`
 * (https only, address from `new URL()`, title dropped), or becomes a "no picture" line when `resolve(href)` gives a reason, the
 * address is not https or the form is not understood; the definition lines that reference images used are removed; every HTML tag
 * or comment start `<` becomes `&lt;` (only the app's own section markers stay). Nothing of the original image text is kept.
 * {@link unsafeBody} then checks the result.
 */
function rebuildBody(content: string, resolve: Resolve): string {
  const at = frontmatterLength(content);
  const body = content.slice(at);
  const defs = new Map<string, string>();
  for (const m of body.matchAll(DEFINITION)) {
    const label = labelOf(m[1]);
    if (!defs.has(label)) defs.set(label, m[2] ?? m[3] ?? "");
  }
  const used = new Set<string>();
  rebuildImages(body, defs, used, resolve);
  const text = body.replace(DEFINITION, (line, label: string) => (used.has(labelOf(label)) ? "" : line));
  return content.slice(0, at) + rebuildImages(text, defs, used, resolve);
}

const MARKERS = /<!-- visual-agent-map:(?:detail|references|plan):(?:start|end) -->/g;
/** An exit check of what a write adds: true when it must be refused. */
export type ExitCheck = (content: string, allowed: ReadonlySet<string>) => boolean;
/**
 * Exit check, independent of the rebuild: true when the body of `content` still has an HTML tag start (the app's markers aside),
 * an `![alt](url)` whose url is not one of `allowed` (the https addresses that were probed), any other `![` form, or an `![[...]]`
 * that is not plain safe text without a scheme.
 */
export function unsafeBody(content: string, allowed: ReadonlySet<string>): boolean {
  const body = content.slice(frontmatterLength(content)).replace(MARKERS, " ");
  if (/<[A-Za-z/!?]/.test(body)) return true;
  for (let at = body.indexOf("!["); at >= 0; at = body.indexOf("![", at + 2)) {
    if (body[at + 2] === "[") {
      const end = body.indexOf("]]", at + 3);
      const target = end < 0 ? "" : body.slice(at + 3, end);
      if (end < 0 || !WIKI_TARGET.test(target) || SCHEME.test(target)) return true;
      continue;
    }
    const head = /^!\[(?:\\.|[^\\[\]\n])*\]\(/.exec(body.slice(at, at + 4000));
    if (!head) return true;
    let p = at + head[0].length;
    let depth = 0;
    while (p < body.length && !/\s/.test(body[p]) && (body[p] !== ")" || depth > 0)) {
      if (body[p] === "(") depth++;
      else if (body[p] === ")") depth--;
      p++;
    }
    // The address as written or in the standard form the cleaning gives it (live v5: a raw non-ASCII or upper-case https address of an
    // allowed picture refused a whole expansion); anything that does not parse as a safe https address must be listed as written.
    const href = body.slice(at + head[0].length, p);
    if (body[p] !== ")" || !(allowed.has(href) || allowed.has(safeHref(href) ?? ""))) return true;
  }
  return false;
}

/** The lines of `text` that `base` does not have (counted: a line twice in `text` and once in `base` is new once). */
export function addedLines(text: string, base: string): string[] {
  const pool = new Map<string, number>();
  for (const line of base.split("\n")) pool.set(line, (pool.get(line) ?? 0) + 1);
  return text.split("\n").filter(line => {
    const left = pool.get(line) ?? 0;
    if (left > 0) pool.set(line, left - 1);
    return left === 0;
  });
}

/**
 * The check of an expanded chapter, run on the text about to be saved: the lines it has that the chapter before did not (`oldDetail`)
 * must hold no hidden callout type or owner marker, no HTML tag or comment, and only pictures whose address is in `allowed` (the old
 * chapter's and the cleaned answer's https addresses); a picture-slot marker line must be one the cleaned answer has (`answerLines`).
 * `unsafe` is the body exit check. True means the write is refused.
 */
export function expansionUnsafe(
  detail: string,
  oldDetail: string,
  answerLines: ReadonlySet<string>,
  allowed: ReadonlySet<string>,
  unsafe: (content: string, allowed: ReadonlySet<string>) => boolean = unsafeBody
): boolean {
  return expansionUnsafeRule(detail, oldDetail, answerLines, allowed, unsafe) !== undefined;
}
/** Which rule of {@link expansionUnsafe} refuses the text (`hidden_callout`, `slot_marker`, `body`, `picture`), or undefined: the log names it. */
export function expansionUnsafeRule(
  detail: string,
  oldDetail: string,
  answerLines: ReadonlySet<string>,
  allowed: ReadonlySet<string>,
  unsafe: (content: string, allowed: ReadonlySet<string>) => boolean = unsafeBody
): string | undefined {
  const added = addedLines(detail, oldDetail);
  const text = added.join("\n");
  if (neutralizeText(text) !== text) return "hidden_callout";
  if (added.some(line => residualMarkerLines(line).length > 0 && !answerLines.has(line))) return "slot_marker";
  // The leading line break: added text that starts with `---` is never read as frontmatter (and so skipped).
  if (unsafe(`\n${text}`, allowed)) return "body";
  return bodyImageUrls(`\n${text}`).some(url => !allowed.has(url)) ? "picture" : undefined;
}

/** The distinct addresses (standard form) of a note's body that an image would load and that may be probed: https only; never the frontmatter. */
export function bodyImageUrls(content: string): string[] {
  const urls = new Set<string>();
  rebuildBody(content, href => {
    urls.add(href);
    return undefined;
  });
  return [...urls];
}
/** The allow-list rebuild of a note's body: `replacements` maps an address (as {@link bodyImageUrls} gave it) to the "no picture" line that replaces its image. */
export function replaceBodyImages(content: string, replacements: ReadonlyMap<string, string>): string {
  return rebuildBody(content, href => replacements.get(href));
}

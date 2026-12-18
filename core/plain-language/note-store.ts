import { contentHash } from "../content-hash";
import { frontmatter, setFrontmatterKeys } from "../repository-frontmatter";
import { REFERENCE_START } from "../repository-note-body";
import { isPlainTabId } from "./tabs";

/**
 * The 白話版 of one card for one tab, kept in the card's own note and nowhere else:
 * frontmatter `plain-summary-<tab>`, `plain-source-<tab>` (hash of the original summary and preview it was written from) and
 * `plain-hash-<tab>` (hash of the text as written: any other text is the user's); the preview is a section `## … · <tab>` between
 * two markers. Writing touches only these keys and this section: every other byte of the note stays.
 * Nothing in the AI flows reads these (see PLAIN_KEY_PREFIX users).
 */
export const PLAIN_KEY_PREFIX = "plain-";
const keys = (tab: string) => ({
  summary: `plain-summary-${tab}`,
  source: `plain-source-${tab}`,
  hash: `plain-hash-${tab}`
});

export interface PlainText {
  summary: string;
  /** Empty = the tab has no preview for this card. */
  preview: string;
}
export interface PlainStored extends PlainText {
  /** `v1:<hash>` of the original summary and preview this was written from; "" = unknown. */
  source: string;
  /** `v1:<hash>` of the text as written; "" = unknown. */
  hash: string;
}

const hashOf = (text: string): string => `v1:${contentHash(text.trim())}`;
export const plainSourceHash = (summary: string, preview: string): string =>
  hashOf(`${summary.trim()}\n\n${preview.trim()}`);
export const plainTextHash = (text: PlainText): string => plainSourceHash(text.summary, text.preview);
/** The text as it is stored (see {@link writePlain}): hash this, not the raw reply, or reading it back looks like an edit. */
export const plainStoredText = (text: PlainText): PlainText => ({
  summary: text.summary.trim(),
  preview: safePreview(text.preview)
});

type Part = "plain" | "plain-detail";
const open = (tab: string, part: Part = "plain") => `<!-- vam-${part}:${tab} -->`;
const close = (tab: string, part: Part = "plain") => `<!-- /vam-${part}:${tab} -->`;
const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** Where the section of a tab is in a note: from its heading line to the end of its closing marker. */
function sectionBounds(
  content: string,
  tab: string,
  part: Part = "plain"
): { from: number; to: number; body: string } | undefined {
  const start = content.indexOf(open(tab, part));
  if (start < 0) return undefined;
  const end = content.indexOf(close(tab, part), start);
  if (end < 0) return undefined;
  const bodyFrom = start + open(tab, part).length;
  const before = content.slice(0, start);
  const heading = /(?:^|\n)(## [^\n]*\n+)$/.exec(before);
  const from = heading ? start - heading[1].length : start;
  return { from, to: end + close(tab, part).length, body: content.slice(bodyFrom, end).trim() };
}

/** The stored 白話版 of a tab; undefined when the card has neither a summary nor a preview for it. */
export function readPlain(content: string, tab: string): PlainStored | undefined {
  if (!isPlainTabId(tab)) return undefined;
  const fm = frontmatter(content);
  const k = keys(tab);
  const summary = text(fm[k.summary]);
  const preview = sectionBounds(content, tab)?.body ?? "";
  if (!summary.trim() && !preview) return undefined;
  return {
    summary,
    preview,
    source: text(fm[k.source]),
    hash: text(fm[k.hash])
  };
}

/** The note with this tab's section taken out (and the blank lines it left). */
function withoutSection(content: string, tab: string, part: Part = "plain"): string {
  const bounds = sectionBounds(content, tab, part);
  if (!bounds) return content;
  const head = content.slice(0, bounds.from).replace(/\n+$/, "");
  const tail = content.slice(bounds.to).replace(/^\n+/, "");
  return tail ? `${head}\n\n${tail}` : `${head}\n`;
}

/** The text of a preview as stored: it may not hold the marker lines or headings that would end its own section early. */
const safePreview = (preview: string): string =>
  preview
    .replace(/<!--/g, "<\u200b!--")
    .replace(/^## /gm, "### ")
    .replace(/^(\s*>\s*)\[!/gm, "$1\\[!")
    .trim();

/**
 * The note with the 白话版 of `tab` written (or removed when `stored` is undefined). `heading` is the visible title of the section
 * (it ends with the tab's name). Only the three keys and the section change.
 */
export function writePlain(content: string, tab: string, stored: PlainStored | undefined, heading: string): string {
  if (!isPlainTabId(tab)) throw new Error("Invalid plain tab id");
  const k = keys(tab);
  const bare = withoutSection(content, tab);
  if (!stored) return setFrontmatterKeys(bare, { [k.summary]: null, [k.source]: null, [k.hash]: null });
  const withKeys = setFrontmatterKeys(bare, {
    [k.summary]: stored.summary.trim(),
    [k.source]: stored.source,
    [k.hash]: stored.hash
  });
  const preview = safePreview(stored.preview);
  if (!preview) return withKeys;
  const block = `## ${heading.replace(/\s+/g, " ").trim()}\n\n${open(tab)}\n${preview}\n${close(tab)}`;
  const reference = withKeys.indexOf(REFERENCE_START);
  if (reference < 0) return `${withKeys.replace(/\n*$/, "")}\n\n${block}\n`;
  return `${withKeys.slice(0, reference).replace(/\n*$/, "")}\n\n${block}\n\n${withKeys.slice(reference)}`;
}

/** True when the text is no longer the one a run wrote: it is the user's, and no run replaces it. */
export const plainEdited = (stored: PlainStored | undefined): boolean =>
  !!stored?.hash && stored.hash !== plainTextHash(stored);

/** The hash of a summary the user typed: it never matches a text. */
const USER_HASH = "v1:user";
/** The note with the summary of `tab` as the user typed it; an emptied one is the AI's to write again. */
export function writeOwnPlainSummary(content: string, tab: string, summary: string, heading: string): string {
  const old = readPlain(content, tab);
  return writePlain(
    content,
    tab,
    {
      summary,
      preview: old?.preview ?? "",
      source: summary.trim() ? (old?.source ?? "") : "",
      hash: summary.trim() ? USER_HASH : ""
    },
    heading
  );
}

/** The line where the text of a tab starts in the note (its content, else its preview); undefined when it has neither. */
export function plainLine(content: string, tab: string): number | undefined {
  const at = (sectionBounds(content, tab, "plain-detail") ?? sectionBounds(content, tab))?.from;
  return at === undefined ? undefined : content.slice(0, at).split("\n").length - 1;
}

/**
 * The 白話 content of one card for one tab. It sits beside the original Detail, which is never touched: frontmatter `plain-detail-source-<tab>` (hash of the original Detail it was written from)
 * and `plain-detail-hash-<tab>` (hash of the text as written; any other text is the user's), and a section between two markers.
 */
export interface PlainDetailStored {
  text: string;
  /** `v1:<hash>` of the original Detail this was written from; "" = unknown. */
  source: string;
  /** `v1:<hash>` of the text as written; "" = unknown. */
  hash: string;
}
const detailKeys = (tab: string) => ({ source: `plain-detail-source-${tab}`, hash: `plain-detail-hash-${tab}` });
/** The text as it is stored (no marker, `##` heading or callout that could end its own section); hash this, not the raw reply. */
export const plainDetailSafe = (text: string): string => safePreview(text);
export const plainDetailHash = (text: string): string => hashOf(text);

export const plainDetailEdited = (stored: PlainDetailStored | undefined): boolean =>
  !!stored?.hash && stored.hash !== plainDetailHash(stored.text);

export function readPlainDetail(content: string, tab: string): PlainDetailStored | undefined {
  if (!isPlainTabId(tab)) return undefined;
  const body = sectionBounds(content, tab, "plain-detail")?.body;
  if (!body) return undefined;
  const fm = frontmatter(content);
  const k = detailKeys(tab);
  return { text: body, source: text(fm[k.source]), hash: text(fm[k.hash]) };
}

/** The note with this tab's 白話 Detail written (or removed when `stored` is undefined). Only its two keys and its section change. */
export function writePlainDetail(
  content: string,
  tab: string,
  stored: PlainDetailStored | undefined,
  heading: string
): string {
  if (!isPlainTabId(tab)) throw new Error("Invalid plain tab id");
  const k = detailKeys(tab);
  const bare = withoutSection(content, tab, "plain-detail");
  if (!stored) return setFrontmatterKeys(bare, { [k.source]: null, [k.hash]: null });
  const withKeys = setFrontmatterKeys(bare, { [k.source]: stored.source, [k.hash]: stored.hash });
  const body = safePreview(stored.text);
  const block = `## ${heading.replace(/\s+/g, " ").trim()}\n\n${open(tab, "plain-detail")}\n${body}\n${close(tab, "plain-detail")}`;
  const reference = withKeys.indexOf(REFERENCE_START);
  if (reference < 0) return `${withKeys.replace(/\n*$/, "")}\n\n${block}\n`;
  return `${withKeys.slice(0, reference).replace(/\n*$/, "")}\n\n${block}\n\n${withKeys.slice(reference)}`;
}

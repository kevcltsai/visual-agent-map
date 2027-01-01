/**
 * Card cover resolution (map-images P2). Reads only what the metadata cache already knows (decision D2), never the
 * note body, and never touches the network: URLs are skipped, and a link only counts when `resolve` finds a local
 * image file. Pure functions, no DOM.
 */
import { readCoverRecord } from "../../core/book-pipeline/cover-block";
import { setFrontmatterKeys } from "../../repository";

export type CoverResult = { path: string } | { off: true } | null;
export interface CoverCache {
  frontmatter?: Record<string, unknown> | null;
  /** The pictures in the note's text. */
  embeds?: Array<{ link?: unknown }> | null;
}
/** Maps a link path to a vault file path, or null when it does not resolve to a local file. */
export type CoverResolve = (linkpath: string) => { path: string } | null | undefined;

export const COVER_KEY = "topic-cover";
/** Where a cover the AI found comes from: its page, and its author and license. They go when another picture becomes the cover. */
export const COVER_SOURCE_KEY = "topic-cover-source";
export const COVER_CREDIT_KEY = "topic-cover-credit";
/** The cover a card had when it was turned off, so that turning it on brings the same one back. */
export const COVER_KEPT_KEY = "topic-cover-kept";
/** What another picture as the cover makes out of date. */
const NO_ORIGIN = { [COVER_SOURCE_KEY]: null, [COVER_CREDIT_KEY]: null, [COVER_KEPT_KEY]: null };
/** `topic-cover-frame: "x y w h"`: the part of the picture a card shows, as 0-1 fractions of the picture. A mask only; the image file is never changed. */
export const COVER_FRAME_KEY = "topic-cover-frame";
export interface CoverFrame {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** `topic-cover-size`: the whole picture's display width as a share of the card's content width (0.3-1, default 1). */
export const COVER_SIZE_KEY = "topic-cover-size";
export const COVER_SIZE_MIN = 0.3;
export const COVER_SIZE_DEFAULT = 1;
/** `topic-cover-position`: where the picture sits on the card (default top, today's layout). */
export const COVER_POSITION_KEY = "topic-cover-position";
export type CoverPosition = "top" | "bottom" | "left" | "right";
export const COVER_POSITIONS: readonly CoverPosition[] = ["top", "bottom", "left", "right"];
const IMAGE_EXTENSION = /\.(?:png|jpe?g|gif|webp)$/i;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** `[[a/b.png|alias#h]]`, `a/b.png` or a YAML-parsed nested list `[["a/b.png"]]` to the bare link path; null if none. */
function linkpathOf(raw: unknown): string | null {
  let value: unknown = raw;
  while (Array.isArray(value)) value = value[0];
  if (typeof value !== "string") return null;
  const wiki = /^\s*!?\[\[([^\]]*)\]\]\s*$/.exec(value);
  const inner = (wiki ? wiki[1] : value).split("|")[0].split("#")[0].trim();
  if (!inner || SCHEME.test(inner) || inner.startsWith("//")) return null;
  return inner;
}

function localImage(raw: unknown, resolve: CoverResolve): string | null {
  const linkpath = linkpathOf(raw);
  if (!linkpath) return null;
  const file = resolve(linkpath);
  const path = file && typeof file.path === "string" ? file.path : null;
  return path && IMAGE_EXTENSION.test(path) ? path : null;
}

/**
 * `topic-cover: none` turns the cover off; a `topic-cover` link that resolves to a local image is the cover; otherwise null. A picture
 * in the note's text is not taken for the cover: it explains the text, a cover stands for the whole topic (owner, 2026-12-26).
 * One exception, for notes from before that day: the user cut, sized or placed the borrowed picture in "Edit card". That made it their
 * cover, though only the look was written down and not the link.
 */
export function resolveCover(cache: CoverCache | null | undefined, resolve: CoverResolve): CoverResult {
  const frontmatter = cache?.frontmatter;
  const declared = frontmatter?.[COVER_KEY];
  if (typeof declared === "string" && declared.trim().toLowerCase() === "none") return { off: true };
  if (declared !== undefined && declared !== null) {
    const path = localImage(declared, resolve);
    return path ? { path } : null;
  }
  const edited =
    parseCoverFrame(frontmatter?.[COVER_FRAME_KEY]) !== null ||
    parseCoverSize(frontmatter?.[COVER_SIZE_KEY]) !== COVER_SIZE_DEFAULT ||
    parseCoverPosition(frontmatter?.[COVER_POSITION_KEY]) !== "top";
  if (!edited) return null;
  for (const embed of cache?.embeds ?? []) {
    const path = localImage(embed?.link, resolve);
    if (path) return { path };
  }
  return null;
}

/**
 * What the cover key of a card says to a search for covers: "never" (turned off), "has" (a picture that is there, or a web address
 * the user wrote), "open" (no key, or a link to a picture that is gone).
 */
export function coverStand(declared: unknown, resolve: CoverResolve): "open" | "has" | "never" {
  let value = declared;
  while (Array.isArray(value)) value = (value as unknown[])[0];
  if (typeof value !== "string" || !value.trim()) return "open";
  if (value.trim().toLowerCase() === "none") return "never";
  const linkpath = linkpathOf(value);
  return linkpath && !resolve(linkpath) ? "open" : "has";
}

/**
 * The link path a `topic-cover` names when it is a local link that does not resolve (the card shows a "picture not found"
 * placeholder for it); null when there is no such key, it is `none`, a URL, or it resolves to a file.
 */
export function declaredCoverMissing(cache: CoverCache | null | undefined, resolve: CoverResolve): string | null {
  const declared = cache?.frontmatter?.[COVER_KEY];
  if (typeof declared === "string" && declared.trim().toLowerCase() === "none") return null;
  const linkpath = linkpathOf(declared);
  if (!linkpath) return null;
  const file = resolve(linkpath);
  return file && typeof file.path === "string" ? null : linkpath;
}

/** The local pictures the note embeds that do not resolve to a file. */
export function missingImageEmbeds(cache: CoverCache | null | undefined, resolve: CoverResolve): string[] {
  return (cache?.embeds ?? [])
    .map(embed => linkpathOf(embed?.link))
    .filter((link): link is string => !!link && IMAGE_EXTENSION.test(link) && !resolve(link));
}

const FRAME_NUMBER = /^(?:\d+(?:\.\d*)?|\.\d+)$/;
const FRAME_EPSILON = 1e-9;

/**
 * Reads `"x y w h"` (four non-negative decimal numbers separated by spaces). Anything else, or a frame that leaves the
 * picture (x+w or y+h above 1) or has no area, is null: the card then shows the whole picture.
 */
export function parseCoverFrame(raw: unknown): CoverFrame | null {
  if (typeof raw !== "string") return null;
  const parts = raw.trim().split(/\s+/);
  if (parts.length !== 4 || !parts.every(part => FRAME_NUMBER.test(part))) return null;
  const [x, y, w, h] = parts.map(Number);
  if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0 || x > 1 || y > 1 || w > 1 || h > 1) return null;
  if (x + w > 1 + FRAME_EPSILON || y + h > 1 + FRAME_EPSILON) return null;
  return { x, y, w, h };
}

const round4 = (value: number): number => Math.round(value * 10000) / 10000;
/**
 * The frame as the four-number string written to the note (at most 4 decimals). Edges are rounded, then the sizes are
 * the difference of rounded edges, so a frame that ends at 1 still ends at exactly 1 after rounding.
 */
export function serialiseCoverFrame(frame: CoverFrame): string {
  const x = round4(frame.x);
  const y = round4(frame.y);
  const w = round4(round4(frame.x + frame.w) - x);
  const h = round4(round4(frame.y + frame.h) - y);
  return [x, y, w, h].map(String).join(" ");
}

/** Sets (or, with null, removes) `topic-cover-frame`; every other line and the body stay as written. */
export function withCoverFrame(content: string, frame: CoverFrame | null): string {
  return setFrontmatterKeys(content, { [COVER_FRAME_KEY]: frame ? serialiseCoverFrame(frame) : null });
}

/**
 * Reads `topic-cover-size`: a number (or a plain decimal string) from 0.3 to 1. Anything else, missing or out of range,
 * is the default 1 (no error).
 */
export function parseCoverSize(raw: unknown): number {
  const value =
    typeof raw === "number" ? raw : typeof raw === "string" && FRAME_NUMBER.test(raw.trim()) ? Number(raw) : NaN;
  if (!Number.isFinite(value) || value < COVER_SIZE_MIN - FRAME_EPSILON || value > 1 + FRAME_EPSILON)
    return COVER_SIZE_DEFAULT;
  return Math.min(1, Math.max(COVER_SIZE_MIN, value));
}

/** The size as written to the note (two decimals), or null (no key) for the default. */
export function serialiseCoverSize(size: number): number | null {
  const value = Math.round(parseCoverSize(size) * 100) / 100;
  return value >= COVER_SIZE_DEFAULT ? null : value;
}

/** Reads `topic-cover-position`; anything that is not top, bottom, left or right (any case) is top. */
export function parseCoverPosition(raw: unknown): CoverPosition {
  const value = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return COVER_POSITIONS.find(position => position === value) ?? "top";
}

/** The position as written to the note, or null (no key) for the default top. */
export function serialiseCoverPosition(position: unknown): CoverPosition | null {
  const value = parseCoverPosition(position);
  return value === "top" ? null : value;
}

/** What "Edit card" writes in one go: the mask and, when given, the picture size and position. */
export interface CoverLook {
  /** The picture the card shows without a `topic-cover` of its own: written as one, so that no look can lose it. */
  link?: string;
  frame: CoverFrame | null;
  size?: number;
  position?: CoverPosition;
}

/**
 * Sets (or removes, at the defaults) `topic-cover-frame` and, when the look has them, `topic-cover-size` and
 * `topic-cover-position`, in one write;
 * every other line and the body stay as written. The size is written as a quoted decimal, like the frame.
 */
export function withCoverLook(content: string, look: CoverLook): string {
  const values: Record<string, string | null> = {
    [COVER_FRAME_KEY]: look.frame ? serialiseCoverFrame(look.frame) : null
  };
  if (look.link && rawValue(content, COVER_KEY) === null) values[COVER_KEY] = `[[${safeLink(look.link)}]]`;
  if (look.size !== undefined) {
    const size = serialiseCoverSize(look.size);
    values[COVER_SIZE_KEY] = size === null ? null : String(size);
  }
  if (look.position !== undefined) values[COVER_POSITION_KEY] = serialiseCoverPosition(look.position);
  return setFrontmatterKeys(content, values);
}

/** `resolveCover` plus the note's valid frame (null: whole picture), picture size and position. Off or no picture stays as `resolveCover` says. */
export function resolveCoverWithFrame(
  cache: CoverCache | null | undefined,
  resolve: CoverResolve
): { path: string; frame: CoverFrame | null; size: number; position: CoverPosition } | { off: true } | null {
  const cover = resolveCover(cache, resolve);
  if (!cover || !("path" in cover)) return cover;
  const frontmatter = cache?.frontmatter;
  return {
    path: cover.path,
    frame: parseCoverFrame(frontmatter?.[COVER_FRAME_KEY]),
    size: parseCoverSize(frontmatter?.[COVER_SIZE_KEY]),
    position: parseCoverPosition(frontmatter?.[COVER_POSITION_KEY])
  };
}

/** A link path safe inside `[[...]]` and a YAML double-quoted scalar: no brackets, pipe or line breaks. */
function safeLink(link: string): string {
  return link.replace(/[[\]|\r\n]/g, " ").trim();
}

/** Sets `topic-cover: "[[link]]"` and drops the old `topic-cover-frame` (it framed another picture); everything else stays as written. */
export function withCover(content: string, link: string): string {
  const safe = safeLink(link);
  return safe
    ? setFrontmatterKeys(content, { [COVER_KEY]: `[[${safe}]]`, [COVER_FRAME_KEY]: null, ...NO_ORIGIN })
    : content;
}

/** {@link withCover} for a picture the AI found: frontmatter only, with where it comes from. The note's text is not touched. */
export function withFoundCover(content: string, link: string, origin: { source: string; credit: string }): string {
  const line = (value: string, max: number): string | null => value.replace(/\s+/g, " ").trim().slice(0, max) || null;
  return setFrontmatterKeys(withCover(content, link), {
    [COVER_SOURCE_KEY]: line(origin.source, 500),
    [COVER_CREDIT_KEY]: line(origin.credit, 160)
  });
}

/** The raw value of a frontmatter key (quotes removed; the first item of a list), or null when the key is absent. */
function rawValue(content: string, key: string): string | null {
  const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content)?.[1] ?? "";
  const lines = [
    ...block.matchAll(/^([\w-]+):[ \t]*(?![ \t])(?:\r?\n[ \t]*-[ \t]+(?![ \t]))?(.*(?<![ \t])|)[ \t\r]*$/gm)
  ];
  const value = lines.find(([, name]) => name === key)?.[2];
  return value === undefined ? null : value.replace(/^["']|["']$/g, "");
}

/** Writes `topic-cover: "none"` (the card's "turn cover off") and keeps the cover it had, with its frame and origin, for {@link withCoverOn}. */
export function withCoverOff(content: string): string {
  const declared = rawValue(content, COVER_KEY);
  if (declared?.toLowerCase() === "none") return content;
  return setFrontmatterKeys(content, { [COVER_KEY]: "none", [COVER_KEPT_KEY]: declared || null });
}

/** Removes the cover, its frame and its origin: the card has none. */
export function withoutCover(content: string): string {
  return setFrontmatterKeys(content, { [COVER_KEY]: null, [COVER_FRAME_KEY]: null, ...NO_ORIGIN });
}

/**
 * Turns the cover on again: the one kept when it was turned off, else (turned off by an older version) the file the note's
 * `book-cover` record names. With neither, the card has no cover.
 */
export function withCoverOn(content: string): string {
  const file = readCoverRecord(content)?.file;
  const safe = file ? safeLink(file) : "";
  return setFrontmatterKeys(content, {
    [COVER_KEY]: rawValue(content, COVER_KEPT_KEY) || (safe ? `[[${safe}]]` : null),
    [COVER_KEPT_KEY]: null
  });
}

/**
 * Appends `![[link]]` at the end of the note's `## User Notes` section (before the next `## ` heading), or adds that
 * section at the end of the note when there is none. Everything else stays as written.
 */
export function appendImageEmbed(content: string, link: string): string {
  const safe = safeLink(link);
  if (!safe) return content;
  const embed = `![[${safe}]]`;
  const heading = /^## User Notes[ \t]*$/m.exec(content);
  if (!heading) return `${content.trimEnd()}\n\n## User Notes\n\n${embed}\n`;
  const from = heading.index + heading[0].length;
  const next = /^## /m.exec(content.slice(from));
  const end = next ? from + next.index : content.length;
  const at = from + content.slice(from, end).trimEnd().length;
  const tail = content.slice(at);
  // The section may end the file without a final line break.
  return `${content.slice(0, at)}\n\n${embed}${tail.includes("\n") ? tail : `${tail}\n`}`;
}

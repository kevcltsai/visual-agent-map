/**
 * The page of 「讀這本書」 inside VAM: the ebook file's own reader, shown in a sandboxed frame, plus a small script that stands in for
 * what the frame has no access to (its own storage, Obsidian's light or dark) and answers which chapter is on screen: ebook/hosted.ts.
 * This file is what both sides agree on. Pure.
 */

/** Marks every message between the frame and the view, so neither side reads anything else. */
export const READER_CHANNEL = "vam-book-reader";

/** What the reader remembers of its owner (place, page, text size, scroll or pages), by the short names below. */
export type ReaderMemory = Record<string, string>;

/** What the page starts with (the `vam-hosted` JSON block). */
export interface ReaderStart {
  memory: ReaderMemory;
  dark: boolean;
}

/** What the frame may tell the view. */
export type ReaderMessage =
  | { type: "keep"; key: string; value: string }
  /** The chapter on screen when the view asked for it; "" on the cover and the contents. */
  | { type: "where"; id: string }
  /** An Obsidian shortcut pressed while the frame has the keyboard. */
  | { type: "key"; key: string; code: string; meta: boolean; ctrl: boolean; shift: boolean };

/** The shortcuts handed on to Obsidian: move between tabs, close, open, command list. Nothing that changes a note. */
export const READER_SHORTCUTS: readonly string[] = [..."wtop[]123456789"];
const MEMORY_KEYS: readonly string[] = ["pos", "page", "vam-read-scale", "vam-atlas-mode"];

/** A message of the frame, or null for anything that is not exactly one (the frame shows note content, so nothing from it is trusted). */
export function readerMessage(data: unknown): ReaderMessage | null {
  if (!data || typeof data !== "object") return null;
  const item = data as Record<string, unknown>;
  if (item.channel !== READER_CHANNEL) return null;
  const text = (value: unknown): value is string => typeof value === "string" && value.length <= 200;
  if (item.type === "keep" && text(item.key) && MEMORY_KEYS.includes(item.key) && text(item.value))
    return { type: "keep", key: item.key, value: item.value };
  if (item.type === "where" && text(item.id)) return { type: "where", id: item.id };
  if (item.type === "key" && text(item.key) && text(item.code) && READER_SHORTCUTS.includes(item.key.toLowerCase())) {
    const { key, code } = item;
    const meta = item.meta === true;
    const ctrl = item.ctrl === true;
    return meta || ctrl ? { type: "key", key, code, meta, ctrl, shift: item.shift === true } : null;
  }
  return null;
}

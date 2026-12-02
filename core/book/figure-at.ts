/**
 * Which picture the cursor is on in a chapter note (the editor menu's "find another picture"): the image line, its caption or the source
 * line under the caption, only inside the Detail block and outside code and quotes. Moved here unchanged from the old engine's
 * refind-slot.ts / image-slots.ts (its only caller is main.ts). Pure.
 */

import { detailBlockOf } from "./chapter-file";

const IMAGE_LINE = /^!\[([^\]\n]*)\]\((https:\/\/[^)\s]+)\)$/;
const SOURCE_LINE = /^(?:來源|来源|Source)[:：][ \t]*(?=\S)/;
const DETAIL_START = "<!-- visual-agent-map:detail:start -->";
const OPEN_FENCE = /^[ \t]*(`{3,}|~{3,})(.*)$/;
const QUOTE_LINE = /^ {0,3}>/;
const INDENTED_CODE = /^(?: {4}|\t)/;
/** A line that ends a quote's lazy continuation: a fence, heading, list item or rule. */
const BLOCK_START = /^ {0,3}(?:#{1,6}(?:\s|$)|[-*+]\s|\d+[.)]\s|(?:[-*_][ \t]*){3,}$)/;
const bare = (line: string): string => line.replace(/\r$/, "");
const isBlank = (line: string | undefined): boolean => line === undefined || !line.trim();

/** The lines of a note's Detail block and where the block starts in the whole text; undefined without one. */
function detailOf(raw: string): { detail: string; at: number } | undefined {
  const detail = detailBlockOf(raw);
  return detail === undefined ? undefined : { detail, at: raw.indexOf(DETAIL_START) + DETAIL_START.length };
}

/**
 * Per line: true when the line is inside a code fence (fence lines included, at any indent), is indented code (4 spaces or a tab after a
 * blank line or other code), is a quote line or a lazy continuation of one. Markers there are kept as they are.
 */
function protectedLines(lines: readonly string[]): boolean[] {
  const out: boolean[] = [];
  let fence: { char: string; size: number } | undefined;
  let quote = false;
  let code = false;
  for (const line of lines) {
    if (fence) {
      out.push(true);
      const close = OPEN_FENCE.exec(line);
      if (close && close[1][0] === fence.char && close[1].length >= fence.size && !close[2].trim()) fence = undefined;
      continue;
    }
    const open = OPEN_FENCE.exec(line);
    if (open && !(open[1][0] === "`" && open[2].includes("`"))) {
      fence = { char: open[1][0], size: open[1].length };
      out.push(true);
      quote = false;
      code = false;
      continue;
    }
    const blank = !line.trim();
    const prevBlank = out.length === 0 || !lines[out.length - 1].trim();
    if (QUOTE_LINE.test(line)) {
      quote = true;
      code = false;
      out.push(true);
    } else if (quote && !blank && !BLOCK_START.test(line)) {
      out.push(true);
    } else if (INDENTED_CODE.test(line) && !blank && (prevBlank || code)) {
      quote = false;
      code = true;
      out.push(true);
    } else {
      if (!blank) code = false;
      quote = false;
      out.push(false);
    }
  }
  return out;
}

/**
 * The address of the picture the cursor is on in a whole note text (`line` 0-based): the image line itself, its caption, or the source
 * line under the caption. Only a picture of the Detail block, outside code and quotes; undefined elsewhere.
 */
export function figureUrlAt(raw: string, line: number): string | undefined {
  const found = detailOf(raw);
  if (!found) return undefined;
  const first = raw.slice(0, found.at).split("\n").length - 1;
  const lines = found.detail.split("\n");
  const guarded = protectedLines(lines);
  const at = line - first;
  for (let up = 0; up <= 2; up++) {
    const i = at - up;
    if (i < 0 || i >= lines.length || guarded[i]) continue;
    const m = IMAGE_LINE.exec(bare(lines[i]));
    if (!m) continue;
    if (up === 0) return m[2];
    if (up === 1 && !isBlank(lines[i + 1])) return m[2];
    if (up === 2 && !isBlank(lines[i + 1]) && SOURCE_LINE.test(bare(lines[at]))) return m[2];
    return undefined;
  }
  return undefined;
}

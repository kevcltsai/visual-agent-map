import { sectionKeys, type DetailTemplate } from "../ai/detail-templates";

/** A place in the Detail where the writer wants a picture: the section, the paragraph it follows and what it shows. */
export interface PictureSlot {
  section: string;
  after: string;
  want: string;
}

export const MAX_PICTURE_SLOTS = 3;
/** `want` goes into a web search, so it is short, one line and carries no address. */
export const PICTURE_WANT_MAX = 60;

const line = (value: unknown, max: number): string =>
  typeof value === "string" ? [...value.replace(/\s+/g, " ").trim()].slice(0, max).join("") : "";
const noAddress = (value: unknown): unknown =>
  typeof value === "string" ? value.replace(/(?<!\S)\S*(?::\/\/|www\.|@)\S*/g, " ") : value;

export function parsePictureSlots(value: unknown): PictureSlot[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item: Record<string, unknown> | null) => ({
      section: line(item?.section, 120),
      after: line(item?.after, 60),
      want: line(noAddress(item?.want), PICTURE_WANT_MAX)
    }))
    .filter(slot => slot.want)
    .slice(0, MAX_PICTURE_SLOTS);
}

/** Text as compared between the reply's quote and the saved note: Markdown marks, punctuation width and spacing apart. */
const plain = (text: string): string => text.replace(/[\s#*_=`~>[\]()-]/g, "").toLowerCase();

/** The heading is that word alone, maybe with a note after it: a body section named 來源與演變 is not the sources. */
const TAIL_HEADING =
  /^(?:資料來源|资料来源|來源|来源|參考資料|参考资料|sources?|references|更新紀錄|更新记录|update log)\s*(?:[（(：:].*)?$/i;

/** Whether a heading (its text without the `#`) starts the sources or the update log: pictures go before it. */
export const isTailHeading = (text: string): boolean => TAIL_HEADING.test(text.replace(/^[^\p{L}]+|\*/gu, "").trim());

interface Block {
  start: number;
  end: number;
  /** Heading level, 0 for any other block. */
  level: number;
  text: string;
}

const LIST_ITEM = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]/;

/**
 * Runs of non-blank lines; a heading and a whole code fence are each one block, and a list with its indented paragraphs is one
 * block across blank lines. `end` is the line after the block.
 */
function blocksOf(lines: readonly string[]): Block[] {
  const blocks: Block[] = [];
  let open: Block | undefined;
  let fence = "";
  lines.forEach((raw, i) => {
    const mark = /^[ \t>]*(`{3,}|~{3,})/.exec(raw)?.[1];
    const heading = !fence && /^(#{1,6})[ \t]+(?![ \t])(.*)$/.exec(raw);
    if (!fence && !raw.trim()) {
      const next = lines.slice(i + 1).find(later => later.trim()) ?? "";
      if (!open || !(/^[ \t]/.test(next) || (LIST_ITEM.test(open.text) && LIST_ITEM.test(next)))) open = undefined;
    } else if (heading) {
      blocks.push({ start: i, end: i + 1, level: heading[1].length, text: heading[2].trim() });
      open = undefined;
    } else if (open) {
      open.end = i + 1;
      open.text += `\n${raw}`;
    } else {
      open = { start: i, end: i + 1, level: 0, text: raw };
      blocks.push(open);
    }
    if (fence) {
      if (mark && mark[0] === fence[0] && mark.length >= fence.length) fence = "";
    } else if (mark) fence = mark;
  });
  return blocks;
}

/** The line a slot's picture goes before, or undefined when neither its section nor its paragraph is in the note. */
function slotLine(blocks: readonly Block[], slot: PictureSlot): number | undefined {
  const name = plain(slot.section);
  const quote = plain(slot.after);
  const at = name ? blocks.findIndex(block => block.level && plain(block.text) === name) : -1;
  let scope: readonly Block[] = blocks;
  if (at >= 0) {
    const next = blocks.findIndex((block, i) => i > at && block.level && block.level <= blocks[at].level);
    scope = blocks.slice(at + 1, next < 0 ? blocks.length : next);
  }
  const body = scope.filter(block => !block.level);
  const quoted = quote ? body.find(block => plain(block.text).includes(quote)) : undefined;
  if (quoted) return quoted.end;
  return at >= 0 ? (body[0]?.end ?? blocks[at].end) : undefined;
}

/**
 * `detail` with each picture's Markdown where its slot asks, as paragraphs of its own. A picture without a slot, or whose place
 * is not in the note, goes at the end of the text: before the sources and the update log, else at the very end.
 */
export function placePictures(
  detail: string,
  pictures: ReadonlyArray<{ slot?: PictureSlot; markdown: string }>,
  template?: DetailTemplate
): string {
  const eol = detail.includes("\r\n") ? "\r\n" : "\n";
  const text = detail.replace(/\r\n/g, "\n");
  const lines = text.split("\n");
  const blocks = blocksOf(lines);
  const tailNames = new Set(
    (template?.sections ?? [])
      .filter(section => section.role !== "none")
      .flatMap(sectionKeys)
      .map(plain)
  );
  const tail = blocks.find(block => block.level && (isTailHeading(block.text) || tailNames.has(plain(block.text))));
  const inserts = new Map<number, string[]>();
  for (const { slot, markdown } of pictures) {
    const at = (slot && slotLine(blocks, slot)) ?? tail?.start ?? lines.length;
    inserts.set(at, [...(inserts.get(at) ?? []), markdown]);
  }
  let out = text;
  // From the bottom up, so the line numbers above stay right.
  for (const at of [...inserts.keys()].sort((a, b) => b - a)) {
    const all = out.split("\n");
    const head = all
      .slice(0, at)
      .join("\n")
      .replace(/(?<!\n)\n+$/, "");
    const rest = all.slice(at).join("\n").replace(/^\n+/, "");
    out = [head, ...inserts.get(at)!, rest].filter(Boolean).join("\n\n");
  }
  return out.replace(/\n/g, eol);
}

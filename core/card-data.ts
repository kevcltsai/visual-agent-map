import { byPropOrder, DROPPED_PROPS, isLegacyAiProps, placeOf } from "./card-props";
import { frontmatter } from "./repository-frontmatter";

/**
 * A map that keeps its own data has, beside its `agent-map` block, one with what VAM notes down about each card: one line a card,
 * `{"id":"<node id>","props":{"status":" completed"}}`. The map is one that keeps its own data exactly when it has this block.
 * A value is the text behind the property's colon, as it stood in the note, so nothing changes on the way there and back.
 */
export type CardProps = Readonly<Record<string, string>>;
/** What a write changes in one card's data; null takes a property away. */
export type CardChange = Readonly<Record<string, string | null>>;

export interface CardData {
  /** `none`: the map does not keep its own data. `damaged`: the block is cut off or has lines nobody can read. */
  state: "none" | "whole" | "damaged";
  cards: Map<string, CardProps>;
  /** Which time the map was set to keep its own data: an older copy of it is told by a lower number. */
  round: number;
}

/** The number behind the name counts how often the map was set to keep its own data (see {@link CardData.round}). */
const OPEN = /^```agent-map-cards(?:[ \t]+(\d+))?[ \t]*\r?\n/m;
const CLOSE = /^```[ \t]*$/m;

/** Where the lines of the block are; `end` is the start of its closing fence, or -1 when the file ends before it. */
function blockOf(content: string): { start: number; end: number; round: number } | null {
  const open = OPEN.exec(content);
  if (!open) return null;
  const start = open.index + open[0].length;
  const close = CLOSE.exec(content.slice(start));
  return { start, end: close ? start + close.index : -1, round: Number(open[1] ?? 1) };
}

function readLine(line: string): { id: string; props: CardProps } | null {
  try {
    const card = JSON.parse(line) as { id?: unknown; props?: unknown } | null;
    if (!card || typeof card.id !== "string" || !card.id) return null;
    const { props } = card;
    if (!props || typeof props !== "object" || Array.isArray(props)) return null;
    return Object.values(props).every(value => typeof value === "string")
      ? { id: card.id, props: props as CardProps }
      : null;
  } catch {
    return null;
  }
}

/** `%%` would end the comment the block stands in, and show the rest of it to the reader. */
const cardLine = (id: string, props: CardProps): string =>
  JSON.stringify({
    id,
    props: Object.fromEntries(Object.entries(props).sort(([a], [b]) => byPropOrder(a, b)))
  }).replace(/%(?=%)/g, "\\u0025");

export function readCardData(content: string): CardData {
  const block = blockOf(content);
  const cards = new Map<string, CardProps>();
  if (!block) return { state: "none", cards, round: 0 };
  let damaged = block.end < 0;
  for (const line of content.slice(block.start, block.end < 0 ? undefined : block.end).split(/\r?\n/)) {
    if (!line.trim()) continue;
    const card = readLine(line);
    if (card && !cards.has(card.id)) cards.set(card.id, card.props);
    else damaged = true;
  }
  return { state: damaged ? "damaged" : "whole", cards, round: block.round };
}

/** The map file with an empty block, which makes it one that keeps its own data. */
export function withCardBlock(content: string, round = 1): string {
  return blockOf(content) ? content : `${content.trimEnd()}\n\n%%\n\`\`\`agent-map-cards ${round}\n\`\`\`\n%%\n`;
}

/** The file without its card data, also when that is cut off. A line in it that is none of the program's stays. */
export function withoutCardBlock(content: string): string {
  const block = blockOf(content);
  if (!block) return content;
  const before = content.slice(0, block.start).replace(/(?:%%[ \t]*\r?\n)?[^\n]*\n$/, "");
  const inside = content.slice(block.start, block.end < 0 ? undefined : block.end);
  const own = inside.split(/\r?\n/).filter(line => line.trim() && !/^(?:[{%]|"|```)/.test(line));
  const after = block.end < 0 ? "" : content.slice(block.end).replace(/^```[ \t]*\r?\n?(?:%%[ \t]*(?:\r?\n|$))?/, "");
  return `${before.trimEnd()}\n${own.length ? `\n${own.join("\n")}\n` : ""}${after.trim() ? `\n${after.trimStart()}` : ""}`;
}

/**
 * `next` with the card data of `now`: whoever writes a map file whole (an undo, a map read a while ago) says nothing about the
 * cards' data and takes none of it back.
 */
export function keepingCardData(now: string, next: string): string {
  const held = readCardData(now);
  if (held.state !== "whole") return next;
  const from = blockOf(now)!;
  const made = withCardBlock(next, held.round);
  const to = blockOf(made)!;
  // A block that is cut off ends with the file.
  if (to.end < 0) return next;
  return made.slice(0, to.start) + now.slice(from.start, from.end) + made.slice(to.end);
}

/** The text of a card's note as it reads back after it was written. */
export function settledNote(text: string): string {
  const { note, props } = splitNote(text);
  return note === text ? text : joinNote(note, props);
}

/** The properties of `props` after `change`. */
export function changedProps(props: CardProps | undefined, change: CardChange): CardProps {
  const next: Record<string, string> = { ...props };
  for (const [key, value] of Object.entries(change)) {
    if (value === null) delete next[key];
    else next[key] = value;
  }
  return next;
}
/** What turns `before` into `after`. */
export function changeOf(before: CardProps | undefined, after: CardProps): CardChange {
  const change: Record<string, string | null> = {};
  for (const [key, value] of Object.entries(after)) if (before?.[key] !== value) change[key] = value;
  for (const key of Object.keys(before ?? {})) if (after[key] === undefined) change[key] = null;
  return change;
}

/**
 * The map file with only these properties of these cards changed, so a write that read the file earlier takes nothing back that was
 * written meanwhile. Every other line keeps its bytes. A card with no property left has no line. A map without a whole block is
 * returned as it is: a damaged one is put right first (its lines would be lost here).
 */
export function writeCardData(content: string, changes: ReadonlyMap<string, CardChange>): string {
  const block = blockOf(content);
  if (!block || readCardData(content).state !== "whole") return content;
  const left = new Map(changes);
  const lines: string[] = [];
  const put = (id: string, props: CardProps): void => {
    if (Object.keys(props).length) lines.push(cardLine(id, props));
  };
  for (const line of content.slice(block.start, block.end).split(/\r?\n/)) {
    const card = line.trim() ? readLine(line) : null;
    if (!card) continue;
    const change = left.get(card.id);
    left.delete(card.id);
    if (!change || !Object.keys(change).length) lines.push(line);
    else put(card.id, changedProps(card.props, change));
  }
  for (const [id, change] of left) put(id, changedProps(undefined, change));
  return content.slice(0, block.start) + lines.map(line => `${line}\n`).join("") + content.slice(block.end);
}

const FRONT = /^(\uFEFF?---\r?\n)([\s\S]*?)(\r?\n---(?:\r?\n|$))/;
const PROP = /^(?:([A-Za-z][\w-]*)|"([A-Za-z][\w-]*)"|'([A-Za-z][\w-]*)')[ \t]*:/;

interface Piece {
  key?: string;
  /** Its lines with their endings, as they stand in the note. */
  text: string;
}
/** The properties of a front matter block, and what stands between them (comments, empty lines), in order. */
function piecesOf(block: string): Piece[] {
  const pieces: Piece[] = [];
  // Empty lines and comments belong to the value before them only when more of it follows.
  let waiting = "";
  for (const line of block.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    const match = PROP.exec(line);
    const last = pieces.at(-1);
    if (match) {
      if (waiting) pieces.push({ text: waiting });
      waiting = "";
      pieces.push({ key: match[1] ?? match[2] ?? match[3], text: line });
    } else if (last?.key && /^(?:[ \t]+\S|-(?:\s|$))/.test(line)) {
      last.text += waiting + line;
      waiting = "";
    } else waiting += line;
  }
  if (waiting) pieces.push({ text: waiting });
  return pieces;
}

const valueText = (text: string): string =>
  text.slice(PROP.exec(text)![0].length).replace(/\r\n/g, "\n").replace(/\n$/, "");

/** The first `# ` heading below the front matter. */
const headingOf = (body: string): string | undefined => /^# (.+)$/m.exec(body)?.[1]?.trim();

/**
 * Takes VAM's own record out of a note's text: `note` is what its file holds, `props` what its map keeps. Only those lines go; every
 * other byte stays. A note that is no card, an AI card of an older version, or one whose properties cannot be read is left whole.
 */
export function splitNote(text: string): { note: string; props: CardProps } {
  const whole = { note: text, props: {} };
  const front = FRONT.exec(text);
  if (!front) return whole;
  let props: Record<string, unknown>;
  try {
    props = frontmatter(text.replace(/^\uFEFF/, ""));
  } catch {
    return whole;
  }
  if (!props["agent-map-node"] || isLegacyAiProps(Object.keys(props))) return whole;
  const facts = { props, heading: headingOf(text.slice(front[0].length)) };
  const eol = front[1].endsWith("\r\n") ? "\r\n" : "\n";
  const taken: Record<string, string> = {};
  let kept = "";
  let changed = false;
  for (const { key, text: piece } of piecesOf(front[2] + eol)) {
    const place = key === undefined ? "note" : placeOf(key, facts);
    if (place === "note") kept += piece;
    else changed = true;
    if (key !== undefined && place === "map") taken[key] = valueText(piece);
  }
  if (!changed) return whole;
  return { note: front[1] + kept.slice(0, -eol.length) + front[3] + text.slice(front[0].length), props: taken };
}

/** A property that a written note does not have any more. */
const DROPPED = new RegExp(`^["']?(?:${DROPPED_PROPS.join("|")})["']?[ \\t]*:`, "m");
/** The note of a card as a program reads it, which is how it reads after it was written. */
export function readNoteText(note: string, props: CardProps | undefined): string {
  const joined = joinNote(note, props);
  return DROPPED.test(FRONT.exec(note)?.[2] ?? "") ? settledNote(joined) : joined;
}

/** The note as VAM reads it: what its file says, and what its map keeps of it. What the file says itself is newer and wins. */
export function joinNote(note: string, props: CardProps | undefined): string {
  const front = props && Object.keys(props).length ? FRONT.exec(note) : null;
  if (!front || !props) return note;
  const here = new Set(piecesOf(front[2]).map(piece => piece.key));
  const eol = front[1].endsWith("\r\n") ? "\r\n" : "\n";
  const lines = Object.keys(props)
    .filter(key => !here.has(key))
    .sort(byPropOrder)
    .map(key => `${eol}${key}:${props[key].replace(/\n/g, eol)}`)
    .join("");
  return front[1] + front[2] + lines + front[3] + note.slice(front[0].length);
}

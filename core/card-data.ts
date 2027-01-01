import { byPropOrder, DROPPED_PROPS, isLegacyAiProps, isShared, placeOf, SHARED_PROPS } from "./card-props";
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
  cards: ReadonlyMap<string, CardProps>;
  /** Which time the map was set to keep its own data: an older copy of it is told by a lower number. */
  round: number;
}

/** The number behind the name counts how often the map was set to keep its own data (see {@link CardData.round}). */
const FENCE = "```agent-map-cards";
const OPEN = /```agent-map-cards(?:[ \t]+(\d+))?[ \t]*\r?\n/y;
const CLOSE = /^```[ \t]*$/m;
/** The opening fence at the start of a line. Every write of a map looks for it, so the long text before it is only skimmed. */
function openFence(content: string): RegExpExecArray | null {
  for (let at = content.indexOf(FENCE); at >= 0; at = content.indexOf(FENCE, at + 1)) {
    OPEN.lastIndex = at;
    const open = at === 0 || content[at - 1] === "\n" ? OPEN.exec(content) : null;
    if (open) return open;
  }
  return null;
}

/** Where the lines of the block are; `end` is the start of its closing fence, or -1 when the file ends before it. */
function blockOf(content: string): { start: number; end: number; round: number } | null {
  const open = openFence(content);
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

/** One write of a map asks the same text several times over; what it gets is only read. */
function remembered<T>(read: (content: string) => T): (content: string) => T {
  let last: { content: string; result: T }[] = [];
  return content => {
    const known = last.find(item => item.content === content);
    if (known) return known.result;
    const result = read(content);
    last = [{ content, result }, ...last.slice(0, 1)];
    return result;
  };
}

const readLines = remembered((lines: string): { cards: ReadonlyMap<string, CardProps>; damaged: boolean } => {
  const cards = new Map<string, CardProps>();
  let damaged = false;
  for (const line of lines.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const card = readLine(line);
    if (card && !cards.has(card.id)) cards.set(card.id, card.props);
    else damaged = true;
  }
  return { cards, damaged };
});

export const readCardData = remembered((content: string): CardData => {
  const block = blockOf(content);
  if (!block) return { state: "none", cards: new Map(), round: 0 };
  const { cards, damaged } = readLines(content.slice(block.start, block.end < 0 ? undefined : block.end));
  return { state: damaged || block.end < 0 ? "damaged" : "whole", cards, round: block.round };
});

/** The map file with an empty block, which makes it one that keeps its own data. */
export function withCardBlock(content: string, round = 1): string {
  return blockOf(content) ? content : `${content.trimEnd()}\n\n%%\n\`\`\`agent-map-cards ${round}\n\`\`\`\n%%\n`;
}

/** Whether two texts of a map file are the same but for what the map keeps of its cards. */
export const sameApartFromCards = (a: string, b: string): boolean =>
  a === b || withoutCardBlock(a) === withoutCardBlock(b);

/** The file without its card data, also when that is cut off. A line in it that is none of the program's stays. */
export function withoutCardBlock(content: string): string {
  const block = blockOf(content);
  if (!block) return content;
  const before = content.slice(0, block.start).replace(/(?:%%[ \t]*\r?\n\s*(?:\S[^\n]*)?|(?<![^\n])[^\n]*)\n$/, "");
  const inside = content.slice(block.start, block.end < 0 ? undefined : block.end);
  const own = inside.split(/\r?\n/).filter(line => line.trim() && !/^(?:[{%]|"|```)/.test(line));
  const after =
    block.end < 0 ? "" : content.slice(block.end).replace(/^```[ \t]*\r?\n?(?:\s*%%[ \t]*(?:\r?\n|$))?/, "");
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

interface MapCards {
  id: string | undefined;
  title: string;
  nodes: readonly { id: string; path: string; parentId?: unknown }[];
}
/** The cards of a map file, in its order; none when nobody can read it. `id` is the map's own. */
export const mapCards = remembered((content: string): MapCards => {
  const open = /```agent-map\s*\n/.exec(content);
  const start = open ? open.index + open[0].length : 0;
  const block = open ? content.slice(start, Math.max(start, content.indexOf("\n```", start))) : undefined;
  let map: { id?: unknown; title?: unknown; nodes?: unknown } | null;
  try {
    map = JSON.parse(block ?? "") as { id?: unknown; title?: unknown; nodes?: unknown } | null;
  } catch {
    map = null;
  }
  const nodes = Array.isArray(map?.nodes) ? (map.nodes as ({ id?: unknown; path?: unknown } | null)[]) : [];
  return {
    id: typeof map?.id === "string" ? map.id : undefined,
    title: typeof map?.title === "string" ? map.title : "",
    nodes: nodes.filter(
      (node): node is { id: string; path: string } => typeof node?.id === "string" && typeof node.path === "string"
    )
  };
});

/** The text of a card's note as it reads back after it was written; `was` is what it read as before (see {@link HOLD}). */
export function settledNote(text: string, was = ""): string {
  const { note, props } = splitNote(withHeld(was, text));
  return shownNote(note, props);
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
  if (!changes.size) return content;
  const block = blockOf(content);
  if (!block || readCardData(content).state !== "whole") return content;
  const left = new Map(changes);
  const lines: string[] = [];
  const put = (id: string, props: CardProps): void => {
    if (Object.keys(props).length) lines.push(cardLine(id, props));
  };
  // Lines as this program writes them say whose they are at their start: only those of the changed cards are read.
  const named = [...changes.keys()].map(id => `{"id":${JSON.stringify(id)},`);
  for (const line of content.slice(block.start, block.end).split(/\r?\n/)) {
    if (line.startsWith('{"id":"') && !named.some(start => line.startsWith(start))) {
      lines.push(line);
      continue;
    }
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
/** The name of a property, in any language, also with spaces in it. */
const PROP =
  /^(?:"((?:[^"\\]|\\.)*)"|'((?:[^']|'')*)'|((?:[^\s"'#\-?:,[\]{}&*!|>%@`]|[-?:](?=\S))(?:(?!:(?:\s|$)|\s#).)*?))(?<![ \t])[ \t]*:(?=\s|$)/;

interface Piece {
  key?: string;
  /** Its lines with their endings, as they stand in the note. */
  text: string;
}
/** The properties of a front matter block, and what stands between them (comments, empty lines), in order. */
export function piecesOf(block: string): Piece[] {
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
    } else if (last?.key && /^(?:[ \t]+\S|-(?:\s|$)|[\]}])/.test(line)) {
      last.text += waiting + line;
      waiting = "";
    } else if (/^[^\s#]/.test(line)) {
      // Nobody can tell what it is, but it is no part of the property before it.
      pieces.push({ text: waiting + line });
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
  const props = front && cardFacts(text);
  if (!props) return whole;
  const facts = { props, heading: headingOf(text.slice(front[0].length)) };
  const eol = front[1].endsWith("\r\n") ? "\r\n" : "\n";
  const taken: Record<string, string> = {};
  let kept = "";
  let changed = false;
  const pieces = piecesOf(front[2] + eol);
  const keptHere = (key: string): boolean => placeOf(key, facts) === "note";
  for (const { key, text: piece } of pieces) {
    if (key === undefined && piece.includes(HOLD)) {
      // The user's own value comes back, unless the text has another one of theirs by now.
      for (const { key: held, text: own } of piecesOf(piece.replace(HELD, "")))
        if (held === undefined || props[held] === undefined || !keptHere(held)) kept += own;
      changed = true;
      continue;
    }
    const place = key === undefined ? "note" : placeOf(key, facts);
    if (place === "note") kept += piece;
    else changed = true;
    if (key !== undefined && place === "map") taken[key] = valueText(piece);
  }
  if (!changed) return whole;
  return { note: front[1] + kept.slice(0, -eol.length) + front[3] + text.slice(front[0].length), props: taken };
}

/** The properties of a note that may be split; undefined for one that is no card, or that is left as it is. */
function cardFacts(text: string): Record<string, unknown> | undefined {
  try {
    const props = frontmatter(text.replace(/^\uFEFF/, ""));
    return props["agent-map-node"] && !isLegacyAiProps(Object.keys(props)) ? props : undefined;
  } catch {
    return undefined;
  }
}

/** Whether the note itself holds a record of VAM: one that was cleaned and not written since has none. */
export const holdsRecord = (note: string): boolean => Object.keys(splitNote(note).props).length > 0;

/**
 * A value of the user's own under a name VAM uses too (`status: done`): the text the program reads has it as a comment at its place, so
 * VAM's own value can stand beside it, and a write puts it back as it was.
 */
const HOLD = "#=vam-keeps= ";
const HELD = new RegExp(`^${HOLD}`, "gm");
const SHARED = new RegExp(`^["']?(?:${SHARED_PROPS.join("|")})["']?[ \\t]*:`, "m");
function shownNote(note: string, props: CardProps | undefined): string {
  const front = FRONT.exec(note);
  const own = front && SHARED.test(front[2]) ? cardFacts(note) : undefined;
  if (!front || !own) return joinNote(note, props);
  const facts = { props: own, heading: undefined };
  const eol = front[1].endsWith("\r\n") ? "\r\n" : "\n";
  const lines = piecesOf(front[2] + eol).map(({ key, text }) =>
    key && isShared(key, facts) && (key === "status" || props?.[key] !== undefined)
      ? text.replace(/^(?=.)/gm, HOLD)
      : text
  );
  return joinNote(
    front[1] + lines.join("").slice(0, -eol.length) + note.slice(front[1].length + front[2].length),
    props
  );
}

/** `next` with the user's values that `was` held: who writes the properties of a note anew leaves comments out. */
function withHeld(was: string, next: string): string {
  if (!was.includes(HOLD) || next.includes(HOLD)) return next;
  const from = FRONT.exec(was);
  const to = FRONT.exec(next);
  if (!from || !to) return next;
  const eol = to[1].endsWith("\r\n") ? "\r\n" : "\n";
  // Each goes behind the property it stood behind; that one gone, to the top.
  const pieces = piecesOf(to[2] + eol).map(piece => piece.text);
  const keys = piecesOf(to[2] + eol).map(piece => piece.key);
  let at = 0;
  for (const { key, text } of piecesOf(from[2].replace(/\r\n/g, "\n") + "\n")) {
    if (key !== undefined && keys.includes(key)) at = keys.indexOf(key) + 1;
    const held = text.split("\n").filter(line => line.startsWith(HOLD));
    if (key !== undefined || !held.length) continue;
    pieces.splice(at, 0, held.map(line => line + eol).join(""));
    keys.splice(at++, 0, undefined);
  }
  return to[1] + pieces.join("").slice(0, -eol.length) + next.slice(to[1].length + to[2].length);
}

/** `change` made to a text as if its lines ended the short way; one with Windows line ends has them afterwards. */
export function inShortLines(text: string, change: (text: string) => string): string {
  if (!text.includes("\r\n") || /(?:^|[^\r])\n/.test(text)) return change(text);
  return change(text.replace(/\r\n/g, "\n")).replace(/\n/g, "\r\n");
}
/**
 * `next`, made of the note `was` by a program that writes its properties anew, with each property that says the same as in `was` in the
 * user's own writing, at its place, and their comments.
 */
export function keepingProperties(was: string, next: string): string {
  const from = FRONT.exec(was);
  const to = FRONT.exec(next);
  if (!from || !to) return next;
  const eol = from[1].endsWith("\r\n") ? "\r\n" : "\n";
  const [old, now] = [frontmatter(was), frontmatter(next)];
  const written = new Map(piecesOf(`${to[2]}\n`).map(({ key, text }) => [key, text.replace(/\r?\n/g, eol)]));
  let lines = "";
  for (const { key, text } of piecesOf(from[2] + eol)) {
    const same = key === undefined || !(key in old) || JSON.stringify(old[key]) === JSON.stringify(now[key]);
    lines += same ? text : (written.get(key) ?? "");
  }
  // A name that `now` does not know has signs in it nobody read here: a property of the user, which stands there already.
  for (const [key, text] of written) if (key !== undefined && key in now && !(key in old)) lines += text;
  return from[1] + lines.slice(0, -eol.length) + from[3] + next.slice(to[0].length);
}

/** Whether the text of a card has a place for its properties, so that what its map keeps can stand in it. */
export const hasProperties = (note: string): boolean => FRONT.test(note);
/** Whether VAM's own record can be told in it: not in a note without its properties, or with ones nobody can read. */
export const canSplit = (note: string): boolean => hasProperties(note) && cardFacts(note) !== undefined;

/** A property that a written note does not have any more. */
const DROPPED = new RegExp(`^["']?(?:${DROPPED_PROPS.join("|")})["']?[ \\t]*:`, "m");
/** The note of a card as a program reads it, which is how it reads after it was written. */
export function readNoteText(note: string, props: CardProps | undefined): string {
  const joined = shownNote(note, props);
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

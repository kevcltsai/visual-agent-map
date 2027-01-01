/** Which cards a note takes in and what it says. Pure: nothing here reads or writes a file. */
import { deepSummaryOf, summaryLead } from "../../core/deep-summary";
import type { NoteAuthor, NoteProof } from "../../core/note-export/author";
import type { BodyPart } from "./clean";
import { nameIsCut } from "./names";
import { joinParts, type ExportCard, type ExportOptions, type NoteParts, type NoteRecord } from "./types";

/** The words the program puts in a note, in the language of the interface. */
export interface NoteWords {
  author: string;
  proof: string;
  date: string;
  authors: Record<NoteAuthor, string>;
  /** In a list, where the value stands without the name of its property. */
  authorUnknown: string;
  proofs: Record<NoteProof, string>;
  comma: string;
  colon: string;
  brackets(text: string): string;
  question(text: string): string;
  beside(note: string): string;
  openHeading: string;
  listHeading: string;
  /** The name of the note that lists the others. */
  index(map: string): string;
  oldHeading: string;
  missing(file: string): string;
  titleOf(card: string, map: string): string;
}

/** The cards of a map with who hangs under whom, in the order of the map. */
export class CardTree {
  readonly cards = new Map<string, ExportCard>();
  private readonly below = new Map<string | null, string[]>();
  constructor(cards: readonly ExportCard[]) {
    for (const card of cards) this.cards.set(card.id, card);
    for (const { id, parentId } of cards) {
      const parent = parentId !== null && this.cards.has(parentId) ? parentId : null;
      const list = this.below.get(parent);
      if (list) list.push(id);
      else this.below.set(parent, [id]);
    }
  }
  card(id: string): ExportCard {
    return this.cards.get(id)!;
  }
  kids(id: string | null): readonly string[] {
    return this.below.get(id) ?? [];
  }
  parent(id: string): string | null {
    const parentId = this.cards.get(id)?.parentId ?? null;
    return parentId !== null && this.cards.has(parentId) ? parentId : null;
  }
  hasBody(id: string): boolean {
    return this.card(id).body.length > 0;
  }
  /** `top` (null: the whole map) and everything below it, with its depth. */
  rows(top: string | null): { id: string; depth: number }[] {
    const rows: { id: string; depth: number }[] = [];
    const seen = new Set<string>();
    const go = (id: string, depth: number): void => {
      if (seen.has(id)) return;
      seen.add(id);
      rows.push({ id, depth });
      for (const kid of this.kids(id)) go(kid, depth + 1);
    };
    for (const id of top === null ? this.kids(null) : [top]) go(id, 0);
    return rows;
  }
  /** The note a card without a text of its own is written into: only cards of the same kind stand between them. */
  home(id: string, notes: ReadonlySet<string>): string | null {
    let at = this.parent(id);
    while (at !== null && !notes.has(at)) {
      if (this.hasBody(at)) return null;
      at = this.parent(at);
    }
    return at;
  }
}

/** Everything a note needs to know about the others. */
export interface NoteScene {
  tree: CardTree;
  words: NoteWords;
  /** The cards that have a note in that vault once this export is done. */
  notes: ReadonlySet<string>;
  /** A link to that card's note, as it is written in the note of `from`. */
  link(id: string, label: string, from: string, cell?: boolean): string;
  /** The card a link of the map's vault points at. */
  cardAt(target: string, from: string): string | undefined;
  /** How a file stands in the note; undefined when there is no such file. */
  file(ref: string, label: string, embed: boolean, from: string, cell: boolean): string | undefined;
}

export const oneLine = (text: string): string =>
  summaryLead(text)
    .replace(/(?:(?<!\s)\s+)?\n\s*/g, " ")
    .trim();
export const defaultTitle = (card: string, map: string, words: NoteWords): string =>
  !map || card.includes(map) ? card : words.titleOf(card, map);

const bold = (text: string): string => `**${text.replace(/\*\*|__/g, "").trim()}**`;
function headOf(card: ExportCard, words: NoteWords): string {
  const deep = deepSummaryOf(card.summary);
  const [first, ...rest] = card.summary.trim().split(/\n\s*\n|\n/);
  const conclusion = deep
    ? `${bold(deep.lead)}\n\n${deep.points.map(point => `- ${point}`).join("\n")}`
    : [first && bold(first), rest.join("\n\n")].filter(Boolean).join("\n\n");
  return [conclusion, card.question && words.question(card.question)].filter(Boolean).join("\n\n");
}

export function bodyText(parts: readonly BodyPart[], id: string, scene: NoteScene): string {
  return parts
    .map(part => {
      if (typeof part === "string") return part;
      if (part.kind === "file")
        return scene.file(part.ref, part.label, part.embed, id, part.cell) ?? scene.words.missing(part.ref);
      const card = scene.cardAt(part.target, id);
      return card !== undefined && card !== id && scene.notes.has(card)
        ? scene.link(card, part.label, id, part.cell)
        : part.label;
    })
    .join("")
    .trim();
}

function mainOf(card: ExportCard, scene: NoteScene, options: ExportOptions): string {
  if (options.why) return bodyText(options.open ? card.body : card.settled, card.id, scene);
  if (!options.open || !card.questions.length) return "";
  return `## ${scene.words.openHeading}\n\n${card.questions.map(question => `- ${question}`).join("\n")}`;
}

const markOf = (words: NoteWords, author: NoteAuthor, proof: NoteProof | undefined): string =>
  [author === "unknown" ? words.authorUnknown : words.authors[author], proof && words.proofs[proof]]
    .filter(Boolean)
    .join(words.comma);
type Said = Pick<ExportCard, "summary" | "author" | "proof">;
function listItem(depth: number, name: string, { summary, author, proof }: Said, words: NoteWords): string {
  const said = oneLine(summary);
  const text = said ? `${words.colon}${said}${words.brackets(markOf(words, author, proof))}` : "";
  return `${"    ".repeat(depth)}- ${name}${text}`;
}

/** The note that lists every note of the map, as they stand under each other there. `said`: what a note says that this export leaves alone. */
export function indexParts(scene: NoteScene, said: (id: string) => Said): NoteParts {
  const items: string[] = [];
  const add = (parent: string | null, depth: number): void => {
    for (const id of scene.tree.kids(parent)) {
      const here = scene.notes.has(id);
      if (here) items.push(listItem(depth, scene.link(id, scene.tree.card(id).title, INDEX), said(id), scene.words));
      add(id, here ? depth + 1 : depth);
    }
  };
  add(null, 0);
  return { head: "", beside: "", main: "", list: items.join("\n"), old: "" };
}
/** The id of that note among the records. */
export const INDEX = "index";

/** 底下還有: what the cards below say that have no text, and so no note, of their own. */
export function listOf(id: string, scene: NoteScene): string {
  const { tree, words, notes } = scene;
  const items: string[] = [];
  const add = (parent: string, depth: number): void => {
    for (const kid of tree.kids(parent)) {
      if (notes.has(kid) || tree.hasBody(kid)) continue;
      const card = tree.card(kid);
      items.push(listItem(depth, card.title, card, words));
      add(kid, depth + 1);
    }
  };
  add(id, 0);
  return items.length ? `## ${words.listHeading}\n\n${items.join("\n")}` : "";
}

const conclusion = (text: string): string => text.replace(/\s+/g, " ").trim();
export const sameConclusion = (a: string, b: string): boolean => conclusion(a) === conclusion(b);
function oldOf(card: ExportCard, words: NoteWords, history: NoteRecord["history"]): string {
  const said = history.filter(
    ({ summary }, at) =>
      oneLine(summary) &&
      !sameConclusion(summary, card.summary) &&
      history.findIndex(other => sameConclusion(other.summary, summary)) === at
  );
  if (!said.length) return "";
  return `## ${words.oldHeading}\n\n${said.map(({ date, summary }) => `- ${date}${words.colon}${oneLine(summary)}`).join("\n")}`;
}

export const propsOf = (card: ExportCard, words: NoteWords): [string, string][] => [
  [words.author, words.authors[card.author]],
  ...(card.proof ? [[words.proof, words.proofs[card.proof]] as [string, string]] : []),
  ...(card.date ? [[words.date, card.date] as [string, string]] : [])
];

export function noteParts(
  id: string,
  scene: NoteScene,
  options: ExportOptions,
  history: NoteRecord["history"] = [],
  beside?: string
): NoteParts {
  const card = scene.tree.card(id);
  return {
    // A long title stands in the file's name only in part: its whole text opens the note.
    head: [nameIsCut(card.title) && `# ${oneLine(card.title)}`, headOf(card, scene.words)].filter(Boolean).join("\n\n"),
    beside: beside ? scene.words.beside(`[[${beside}]]`) : "",
    main: mainOf(card, scene, options),
    list: listOf(id, scene),
    old: options.old ? oldOf(card, scene.words, history) : ""
  };
}

/** A whole file. The title is the file's name; it stands in the text too only where Obsidian doesn't show that. */
export function noteText(title: string, inText: boolean, props: readonly [string, string][], parts: NoteParts): string {
  const front = props.length ? `---\n${props.map(([name, value]) => `${name}: ${value}`).join("\n")}\n---\n` : "";
  return `${front}${inText ? `# ${title}\n\n` : ""}${joinParts(parts)}\n`;
}

/** The link targets of a text apart from the rest of it: the user's Obsidian changes them when a file gets another name. */
const LINK =
  /(\[\[)(?<!\[\[[^\]|\n\s)>]*?\[\[)([^\]|\n]+?)((?:\\?\|[^\]\n]*)?\]\])|(\]\()(?![a-z][a-z0-9+.-]*:|#|\/\/)(<[^>\n]*>|[^)\s]+)/gi;
export function splitLinks(text: string): { text: string; targets: string[] } {
  const targets: string[] = [];
  const blank = text.replace(
    LINK,
    (
      _,
      open: string | undefined,
      target: string | undefined,
      end: string | undefined,
      bracket: string,
      address: string
    ) => {
      targets.push(target ?? address);
      return open !== undefined ? `${open}${end}` : bracket;
    }
  );
  return { text: blank, targets };
}
const words = (text: string): string => splitLinks(text).text.replace(/\s+/g, " ").trim();

/** What an export of the card would change of a note that nobody touched, by the choices it was written with. */
export function changeOf(
  record: NoteRecord,
  now: { card: ExportCard; parts: NoteParts; files: readonly string[] }
): "conclusion" | "text" | "below" | "none" {
  if (!sameConclusion(record.summary, now.card.summary)) return "conclusion";
  const files = Object.keys(record.files);
  if (
    words(record.parts.head) !== words(now.parts.head) ||
    words(record.parts.main) !== words(now.parts.main) ||
    record.author !== now.card.author ||
    record.proof !== now.card.proof ||
    files.length !== now.files.length ||
    now.files.some(file => !files.includes(file))
  )
    return "text";
  return words(record.parts.list) !== words(now.parts.list) ? "below" : "none";
}

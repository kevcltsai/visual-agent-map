import type { NoteAuthor, NoteProof } from "../../core/note-export/author";
import type { BodyPart } from "./clean";

/** What each note also gets; the last choice is kept. */
export interface ExportOptions {
  /** 為什麼這樣說: the text, pictures and sources. */
  why: boolean;
  /** 跟以前有什麼不同: the conclusions of earlier exports. */
  old: boolean;
  /** 現在到哪了: what is still open. */
  open: boolean;
}
export const FIRST_OPTIONS: ExportOptions = { why: true, old: false, open: false };

/** A card as an export reads it. Nothing in here is written back. */
export interface ExportCard {
  id: string;
  parentId: string | null;
  title: string;
  /** The Summary as the card has it: one sentence, or a sentence and its points. "" when there is none. */
  summary: string;
  /** The question the card answers, "" when its prompt asks none. */
  question: string;
  author: NoteAuthor;
  /** It has a box of what an older version said, which is not exported. */
  earlier?: true;
  /** Absent on a text of the user's own. */
  proof?: NoteProof;
  /** Local day, YYYY-MM-DD; "" when not known. */
  date: string;
  /** The text of the card, with and without the questions it lists as open. Empty: it has no text of its own. */
  body: BodyPart[];
  settled: BodyPart[];
  /** The open questions alone, for a note without its text. */
  questions: string[];
}

/**
 * The parts of a note under its title, apart so that a later export can say what changed. Where the card hangs on the map is not among
 * them: the map has that, and a line nobody wrote is only in the way in the user's own vault (the owner, 2026-12-27).
 */
export interface NoteParts {
  /** The conclusion and the question. */
  head: string;
  /** The note of the user's own that it stands beside. */
  beside: string;
  main: string;
  /** 底下還有: the cards without a text of their own. */
  list: string;
  /** 以前的結論. */
  old: string;
}
export const PART_ORDER = ["head", "beside", "main", "list", "old"] as const;
export const joinParts = (parts: NoteParts): string =>
  PART_ORDER.map(part => parts[part])
    .filter(Boolean)
    .join("\n\n");

/** What was written for one card into one vault. It stays on this computer, outside every vault. */
export interface NoteRecord {
  id: string;
  /** From the vault's root, with "/" between folders. */
  path: string;
  /** The file's name without a date, for a later copy beside one the user changed. */
  base: string;
  /** The whole file as written. */
  text: string;
  /** The title stands in the file, not only in its name. */
  titled: boolean;
  parts: NoteParts;
  props: [string, string][];
  /** The files it shows or links, as the card names them, and their paths in that vault. */
  files: Record<string, string>;
  /** What each of them held in the map's vault when it was copied, as a hash. */
  held?: Record<string, string>;
  options: ExportOptions;
  author: NoteAuthor;
  proof?: NoteProof;
  /** The Summary as it was exported, and every conclusion exported so far. */
  summary: string;
  history: { date: string; summary: string }[];
  /** The note of the user's own that this one stands beside (a file name). */
  beside?: string;
}

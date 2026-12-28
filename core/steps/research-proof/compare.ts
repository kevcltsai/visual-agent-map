import type { FetchPage } from "../../argument-map/source-proof";
import { noteSentences, type CitedSentence } from "../../source-check";
import { noteCitations, type NoteCitations } from "./citations";
import { fetchProofSources, type PageFailure, type ProofSource } from "./sources";

/** The text of a note that is compared, and what may be read for it. */
export interface CompareInput {
  /** What is compared: `proofBody` of each part of the note. */
  parts: readonly string[];
  /** The parts with their source sections (`noteSourceText`): what the note cites. */
  notes: readonly string[];
  /** Where footnotes are looked up. */
  lookup: readonly string[];
  /** Local reference documents the writing run was given. */
  documents?: readonly { path: string; content: string }[];
  /** The only web addresses that may be opened; absent: every one the note itself writes. */
  allowed?: readonly string[];
  fetch: FetchPage;
  parseHtml: (html: string) => string;
  signal: AbortSignal;
  timeoutMs: number;
  onUnread?: (url: string, why: PageFailure) => void;
  /** Every sentence and table row is to be compared; else only the pages are read. */
  everySentence: boolean;
  /** The sentences nothing is asked about. */
  leave?: (sentence: CitedSentence) => boolean;
}
export interface Compared {
  citations: NoteCitations;
  sources: ProofSource[];
  /** The sentences to ask about, and those that cite pages of which none was read. */
  cited: CitedSentence[];
  unread: CitedSentence[];
}

/**
 * The first half of every check of a note against its pages: what it cites, those pages as the program reads them, and its sentences.
 * The proofread after a research (experiences/visual-map/research-proof.ts) and 核對 (experiences/visual-map/note-check-run.ts) both start here, ask
 * with the same step (`askNoteProof`) and look for the copied words the same way (`onPage`); what they do with the answers is their own.
 */
export async function pagesAndSentences(input: CompareInput): Promise<Compared> {
  const { parts, documents = [] } = input;
  const citations = noteCitations({
    parts,
    notes: input.notes,
    lookup: input.lookup,
    documents: documents.map(document => document.path)
  });
  const sources = await fetchProofSources({
    parts,
    citations,
    allowed: input.allowed ?? citations.urls,
    fetch: input.fetch,
    parseHtml: input.parseHtml,
    documents,
    signal: input.signal,
    timeoutMs: input.timeoutMs,
    ...(input.onUnread ? { onUnread: input.onUnread } : {})
  });
  const found = input.everySentence ? noteSentences(parts, citations, sources) : { ask: [], unread: [] };
  const { leave } = input;
  const [cited, unread] = [found.ask, found.unread].map(list =>
    leave ? list.filter(sentence => !leave(sentence)) : list
  );
  return { citations, sources, cited, unread };
}

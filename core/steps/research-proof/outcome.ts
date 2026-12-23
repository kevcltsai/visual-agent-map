/** What the proofread of one researched card came to; the completion lines are made from this (the consumers own the sentences). */

/** Why the proofread or the fix did not take effect. The note stays as the research wrote it. */
export type ProofSkipReason =
  "failed" | "timeout" | "stopped" | "bad_reply" | "budget" | "too_long" | "edited" | "locked" | "gone" | "refused";

/** A sentence that is still open, and what the reader can look at. */
export interface OpenReason {
  /** The sentence as in `open`. */
  said: string;
  /**
   * unconfirmed: it has a source, but the page says it differently, does not say it, gives no such year or was not read;
   * found_after_all: it says something was not found, and a page that was read has it; no_source: it cites nothing.
   */
  group: "unconfirmed" | "found_after_all" | "no_source";
  /** The sentence with the words its line leads in with (year, unit), when it stands in a series. */
  text?: string;
  /** The page to compare with, at the passage when there is one, and whether the program read it. */
  url?: string;
  read?: boolean;
  /** It opened, but was too long to be read. */
  tooLong?: true;
}

export interface ResearchProofOutcome {
  /** Sentences the fix changed. */
  fixed: number;
  /** Checks the proofreader reported as unverifiable, fluency aside (nothing is written to the note for them). */
  unverified: number;
  /** Cited sources not read completely (could not be read, too long to send, or with no address). */
  unreadable: number;
  /** Every reported problem that was not fixed in the note, for any reason (no evidence, a quote that is not in the note, not fixable, a link in the quote, refused, left out of the reply, over the limits). */
  unchanged: number;
  /** Full research: tagged statements the program checked against the pages, and how many it took out of the note. */
  claimsChecked?: number;
  claimsRemoved?: number;
  /** Full research: sentences with a number that no tag, no page read and no sum of the sentence holds (counted; cut only when COVERAGE_REMOVES is on). */
  uncovered?: number;
  /** Full research: how many facts of the note were compared with the pages read; `unverified` then counts those not confirmed. */
  compared?: number;
  /** Full research: sentences the page holds, whose year it does not give. They are among `open`, never counted as without a source. */
  undated?: number;
  /**
   * The sentences behind `unverified`, `unchanged` and `uncovered` that are still in the note, as plain text, so the user is told
   * which ones to look at. Kept in memory only.
   */
  open?: string[];
  /** Full research: how many sentences still in the note state a number that was not found (see core/unfound-numbers.ts). None: the card can be 高. */
  openNumbers?: number;
  /** Full research: why each sentence of `open` is there, in the same order. Kept in memory only. */
  openFrom?: OpenReason[];
  /** Statements taken out of the note because no page holds them. The summary may still say them. Kept in memory only. */
  gone?: string[];
  /** No cited source was read completely: only contradictions and fluency could be checked. */
  noSources: boolean;
  /** Set when something did not happen: "proof" = never proofread; "fix" = problems were found but nothing was written. */
  skipped?: { phase: "proof" | "fix"; reason: ProofSkipReason };
}

/** A sentence of a note as the reader sees it: link words without the address, no footnote marks, no emphasis marks. */
export const asRead = (text: string): string =>
  text
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
    .replace(/\[\^[^\]\n]+\]/g, "")
    .replace(/<[^>\n]+>|\*\*|__|`/g, "")
    .replace(/\s+/g, " ")
    .trim();
export const squeezed = (text: string): string => asRead(text).normalize("NFKC").replace(/\s+/g, "");

/** The doubted sentences that still stand in `note`, each once and as read; one inside another is left to the longer one. */
export function openSentences(doubted: readonly string[], note: string): string[] {
  const inNote = squeezed(note);
  const found = new Map<string, string>();
  for (const sentence of doubted) {
    const key = squeezed(sentence);
    if (key && inNote.includes(key)) found.set(key, asRead(sentence));
  }
  const keys = [...found.keys()];
  return keys
    .filter(key => !keys.some(other => other !== key && other.includes(key)))
    .map(key => found.get(key) as string);
}

/** The line of the note file that holds `sentence` (as `asRead` gives it), the detail first, then the summary; undefined when it is gone. */
export function sentenceLine(content: string, sentence: string): number | undefined {
  const wanted = squeezed(sentence);
  if (!wanted) return undefined;
  const lines = content.split("\n");
  const at = lines.flatMap((line, index) => (squeezed(line).includes(wanted) ? [index] : []));
  const detail = lines.findIndex(line => line.includes("visual-agent-map:detail:start"));
  return at.find(index => index > detail) ?? at.at(-1);
}

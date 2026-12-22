import type { OpenSentence } from "../../open-sources";

/** What the proofread of one researched card came to; the completion lines are made from this (the consumers own the sentences). */

/** Why the proofread or the fix did not take effect. The note stays as the research wrote it. */
export type ProofSkipReason =
  "failed" | "timeout" | "stopped" | "bad_reply" | "budget" | "too_long" | "edited" | "locked" | "gone" | "refused";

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
  /**
   * The sentences behind `unverified`, `unchanged` and `uncovered` that are still in the note, as plain text, so the user is told
   * which ones to look at. Kept in memory only.
   */
  open?: string[];
  /** `open`, one by one, with the source its place in the note links to and whether that page was read (core/open-sources.ts). Kept in memory only. */
  openFrom?: OpenSentence[];
  /** Full research: what no page backed was looked at once more, so `open` alone says what is left; `unreadable` no longer does. */
  settled?: boolean;
  /** The second look was made and answered (`settled` is also set when it failed). */
  lookedTwice?: boolean;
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

import { sentenceKind } from "../../own-view";
import type { CitedSentence, SourceAnswer } from "../../source-check";
import type { ProofSource } from "./sources";
import type { RawNoteProof } from "./step";

/** Below this many sentences a note is compared in one call: sending a page twice costs more than the wait it saves. */
export const SPLIT_SENTENCES = 16;
/** The calls that compare one note at the same time, at most. */
export const MAX_PROOF_GROUPS = 2;

/** What one of the calls that compare a note at the same time gets. */
export interface ProofGroup {
  cited: CitedSentence[];
  sources: ProofSource[];
}

/**
 * The sentences shared between two calls, for how long a comparison takes goes by how much is written. The second gets only sentences
 * that cite a page, with just the pages they cite, the shortest pages for the most sentences first; a sentence that cites none, or says
 * something was not found, needs every page and stays in the first, which gets them all. One group when the note is short or
 * there is too little to give away.
 */
export function proofGroups(cited: readonly CitedSentence[], sources: readonly ProofSource[]): ProofGroup[] {
  const whole = { cited: [...cited], sources: [...sources] };
  if (cited.length < SPLIT_SENTENCES) return [whole];
  const byPages = new Map<string, CitedSentence[]>();
  for (const sentence of cited) {
    if (!sentence.sources.length || sentenceKind(sentence.text) !== "fact") continue;
    const key = JSON.stringify([...sentence.sources].sort());
    byPages.set(key, [...(byPages.get(key) ?? []), sentence]);
  }
  const size = new Map(sources.map(source => [source.id, source.text.length]));
  const cost = (items: readonly CitedSentence[]): number =>
    items[0].sources.reduce((sum, id) => sum + (size.get(id) ?? 0), 0) / items.length;
  // A page more is only sent twice while the second has too little to do.
  const given: CitedSentence[] = [];
  for (const items of [...byPages.values()].sort((a, b) => cost(a) - cost(b)))
    if (given.length < cited.length / 3) given.push(...items);
  given.splice(Math.floor(cited.length / 2));
  if (given.length < cited.length / 4) return [whole];
  const away = new Set(given);
  const pages = new Set(given.flatMap(sentence => sentence.sources));
  return [
    { cited: cited.filter(sentence => !away.has(sentence)), sources: [...sources] },
    { cited: cited.filter(sentence => away.has(sentence)), sources: sources.filter(source => pages.has(source.id)) }
  ];
}

/**
 * The replies of the groups as one. Each answers only for its own sentences; contradictions and wording are the first one's to report;
 * the ids of the checks, which every reply counts from C1, are counted through.
 */
export function joinProofReplies(replies: readonly RawNoteProof[], groups: readonly ProofGroup[]): RawNoteProof {
  const checks: RawNoteProof["checks"] = [];
  const sourceQuotes = new Map<string, string>();
  const answers: SourceAnswer[] = [];
  replies.forEach((reply, at) => {
    const own = new Set(groups[at].cited.map(sentence => sentence.id));
    answers.push(...(reply.answers ?? []).filter(answer => own.has(answer.id)));
    for (const check of reply.checks) {
      if (at > 0 && (check.kind === "consistency" || check.kind === "fluency")) continue;
      const id = `C${checks.length + 1}`;
      const quote = reply.sourceQuotes.get(check.id);
      if (quote) sourceQuotes.set(id, quote);
      checks.push({ ...check, id });
    }
  });
  return { checks, prior: replies.flatMap(reply => reply.prior), sourceQuotes, answers };
}

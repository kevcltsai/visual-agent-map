/**
 * What one in-place redo did with the author's answer, for its log line: blocks parsed and applied, and what was left out per rule
 * (echoed request lines, "nothing added" lines, generic or repeated headings, sections or paragraphs about another chapter in an
 * intro or closing, replacements whose lines were not found, sections over the cap, research-voice or vague-source sentences).
 */
export interface ExpandStats {
  parsed: number;
  applied: number;
  echo: number;
  noop: number;
  generic: number;
  repeat: number;
  scope: number;
  mismatch: number;
  cap: number;
  voice: number;
}
export const emptyExpandStats = (): ExpandStats => ({
  parsed: 0,
  applied: 0,
  echo: 0,
  noop: 0,
  generic: 0,
  repeat: 0,
  scope: 0,
  mismatch: 0,
  cap: 0,
  voice: 0
});

import { SUMMARY_LIMIT, summaryWidth, truncateSummary } from "../ai/result-utils";
import { sentenceWithList } from "./deep-summary";

/**
 * The examples a card's text holds ("例如…", "for example …"). A research writes the conclusion anew; an example the card had goes on
 * standing there unless the reply changes or removes it and says why. Only an example that names itself as one is seen. Pure.
 */
const MARKER = String.raw`(?:例如|比如|譬如|舉例(?:來說|而言)?|举例(?:来说|而言)?|比方[說说]?|例えば|たとえば|예를 들어|(?<![a-z])(?:for example|for instance|e\.g\.|par exemple|por ejemplo|zum beispiel)(?![a-z]))`;
const STARTS_WITH_MARKER = new RegExp(`^${MARKER}`, "i");
/** Where an example may begin: at the start, after a mark, or (Latin text) after a space. */
const EXAMPLE_START = new RegExp(String.raw`(?:^|(?<=[。！？；，、：!?;,:—\s]))${MARKER}`, "gi");
const IN_BRACKETS = new RegExp(String.raw`\s*[（(]\s*(${MARKER}[^（()）]*)[)）]`, "gi");
const SENTENCE_END = /[。！？!?…]|\.(?=\s|$)/;
const WIDE = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7a3]/;

/** The text closed as a sentence of its own, without the comma that joined it to the next part. */
const closed = (text: string): string => {
  const bare = text.trim().replace(/[，、：；,:;—\s]+$/, "");
  if (!bare || /[。！？!?….」』”"]$/.test(bare)) return bare;
  return `${bare}${WIDE.test(bare) ? "。" : "."}`;
};
const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
const joined = (parts: readonly string[]): string =>
  parts
    .filter(Boolean)
    .reduce((text, part) => (!text || WIDE.test(text.slice(-2) + part[0]) ? text + part : `${text} ${part}`), "");

/** The text before the first example, and every example up to the next one. */
function split(text: string): { conclusion: string; examples: string[] } {
  const bracketed: string[] = [];
  const open = text.replace(IN_BRACKETS, (_all, inside: string) => {
    bracketed.push(inside);
    return "";
  });
  const starts = [...open.matchAll(EXAMPLE_START)].map(match => match.index);
  return {
    conclusion: closed(open.slice(0, starts[0] ?? open.length)),
    examples: [...starts.map((at, index) => open.slice(at, starts[index + 1])), ...bracketed].map(part =>
      capital(closed(part))
    )
  };
}

const sentenceCount = (text: string): number =>
  text.split(new RegExp(SENTENCE_END, "g")).filter(part => part.trim()).length;

/**
 * The examples of a one-sentence conclusion, in order; none for a 詳細摘要 (its examples stand inside the paragraph: see
 * {@link withLostExamples}). After a research the conclusion alone may be as long as a summary, with its examples behind it.
 */
export function conclusionExamples(summary: string): string[] {
  return conclusionParts(summary)?.examples ?? [];
}
/** That conclusion and its examples apart; undefined for a text that is none, or has no example. */
export function conclusionParts(summary: string): { conclusion: string; examples: string[] } | undefined {
  if (sentenceWithList(summary)) return undefined;
  const { conclusion, examples } = split(summary.trim());
  if (!examples.length) return undefined;
  const short =
    summaryWidth(summary) <= SUMMARY_LIMIT ||
    (sentenceCount(conclusion) <= 1 &&
      summaryWidth(conclusion) <= SUMMARY_LIMIT &&
      summaryWidth(examples.join("")) <= SUMMARY_LIMIT);
  return short ? { conclusion, examples } : undefined;
}

/** The words of a text alone, to tell a copy from another text. */
export const sameWords = (text: string): string =>
  text
    .normalize("NFKC")
    .replace(/[\p{P}\s]/gu, "")
    .toLowerCase();

/** Another example in the place of `old`, as it is stored: it still names itself one, so the next research sees it. */
export function changedExample(old: string, reply: string): string | undefined {
  const text = reply.replace(/\s+/g, " ").trim();
  if (!sameWords(text.replace(STARTS_WITH_MARKER, ""))) return undefined;
  const marker = STARTS_WITH_MARKER.exec(old)?.[0] ?? "";
  const marked = STARTS_WITH_MARKER.test(text) ? text : `${marker}${WIDE.test(marker) ? "" : " "}${text}`;
  return closed(truncateSummary(marked, Math.max(SUMMARY_LIMIT, summaryWidth(old))));
}

/** The reply's conclusion with the examples behind it. An example the reply wrote into the conclusion all the same is not said twice. */
export function withExamples(reply: string, examples: readonly string[]): string {
  const { conclusion } = split(reply.trim());
  return joined([closed(truncateSummary(conclusion || reply)), ...examples]);
}

/** Pairs of characters of a script without spaces, whole words of any other: what two wordings of one example share. */
function grams(text: string): Set<string> {
  const out = new Set<string>();
  for (const word of text
    .normalize("NFKC")
    .toLowerCase()
    .match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7a3]+|[\p{L}\p{N}]+/gu) ?? []) {
    if (!WIDE.test(word)) out.add(word);
    else if (word.length === 1) out.add(word);
    else for (let at = 0; at < word.length - 1; at++) out.add(word.slice(at, at + 2));
  }
  return out;
}
const sentences = (text: string): string[] =>
  text.split(/(?<=[。！？!?])|(?<=\.)(?=\s)|[\n|]/).filter(part => part.trim());
/** How much of an example must stand in one or two sentences beside each other for it to be the same example in other words. */
const SAME_EXAMPLE = 0.5;

/** The example sentences of `before` that `now` no longer has, not even in other words. */
export function lostExamples(before: string, now: string): string[] {
  const had = sentences(before).flatMap(sentence => split(sentence).examples);
  if (!had.length) return [];
  const parts = sentences(now).map(grams);
  const places = parts.map((part, index) => new Set([...part, ...(parts[index + 1] ?? [])]));
  return [...new Set(had)].filter(example => {
    const own = [...grams(example.replace(STARTS_WITH_MARKER, ""))];
    return (
      own.length > 0 && !places.some(place => own.filter(gram => place.has(gram)).length >= own.length * SAME_EXAMPLE)
    );
  });
}

/** A 詳細摘要 written anew, with the examples it lost put back at its end (a list gets a line for each). */
export function withLostExamples(before: string, now: string): string {
  const lost = lostExamples(before, now);
  if (!lost.length) return now;
  return sentenceWithList(now)
    ? `${now}\n${lost.map(example => `- ${example}`).join("\n")}`
    : joined([closed(now), ...lost]);
}

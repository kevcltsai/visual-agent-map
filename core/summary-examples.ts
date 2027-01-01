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
  const bare = text.trim().replace(/(?<![，、：；,:;—\s])[，、：；,:;—\s]+$/, "");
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

/**
 * The words of a text alone, to tell a copy from another text. A mark that makes another statement or figure of it counts too: a
 * question mark, the # of C#, a minus, a percent sign, and what stands between two digits (1.5 and 15), but not the comma of 1,500.
 */
export const sameWords = (text: string): string =>
  text
    .normalize("NFKC")
    .replace(/\s/g, "")
    .replace(/(?<=\d),(?=\d{3})/g, "")
    .replace(/[−–](?=\p{Sc}?\d)/gu, "-")
    .replace(
      /(\?|(?<=[a-z])#|(?<=\d)%|-(?=\p{Sc}?\d)|(?<=\d)\p{P}(?=\d))|\p{P}/giu,
      (_all, meant?: string) => meant ?? ""
    )
    .toLowerCase();

/** Another example in the place of `old`, as it is stored: it still names itself one, so the next research sees it. */
export function changedExample(old: string, reply: string, limit: number): string | undefined {
  const text = reply.replace(/\s+/g, " ").trim();
  if (!sameWords(text.replace(STARTS_WITH_MARKER, ""))) return undefined;
  const marker = STARTS_WITH_MARKER.exec(old)?.[0] ?? "";
  const marked = STARTS_WITH_MARKER.test(text) ? text : `${marker}${WIDE.test(marker) ? "" : " "}${text}`;
  return closed(truncateSummary(marked, limit));
}

/**
 * The reply's conclusion with the examples behind it. An example the reply wrote into the conclusion all the same is not said twice;
 * a new one stays while the examples together are no longer than a summary.
 */
export function withExamples(reply: string, examples: readonly string[]): string {
  const own = split(reply.trim());
  const all = [...examples];
  for (const example of own.examples)
    if (lostExamples(example, all.join("\n")).length && summaryWidth([...all, example].join("")) <= SUMMARY_LIMIT)
      all.push(example);
  return joined([closed(truncateSummary(own.conclusion || (all.length ? "" : reply))), ...all]);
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

/** Every example in a text, sentence by sentence. */
export const examplesIn = (text: string): string[] => sentences(text).flatMap(sentence => split(sentence).examples);

/** The example sentences of `before` that `now` no longer has, not even in other words. */
export function lostExamples(before: string, now: string): string[] {
  const had = examplesIn(before);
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

/** `text` without the examples `gone` picks; the sentence one stands in keeps the rest of its words. */
export function withoutExamples(text: string, gone: (example: string) => boolean): string {
  // Sentence by sentence in its place, never by looking for its words: another example may begin with them.
  return text
    .split(/(?<=[。！？!?\n|])|(?<=\.)(?=\s)|(?=[\n|])/)
    .map(sentence => {
      const { conclusion, examples } = split(sentence);
      const kept = examples.filter(example => !gone(example));
      if (kept.length === examples.length) return sentence;
      const before = /^\s*/.exec(sentence)![0];
      return before + joined([sameWords(conclusion) ? conclusion : "", ...kept]);
    })
    .join("");
}

/**
 * A 詳細摘要 written anew, with the examples it lost put back at its end, within `limit`: the new text makes room for them, but they
 * take no more than half of it. What does not fit stays out.
 */
export function withLostExamples(before: string, now: string, limit: number): string {
  let text = truncateSummary(now, limit);
  let back: string[] = [];
  // Cutting the text can lose another example, which then needs room too.
  for (let round = 0; round < 4; round++) {
    const next: string[] = [];
    for (const example of lostExamples(before, text))
      if (summaryWidth([...next, example].join("")) <= limit / 2) next.push(example);
    if (next.every(example => back.includes(example))) break;
    back = [...new Set([...back, ...next])].filter(
      example => next.includes(example) || lostExamples(example, text).length > 0
    );
    text = truncateSummary(now, limit - summaryWidth(back.join("")) - 1);
  }
  return back.length ? joined([closed(text), ...back]) : text;
}

/** Old examples that come back beside a reply of one or two points. */
const EXAMPLES_BACK = 3;
/** The same for the points of a list: every new point stays, and with more than a few points the examples take no more than half of it. */
export function pointsWithLostExamples(before: string, lead: string, points: readonly string[]): string[] {
  const lost = lostExamples(before, [lead, ...points].join("\n"));
  // Cut: inside, only against growing with every research: more old examples than new points at once.
  return [...points, ...lost.slice(0, Math.max(points.length, EXAMPLES_BACK)).map(example => truncateSummary(example))];
}

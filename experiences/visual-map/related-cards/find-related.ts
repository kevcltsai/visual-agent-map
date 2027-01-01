/**
 * The part of 「相關卡片」 that needs no AI: which cards of the other maps hold the words of a topic, how a card is named in the list,
 * and whether a sentence stands in a text. Pure.
 */
import { foldSearchText, type CorpusCard } from "../cross-map-corpus";
import { RELATED_CANDIDATE_LIMIT } from "../../../core/steps/related-pick/step";

/** One map gives at most this many candidates, so a large map about the topic leaves room for the others. */
export const RELATED_PER_MAP = 5;
/** A word in the title says more about what a card is about than the same word in its text. */
const TITLE_WEIGHT = 3;

/** Whether a folded text holds a folded word; a Latin word only as a word of its own ("ai" is not in "email"). */
function finder(word: string): (text: string) => boolean {
  if (!/^[\p{Script=Latin}\p{N}][\p{Script=Latin}\p{N} .&'/-]*$/u.test(word)) return text => text.includes(word);
  const escaped = word.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  const whole = new RegExp(`(?<![\\p{Script=Latin}\\p{N}])${escaped}(?![\\p{Script=Latin}\\p{N}])`, "u");
  return text => text.includes(word) && whole.test(text);
}

/**
 * The cards of the other maps in which the words are, best first. A rare word counts for more than one that many cards have, and a
 * word that more than half of all cards have says nothing. AI-locked cards are left out: they are not brought to the AI.
 */
export function relatedCandidates(
  cards: readonly CorpusCard[],
  words: readonly string[],
  mapId: string,
  limit = RELATED_CANDIDATE_LIMIT
): CorpusCard[] {
  const score = new Float64Array(cards.length);
  for (const word of new Set(words.map(each => foldSearchText(each.trim())).filter(each => [...each].length > 1))) {
    const has = finder(word);
    const hits = cards.map(card => (has(card.foldedTitle) ? TITLE_WEIGHT : 0) + (has(card.foldedBody) ? 1 : 0));
    const found = hits.filter(Boolean).length;
    if (!found || (cards.length > 20 && found * 2 > cards.length)) continue;
    const rare = Math.log(1 + cards.length / found);
    hits.forEach((hit, i) => (score[i] += hit * rare));
  }
  const perMap = new Map<string, number>();
  return cards
    .map((card, i) => ({ card, score: score[i], i }))
    .filter(({ card, score: points }) => points > 0 && card.mapId !== mapId && !card.aiLocked)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .filter(({ card }) => {
      const taken = perMap.get(card.mapId) ?? 0;
      perMap.set(card.mapId, taken + 1);
      return taken < RELATED_PER_MAP;
    })
    .slice(0, limit)
    .map(({ card }) => card);
}

/** The topic a card belongs to, for the front of its row; "" when the card is that topic, or its name only repeats the map's. */
export function rootLabel(card: Pick<CorpusCard, "title" | "mapTitle" | "nodeId" | "rootId">, root?: string): string {
  if (!root || card.rootId === card.nodeId || root === card.title) return "";
  const map = foldSearchText(card.mapTitle.trim());
  return map && foldSearchText(root).includes(map) ? "" : root;
}

/** Only the letters and digits of a text, folded: how a sentence of a Markdown note is told in the same note as it is shown. */
export const lettersOf = (text: string): string => foldSearchText(text).replace(/[^\p{L}\p{N}]/gu, "");
/** The letters of a Markdown text as a reader sees them: without the addresses of links, pictures and footnote marks. */
export const shownLetters = (markdown: string): string =>
  lettersOf(
    markdown
      .replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)|\[\^[^\]]*\]|<[^>]+>/g, "")
      .replace(/(?<!\[)\[\[(?<!\[\[[^\]]*?\[\[)(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
      .replace(/(?<!\[)\[([^\]]*)\]\([^)]*\)/g, "$1")
  );
/** Shorter than this a "sentence" could stand anywhere. */
const QUOTE_MIN = 6;
/** The sentence if the text really has it, else "": the AI may have changed it, and then nothing is marked. */
export function quoteIn(text: string, quote: string): string {
  const said = shownLetters(quote);
  return [...said].length >= QUOTE_MIN && shownLetters(text).includes(said) ? quote : "";
}

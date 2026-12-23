import type { MapNode } from "../map-graph";
import { asksUser } from "./note-labels";
import { openQuestionsFor, withoutQuestions } from "./open-questions";

/** What an older note puts in front of each suggestion. */
const LABEL = /^(?:可以接著研究|可以接着研究|Could research next)[ \t]*[：:][ \t]*/i;

/** The title of the card a listed question would become; "" when it is no suggestion. */
function titleOf(question: string): string {
  return asksUser(question)
    ? ""
    : question
        .replace(LABEL, "")
        .replace(/[。.]$/, "")
        .trim();
}

/** Every suggestion a note lists, in its order, handled or not. */
export function suggestionsIn(id: string, detail: string | undefined): string[] {
  return [...new Set(openQuestionsFor(id, detail).map(titleOf).filter(Boolean))];
}

/** The suggestions of a card the user has neither added nor dismissed. */
export function openSuggestions(node: Pick<MapNode, "id" | "suggestionsLeft">, detail: string | undefined): string[] {
  const all = suggestionsIn(node.id, detail);
  const { suggestionsLeft: left } = node;
  return left ? all.filter(title => left.includes(title)) : all;
}

/** The text of a note without its suggestions, for a place that shows them as cards to add. */
export function withoutSuggestions(detail: string): string {
  return withoutQuestions(detail, question => !!titleOf(question));
}

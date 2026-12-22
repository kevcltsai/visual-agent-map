import { rawErrorText } from "../../ai/plain-error";
import { classifyProviderError } from "../../ai/provider-error";
import type { GrowingCards } from "../../core/growing-cards";
import { t } from "../../i18n";

/** What a first map that ended early still lacks, as far as the AI's own list of the first level and its last card tell. */
export function unwrittenBranches(cards: GrowingCards): { missing: string[]; unfinished: string } {
  if (cards.ended) return { missing: [], unfinished: "" };
  const root = cards.cards.find(card => !card.parentId);
  const top = root?.ref ? `new:${root.ref}` : null;
  const written = new Set(cards.cards.filter(card => card.parentId === top).map(card => card.title));
  const missing = cards.titles.slice(1).filter(title => !written.has(title));
  // The branch of the card being written, or of the last one finished: nothing says that it was complete.
  const byRef = new Map(cards.cards.filter(card => card.ref).map(card => [`new:${card.ref}`, card]));
  let at = cards.writing ? byRef.get(cards.writing.parentId) : cards.cards.at(-1);
  for (let step = 0; at && at.parentId !== top && step < cards.cards.length; step++) at = byRef.get(at.parentId);
  return { missing, unfinished: at?.title ?? "" };
}

/** The lines under "the finished cards stay": what is not written yet, and what to type to get it. */
export function keptNextStep(cards: GrowingCards): string {
  const { missing, unfinished } = unwrittenBranches(cards);
  const example = missing[0] ?? unfinished;
  return [
    missing.length ? t("ui.map_growing_missing_0", missing.join(t("ui.map_chat_count_separator"))) : "",
    unfinished ? t("ui.map_growing_unfinished_0", unfinished) : "",
    example ? t("ui.map_growing_add_0", example) : ""
  ]
    .filter(Boolean)
    .map(line => `\n${line}`)
    .join("");
}

/**
 * Why the AI stopped early, for a message that keeps the cards: the usual text also says that the map was not changed and to send it
 * all again, which would make the cards twice. Only what must be done first (sign in, wait for the quota) stays.
 */
export function failureReason(error: unknown, text: string): string {
  if ((error as { code?: unknown } | null)?.code === "invalid") return t("ui.map_growing_failed_invalid");
  const reason = (/^.+?(?:。|\.(?=\s|$))/u.exec(text)?.[0] ?? text).trim();
  const kind = classifyProviderError(rawErrorText(error));
  const first =
    kind === "quota" ? t("error.plain_next_quota") : kind === "auth" ? t("ui.map_growing_failed_signin") : "";
  return first ? `${reason}\n${first}\n` : reason;
}

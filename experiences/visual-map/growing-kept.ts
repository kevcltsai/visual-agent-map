import { quotaNextStep, rawErrorText } from "../../ai/plain-error";
import { apiKeyMessage, classifyProviderError } from "../../ai/provider-error";
import type { GrowingCards } from "../../core/growing-cards";
import { t } from "../../i18n";
import type { KeptCards, MapChatMessage, MapChatReplyUndoState } from "./map-chat-types";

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
function keptNextStep(cards: GrowingCards): string {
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
function failureReason(error: unknown, text: string): string {
  if ((error as { code?: unknown } | null)?.code === "invalid") return t("ui.map_growing_failed_invalid");
  const reason = firstSentence(text);
  const raw = rawErrorText(error);
  const aboutKey = apiKeyMessage(raw);
  if (aboutKey) return `${reason}\n${t(aboutKey)}\n`;
  const kind = classifyProviderError(raw);
  const first = kind === "quota" ? quotaNextStep(raw, t) : kind === "auth" ? t("ui.map_growing_failed_signin") : "";
  return first ? `${reason}\n${first}\n` : reason;
}

const firstSentence = (text: string): string => (/^.+?(?:。|\.(?=\s|$))/u.exec(text)?.[0] ?? text).trim();

/** What a failed answer says once its question went out again: only what happened, no call to try again (its Retry is gone too). */
export const failureRecord = (error: unknown, text: string): string =>
  (error as { code?: unknown } | null)?.code === "invalid" ? t("ui.map_chat_error_invalid_past") : firstSentence(text);

/** The two things an answer that ended early says about its finished cards: while they are on the map, and once an undo took them away. */
export function keptAfterFailure(error: unknown, text: string, count: number, cards: GrowingCards): KeptCards {
  const reason = failureReason(error, text);
  return {
    said: t("ui.map_growing_failed_0_1", reason, count) + keptNextStep(cards),
    undone: t("ui.map_growing_undone_0_1", reason, count),
    record: t("ui.map_growing_undone_0_1", failureRecord(error, text), count)
  };
}
export const keptAfterStop = (count: number, cards: GrowingCards): KeptCards => ({
  said: t("ui.map_growing_stopped_0", count) + keptNextStep(cards),
  undone: t("ui.map_growing_undone_0_1", t("ui.map_chat_stopped"), count)
});

/**
 * An undo or a redo moved: the answer says what is true of its cards now. True when its words changed. Any other place of the step
 * ("other") tells nothing new: both ways it passes through "undone" or "top" first.
 */
export function followKept(
  message: MapChatMessage,
  stateOf: (step: object) => MapChatReplyUndoState | undefined
): boolean {
  const kept = message.kept;
  const state = kept?.step && stateOf(kept.step);
  if (!kept || (state !== "undone" && state !== "top") || !!kept.gone === (state === "undone")) return false;
  kept.gone = state === "undone";
  const [from, to] = kept.gone ? [kept.said, kept.undone] : [kept.undone, kept.said];
  if (message.text === from) message.text = to;
  message.record = kept.gone ? kept.record : undefined;
  // After text that had streamed in, the sentence is a line of its own.
  message.lines = message.lines.map(line => (line.text === from ? { ...line, text: to } : line));
  return true;
}

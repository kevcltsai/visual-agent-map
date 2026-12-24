import type { MapChatMessage } from "./map-chat-types";

/** A sentence the chief editor opened with, and the message it was said ahead of. */
export interface ChatOpening {
  at: number;
  message: MapChatMessage;
}

/** A question the program asked: an automatic round, or the automatic retry of a failed one. Its label is not the user's words. */
export const programAsked = (message: MapChatMessage): boolean =>
  message.role === "user" && !!(message.auto || message.autoRetry);

/**
 * The question of an automatic round has no row: its round is listed in the record of the task it belongs to. Likewise the automatic
 * retry of a failed round: its question repeats the one above, and the failed attempt it replaces gives way to it.
 * What the user typed while such a round worked is their own words, so that question keeps a row with only those.
 */
const hasRow = (message: MapChatMessage, next: MapChatMessage | undefined): boolean =>
  !!message.steers?.length || !(message.auto || message.autoRetry || next?.autoRetry);

/** The rows of the log in order: the messages, with each opening before the message it was said ahead of. */
export function loggedRows(messages: readonly MapChatMessage[], openings: readonly ChatOpening[]): MapChatMessage[] {
  const rows = messages.flatMap((message, index) => [
    ...openings.filter(opening => opening.at === index).map(opening => opening.message),
    ...(hasRow(message, messages[index + 1]) ? [message] : [])
  ]);
  return [...rows, ...openings.filter(opening => opening.at >= messages.length).map(opening => opening.message)];
}

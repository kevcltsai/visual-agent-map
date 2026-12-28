// Result lines that change after an answer was given: work behind the map that ended, or that was done after all. No DOM.
import { onceImageLines, type MapChatLine, type MapChatMessage } from "./map-chat-types";

/** Adds them to the last answer (only to `onlyTo` when that is given); true when they are to be shown now. */
export function addLateLines(
  last: MapChatMessage | undefined,
  lines: readonly MapChatLine[],
  onlyTo?: MapChatMessage
): boolean {
  if (!last || last.role !== "assistant" || (onlyTo && last !== onlyTo)) return false;
  if (last.streaming || last.lateFailures) {
    last.lateFailures = [...(last.lateFailures ?? []), ...lines.map(failure => ({ was: null, next: null, failure }))];
    return false;
  }
  last.lines = onceImageLines([...last.lines, ...lines]);
  return true;
}

/** Takes away the lines that are no longer true, also from the record; false when there was none. */
export function dropLateLines(messages: readonly MapChatMessage[], over: (line: MapChatLine) => boolean): boolean {
  const had = messages.filter(message => message.lines.some(over));
  for (const message of had) {
    message.lines = message.lines.filter(line => !over(line));
    message.relines?.();
  }
  return had.length > 0;
}

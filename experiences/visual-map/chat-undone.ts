import { followKept } from "./growing-kept";
import type { ChatRoundWork } from "./map-chat-chain-run";
import type { MapChatLine, MapChatMessage, MapChatReplyUndoState, NameOffer, UndoMark } from "./map-chat-types";

type StateOf = (step: object) => MapChatReplyUndoState | undefined;
/** What an applied reply left behind: its undo step, when it wrote something itself, and the work it started. */
export interface ReplyWrites {
  step?: object;
  work?: Pick<ChatRoundWork, "expand" | "research">;
}

/** The mark follows its step; true when it changed. "other" tells nothing new, as in {@link followKept}. */
function followMark(mark: UndoMark | undefined, stateOf: StateOf): boolean {
  const state = mark?.step && stateOf(mark.step);
  if (!mark || (state !== "undone" && state !== "top") || !!mark.gone === (state === "undone")) return false;
  mark.gone = state === "undone";
  return true;
}

/**
 * An undo or a redo moved: what the messages say of their cards, of what they did and of the name they offer follows. True when one
 * changed. A later answer of the task (`answersOf`) that only started an expansion or a research has steps of its own; steps are undone
 * newest first, so at the moment an earlier answer is undone these are too, and it follows that answer from then on.
 */
export function followUndos(
  messages: MapChatMessage[],
  stateOf: StateOf,
  answersOf: (message: MapChatMessage) => MapChatMessage[]
): boolean {
  let moved = false;
  for (const message of messages) {
    const kept = followKept(message, stateOf);
    const named = followMark(message.nameOffer, stateOf);
    const written = followMark(message.written, stateOf);
    moved ||= kept || named || written;
    if (!written || !message.written?.gone) continue;
    const answers = answersOf(message);
    for (const later of answers.slice(answers.indexOf(message) + 1))
      if (later.written && !later.written.step)
        Object.assign(later.written, { step: message.written.step, gone: true });
  }
  return moved;
}

/**
 * Marks what a finished reply wrote. Work it started may still be running when the reply is undone; when that work then comes out, it
 * is on the map, so the reply is no longer undone (`changed` draws it again).
 */
export function markWritten(
  message: MapChatMessage,
  lines: MapChatLine[],
  from: ReplyWrites,
  changed: () => void
): void {
  message.written = lines.some(line => line.status === "done") ? { step: from.step } : undefined;
  const landed = (came: boolean): void => {
    if (!came || !message.written?.gone) return;
    message.written = undefined;
    changed();
  };
  for (const { done } of from.work?.expand ?? [])
    void done.then(out => landed(out.status === "succeeded" && !out.layerComplete)).catch(() => undefined);
  for (const done of from.work?.research ?? [])
    void done.then(out => landed(out.kind === "settled" && out.succeeded > 0)).catch(() => undefined);
}

/** Everything these answers of one task did is undone: nothing that came of it is on the map, so nothing may build on it. */
export const allUndone = (answers: MapChatMessage[]): boolean =>
  answers.some(answer => answer.written?.gone) &&
  !answers.some(answer => !answer.written?.gone && answer.lines.some(line => line.status === "done"));

/** The offer of a map name stands until it is taken, and again once that step is undone; not while the reply itself is undone. */
export const offersName = (message: MapChatMessage): boolean => {
  const offer = message.nameOffer;
  return !!offer && (!offer.step || !!offer.gone) && !message.written?.gone;
};

/** The offer after its button was pressed: kept with its undo step when the name was written, over when it was not. */
export const takenOffer = (offer: NameOffer, lines: MapChatLine[], step: object | undefined): NameOffer | undefined =>
  step && lines.some(line => line.status === "done") ? Object.assign(offer, { step, gone: false }) : undefined;

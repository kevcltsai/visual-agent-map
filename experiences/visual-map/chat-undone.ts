import { followKept } from "./growing-kept";
import type { MapChatLine, MapChatMessage, MapChatReplyUndoState, NameOffer, UndoMark } from "./map-chat-types";

type StateOf = (step: object) => MapChatReplyUndoState | undefined;

/** The mark follows its step; true when it changed. "other" tells nothing new, as in {@link followKept}. */
function followMark(mark: UndoMark | undefined, stateOf: StateOf): boolean {
  const state = mark?.step && stateOf(mark.step);
  if (!mark || (state !== "undone" && state !== "top") || !!mark.gone === (state === "undone")) return false;
  mark.gone = state === "undone";
  return true;
}

/** An undo or a redo moved: what the message says of its cards, of what it did and of the name it offers follows. True when it changed. */
export function followUndo(message: MapChatMessage, stateOf: StateOf): boolean {
  const kept = followKept(message, stateOf);
  const written = followMark(message.written, stateOf);
  return followMark(message.nameOffer, stateOf) || written || kept;
}

/** The mark of what these lines tell; none when nothing was done (the step is then not theirs). */
export const writtenBy = (lines: MapChatLine[], step: object | undefined): UndoMark | undefined =>
  step && lines.some(line => line.status === "done") ? { step } : undefined;

/**
 * The answers of one task that still stand. One that wrote nothing itself (it started an expansion or a research, a step of its own)
 * goes with the answers before it: steps are undone newest first, so what came after an undone one is undone too.
 */
export const standingAnswers = (answers: MapChatMessage[]): MapChatMessage[] =>
  answers.filter((answer, at) =>
    answer.written ? !answer.written.gone : !answers.slice(0, at).some(earlier => earlier.written?.gone)
  );

/** Everything these answers of one task did is undone: nothing that came of it is on the map, so nothing may build on it. */
export const allUndone = (answers: MapChatMessage[]): boolean =>
  answers.some(answer => answer.written?.gone) &&
  !standingAnswers(answers).some(answer => answer.lines.some(line => line.status === "done"));

/** The offer of a map name stands until it is taken, and again once that step is undone; not while the reply itself is undone. */
export const offersName = (message: MapChatMessage): boolean => {
  const offer = message.nameOffer;
  return !!offer && (!offer.step || !!offer.gone) && !message.written?.gone;
};

/** The offer after its button was pressed: kept with its undo step when the name was written, over when it was not. */
export function takenOffer(offer: NameOffer, lines: MapChatLine[], step: object | undefined): NameOffer | undefined {
  const mark = writtenBy(lines, step);
  return mark && Object.assign(offer, { gone: false }, mark);
}

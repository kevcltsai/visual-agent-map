import { followKept } from "./growing-kept";
import type { ChatRoundWork } from "./map-chat-chain-run";
import { markFindingUndone, setChatBatchAnswer } from "../../core/map-chat-batch";
import type {
  LandedWork,
  MapChatLine,
  MapChatMessage,
  MapChatReplyUndoState,
  NameOffer,
  UndoMark,
  WorkKey
} from "./map-chat-types";

type StateOf = (step: object) => MapChatReplyUndoState | undefined;
/** What an applied reply left behind: its undo step, when it wrote something itself, and the work it started. */
export interface ReplyWrites {
  step?: object;
  work?: ChatRoundWork;
  /** The turn's part of the conversation record, when conversations are kept. */
  record?: { event(kind: "undo" | "redo"): void } | null;
}

/** What this reply has started so far that has undo steps of its own. */
export const startedWork = (work: ChatRoundWork | undefined): WorkKey[] => [
  ...(work?.researchIds ?? []),
  ...(work?.expand ?? []).map(({ done }) => done)
];

/** All the work this line started has ended. Work the chat does not follow never tells. */
const workEnded = ({ landed: works = [], barren, batch }: MapChatMessage, work: readonly WorkKey[]): boolean =>
  work.length > 0 &&
  work.every(
    key => works.some(mark => mark.of === key) || !!barren?.includes(key) || (typeof key === "string" && !!batch?.ended)
  );

/** Whether what this line says was done is undone. Work that still runs, or that the chat does not follow, goes with the reply's own step only. */
function lineGone(message: MapChatMessage, line: MapChatLine): boolean {
  const { work } = line;
  if (!work) return !!message.written?.gone;
  const came = (message.landed ?? []).filter(mark => work.includes(mark.of));
  if (came.some(mark => !mark.gone)) return false;
  return !!message.written?.gone || (came.length > 0 && workEnded(message, work));
}

/** Everything this answer put on the map, by itself or through the work it started, is undone. */
export function replyUndone(message: MapChatMessage): boolean {
  const { written, landed: works = [], lines } = message;
  const marks = written?.step || written?.gone ? [written, ...works] : works;
  if (!marks.length || marks.some(mark => !mark.gone)) return false;
  return !!written?.gone || lines.every(({ status, work }) => status !== "done" || !work || workEnded(message, work));
}

/** The result lines of what still stands. */
export const standingLines = (message: MapChatMessage): MapChatLine[] =>
  replyUndone(message) ? [] : message.lines.filter(line => line.status !== "done" || !lineGone(message, line));

/** Writes in the record when all this answer did is undone, or stands again. */
export function noteStand(message: MapChatMessage): void {
  const undone = replyUndone(message);
  if (undone !== !!message.notedUndone) message.noteUndo?.(undone);
  message.notedUndone = undone;
}

/** What the row of an answer shows of all this, for its key. */
export const standKey = (message: MapChatMessage): string =>
  `${replyUndone(message) ? "u" : ""}${message.written?.gone ? "g" : ""}${standingLines(message).length}/${message.batch?.undone?.length ?? 0}`;

/** The 「復原」 of the reply itself: not once its own writes are undone while work that came later stands. */
export const offersUndo = (message: MapChatMessage): boolean =>
  !!message.replyUndo && (!message.written?.gone || replyUndone(message));

/** The mark follows its step; true when it changed. "other" tells nothing new, as in {@link followKept}. */
function followMark(mark: UndoMark | undefined, stateOf: StateOf): boolean {
  const state = mark?.step && stateOf(mark.step);
  if (!mark || (state !== "undone" && state !== "top") || !!mark.gone === (state === "undone")) return false;
  mark.gone = state === "undone";
  return true;
}

/** All this answer did has undo steps of its own that the chat follows. */
const ownSteps = ({ landed: works = [], lines }: MapChatMessage): boolean =>
  works.some(mark => mark.step) && !lines.some(line => line.status === "done" && line.work && !line.work.length);

/**
 * An undo or a redo moved: what the messages say of their cards, of what they did and of the name they offer follows. True when one
 * changed. A later answer of the task (`answersOf`) that only started an expansion or a research has steps of its own; steps are undone
 * newest first, so at the moment an earlier answer is undone these are too, and it follows that answer from then on.
 */
export function followUndos(
  messages: MapChatMessage[],
  /** `stopWorkOf` ends what a reply started and still runs. */
  host: { replyUndoState?: StateOf; stopWorkOf?(work: ChatRoundWork): void },
  answersOf: (message: MapChatMessage) => MapChatMessage[]
): boolean {
  const stateOf: StateOf = step => host.replyUndoState?.(step);
  const stopWork = (work: ChatRoundWork): void => host.stopWorkOf?.(work);
  let moved = false;
  for (const message of messages) {
    const kept = followKept(message, stateOf);
    const named = followMark(message.nameOffer, stateOf);
    const written = followMark(message.written, stateOf);
    if (written && message.written?.gone) {
      goWith(message, message.written.step);
      stopStarted(message, stopWork);
      const answers = answersOf(message);
      for (const later of answers.slice(answers.indexOf(message) + 1))
        if (later.written && !later.written.step && !ownSteps(later)) {
          Object.assign(later.written, { step: message.written.step, gone: true, borrowed: true });
          goWith(later, message.written.step);
          stopStarted(later, stopWork);
        }
    }
    const works = followWork(message, stateOf);
    moved ||= kept || named || written || works;
    // The reply's own step writes its undo in the record itself.
    if (written && !message.written?.borrowed) message.notedUndone = replyUndone(message);
    else noteStand(message);
  }
  return moved;
}

/** What an undone answer started and still runs stops with it: it works for something the user took back. What it has written stays. */
function stopStarted(message: MapChatMessage, stopWork: (work: ChatRoundWork) => void): void {
  if (message.started) stopWork(message.started);
  for (const search of [...(message.images ?? []), ...(message.covers ?? [])]) search.stop?.();
}

/** Work whose own step is not known goes with this one. */
const goWith = (message: MapChatMessage, step: object | undefined): void =>
  (message.landed ?? []).forEach(mark => (mark.step ??= step));

/** The finding of this card that is on the map: the newest one that is not undone. */
const findingOf = (message: MapChatMessage, id: WorkKey): LandedWork | undefined =>
  message.landed?.filter(mark => mark.of === id && !mark.gone).at(-1);

/** Keeps what the chat tells of this card with the finding it belongs to; a look-up that still runs is not part of it. */
function keepTold(message: MapChatMessage, mark: LandedWork | undefined): void {
  const told = message.batch?.answers?.find(answer => answer.id === mark?.of);
  if (!mark?.told || !told) return;
  const { looking: _looking, ...answer } = told;
  mark.answer = answer;
}

/** The work an answer started follows its undo steps, and what the chat tells of a researched card with it. */
function followWork(message: MapChatMessage, stateOf: StateOf): boolean {
  let moved = false;
  for (const mark of message.landed ?? []) {
    const before = findingOf(message, mark.of);
    if (!followMark(mark, stateOf)) continue;
    moved = true;
    const { batch } = message;
    if (typeof mark.of !== "string" || !batch) continue;
    keepTold(message, before);
    const now = findingOf(message, mark.of);
    if (now?.answer) setChatBatchAnswer(batch, now.answer);
    // Never told: `moved` tells it now.
    else if (now && !now.told) batch.answers = batch.answers?.filter(answer => answer.id !== mark.of);
    markFindingUndone(batch, mark.of, !now);
    mark.moved?.();
  }
  return moved;
}

/** What an answer read from the record had done before `now` came out: it stands, and no undo step of it is known any more. */
function earlierWork({ batch, lines, written }: MapChatMessage, now: WorkKey): LandedWork[] {
  const works: LandedWork[] = (batch?.succeeded ?? []).flatMap(id => {
    const told = batch?.answers?.find(answer => answer.id === id);
    if (batch?.undone?.includes(id) || (id === now && !told)) return [];
    if (!told) return [{ of: id }];
    const { looking: _looking, ...answer } = told;
    return [{ of: id, told: true, answer }];
  });
  if (!written?.gone && lines.some(line => line.status === "done")) works.push({ of: "" });
  return works;
}

/** Work this answer started came out, or was run again: it is on the map, unless it was undone before it ended. */
export function landed(message: MapChatMessage, work: LandedWork): void {
  const { batch } = message;
  if (!message.landed && !message.noteUndo) message.landed = earlierWork(message, work.of);
  if (typeof work.of === "string") keepTold(message, findingOf(message, work.of));
  (message.landed ??= []).push(work);
  if (typeof work.of === "string" && batch) markFindingUndone(batch, work.of, !findingOf(message, work.of));
  noteStand(message);
}

/** Marks what a finished reply wrote, and waits for the expansions it started (`changed` draws it again). A research tells card by card. */
export function markWritten(
  message: MapChatMessage,
  lines: MapChatLine[],
  from: ReplyWrites,
  changed: () => void
): void {
  message.written = lines.some(line => line.status === "done") ? { step: from.step } : undefined;
  message.started = from.work;
  message.noteUndo = undone => from.record?.event(undone ? "undo" : "redo");
  // What it wrote can be taken back beside the reply itself.
  if (message.written && from.step) message.replyUndo = { token: from.step };
  for (const { done } of from.work?.expand ?? [])
    void done
      .then(out => {
        if (out.status === "succeeded" && (out.step || out.titles.length))
          landed(message, { of: done, step: out.step });
        else {
          (message.barren ??= []).push(done);
          noteStand(message);
        }
        changed();
      })
      .catch(() => undefined);
}

/** Everything these answers of one task did is undone: nothing that came of it is on the map, so nothing may build on it. */
export const allUndone = (answers: MapChatMessage[]): boolean =>
  answers.some(replyUndone) &&
  !answers.some(answer => !replyUndone(answer) && answer.lines.some(line => line.status === "done"));

/** The offer of a map name stands until it is taken, and again once that step is undone; not while the reply itself is undone. */
export const offersName = (message: MapChatMessage): boolean => {
  const offer = message.nameOffer;
  return !!offer && (!offer.step || !!offer.gone) && !replyUndone(message);
};

/** The offer after its button was pressed: kept with its undo step when the name was written, over when it was not. */
export const takenOffer = (offer: NameOffer, lines: MapChatLine[], step: object | undefined): NameOffer | undefined =>
  step && lines.some(line => line.status === "done") ? Object.assign(offer, { step, gone: false }) : undefined;

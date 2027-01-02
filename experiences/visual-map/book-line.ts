import { t } from "../../i18n";
import { cellText, renderEta } from "./book-foot";
import type { BookBarActions, BookBarState } from "./book-pipeline-ui";
import { bookSayText } from "./book-say";
import type { RunRank } from "./run-box";

// The one line of a picture book under the map's header (run-stack.ts): its title, what it is at, and which keys stay on it.

/** The title on the line. A long book title is cut, never the state after it: the details have all of it. */
export function renderTitle(top: HTMLElement, state: BookBarState, text: string): void {
  const at = state.book ? text.indexOf(state.book) : -1;
  if (!state.book || at < 0) return void top.createEl("b", { cls: "vam-book-bar-title", text });
  const title = top.createEl("b", { cls: "vam-book-bar-title is-named", attr: { title: text } });
  title.createSpan({ text: text.slice(0, at) });
  title.createSpan({ cls: "vam-book-bar-name", text: state.book });
  title.createSpan({ text: text.slice(at + state.book.length) });
}

/** What stops for the user comes first; a book the user stopped, or a finished one, only stands there. */
export function bookRank(state: BookBarState, running: boolean): RunRank {
  if (running) return "book";
  if (state.mode === "done" || (state.mode === "stopped" && !state.failure)) return "rests";
  return "waits";
}

/** The keys that stay on the line while nothing runs: the way on. */
export function lineKeys(state: BookBarState, oneStop: boolean): string[] {
  if (oneStop) return [".vam-book-one-read", ".vam-book-confirm", ".vam-book-back-to-plan"];
  switch (state.mode) {
    case "gate1":
      return [".vam-book-trial", ".vam-book-confirm", ".vam-book-back-to-plan"];
    case "changed":
      return [".vam-book-map-replan", ".vam-book-map-keep"];
    case "budget":
      return [".vam-book-add-budget"];
    case "done":
      return (state.ai.open > 0 || state.ai.unchecked) && state.fixAgain
        ? [".vam-book-fix-again", ".vam-book-read"]
        : [".vam-book-read", ".vam-book-share"];
    default:
      return [".vam-book-resume"];
  }
}

/** While the book is at work: the numbers of the step in work, what is written now, and how long it still takes. */
export function renderNow(top: HTMLElement, state: BookBarState, actions: BookBarActions): void {
  const { model } = state;
  const cell = model.stages.find(stage => stage.running || stage.state === "run");
  const numbers = state.again
    ? t("ui.book_bar_fix_again_0_1_2", state.again.done, state.again.total, state.ai.open)
    : cell && !cell.bookLeft && model.say.code !== "global"
      ? cellText(cell)
      : "";
  if (numbers) top.createSpan({ cls: "vam-book-bar-counts vam-run-count", text: numbers });
  // The plan's own sentence says the numbers again.
  const work = state.workLine?.at ?? (model.say.code === "plan" || state.again ? "" : bookSayText(model).main);
  if (work) top.createSpan({ cls: "vam-run-work", text: work, attr: { title: work } });
  const { job } = model.say;
  if (job && actions.trackClock) {
    const clock = top.createSpan({ cls: "vam-book-say-clock" });
    clock.setAttr("aria-hidden", "true");
    actions.trackClock(clock, job.startedAt);
  }
  renderEta(top, model, actions.trackEta);
}

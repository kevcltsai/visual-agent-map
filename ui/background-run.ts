import { Notice } from "obsidian";
import { t } from "../i18n";

/**
 * Background AI runs: the shared surface for dialogs that hide themselves once AI starts.
 *
 * Detach rule (every dialog that adopts this follows it):
 * - The dialog closes itself inside the `confirmAiUsage` run callback, before the provider call, after it set its own
 *   `detached = true`. From then on `onClose` no longer aborts the dialog's controller; Stop lives on the card or in the
 *   status bar, and a Stop pressed before the provider accepts the request aborts that same controller.
 * - Closing the dialog before AI starts (usage notice not confirmed, settings still saving, validation failing) still
 *   cancels, and a declined usage notice leaves the dialog open.
 * - After detaching, the dialog's DOM is never written. Completion is a Notice with a review button plus the badge or
 *   status-bar entry that stays; a review screen never opens by itself.
 */
export interface BackgroundAction {
  label: string;
  open: () => void;
}

/**
 * One Notice that reports a finished background run. With actions it carries one button each; pressing one runs its
 * `open()` and hides the Notice. Without the host's fragment helper (tests, non-Obsidian hosts) it is a plain message.
 * It stays long enough to be pressed, so it stands off the map's header buttons (see {@link clearOfHeader}).
 */
export function backgroundResultNotice(
  message: string,
  action?: BackgroundAction | readonly BackgroundAction[],
  timeout?: number
): Notice {
  const actions: readonly BackgroundAction[] = action === undefined ? [] : "label" in action ? [action] : action;
  // The fragment helper is a host global; a host without it (tests) gets the plain message.
  const make = (window as { createFragment?: typeof createFragment }).createFragment;
  if (!actions.length || typeof make !== "function") return clearOfHeader(new Notice(message, timeout));
  let notice: Notice | undefined;
  const fragment = make(el => {
    el.createSpan({ text: message, cls: "vam-background-notice-text" });
    for (const item of actions)
      el.createEl("button", { text: item.label, cls: "vam-background-notice-action" }).addEventListener("click", () => {
        notice?.hide();
        item.open();
      });
  });
  notice = clearOfHeader(new Notice(fragment, timeout));
  return notice;
}

/** A Notice for a run that has no other place on the screen, with its Stop: it stays until `hide`. */
export interface RunningNotice {
  /** The run is at another count. */
  say(words: string): void;
  hide(): void;
}
/**
 * `time` adds to the line how long the run takes; what it adds is kept when the words change. With `stays` a click on it does not close it,
 * because nothing else would say that the run goes on.
 */
export function runningNotice(
  message: string,
  stop: BackgroundAction,
  time: (line: HTMLElement) => void,
  stays = false
): RunningNotice {
  const notice = backgroundResultNotice(message, stop, 0);
  const el = notice.containerEl as HTMLElement | undefined;
  const line = el?.querySelector<HTMLElement>(".vam-background-notice-text");
  line?.empty();
  const words = line?.createSpan({ text: message });
  if (line) time(line);
  if (stays)
    el?.addEventListener(
      "click",
      event => {
        if (!(event.target as HTMLElement).closest("button")) event.stopImmediatePropagation();
      },
      true
    );
  return {
    say: next => {
      if (words && words.textContent !== next) words.setText(next);
    },
    hide: () => notice.hide()
  };
}

/** What was said last with {@link sayOnce}, by its words. */
const said = new Map<string, Notice>();

/** The cards of one batch each report the same: a sentence still on the screen is not put there a second time. */
export function sayOnce(message: string): void {
  if (said.get(message)?.containerEl?.isConnected) return;
  said.set(message, backgroundResultNotice(message));
}

/** The Undo of a done Notice was pressed too late: says why nothing goes back. `held`: undo can still reach that step. */
export function lateUndoNotice(held: boolean): void {
  new Notice(t(held ? "ui.undo_not_newest" : "ui.undo_already_gone"));
}

/**
 * Obsidian puts its notices at the top right, over the buttons of the map's header. While one that stays for a while shows
 * there, the whole column starts under that header (styles.css): one place for every notice, and no button covered.
 */
function clearOfHeader(notice: Notice): Notice {
  const el = notice.containerEl as HTMLElement | undefined;
  const column = el?.parentElement;
  // A host without the element (tests) keeps the plain Notice.
  if (!el || !column) return notice;
  el.addClass("vam-long-notice");
  if (column.hasClass("vam-notices-under-header")) return notice;
  if (!placeUnderHeader(column)) return notice;
  column.addClass("vam-notices-under-header");
  const observer = new MutationObserver(() => {
    if (column.querySelector(".vam-long-notice")) return;
    observer.disconnect();
    column.removeClass("vam-notices-under-header");
  });
  observer.observe(column, { childList: true });
  return notice;
}
/** Where the notices that stay begin: under the header and the lines of the AI work. False when neither is beside them. */
function placeUnderHeader(column: HTMLElement): boolean {
  const at = column.getBoundingClientRect();
  const header = Array.from(column.ownerDocument.querySelectorAll<HTMLElement>(".vam-view .vam-toolbar")).find(item => {
    const box = item.getBoundingClientRect();
    return box.height > 0 && box.top < at.bottom && box.left < at.right && box.right > at.left;
  });
  if (!header) return false;
  // The lines of the AI work stand under the header of the same map, with keys of their own.
  const runs = header.closest(".vam-view")?.querySelector(".vam-run-stack");
  const bottom = Math.max(header.getBoundingClientRect().bottom, runs?.getBoundingClientRect().bottom ?? 0);
  column.style.setProperty("--vam-notice-top", `${Math.ceil(bottom)}px`);
  return true;
}
/** The lines under the header grew or shrank: the notices that are there move with them. */
export function keepNoticesClear(doc: Document): void {
  for (const column of Array.from(doc.querySelectorAll<HTMLElement>(".vam-notices-under-header")))
    placeUnderHeader(column);
}

/** A Notice the user must not miss (an upgrade, a reply in another language): it stays until it is clicked away. */
export function upgradeNotice(message: string): Notice {
  return clearOfHeader(new Notice(message, 0));
}

export interface BackgroundStatus {
  title: string;
  value: string;
  running: boolean;
  /** Present while the run can still be stopped. */
  onStop?: () => void;
  /** Text of the Stop button; defaults to the research Stop label. */
  stopLabel?: string;
  /** Present once a result waits for review. */
  review?: BackgroundAction;
  /** Present once the run ended (done, failed or stopped): removes the bar. */
  onDismiss?: () => void;
  /** Adds elements between the value and the buttons (a stage and its seconds). */
  detail?: (bar: HTMLElement) => void;
}

/** The in-view status bar (same markup as the multi-research bar): progress, Stop while running, then Review and ×. */
export function renderBackgroundStatus(parent: HTMLElement, status: BackgroundStatus): HTMLElement {
  const bar = parent.createDiv(
    `vam-aim-statusbar vam-background-statusbar vam-run-row${status.running ? " is-active" : ""}`
  );
  bar.setAttr("aria-live", "polite");
  bar.createSpan({ cls: "vam-run-dot", attr: { "aria-hidden": "true" } });
  bar.createSpan({ cls: "vam-aim-status-title", text: status.title });
  bar.createSpan({
    cls: `vam-aim-status-value ${status.running ? "vam-status-running" : ""}`.trim(),
    text: status.value
  });
  status.detail?.(bar);
  if (status.running && status.onStop) {
    const stop = bar.createEl("button", { text: status.stopLabel ?? t("ui.stop_research") });
    stop.addEventListener("click", status.onStop);
  }
  if (status.review) {
    const review = bar.createEl("button", { text: status.review.label, cls: "vam-badge-new" });
    review.addEventListener("click", status.review.open);
  }
  if (!status.running && status.onDismiss) {
    const dismiss = bar.createEl("button", { text: "×" });
    dismiss.setAttr("aria-label", t("ui.dismiss"));
    dismiss.addEventListener("click", status.onDismiss);
  }
  return bar;
}

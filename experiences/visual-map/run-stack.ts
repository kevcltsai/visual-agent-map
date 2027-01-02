import { keepNoticesClear } from "../../ui/background-run";
import { movedPaths } from "../../core/moved-paths";
import { errorNotice } from "./note-style-picker";
import { t } from "../../i18n";
import type { RunRank } from "./run-box";

/**
 * The AI work under the map's header: one place, one line per piece of work, and one line in all while several run. What is more
 * than that line (`vam-run-details`) opens on a press. The map keeps at least half of the pane (styles.css, `.vam-workspace`).
 */

const ORDER: readonly string[] = ["asked", "waits", "book", "runs", "rests"] satisfies (RunRank | "asked")[];

export interface RunStackHost {
  detailsOpen(): boolean;
  setDetailsOpen(open: boolean): void;
}

/** Whether the details are open is one setting of the plugin, for every line and every map. */
export function runDetails(
  plugin: () => { settings: { runDetailsOpen?: boolean }; saveSettings(): Promise<void> }
): RunStackHost {
  return {
    detailsOpen: () => !!plugin().settings.runDetailsOpen,
    setDetailsOpen: open => {
      plugin().settings.runDetailsOpen = open;
      void plugin().saveSettings().catch(errorNotice);
    }
  };
}

/** Arranges the lines after each paint, and keeps what a repaint would lose: the focus, how far a part was scrolled, the line in use. */
export class RunStack {
  private el: HTMLElement | null = null;
  private size: ResizeObserver | null = null;
  private lead: string | null = null;
  private map = "";
  private listOpen = false;
  /** The pointer is on the stack: its line is not swapped for another one under the user's hand. */
  private pointed = false;
  /** The focus got there by keyboard. A click leaves one behind too, and so does opening a map: neither keeps a line in front. */
  private byKeys = false;
  private focus: { run: string; cls: string; at: number } | null = null;
  /** The line that asks something: what it asks is brought into sight once, when it appears. */
  private asking: string | null = null;
  private readonly scrolled = new Map<string, number>();
  constructor(private readonly host: RunStackHost) {}

  /** An empty stack in place of the last one; `settle` follows once its lines are drawn. */
  mount(top: HTMLElement, map: string): HTMLElement {
    if (!movedPaths.same(this.map, map)) {
      this.map = map;
      this.lead = this.focus = this.asking = null;
      this.listOpen = this.byKeys = false;
      this.scrolled.clear();
    }
    const el = (this.el = top.createDiv("vam-run-stack"));
    el.addEventListener("click", event => this.pressed(event));
    el.addEventListener("mouseenter", () => (this.pointed = true));
    el.addEventListener("mouseleave", () => {
      this.pointed = false;
      this.settle();
    });
    // Tab is pressed outside and let go inside, so the key going up is the one this hears.
    el.addEventListener("keyup", () => (this.byKeys = true));
    el.addEventListener("pointerdown", () => (this.byKeys = false));
    el.addEventListener("focusin", event => this.focused(el, event.target as HTMLElement));
    // A repaint takes the focused key away with the whole stack: only a focus that went somewhere else is forgotten.
    el.addEventListener("focusout", event => {
      // On its way to the next key of the line.
      if (event.relatedTarget && el.contains(event.relatedTarget as Node)) return;
      queueMicrotask(() => {
        if (this.el !== el || !el.isConnected || el.contains(el.ownerDocument.activeElement)) return;
        this.focus = null;
        this.byKeys = false;
        this.settle();
      });
    });
    // Scrolling does not bubble: one listener in the capture phase hears every part.
    el.addEventListener(
      "scroll",
      event => {
        const part = event.target as HTMLElement;
        this.scrolled.set(this.partKey(part), part.scrollTop);
      },
      true
    );
    this.size?.disconnect();
    this.size = new ResizeObserver(() => keepNoticesClear(el.ownerDocument));
    this.size.observe(el);
    return el;
  }
  private boxes(): HTMLElement[] {
    return Array.from(this.el?.querySelectorAll<HTMLElement>(".vam-run") ?? []);
  }
  /** What a line is asked, in its own box: the lines behind it stand inside the box of the first. */
  private asks(box: HTMLElement): boolean {
    const own = Array.from(box.querySelectorAll<HTMLElement>(".vam-run-ask"));
    return own.some(ask => !!ask.firstChild && ask.closest(".vam-run") === box);
  }
  private partKey(part: HTMLElement): string {
    return `${part.closest<HTMLElement>(".vam-run")?.dataset.run ?? ""} ${part.classList[0] ?? ""}`;
  }
  private focused(el: HTMLElement, target: HTMLElement): void {
    const box = target.closest<HTMLElement>(".vam-run");
    const cls = target.classList[target.classList.length - 1] ?? "";
    const same = box && cls ? Array.from(box.querySelectorAll<HTMLElement>(`.${CSS.escape(cls)}`)) : [];
    if (this.el === el) this.focus = box && cls ? { run: box.dataset.run ?? "", cls, at: same.indexOf(target) } : null;
  }
  private pressed(event: Event): void {
    const key = (event.target as HTMLElement).closest<HTMLElement>(".vam-run-toggle, .vam-run-more");
    if (!key) return;
    event.stopPropagation();
    if (key.hasClass("vam-run-toggle")) this.host.setDetailsOpen(!this.host.detailsOpen());
    else this.listOpen = !this.listOpen;
    this.settle();
  }
  /** Which line shows, what stands behind it, and what is open. */
  settle(): void {
    const el = this.el;
    if (!el) return;
    const boxes = this.boxes();
    const rankOf = (box: HTMLElement): number =>
      ORDER.indexOf(this.asks(box) ? "asked" : (box.dataset.rank ?? "rests"));
    const sorted = [...boxes].sort((a, b) => rankOf(a) - rankOf(b));
    const held =
      this.pointed || (this.focus && this.byKeys) ? boxes.find(box => box.dataset.run === this.lead) : undefined;
    const lead = held && rankOf(sorted[0]) > 0 ? held : sorted[0];
    this.lead = lead?.dataset.run ?? null;
    if (boxes.length < 2) this.listOpen = false;
    const open = this.host.detailsOpen();
    el.toggleClass("is-details-open", open);
    el.toggleClass("is-list-open", this.listOpen);
    for (const toggle of Array.from(el.querySelectorAll(".vam-run-toggle")))
      toggle.setAttribute("aria-expanded", String(open));
    for (const box of boxes) box.toggleClass("is-behind", box !== lead);
    if (lead) this.arrange(el, lead, boxes);
    if (lead)
      this.paintOthers(
        lead,
        boxes.length - 1,
        boxes.some(box => box !== lead && box.dataset.rank === "waits")
      );
    const asking = lead && this.asks(lead) ? (lead.dataset.run ?? null) : null;
    if (asking && asking !== this.asking) {
      this.scrolled.delete(this.partKey(el));
      el.scrollTop = 0;
    }
    this.asking = asking;
    this.restore(el);
  }
  /**
   * The first line in front, for the eye and for the Tab key, and the others inside its box: there its row stays while all of them scroll.
   * What already stands in its place is not moved, which would take the focus away.
   */
  private arrange(el: HTMLElement, lead: HTMLElement, boxes: HTMLElement[]): void {
    for (const box of boxes) if (box !== lead) box.querySelector(".vam-run-others")?.remove();
    const old = el.querySelector<HTMLElement>(".vam-run-list");
    if (lead.parentElement !== el) el.prepend(lead);
    const others = boxes.filter(box => box !== lead);
    const list = old?.parentElement === lead ? old : others.length ? lead.createDiv("vam-run-list") : null;
    for (const box of others) if (list && box.parentElement !== list) list.append(box);
    if (old && old !== list) old.remove();
  }
  /** 「還有 2 件」 at the end of the line, and that one of them waits for the user. */
  private paintOthers(lead: HTMLElement, count: number, waiting: boolean): void {
    let others = lead.querySelector<HTMLElement>(".vam-run-others");
    if (!count) return void others?.remove();
    others ??= (lead.querySelector<HTMLElement>(".vam-run-row") ?? lead).createSpan("vam-run-others");
    const more =
      others.querySelector<HTMLElement>(".vam-run-more") ??
      others.createEl("button", { cls: "vam-run-more", attr: { type: "button" } });
    const label = t("ui.run_more_0", count);
    if (more.textContent !== label) more.setText(label);
    more.setAttr("aria-expanded", String(this.listOpen));
    const mark = others.querySelector(".vam-run-waiting");
    if (!waiting) mark?.remove();
    else if (!mark) others.createSpan({ cls: "vam-run-waiting", text: t("ui.run_waiting") });
  }
  private restore(el: HTMLElement): void {
    for (const part of [el, ...Array.from(el.querySelectorAll<HTMLElement>(".vam-run-details, .vam-book-one-list"))]) {
      const at = this.scrolled.get(this.partKey(part));
      if (at && part.scrollTop !== at) part.scrollTop = at;
    }
    const held = this.focus;
    const active = el.ownerDocument.activeElement;
    // Only a focus the repaint took away comes back: never one that stands somewhere else now.
    if (!held || (active && active !== el.ownerDocument.body)) return;
    const box = this.boxes().find(item => item.dataset.run === held.run);
    const target =
      box?.querySelectorAll<HTMLElement>(`.${CSS.escape(held.cls)}`)[held.at] ??
      box?.querySelector<HTMLElement>(".vam-run-toggle");
    if (target) target.focus({ preventScroll: true });
    else this.focus = null;
  }
  /**
   * After a repaint, once the map stands under the stack: before that nothing in it has to scroll, and where it was scrolled to is lost.
   * A new stack does not hear the pointer leave the old one, so a moment later it looks for itself whether the line is still in use.
   */
  painted(): void {
    this.settle();
    const el = this.el;
    if (!this.pointed || !el) return;
    window.setTimeout(() => {
      if (this.el !== el || !el.isConnected || el.matches(":hover")) return;
      this.pointed = false;
      this.settle();
    }, 300);
  }
}

import { setIcon } from "obsidian";
import { t } from "../../i18n";
import { LEVEL_NAME, trustSample } from "./card-trust";
import { MapHelpPanel } from "./map-help-panel";
import { rectsIntersect, type ScreenRect } from "./viewport-inset";
import type VisualAgentMapPlugin from "../../main";

/**
 * Which marks the legend explains now. Raise it when a card gets a new kind of mark: the legend then opens by itself once more, also
 * for someone who closed it.
 */
export const LEGEND_MARKS = 1;
/** The corners it may open in by itself, in this order (styles.css `[data-corner]`); the button always stands in the first. */
const CORNERS = ["bottom-left", "bottom-right", "top-left", "top-right"] as const;
/** The cards 逐層看 draws in place of the map's own. */
const LEVEL_CARDS = ".vam-level-layer :is(.vam-level-card, .vam-level-inside)";
/** What else stands over the canvas and must stay in sight, the names of the trees included. */
const CONTROLS =
  ".vam-zoom-controls, .vam-map-tools, .vam-map-search, .vam-plain-bar, .vam-selection-bar, .vam-branch-focus, .vam-exit-focus, .vam-tree-zone text, .vam-level-switch, .vam-suggest-panel";
/** The map has to stand still this long before the legend opens by itself. */
const STILL_MS = 600;
const DEPTHS = [
  [0, "ui.legend_depth_summary"],
  [1, "ui.legend_depth_text"],
  [2, "ui.legend_depth_full"]
] as const;
const TRUST = [
  [1, "ui.legend_trust_low"],
  [2, "ui.legend_trust_mid"],
  [3, "ui.legend_trust_high"]
] as const;

/** The message field of the AI chat. */
interface ChatField {
  readonly draft: string;
  toggleFromCommand(keepOpen?: boolean): void;
  fillDraft(text: string, slot: string): void;
}
/** The first tasks, whose last one ends here (guide/guide.ts). */
export interface LegendGuide {
  /** 說明 opens: true when it is to show the basics. */
  helpOpens(): boolean;
  helpCloses(): void;
  helpDrawn(page: HTMLElement, basics: boolean): void;
  /** The button or the panel was drawn, or stands somewhere else. */
  soon(): void;
  /** A card is being read, or the whole map is back; also when it was drawn anew. */
  reading(on: boolean): void;
}

/**
 * 說明, bottom left of the map: one place to look up what stands on a map and how to use it (map-help-panel.ts), with the legend
 * behind 「這一頁有什麼」: what the sheets under a card and the colour of its frame mean. A small button; the legend alone opens by itself the
 * first time a card has more than a summary, and never again once it was closed, on any map. By itself it opens in the first corner
 * where it covers no card (bottom left first) and stays the button when no corner is free. It looks again when the other view (逐層看 or
 * 摘要全開) draws a card under it. One per map view.
 */
export class MapLegend {
  private open = false;
  /** Nobody asked for it: it opened by itself. */
  private byItself = false;
  /** Then: whether 逐層看 was on. */
  private openedOverLevels = false;
  /** A card is being read: an open legend steps back to its button until it is asked for. */
  private aside = false;
  /** The suggested cards of the selected card stand where the open legend does: it steps back until they are gone. */
  private under = false;
  /** Asked for while that list shows: it stays. */
  private asked = false;
  private empty = false;
  private corner: (typeof CORNERS)[number] = CORNERS[0];
  private root: HTMLElement | null = null;
  private openTrust: () => void = () => {};
  private watch: MutationObserver | null = null;
  private timer: number | null = null;
  private readonly help = new MapHelpPanel({
    canvas: () => this.canvas,
    legend: box => this.drawMarks(box),
    openTrust: () => this.openTrust(),
    say: (text, slot) => this.say(text, slot),
    drawn: (page, basics) => this.guide()?.helpDrawn(page, basics)
  });
  /** The sentence of 說明 that stands in the message field: the next one takes its place. */
  private said = "";
  constructor(
    private readonly plugin: () => VisualAgentMapPlugin,
    private readonly chat: () => ChatField | null = () => null,
    private readonly guide: () => LegendGuide | null = () => null
  ) {}

  /** What the user typed stays: the sentence goes under it. */
  say(text: string, slot: string): void {
    const chat = this.chat();
    if (!chat) return;
    const typed = chat.draft.trim();
    const own = typed && typed !== this.said ? `${typed}\n` : "";
    chat.toggleFromCommand(true);
    chat.fillDraft(own + text, slot);
    this.said = own ? "" : text;
  }

  /**
   * `controls`: the layer over the canvas that is drawn anew with the map; `openTrust`: the window behind 「怎麼提高可信度」; `empty`: no
   * card has a mark to explain yet, so only 「回報問題」 stands there.
   */
  mount(controls: HTMLElement, openTrust: () => void, empty = false): void {
    this.stop();
    this.empty = empty;
    this.openTrust = openTrust;
    this.root = controls.createDiv("vam-map-legend");
    // Esc in the open panel closes the panel, and nothing else on the map.
    this.root.addEventListener("keydown", event => {
      if (event.key !== "Escape" || !this.openDrawn) return;
      event.preventDefault();
      event.stopPropagation();
      if (this.byItself || !this.help.stepBack()) this.setOpen(false);
    });
    this.draw();
    this.keepLow(controls);
    if (this.open && this.byItself) this.later(() => this.leaveCards(), STILL_MS);
    else this.waitForMarks();
  }

  /** 逐層看 opened a card, or came back to the whole map. */
  setReading(on: boolean): void {
    if (on !== this.aside) {
      this.aside = on;
      if (this.open) this.draw();
    }
    this.guide()?.reading(on);
  }

  /** A list with buttons shows over the map, or none does any more: the legend must not cover it. */
  keepOff(list: HTMLElement | null): void {
    if (!list) this.asked = false;
    // Once stepped back it stays so while the list shows: the button is out of the way, and nothing jumps as the map moves.
    const under =
      !!list &&
      !this.asked &&
      (this.under ||
        (this.open && !this.aside && !!this.root && rectsIntersect(screenRect(list), screenRect(this.root))));
    if (under === this.under) return;
    this.under = under;
    if (this.open) this.draw();
  }

  private get unseen(): boolean {
    return (this.plugin().settings.legendSeen ?? 0) < LEGEND_MARKS;
  }
  private get canvas(): HTMLElement | null {
    return this.root?.closest<HTMLElement>(".vam-canvas") ?? null;
  }

  /** 說明 is open because it was asked for. */
  get helpShown(): boolean {
    return this.openDrawn && !this.byItself;
  }
  openHelp(): void {
    this.setOpen(true);
  }
  closeHelp(): void {
    if (this.open) this.setOpen(false);
  }
  private setOpen(open: boolean): void {
    this.stop();
    this.asked = open && this.under;
    this.aside = this.under = false;
    this.open = open;
    this.byItself = false;
    this.corner = CORNERS[0];
    if (!open) {
      this.help.reset();
      this.guide()?.helpCloses();
    } else if (this.guide()?.helpOpens()) this.help.showBasics();
    this.draw();
    if (open) this.help.focus();
    else this.root?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
    if (open || !this.unseen) return;
    this.plugin().settings.legendSeen = LEGEND_MARKS;
    void this.plugin().saveSettings();
  }

  private draw(): void {
    const { root } = this;
    if (!root) return;
    root.empty();
    const open = this.open && !this.aside && !this.under && !this.empty;
    this.openDrawn = open;
    root.toggleClass("is-open", open);
    root.toggleClass("is-help", open && !this.byItself);
    root.dataset.corner = open ? this.corner : CORNERS[0];
    this.canvas?.toggleClass("has-legend-open", open);
    if (open) root.toggleClass("is-low", false);
    if (open) this.drawPanel(root);
    else {
      if (!this.empty) this.drawHelpButton(root);
      this.drawReportButton(root);
      this.stepDown();
    }
    // What is read moves up above it.
    this.canvas?.style.setProperty("--vam-legend-room", open ? `${root.offsetHeight}px` : "0px");
    this.guide()?.soon();
  }
  private drawHelpButton(root: HTMLElement): void {
    const button = root.createEl("button", {
      cls: "vam-legend-button vam-legend-help",
      text: t("ui.maphelp_title"),
      attr: { type: "button", "aria-expanded": "false" }
    });
    button.addEventListener("click", event => {
      event.stopPropagation();
      this.setOpen(true);
    });
  }
  /** 「回報問題」 beside 說明, or in the head of its open panel: one press to the report window, on every map. Left out where there is nowhere to send to. */
  private drawReportButton(root: HTMLElement, cls = "vam-legend-button"): void {
    const { feedback } = this.plugin();
    if (!feedback?.available) return;
    const button = root.createEl("button", {
      cls,
      text: t("ui.feedback_report_button"),
      attr: { type: "button", title: t("ui.feedback_menu"), "aria-haspopup": "dialog" }
    });
    button.addEventListener("click", event => {
      event.stopPropagation();
      feedback.report();
    });
  }
  private openDrawn = false;
  private sizes: ResizeObserver | null = null;
  /** The zoom bar grows and shrinks with the map and what it says. */
  private keepLow(controls: HTMLElement): void {
    this.sizes?.disconnect();
    const Sizes = controls.ownerDocument?.defaultView?.ResizeObserver;
    if (!Sizes) return;
    this.sizes = new Sizes(() => this.stepDown());
    this.sizes.observe(controls);
    const zoom = controls.querySelector(".vam-zoom-controls");
    if (zoom) this.sizes.observe(zoom);
  }
  /** On a narrow map the button stands above the zoom bar, over the cards: only where there is no room beside the bar. */
  private stepDown(): void {
    const zoom = this.canvas?.querySelector(".vam-zoom-controls");
    if (!this.root || !zoom || this.openDrawn) return;
    this.root.toggleClass("is-low", screenRect(this.root).right + 8 <= screenRect(zoom).left);
    // The gesture hint starts where these buttons end: their width follows the language.
    this.canvas?.style?.setProperty?.("--vam-legend-end", `${this.root.offsetLeft + this.root.offsetWidth}px`);
    this.guide()?.soon();
  }
  private drawPanel(root: HTMLElement): void {
    const head = root.createDiv("vam-legend-head");
    head.createSpan({ cls: "vam-legend-title", text: t("ui.maphelp_title") });
    this.drawReportButton(head, "vam-legend-raise vam-legend-report");
    const close = head.createEl("button", {
      cls: "clickable-icon vam-legend-close",
      attr: { type: "button", "aria-label": t("ui.close"), "aria-expanded": "true" }
    });
    setIcon(close, "x");
    close.addEventListener("click", event => {
      event.stopPropagation();
      this.setOpen(false);
    });
    // Opened by itself it shows the marks alone, small enough to cover no card; asked for, the whole 說明.
    if (!this.byItself) return this.help.mount(head, root);
    this.drawMarks(root);
    const all = root.createEl("button", {
      cls: "vam-legend-raise vam-legend-all",
      text: `${t("ui.maphelp_title")} ›`,
      attr: { type: "button" }
    });
    all.addEventListener("click", event => {
      event.stopPropagation();
      this.setOpen(true);
    });
  }
  private drawMarks(root: HTMLElement): void {
    const groups = root.createDiv("vam-legend-groups");
    const group = (title: string): HTMLElement => {
      const box = groups.createDiv("vam-legend-group");
      box.createDiv({ cls: "vam-legend-group-title", text: title });
      return box;
    };
    const depth = group(t("ui.legend_depth"));
    for (const [level, key] of DEPTHS) {
      const row = depth.createDiv("vam-legend-row");
      row.createSpan({ cls: "vam-legend-sheets", attr: { "aria-hidden": "true" } }).dataset.depth = String(level);
      row.createSpan({ text: t(key) });
    }
    const trust = group(t("ui.trust_title"));
    for (const [level, key] of TRUST) {
      const row = trust.createDiv("vam-legend-row");
      trustSample(row, level);
      row.createSpan({ cls: "vam-legend-level", text: t(LEVEL_NAME[level]) });
      row.createSpan({ text: t(key) });
    }
    const raise = root.createEl("button", {
      cls: "vam-legend-raise",
      text: `${t("ui.legend_raise")} ›`,
      attr: { type: "button" }
    });
    raise.addEventListener("click", event => {
      event.stopPropagation();
      this.openTrust();
    });
  }

  /**
   * The other view draws its cards in other places than those this corner was free of. Asked only once the view changed: a map that was
   * moved under the open legend does not make it jump.
   */
  private leaveCards(): void {
    const { root, canvas } = this;
    const stage = canvas?.querySelector<HTMLElement>(".vam-stage");
    if (!root?.isConnected || !canvas || !stage || !this.byItself || this.aside || this.under) return;
    const levels = showsLevels(canvas);
    if (levels === this.openedOverLevels) return;
    this.openedOverLevels = levels;
    const box = screenRect(root);
    if (!allCards(canvas, stage).some(card => rectsIntersect(card, box))) return;
    this.open = this.byItself = false;
    this.corner = CORNERS[0];
    this.draw();
    this.waitForMarks();
  }

  private stop(): void {
    this.watch?.disconnect();
    this.watch = null;
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = null;
  }
  private later(work: () => void, ms: number): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.timer = null;
      work();
    }, ms);
  }
  /** Never closed yet: looks whenever a card gets a mark or the map was moved, once it stands still. */
  private waitForMarks(): void {
    if (this.open || this.empty || !this.unseen) return;
    // The cards are drawn after the layer the legend stands on.
    this.later(() => {
      const stage = this.canvas?.querySelector<HTMLElement>(".vam-stage");
      const Watch = stage?.ownerDocument.defaultView?.MutationObserver;
      if (!stage || !Watch) return;
      const look = (): void => {
        if (this.showsMarks(stage)) this.openWhereFree(stage);
      };
      this.watch = new Watch(() => this.later(look, STILL_MS));
      this.watch.observe(stage, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ["data-depth", "style"]
      });
      this.later(look, STILL_MS);
    }, 0);
  }
  private showsMarks(stage: HTMLElement): boolean {
    return !this.aside && !!stage.querySelector('.vam-node:is([data-depth="1"], [data-depth="2"]):not(.is-in-levels)');
  }
  private openWhereFree(stage: HTMLElement): void {
    const { root, canvas } = this;
    // Closed in another tab meanwhile, or this tab is not on the screen.
    if (!root?.isConnected || !root.offsetParent || !canvas || !this.unseen) return;
    this.open = this.byItself = true;
    this.draw();
    const area = canvas.getBoundingClientRect();
    const taken = [...allCards(canvas, stage), ...Array.from(canvas.querySelectorAll(CONTROLS), screenRect)];
    for (const corner of CORNERS) {
      root.dataset.corner = this.corner = corner;
      if (legendFits(root.getBoundingClientRect(), area, taken)) {
        this.openedOverLevels = showsLevels(canvas);
        return this.stop();
      }
    }
    this.open = this.byItself = false;
    this.corner = CORNERS[0];
    this.draw();
  }
}

function screenRect(el: Element): ScreenRect {
  const { left, top, right, bottom } = el.getBoundingClientRect();
  return { left, top, right, bottom };
}
function showsLevels(canvas: HTMLElement): boolean {
  return canvas.querySelectorAll(LEVEL_CARDS).length > 0;
}
function allCards(canvas: HTMLElement, stage: HTMLElement): ScreenRect[] {
  return [...cardBoxes(stage), ...Array.from(canvas.querySelectorAll(LEVEL_CARDS), screenRect)];
}
/** Every drawn card with the sheets under it. */
function cardBoxes(stage: HTMLElement): ScreenRect[] {
  return Array.from(stage.querySelectorAll<HTMLElement>(".vam-node:not(.is-in-levels)"), card => {
    const { left, top, right, bottom } = screenRect(card);
    return { left, top, right: right + SHEETS, bottom: bottom + SHEETS };
  });
}
/** Room for two sheets, in screen px. */
const SHEETS = 12;

/** Whether the open legend stands inside the canvas and over none of its cards and controls. */
export function legendFits(box: ScreenRect, canvas: ScreenRect, taken: readonly ScreenRect[]): boolean {
  if (box.left < canvas.left || box.right > canvas.right || box.top < canvas.top || box.bottom > canvas.bottom)
    return false;
  return !taken.some(rect => rectsIntersect(rect, box));
}

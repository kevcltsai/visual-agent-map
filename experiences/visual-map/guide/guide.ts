import { displayTooltip, type Menu, type Modal } from "obsidian";
import { guideSaw, markGuideSeen, type GuideStore } from "../../../core/feature-guide";
import { t } from "../../../i18n";
import type { MapDocument } from "../../../map-model";
import type { LevelView } from "../levels/level-view";
import type { MapChatPanel } from "../map-chat";
import type { MapLegend } from "../map-legend";
import { rectsIntersect } from "../viewport-inset";
import { FIRST_MAP, FIRST_TASKS, NEW_FEATURES, TASK_IDS, type GuideItem } from "./guide-list";
import { drawGuideNote, type NoteOffers } from "./guide-note";
import { explainInMenu } from "./guide-menu";
import { drawTaskLine } from "./task-line";

export interface FeatureGuideHost {
  plugin(): GuideStore;
  closed(): boolean;
  contentEl(): HTMLElement;
  map(): MapDocument | null;
  chat(): MapChatPanel | null;
  /** The AI works on the map: what it builds is not there yet. */
  building(): boolean;
  legend(): Pick<MapLegend, "helpShown" | "openHelp" | "closeHelp" | "say">;
  levels(): Pick<LevelView, "readingId" | "back">;
  /** The name of a card. */
  titleOf(id: string): string;
  /** Opens the topic card of the first tree for reading; false when this map has nothing to read level by level. */
  readTop(): boolean;
  /** Selects the first card where the map is not read level by level, brings it into view and gives its element. */
  showTop(): Promise<HTMLElement | null>;
  /** False when a press of 「圖文書」 would refuse, ask or start something instead of opening its window. */
  bookOpens(): boolean;
  /** The same of 「全部研究」. */
  researchOpens(): boolean;
  /** The first gesture hint stands where the tasks do: it steps aside. */
  hideHint(): void;
  /** Other features than the ones of this version (tests). */
  features?: readonly GuideItem[];
}

interface OpenNote {
  item: GuideItem;
  el: HTMLElement;
  /** Puts it back after its surroundings were drawn anew. */
  mount?: () => void;
  /** Leaves the place it stands in, for the next one. */
  leave?: () => void;
  /** Off the screen: what it listened to goes with it. */
  gone?: () => void;
}
type Seen = Set<FeatureGuide>;
/** The maps open now: what is seen in one is seen in all. */
const views = new WeakMap<GuideStore, Seen>();

const MORE = ".vam-map-actions-button";
const COMPOSER = ".vam-map-chat-composer";
const CHAT_KEY = ".vam-map-chat-toggle";
/** What must stay in sight above the line of the tasks. */
const ABOVE = ".vam-map-legend, .vam-map-tools, .vam-map-search, .vam-level-switch.is-fixed:not(.is-away)";
const GAP = 8;

const visible = (el: HTMLElement | null | undefined): el is HTMLElement => !!el && el.getClientRects().length > 0;

/**
 * The yellow dots on what is new, and the first tasks of somebody who installed VAM just now. A dot stands on the feature's own button; a
 * press leads there as always, and the explanation stands where it leads. Seen once, or cleared, it is over for good. One per map view.
 */
export class FeatureGuide {
  private note: OpenNote | null = null;
  /** The feature the user asked for by its name: explained even when it was seen before. */
  private wanted: GuideItem | null = null;
  private listed = false;
  private line: HTMLElement | null = null;
  private lineShows = "";
  private readonly dots = new Map<HTMLElement, { dot: HTMLElement; undo: () => void; tip: string }>();
  private queued = false;
  private listening: HTMLElement | null = null;
  /** The last key was Tab: what gets the focus next was reached with the keyboard. */
  private tabbed = false;

  constructor(private readonly host: FeatureGuideHost) {}

  private get store(): GuideStore {
    return this.host.plugin();
  }
  private get root(): HTMLElement {
    return this.host.contentEl();
  }
  private get features(): readonly GuideItem[] {
    return this.host.features ?? NEW_FEATURES;
  }
  /** The first tasks show: there are any, and this map has a card. */
  private get tasksShown(): boolean {
    const map = this.host.map();
    return (
      this.store.settings.firstTasks === "on" && !!map?.nodes.length && !map.aim && guideSaw(this.store, FIRST_MAP.id)
    );
  }
  private isTask(item: GuideItem): boolean {
    return FIRST_TASKS.includes(item);
  }
  private opensWindow({ id }: GuideItem): boolean {
    if (id === "task-book") return this.host.bookOpens();
    return id !== "task-research" || this.host.researchOpens();
  }
  /** What was not seen yet and can be explained now. */
  private open(): GuideItem[] {
    return [...this.features, ...(this.tasksShown ? FIRST_TASKS : [])].filter(
      item => !guideSaw(this.store, item.id) && !this.stops(item)
    );
  }
  /** Its button is 「停止」 now. */
  private stops({ place }: GuideItem): boolean {
    return !!place.button && !!this.root.querySelector(`${place.button}.is-running`);
  }

  // ---- With each paint ----

  /** After the map, its header or its chat was drawn, or changed its shape. */
  refresh(): void {
    if (this.host.closed()) return this.dispose();
    // Nothing is new and there are no tasks: the map stays as it is.
    if (!this.listening && !this.features.length && this.store.settings.firstTasks !== "on") return;
    this.listen();
    const map = this.host.map();
    if (this.store.settings.firstTasks === "on" && map?.nodes.length && !map.aim && !this.host.building())
      markGuideSeen(this.store, [FIRST_MAP.id]);
    if (!this.tasksShown && !this.note && !this.line && !this.dots.size && !this.open().length) return;
    this.note?.mount?.();
    this.paintDots();
    this.paintLine();
  }
  /** Many things change at once: it is drawn once, after them. */
  readonly soon = (): void => {
    if (this.queued) return;
    this.queued = true;
    void Promise.resolve().then(() => {
      this.queued = false;
      this.refresh();
    });
  };
  dispose(): void {
    this.closeNote();
    views.get(this.store)?.delete(this);
    this.listening?.ownerDocument.removeEventListener("keydown", this.keys, true);
    this.listening?.ownerDocument.removeEventListener("pointerdown", this.pointer, true);
  }
  private everywhere(): void {
    for (const view of views.get(this.store) ?? []) view.soon();
  }
  private see(ids: readonly string[]): void {
    if (markGuideSeen(this.store, ids)) this.everywhere();
  }

  /** Where the dot of this feature stands now; null: it has no place on the screen, or none on a button. */
  private spotOf({ place, menu }: GuideItem): HTMLElement | null {
    const find = (selector: string): HTMLElement | null => {
      const el = this.root.querySelector<HTMLElement>(selector);
      return visible(el) ? el : null;
    };
    if (place.kind === "chat") return find(COMPOSER) ?? find(CHAT_KEY);
    if (place.kind === "help") return find(".vam-legend-help");
    if (place.kind === "reading") return null;
    const own = find(place.button ?? MORE);
    // A narrow header folds its buttons into ⋮.
    return own ?? (menu ? find(MORE) : null);
  }
  private paintDots(): void {
    for (const { dot, undo } of this.dots.values()) {
      dot.remove();
      undo();
    }
    this.dots.clear();
    for (const item of this.open()) {
      const el = this.spotOf(item);
      if (!el || this.dots.has(el)) continue;
      const dot = el.createSpan({ cls: "vam-guide-dot is-on-button", attr: { "aria-hidden": "true" } });
      const named = el.querySelector<HTMLElement>("textarea") ?? el;
      const tip = t(item.tip);
      this.dots.set(el, { dot, tip, undo: nameWith(named, tip) });
      el.addClass("has-guide-dot");
    }
  }

  // ---- The line of the first tasks ----

  private paintLine(): void {
    const said = this.note && this.isTask(this.note.item) ? t(this.note.item.name) : undefined;
    const controls = this.root.querySelector<HTMLElement>(".vam-canvas-controls");
    const shows = this.tasksShown && !!controls && !this.host.legend().helpShown;
    const tasks = [
      { name: t(FIRST_MAP.name), done: true },
      ...FIRST_TASKS.map(item => ({ name: t(item.name), done: guideSaw(this.store, item.id), go: () => this.go(item) }))
    ];
    const now = JSON.stringify([tasks, said, this.listed]);
    // The same as before stays as it is: a button drawn anew under a press would lose the press.
    if (shows && this.line?.parentElement === controls && now === this.lineShows)
      return this.placeLine(this.line, controls);
    this.lineShows = now;
    const keep = this.line?.contains(this.root.ownerDocument.activeElement)
      ? (this.root.ownerDocument.activeElement?.className ?? "")
      : "";
    this.line?.remove();
    this.line = null;
    if (!shows) return;
    this.host.hideHint();
    this.line = drawTaskLine(
      controls,
      {
        tasks,
        open: said,
        listed: this.listed
      },
      {
        list: () => {
          this.listed = !this.listed;
          this.paintLine();
        },
        end: () => this.end()
      }
    );
    if (keep)
      Array.from(this.line.querySelectorAll<HTMLElement>("button"))
        .find(el => el.className === keep)
        ?.focus({ preventScroll: true });
    this.placeLine(this.line, controls);
  }
  /** Above 說明, or above the legend where that opened by itself; gone while there is no room. */
  private placeLine(line: HTMLElement, controls: HTMLElement): void {
    const area = controls.getBoundingClientRect();
    const corner = controls.querySelector<HTMLElement>(".vam-map-legend");
    const legend = corner?.getBoundingClientRect();
    // A legend that opened in another corner is not under it.
    const under = legend?.height && corner?.dataset.corner === "bottom-left" ? area.bottom - legend.top + GAP : 12;
    line.setCssProps({ "--vam-guide-lift": `${under}px` });
    const box = line.getBoundingClientRect();
    const covers = Array.from(this.root.querySelectorAll<HTMLElement>(ABOVE)).some(
      el => visible(el) && rectsIntersect(el.getBoundingClientRect(), box)
    );
    line.toggleClass("has-no-room", !legend?.height || box.top < area.top || covers);
  }
  /** ✕: the tasks and every dot are over. */
  private end(): void {
    this.store.settings.firstTasks = "off";
    this.closeNote();
    markGuideSeen(
      this.store,
      this.features.map(item => item.id)
    );
    void this.store.saveSettings();
    this.everywhere();
    this.root.querySelector<HTMLElement>(".vam-legend-help")?.focus({ preventScroll: true });
  }

  // ---- Going there ----

  /** To the feature, as a press on its dot does. */
  private go(item: GuideItem): void {
    const { leave } = this.note ?? {};
    this.closeNote();
    leave?.();
    this.wanted = item;
    // The unfolded list would stand over what is shown now.
    this.listed = false;
    const { place } = item;
    if (place.kind === "chat") {
      this.host.chat()?.toggleFromCommand(true);
      this.explainInChat(item);
    } else if (place.kind === "help") this.host.legend().openHelp();
    else if (place.kind === "reading") {
      if (this.host.readTop()) return;
      void this.host.showTop().then(card => card && this.explainBeside(item, card));
    } else if (this.stops(item)) {
      const spot = this.spotOf(item);
      if (spot) this.explainBeside(item, spot);
    } else if (place.button) this.root.querySelector<HTMLElement>(place.button)?.click();
  }
  private offers(item: GuideItem, more: NoteOffers = {}): NoteOffers {
    if (this.isTask(item)) {
      if (!this.tasksShown) return more;
      const next = FIRST_TASKS.find(task => task !== item && !guideSaw(this.store, task.id));
      return next ? { ...more, next: { name: t(next.name), go: () => this.go(next) } } : { ...more, last: true };
    }
    const others = this.open().filter(each => each !== item && each.place.kind !== "reading");
    if (!others.length) return more;
    const go = (): void => {
      this.see(others.map(each => each.id));
      const el = this.note?.el;
      const had = el?.querySelector(".vam-guide-clear");
      if (!el || !had) return;
      had.remove();
      // The pressed button is gone: the keyboard stays in the explanation.
      (el.querySelector<HTMLElement>("button") ?? el).focus({ preventScroll: true });
    };
    return { ...more, clear: { count: others.length, go } };
  }
  /** Opens the explanation, which counts as seen from now on. `put` brings it to its place. */
  private explain(item: GuideItem, more: NoteOffers, put: (el: HTMLElement) => Omit<OpenNote, "item" | "el">): void {
    this.closeNote();
    this.wanted = null;
    const el = drawGuideNote(this.root, item, this.offers(item, more));
    this.note = { item, el, ...put(el) };
    this.see([item.id]);
    this.soon();
  }
  private closeNote(): void {
    const { note } = this;
    if (!note) return;
    this.note = null;
    note.el.remove();
    note.gone?.();
    this.soon();
  }

  /** A window opened from the map (ui-parts.ts): when it is one of a feature that was not seen, the explanation stands on top in it. */
  windowOpened(modal: Modal): void {
    const box = modal.contentEl;
    const shows = ({ place }: GuideItem): boolean =>
      place.kind === "window" && !!place.window && !!(box.closest(place.window) ?? box.querySelector(place.window));
    const item = [...(this.wanted ? [this.wanted] : []), ...this.open()].find(shows);
    if (!item) return;
    this.explain(item, {}, el => {
      box.prepend(el);
      return { leave: () => modal.close() };
    });
    const { note } = this;
    const onClose = modal.onClose.bind(modal);
    modal.onClose = () => {
      onClose();
      if (this.note === note) this.closeNote();
    };
  }
  /** A menu opens under a button of the header (ui-parts.ts). */
  menuOpens(menu: Menu, under: HTMLElement | null): void {
    if (!under) return;
    const open = this.open();
    const own = open.find(({ place }) => place.kind === "window" && !place.window && under.matches(place.button));
    const inIt = open.filter(({ place, menu: name }) => {
      if (!name) return false;
      if (place.kind === "menu") return under.matches(place.button ?? MORE);
      return under.matches(MORE);
    });
    const items = own ? [own] : inIt;
    if (!items.length) return;
    // The menus of the system hold nothing but entries.
    (menu as Menu & { setUseNativeMenu?(on: boolean): void }).setUseNativeMenu?.(false);
    const explain = (): void =>
      explainInMenu(menu, this.root, items, own ? null : item => t(item.menu!), item => {
        this.see([item.id]);
        return this.offers(item, {});
      });
    void Promise.resolve().then(explain);
  }
  /** 說明 opens (map-legend.ts): true when it is to show the basics, with the explanation above them. */
  helpOpens(): boolean {
    const item = [...(this.wanted ? [this.wanted] : []), ...this.open()].find(each => each.place.kind === "help");
    if (!item) return false;
    this.explain(item, {}, () => ({ leave: () => this.host.legend().closeHelp() }));
    return true;
  }
  /** The top of the page in 說明 that is being drawn; `basics`: it is the one the explanation belongs to. */
  helpDrawn(page: HTMLElement, basics: boolean): void {
    if (this.note?.item.place.kind !== "help") return;
    if (basics) page.prepend(this.note.el);
    else this.closeNote();
  }
  helpCloses(): void {
    if (this.note?.item.place.kind === "help") this.closeNote();
  }
  /** A card is being read, or the whole map is back. */
  reading(on: boolean): void {
    const changed = on !== this.away;
    this.away = on;
    if (changed) this.root.toggleClass("is-guide-away", on);
    const { note } = this;
    const card = this.host.levels().readingId;
    if (note?.item.place.kind === "reading") {
      if (on && this.readCard === card) return this.putInPage(note.el);
      // Another card, or none: the explanation was for the first one.
      this.closeNote();
    }
    if (!on || !this.tasksShown) return changed ? this.soon() : undefined;
    const item = [...(this.wanted ? [this.wanted] : []), ...this.open()].find(each => each.place.kind === "reading");
    if (!item) return changed ? this.soon() : undefined;
    this.readCard = card;
    this.explain(item, {}, el => {
      this.putInPage(el);
      return { leave: () => void this.host.levels().back(true) };
    });
  }
  private away = false;
  private readCard: string | null = null;
  private putInPage(el: HTMLElement): void {
    const page =
      this.root.querySelector<HTMLElement>(".vam-read-flow") ?? this.root.querySelector<HTMLElement>(".vam-read-page");
    page?.prepend(el);
  }

  /** Above the message field; a press anywhere else, Esc or sending takes it away. */
  private explainInChat(item: GuideItem): void {
    const form = this.root.querySelector<HTMLElement>(".vam-map-chat-form");
    const field = form?.querySelector("textarea");
    if (!form) return;
    this.explain(item, { tries: this.sentences() }, el => {
      const mount = (): void => {
        const now = this.root.querySelector(".vam-map-chat-form");
        if (now && !now.contains(el)) now.prepend(el);
        now?.parentElement?.addClass("has-guide-note");
      };
      mount();
      field?.setAttr("aria-describedby", el.querySelector(".vam-guide-note-text")?.id ?? "");
      const off = this.leaves(el, target => !!target.closest(COMPOSER));
      return {
        mount,
        gone: () => {
          off();
          field?.removeAttribute("aria-describedby");
          this.root.querySelector(".vam-map-chat-body.has-guide-note")?.removeClass("has-guide-note");
        }
      };
    });
  }
  /** Two things to say to the AI, with the names of cards of this map. */
  private sentences(): NoteOffers["tries"] {
    const nodes = this.host.map()?.nodes ?? [];
    const top = nodes.find(node => !node.parentId && nodes.some(kid => kid.parentId === node.id)) ?? nodes[0];
    if (!top) return [];
    const names = nodes.filter(node => node.parentId === top.id).map(node => this.host.titleOf(node.id));
    const [first = this.host.titleOf(top.id), second = first] = names.filter(Boolean);
    if (!first) return [];
    return [t("ui.guide_try_shorten_0", first), t("ui.guide_try_more_0", second)].map(text => ({
      text,
      use: () => this.host.legend().say(text, "")
    }));
  }
  /** Beside a button whose press would not simply open something: nothing happens until 「開始」, or a second press of the button. */
  private explainBeside(item: GuideItem, at: HTMLElement): void {
    const { place } = item;
    const button = place.button ? this.root.querySelector<HTMLElement>(place.button) : null;
    const start = button && !this.stops(item) ? { start: () => (this.closeNote(), button.click()) } : {};
    this.explain(item, start, el => {
      el.addClass("is-beside");
      const mount = (): void => {
        if (!el.isConnected) this.root.appendChild(el);
        const spot = at.isConnected ? at : this.spotOf(item);
        const box = spot?.getBoundingClientRect();
        const all = (el.offsetParent ?? this.root).getBoundingClientRect();
        if (!box) return;
        const left = Math.min(Math.max(box.left - all.left, GAP), all.width - el.offsetWidth - GAP);
        const top = Math.min(box.bottom - all.top + GAP, all.height - el.offsetHeight - GAP);
        el.setCssProps({ "--vam-guide-x": `${Math.max(GAP, left)}px`, "--vam-guide-y": `${Math.max(GAP, top)}px` });
      };
      mount();
      return { mount, gone: this.leaves(el, () => false, at) };
    });
    // As in the window it stands for: the keyboard is on 「開始」.
    this.note?.el.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
  }
  /** A press outside the explanation, or Esc, closes it. Esc gives the focus back to `from`. */
  private leaves(el: HTMLElement, inside: (target: Element) => boolean, from?: HTMLElement): () => void {
    const doc = this.root.ownerDocument;
    const press = (event: Event): void => {
      const target = event.target as Element | null;
      // The line of the tasks is drawn anew when this closes: its own buttons do that after the press.
      if (target && !el.contains(target) && !inside(target) && !target.closest(".vam-guide-line")) this.closeNote();
    };
    const key = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      this.closeNote();
      if (from?.isConnected) from.focus({ preventScroll: true });
    };
    doc.addEventListener("pointerdown", press, true);
    doc.addEventListener("keydown", key, true);
    return () => {
      doc.removeEventListener("pointerdown", press, true);
      doc.removeEventListener("keydown", key, true);
    };
  }

  // ---- What the user presses ----

  private listen(): void {
    const { root } = this;
    if (this.listening === root) return;
    this.listening = root;
    const known = views.get(this.store) ?? new Set();
    // Tasks that were all done are over when Obsidian is opened again.
    if (!known.size && TASK_IDS.every(id => guideSaw(this.store, id))) this.store.settings.firstTasks = "off";
    views.set(this.store, known.add(this));
    // Before the button's own listener: the first press may only explain.
    root.addEventListener("click", event => this.pressed(event), true);
    root.addEventListener("keydown", event => this.typed(event), true);
    root.addEventListener("focusin", event => {
      const target = event.target as HTMLElement;
      const at = [...this.dots].find(([el]) => el.contains(target));
      if (at && (this.tabbed || (target.tagName === "BUTTON" && target.matches(":focus-visible"))))
        displayTooltip(target, target.getAttribute("aria-label") ?? at[1].tip);
    });
    // Obsidian takes a tooltip away with the pointer only.
    root.addEventListener("focusout", event => {
      if (this.tabbed && (event.target as HTMLElement).closest(".has-guide-dot"))
        root.ownerDocument.querySelector(".tooltip")?.remove();
    });
    root.ownerDocument.addEventListener("keydown", this.keys, true);
    root.ownerDocument.addEventListener("pointerdown", this.pointer, true);
  }
  private readonly keys = (event: KeyboardEvent): void => {
    this.tabbed = event.key === "Tab";
  };
  private readonly pointer = (): void => {
    this.tabbed = false;
  };
  private typed(event: KeyboardEvent): void {
    // Sent from the keyboard: the user found the chat without being led there.
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    if ((event.target as Element).closest(COMPOSER) && this.host.chat()?.draft.trim()) this.sent();
  }
  private sent(): void {
    if (this.note?.item.place.kind === "chat") this.closeNote();
    this.see(
      this.open()
        .filter(item => item.place.kind === "chat")
        .map(item => item.id)
    );
  }
  private pressed(event: MouseEvent): void {
    const target = event.target as Element;
    const asked = this.wanted;
    this.wanted = null;
    if (this.note?.el.contains(target)) return;
    const chat = this.open().find(item => item.place.kind === "chat");
    if (target.closest(COMPOSER)) {
      if (target.closest("button")) return target.closest(".vam-map-chat-send") ? this.sent() : undefined;
      if (chat) this.explainInChat(chat);
      return;
    }
    if (chat && target.closest(CHAT_KEY)) return void window.setTimeout(() => this.explainInChat(chat), 0);
    const item = [...(asked ? [asked] : []), ...this.open()].find(
      ({ place }) => (place.kind === "window" || place.kind === "press") && !!target.closest(place.button)
    );
    if (!item || this.stops(item)) return;
    if (item.place.kind === "window" && this.opensWindow(item)) {
      // Its window tells when it is open; until then the wish stands.
      this.wanted = asked;
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    const own = target.closest<HTMLElement>("button");
    const at = visible(own) ? own : this.spotOf(item);
    if (at) this.explainBeside(item, at);
  }
}

/** Adds the sentence to the name of a button, which Obsidian shows for the pointer and a screen reader reads; the function takes it off again. */
function nameWith(el: HTMLElement, tip: string): () => void {
  const label = el.getAttribute("aria-label");
  const title = el.getAttribute("title");
  const named = t("ui.guide_named_0_1", label ?? el.textContent?.trim() ?? "", tip);
  el.setAttribute("aria-label", named);
  el.removeAttribute("title");
  return () => {
    // Named anew meanwhile (another language): that one stays.
    if (el.getAttribute("aria-label") === named) {
      if (label === null) el.removeAttribute("aria-label");
      else el.setAttribute("aria-label", label);
    }
    if (title !== null && !el.hasAttribute("title")) el.setAttribute("title", title);
    el.closest(".has-guide-dot")?.removeClass("has-guide-dot");
  };
}

// The switch beside a tree's name: 「閱讀｜編輯」, and the button that folds the third level while the map is read.
import { t } from "./level-words";
import type { CardSource, LevelPlugin, LevelViewHost } from "./level-host";
import { clearanceOf } from "./menu-layout";

export interface SwitchPort {
  /** The trees in the order they are read; empty while the map is edited. */
  order(): readonly string[];
  flows(): boolean;
  readable(): boolean;
  choose(view: "levels" | "all"): void;
  /** Null: there is nothing to choose. */
  levelsShown(): 2 | 3 | null;
  /** A card of the third level is ticked. */
  pickedBelow(): boolean;
  showLevels(levels: 2 | 3): void;
}

/** How high the bars at the lower edge of the map stand. */
const BARS = 86;
/** From this share on a switch counts as in sight. Also where the browser reports it: between two numbers it would say nothing. */
const WHOLE = 0.96;
export class LevelSwitch {
  private readonly els: HTMLElement[] = [];
  private seen: IntersectionObserver | null = null;
  /** The maps whose user has put 「AI 沒查過」 away. */
  private readonly told = new KeptMaps(() => this.host.plugin(), "vam-points-told");
  constructor(
    private readonly host: Pick<
      LevelViewHost,
      "session" | "plugin" | "mapCanvas" | "edgeLayer" | "suspended" | "cardToolbar" | "page" | "readOnly"
    >,
    /** Which cards have points the AI wrote without looking anything up. */
    private readonly cards: Pick<CardSource, "unchecked">,
    private readonly port: SwitchPort
  ) {}
  /** What the switches in place were made for; "" when there are none to keep. */
  private madeFor = "";
  /** The name a width was measured for, and its width at the size the name has on a map that is not zoomed out. */
  private readonly labelWidths = new WeakMap<SVGElement, { text: string | null; width: number }>();
  stop(): void {
    this.seen?.disconnect();
    this.madeFor = "";
  }
  /**
   * Beside each tree's name, a switch. This runs after every change on the map, so what stands where it should is left alone: a new
   * switch, or a name measured again, makes the browser lay out every card.
   */
  place(): void {
    if (this.host.page) return;
    const { stageEl, zoneEls } = this.host.mapCanvas();
    const { map } = this.host.session();
    const shows = !!stageEl && !!map && !map.aim && !this.host.suspended();
    const trees = !shows
      ? []
      : this.host
          .edgeLayer()
          .zoneTreesNow()
          .filter(({ rootId, kind, ids }) => kind !== "book" && ids.length > 1 && zoneEls.get(rootId)?.label);
    const { mapView } = this.host.plugin().settings ?? {};
    // Only 「閱讀」 has the points on the screen. It is about the whole map: one switch is in sight, and not always that of the tree with them.
    const unchecked =
      mapView === "all" || !map || this.told.on(map.id)
        ? false
        : trees.some(({ ids }) => ids.some(id => this.cards.unchecked(id)));
    const { port } = this;
    const made = JSON.stringify([
      shows,
      mapView,
      port.levelsShown(),
      port.flows(),
      port.readable(),
      port.order(),
      trees.map(({ rootId }) => rootId),
      unchecked
    ]);
    if (this.madeFor !== made || this.els.some(el => !el.isConnected)) {
      for (const old of this.els.splice(0)) old.remove();
      this.seen?.disconnect();
      const bars = new Map<string, HTMLElement>();
      for (const { rootId } of trees) {
        const bar = this.draw(stageEl!, unchecked);
        bar.dataset.rootId = rootId;
        bars.set(rootId, bar);
      }
      if (shows) this.keep(bars, unchecked);
      this.madeFor = this.els.length ? made : "";
    }
    for (const bar of this.els) this.putBeside(bar, zoneEls.get(bar.dataset.rootId ?? "")?.label);
    this.mayFold();
  }
  private putBeside(bar: HTMLElement, label: SVGGraphicsElement | undefined): void {
    if (!label) return; // the one that stays in reach
    let known = this.labelWidths.get(label);
    // A map behind another tab measures 0: asked again when it shows.
    if (!known?.width || known.text !== label.textContent) {
      // The size the name is drawn at now (counter-zoom.ts): set on it, or taken over from the stage it was drawn on.
      const sized = [label, this.host.mapCanvas().stageEl].map(el => el?.style?.getPropertyValue?.("--vam-zoom"));
      const zoom = Number(sized.find(Boolean)) || 1;
      const width = (label.getBBox?.().width ?? 0) / Math.min(2, Math.max(1, 0.9 / zoom));
      this.labelWidths.set(label, (known = { text: label.textContent, width }));
    }
    const x = Number(label.getAttribute("x")),
      y = Number(label.getAttribute("y")),
      place = [x, y, known.width].join(" ");
    if (bar.dataset.place === place) return;
    bar.dataset.place = place;
    // The stylesheet adds the width at the size the name has now: larger on a map zoomed out.
    bar.setCssProps({ "--vam-name-x": `${x}px`, "--vam-name-y": `${y}px`, "--vam-name-width": `${known.width}px` });
  }
  private draw(parent: HTMLElement, unchecked: boolean): HTMLElement {
    const bar = parent.createDiv("vam-level-switch");
    this.els.push(bar);
    for (const type of ["pointerdown", "mousedown", "dblclick"])
      bar.addEventListener(type, event => event.stopPropagation());
    const reading = this.host.plugin().settings?.mapView !== "all";
    const pick = bar.createDiv({ cls: "vam-level-pick", attr: { role: "group" } });
    for (const view of ["levels", "all"] as const) {
      const text = view === "levels" ? t("ui.level_view") : t("ui.level_view_all");
      const on = reading === (view === "levels");
      const button = pick.createEl("button", { text, attr: { type: "button", "aria-pressed": String(on) } });
      button.addEventListener("click", event => {
        event.stopPropagation();
        if (!on) this.port.choose(view);
      });
    }
    this.drawFold(bar);
    if (unchecked) this.drawUnchecked(bar);
    return bar;
  }
  /** One for the whole map, however many cards have points nobody looked up: it is about the points, not about a card. */
  private drawUnchecked(bar: HTMLElement): void {
    // Who reads the exported page has no research to run.
    const mark = bar.createSpan({
      cls: "vam-points-unchecked",
      attr: { title: this.host.readOnly ? t("ui.points_unchecked_why") : t("ui.points_unchecked_why_map") }
    });
    mark.createSpan({ text: t("ui.points_unchecked") });
    const close = mark.createEl("button", {
      text: "✕",
      attr: { type: "button", "aria-label": t("ui.points_unchecked_close") }
    });
    close.addEventListener("click", event => {
      event.stopPropagation();
      const { map } = this.host.session();
      if (map) this.told.set(map.id, true);
      this.place();
    });
  }
  private drawFold(bar: HTMLElement): void {
    const levels = this.port.levelsShown();
    if (!levels) return;
    const text = levels === 3 ? t("ui.level_fold_third") : t("ui.level_unfold_third");
    const fold = bar.createEl("button", { cls: "vam-level-fold", text, attr: { type: "button" } });
    fold.addEventListener("click", event => {
      event.stopPropagation();
      if (fold.getAttribute("aria-disabled") !== "true") this.port.showLevels(levels === 3 ? 2 : 3);
    });
  }
  /** While cards of the third level are ticked the button waits, or the next action would meet cards nobody sees. */
  mayFold(): void {
    const picked = this.port.levelsShown() === 3 && this.port.pickedBelow();
    for (const bar of this.els) {
      const fold = bar.querySelector(".vam-level-fold");
      fold?.setAttribute("aria-disabled", String(picked));
      if (picked) fold?.setAttribute("title", t("ui.level_fold_wait"));
      else fold?.removeAttribute("title");
    }
  }
  /** The way to the other view stays in reach: with no tree's name on the screen, the switch stands at the top left of the map. */
  private keep(bars: ReadonlyMap<string, HTMLElement>, unchecked: boolean): void {
    const { viewportEl } = this.host.mapCanvas();
    const Observer = viewportEl?.ownerDocument?.defaultView?.IntersectionObserver;
    if (!viewportEl || !Observer || (!bars.size && !this.port.readable())) return;
    const fixed = this.draw(viewportEl, unchecked);
    fixed.addClass("is-fixed");
    // Topics alone have no name of a tree it could stand beside.
    if (!bars.size) return;
    fixed.addClass("is-away");
    const reading = this.port.order();
    const order = (reading.length ? reading : [...bars.keys()]).flatMap(id => bars.get(id) ?? []);
    const seen = new Set<Element>();
    this.seen = new Observer(
      entries => {
        for (const entry of entries)
          if (entry.intersectionRatio >= WHOLE) seen.add(entry.target);
          else seen.delete(entry.target);
        fixed.toggleClass("is-away", seen.size > 0);
        // It changes the whole map, so it stands once: at the first tree whose name is in sight. One cut off by the edge gives way.
        const first = order.find(bar => seen.has(bar));
        for (const bar of bars.values()) bar.toggleClass("is-cut", this.port.flows() ? bar !== first : !first);
        // The tools of the selected card keep off the switch, wherever it stands now.
        viewportEl
          .querySelectorAll<HTMLElement>(".vam-node.is-selected")
          .forEach(card => this.host.cardToolbar().alignCardTools(card));
      },
      {
        root: viewportEl,
        // The legend's button and the bar of the ticked cards stand there: a switch under them can not be pressed.
        rootMargin: `0px 0px -${BARS + clearanceOf(viewportEl.parentElement ?? viewportEl)}px`,
        threshold: [0, WHOLE, 1]
      }
    );
    for (const bar of bars.values()) this.seen.observe(bar);
  }
}

/** A choice made for single maps, kept on this device. */
class KeptMaps {
  private ids: Set<string> | null = null;
  constructor(
    private readonly plugin: () => LevelPlugin,
    private readonly slot: string
  ) {}
  private get storage(): {
    loadLocalStorage?(key: string): unknown;
    saveLocalStorage?(key: string, data: unknown): void;
  } {
    return this.plugin().app ?? {};
  }
  private saved(): Set<string> | null {
    const saved = this.storage.loadLocalStorage?.(this.slot);
    return Array.isArray(saved) ? new Set(saved.filter(id => typeof id === "string")) : null;
  }
  /** Asked for with every drawing, so the device is read once. */
  on(mapId: string): boolean {
    this.ids ??= this.saved() ?? new Set();
    return this.ids.has(mapId);
  }
  set(mapId: string, on: boolean): void {
    // Another window may have chosen for its map meanwhile.
    const ids = this.saved() ?? this.ids ?? new Set<string>();
    if (on) ids.add(mapId);
    else ids.delete(mapId);
    this.ids = ids;
    this.storage.saveLocalStorage?.(this.slot, [...ids]);
  }
}

/** The maps shown with two levels: how many cards are too many depends on the map. */
export class TwoLevels extends KeptMaps {
  constructor(plugin: () => LevelPlugin) {
    super(plugin, "vam-two-levels");
  }
}

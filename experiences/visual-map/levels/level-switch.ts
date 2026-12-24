// The switch beside a tree's name: 「閱讀｜編輯」, and the button that folds the third level while the map is read.
import type VisualAgentMapPlugin from "../../../main";
import { t } from "../../../i18n";
import type { LevelViewHost } from "./level-view";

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

export class LevelSwitch {
  private readonly els: HTMLElement[] = [];
  private seen: IntersectionObserver | null = null;
  constructor(
    private readonly host: Pick<
      LevelViewHost,
      "session" | "plugin" | "mapCanvas" | "edgeLayer" | "suspended" | "cardToolbar"
    >,
    private readonly port: SwitchPort
  ) {}
  stop(): void {
    this.seen?.disconnect();
  }
  place(): void {
    const { stageEl, zoneEls } = this.host.mapCanvas();
    const { map } = this.host.session();
    for (const old of this.els.splice(0)) old.remove();
    this.stop();
    if (!stageEl || !map || map.aim || this.host.suspended()) return;
    const onScreen = new Map<string, HTMLElement>();
    for (const { rootId, kind, ids } of this.host.edgeLayer().zoneTreesNow()) {
      const label = zoneEls.get(rootId)?.label;
      if (kind === "book" || ids.length < 2 || !label) continue;
      const bar = this.draw(stageEl);
      bar.dataset.rootId = rootId;
      onScreen.set(rootId, bar);
      const width = label.getBBox?.().width ?? 0;
      bar.style.left = `${Number(label.getAttribute("x")) + width}px`;
      bar.style.top = `${Number(label.getAttribute("y"))}px`;
    }
    this.keep(onScreen);
    this.mayFold();
  }
  private draw(parent: HTMLElement): HTMLElement {
    const bar = parent.createDiv("vam-level-switch");
    this.els.push(bar);
    for (const type of ["pointerdown", "mousedown", "dblclick"])
      bar.addEventListener(type, event => event.stopPropagation());
    const reading = this.host.plugin().settings?.mapView !== "all";
    const pick = bar.createDiv({ cls: "vam-level-pick", attr: { role: "group" } });
    for (const [view, text] of [
      ["levels", t("ui.level_view")],
      ["all", t("ui.level_view_all")]
    ] as const) {
      const on = reading === (view === "levels");
      const button = pick.createEl("button", { text, attr: { type: "button", "aria-pressed": String(on) } });
      button.addEventListener("click", event => {
        event.stopPropagation();
        if (!on) this.port.choose(view);
      });
    }
    const levels = this.port.levelsShown();
    if (!levels) return bar;
    const text = levels === 3 ? t("ui.level_fold_third") : t("ui.level_unfold_third");
    const fold = bar.createEl("button", { cls: "vam-level-fold", text, attr: { type: "button" } });
    fold.addEventListener("click", event => {
      event.stopPropagation();
      if (fold.getAttribute("aria-disabled") !== "true") this.port.showLevels(levels === 3 ? 2 : 3);
    });
    return bar;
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
  private keep(bars: ReadonlyMap<string, HTMLElement>): void {
    const { viewportEl } = this.host.mapCanvas();
    const Observer = viewportEl?.ownerDocument.defaultView?.IntersectionObserver;
    if (!viewportEl || !Observer || (!bars.size && !this.port.readable())) return;
    const fixed = this.draw(viewportEl);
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
          if (entry.intersectionRatio > 0.95) seen.add(entry.target);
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
      { root: viewportEl, threshold: [0, 0.96, 1] }
    );
    for (const bar of bars.values()) this.seen.observe(bar);
  }
}

const SLOT = "vam-two-levels";
/** The maps shown with two levels, kept on this device: how many cards are too many depends on the map. */
export class TwoLevels {
  private ids: Set<string> | null = null;
  constructor(private readonly plugin: () => VisualAgentMapPlugin) {}
  private get storage(): {
    loadLocalStorage?(key: string): unknown;
    saveLocalStorage?(key: string, data: unknown): void;
  } {
    return this.plugin().app ?? {};
  }
  private saved(): Set<string> | null {
    const saved = this.storage.loadLocalStorage?.(SLOT);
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
    this.storage.saveLocalStorage?.(SLOT, [...ids]);
  }
}

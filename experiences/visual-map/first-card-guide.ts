import { normalizeBeginnerGuide, showFirstCardGuide, tipsOnScreen } from "../../core/beginner-guide";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import { paintFirstCardRing, removeFirstCardRing } from "./first-card-ring";
import type { MapSession } from "./session/map-session";

export interface FirstCardGuideHost {
  plugin(): VisualAgentMapPlugin;
  session(): MapSession;
  /** Topic selection mode: its bar owns the corner the tip sits in. */
  selecting(): boolean;
  canvasControlsEl(): HTMLElement | null;
}

const TIP = "vam-first-card-tip";
/** On the canvas element while the tip shows: the gesture hint of the same corner is hidden (one tip at a time). */
const TIP_ON = "has-first-card-tip";
/** Px between the sentence and the canvas edge, as in the stylesheet. */
const EDGE_GAP = 12;
const EVENTS = ["pointerdown", "wheel", "keydown", "input"] as const;
const KEYS_THAT_DO_NOTHING = new Set(["Shift", "Control", "Alt", "Meta", "Tab"]);

/**
 * Whether what the user just did ends the tip: anything on the canvas or its bars, a press in the message field, or typing in it.
 * Focus alone does not count: when a reply ends the panel itself moves the focus from Stop to the field (map-chat.ts), which would
 * take the tip away in the moment it appears. Reading the reply (scrolling or pressing in the chat's log) keeps it.
 */
export function endsFirstCardTip(type: string, target: Element | null, key?: string): boolean {
  if (!target || target.closest(`.${TIP}`)) return false;
  const field = !!target.closest(".vam-map-chat-input");
  if (type === "input") return field;
  if (type === "wheel") return !!target.closest(".vam-viewport");
  if (type === "keydown") return !target.closest(".vam-map-chat") && !KEYS_THAT_DO_NOTHING.has(key ?? "");
  return field || !target.closest(".vam-map-chat");
}

/** After the first map was made: one sentence on what to do next, and a ring on the card to start with. Shown once, ever; it never sends anything. */
export class FirstCardGuide {
  private mapId: string | null = null;
  private viewEl: HTMLElement | null = null;
  constructor(private readonly host: FirstCardGuideHost) {}

  /** A chat reply is finished and its first card is selected: starts the tip when this reply made the whole map. */
  arm(created: readonly string[], cardId: string): void {
    const plugin = this.host.plugin(),
      session = this.host.session(),
      map = session.map;
    const viewEl = this.host.canvasControlsEl()?.closest?.<HTMLElement>(".vam-view");
    const guide = normalizeBeginnerGuide(plugin.settings.beginnerGuide);
    if (!map || !viewEl || this.host.selecting()) return;
    if (!showFirstCardGuide(guide, { created, mapNodeIds: map.nodes.map(node => node.id) })) return;
    this.clear();
    this.mapId = map.id;
    this.viewEl = viewEl;
    for (const type of EVENTS) viewEl.addEventListener(type, this.onUse, { capture: true, passive: true });
    tipsOnScreen.add(this.clear);
    session.ringedCardId = cardId;
    // The selection has painted this card already; later repaints draw the ring in card-body.ts.
    const card = Array.from(viewEl.querySelectorAll<HTMLElement>(".vam-node")).find(
      item => item.dataset.nodeId === cardId
    );
    if (card) paintFirstCardRing(card);
    this.draw();
    // Seen from the moment it shows, so closing Obsidian now does not bring it back.
    plugin.settings.beginnerGuide = { ...guide, seen: { ...guide.seen, ring: true } };
    void plugin.saveSettings();
  }
  /** (Re)draws the sentence in the canvas corner of the last render. */
  draw(): void {
    const controls = this.host.canvasControlsEl();
    if (!this.mapId || !controls) return;
    if (this.host.session().map?.id !== this.mapId || this.host.selecting()) return this.clear();
    controls.querySelector(`.${TIP}`)?.remove();
    controls.parentElement?.addClass(TIP_ON);
    const tip = controls.createDiv({ cls: TIP, attr: { role: "status" } });
    // The chat window laid over a narrow canvas covers its left side: the sentence starts at the window's right edge.
    const chat = this.viewEl?.querySelector<HTMLElement>(".vam-map-chat.is-overlay");
    const covered = (chat?.getBoundingClientRect?.().right ?? 0) - (controls.getBoundingClientRect?.().left ?? 0);
    if (covered > 0) tip.setCssProps({ left: `${covered + EDGE_GAP}px`, right: `${EDGE_GAP}px` });
    tip.createSpan({ text: t("ui.guide_first_card") });
    const close = tip.createEl("button", {
      cls: "vam-first-card-close",
      text: "✕",
      attr: { type: "button", "aria-label": t("ui.guide_dismiss") }
    });
    close.addEventListener("click", event => {
      event.stopPropagation();
      this.clear();
    });
  }
  /** Takes the sentence and the ring away without a repaint: it runs inside the user's own press, which must go on undisturbed. */
  readonly clear = (): void => {
    if (!this.mapId) return;
    this.mapId = null;
    tipsOnScreen.delete(this.clear);
    this.host.session().ringedCardId = null;
    const controls = this.host.canvasControlsEl();
    controls?.querySelector(`.${TIP}`)?.remove();
    controls?.parentElement?.removeClass(TIP_ON);
    if (!this.viewEl) return;
    for (const type of EVENTS) this.viewEl.removeEventListener(type, this.onUse, { capture: true });
    removeFirstCardRing(this.viewEl);
    this.viewEl = null;
  };
  private readonly onUse = (event: Event): void => {
    if (endsFirstCardTip(event.type, event.target as Element | null, (event as KeyboardEvent).key)) this.clear();
  };
}

import type { ChatTurns } from "./chat-turns";
import { type MapSession } from "./session/map-session";
import { type MapChatPanel } from "./map-chat";
import { type CardMenu } from "./card-menu";
import { type MapDocument } from "../../map-model";
import { t } from "../../i18n";
import { layoutOf } from "../../map-layout";
import { GrowingMap } from "./growing-map";
import { bottomInsetFromRects, INSET_GAP, insetFromRects, leftInsetFromRects } from "./viewport-inset";
import type VisualAgentMapPlugin from "../../main";

export interface EmptyMapHost {
  session(): MapSession;
  closed(): boolean;
  plugin(): VisualAgentMapPlugin;
  chat(): MapChatPanel | null;
  chatTurns(): Pick<ChatTurns, "applying" | "growing" | "onGrowing">;
  cardMenu(): CardMenu;
}

/** The empty map's canvas: the first-topic buttons, or a line saying what the chat is doing with it. */
export class EmptyMap {
  constructor(private readonly host: EmptyMapHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get chat(): MapChatPanel | null {
    return this.host.chat();
  }
  private get chatTurns(): ReturnType<EmptyMapHost["chatTurns"]> {
    return this.host.chatTurns();
  }
  private get cardMenu(): CardMenu {
    return this.host.cardMenu();
  }
  /** The first map while the AI writes it, over the empty canvas. */
  private readonly growing = new GrowingMap({
    layout: () => layoutOf(this.map),
    controlsLeft: viewport => {
      const bar = viewport.closest(".vam-view")?.querySelector(".vam-zoom-controls")?.getBoundingClientRect();
      return bar?.width ? bar.left - viewport.getBoundingClientRect().left - INSET_GAP : Infinity;
    },
    insets: viewport => {
      const canvas = viewport.getBoundingClientRect();
      const rectOf = (selector: string): DOMRect | undefined =>
        viewport.closest(".vam-view")?.querySelector(selector)?.getBoundingClientRect();
      return {
        top: insetFromRects(canvas.top, rectOf(".vam-map-tools")),
        right: 0,
        bottom: bottomInsetFromRects(canvas.bottom, rectOf(".vam-zoom-controls")),
        left: leftInsetFromRects(canvas.left, rectOf(".vam-map-chat.is-overlay"))
      };
    }
  });
  /** Draws the cards written so far; the hint steps aside once there is one. */
  private paintGrowing(box: HTMLElement, building: boolean): void {
    const cards = building ? this.chatTurns.growing : null;
    const viewport = box.parentElement;
    if (!cards || !viewport) this.growing.clear();
    box.toggleClass("is-growing", !!cards && !!viewport && this.growing.show(viewport, cards));
  }
  /** The hint on an empty canvas, which follows the chat while it builds a map. */
  emptyMapEl: HTMLElement | null = null;
  /** What the empty canvas says: the usual hint, or (while the chat builds the map, or waits for a plan) what is happening. */
  emptyCanvasState(): "idle" | "building" | "consent" | "plan" {
    const chat = this.chat;
    if (!chat) return "idle";
    // The usage notice is open (or about to open, while the request is prepared): nothing is built until the user agrees.
    if (
      chat.awaitingConsent ||
      (chat.isBusy &&
        chat.stageKind === "preparing" &&
        this.plugin.usageNoticePending?.(this.plugin.currentModelChoice().model))
    )
      return "consent";
    if (chat.isBusy || this.chatTurns.applying) return "building";
    return chat.pendingPlan() ? "plan" : "idle";
  }
  fillEmptyMap(box: HTMLElement): void {
    if (!this.map) return;
    const state = this.emptyCanvasState();
    box.toggleClass("is-building", state === "building");
    box.toggleClass("is-waiting", state === "plan" || state === "consent");
    box.toggleClass("is-add-first", state === "idle");
    this.chatTurns.onGrowing = () => {
      const current = this.emptyMapEl;
      if (current && !this.closed && this.map && !this.map.nodes.length)
        this.paintGrowing(current, this.emptyCanvasState() === "building");
    };
    this.paintGrowing(box, state === "building");
    if (state === "building") {
      // Three faint card outlines, and one sign that turns: the map is on its way.
      const line = box.createDiv("vam-growing-line");
      line.createSpan("vam-growing-spinner");
      line.createSpan({ text: t("ui.map_chat_canvas_building") });
      const skeleton = box.createDiv({ cls: "vam-chat-skeleton", attr: { "aria-hidden": "true" } });
      for (let card = 0; card < 3; card++) skeleton.createDiv("vam-chat-skeleton-card");
      return;
    }
    if (state === "plan") {
      box.createSpan({ text: t("ui.map_chat_canvas_plan") });
      return;
    }
    if (state === "consent") {
      box.createSpan({ text: t("ui.map_chat_canvas_consent") });
      return;
    }
    // The toolbar no longer adds topics, so the empty canvas carries the one button for it, in the top-left corner: a picture
    // placed in the middle of the canvas must stay uncovered.
    const add = box.createEl("button", { cls: "mod-cta vam-empty-add", text: t("ui.add_first_topic") });
    box.createDiv({ text: t("ui.this_mind_map_has_no_topics_click_topic_to_create_the_first") });
    add.addEventListener("click", event => {
      event.stopPropagation();
      this.cardMenu.addCard(null);
    });
  }
  /** The chat started or ended something: an empty canvas follows it. */
  refreshEmptyMap(): void {
    const box = this.emptyMapEl;
    if (!box || this.closed || !this.map || this.map.nodes.length) return;
    box.empty();
    this.fillEmptyMap(box);
  }
}

/** A map with nothing on it has nothing to bring nearer or to show: its zoom buttons rest (the usage button does not). */
export function restZoomButtons(controls: HTMLElement): void {
  const buttons = controls.querySelectorAll<HTMLButtonElement>(":scope > button:not(.vam-usage-button)");
  for (const button of Array.from(buttons)) button.disabled = true;
}

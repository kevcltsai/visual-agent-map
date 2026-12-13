import { type MapSession } from "./session/map-session";
import { type MapChatPanel } from "./map-chat";
import { type MapChatConversation } from "./map-chat-conversation";
import { type CardTextEdit } from "./card-text-edit";
import { type RunAvailability } from "./run-availability";
import { type CardMenu } from "./card-menu";
import { type MapNode, type MapDocument } from "../../map-model";
import { t } from "../../i18n";
import { aiCardsHidden } from "./prompt-run";
import { isManagedMapPath } from "../../repository";
import type VisualAgentMapPlugin from "../../main";

export interface EmptyMapHost {
  session(): MapSession;
  closed(): boolean;
  plugin(): VisualAgentMapPlugin;
  chat(): MapChatPanel | null;
  mapChatConversation(): MapChatConversation;
  cardTextEdit(): CardTextEdit;
  runAvailability(): RunAvailability;
  cardMenu(): CardMenu;
  whenEditing(action: () => void): void;
  openAiCardPopover(node: MapNode | null, parent: MapNode | null): void;
}

/** The empty map's canvas: the first-topic buttons, or a line saying what the chat is doing with it. */
export class EmptyMap {
  constructor(private readonly host: EmptyMapHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get path(): string {
    return this.host.session().path;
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
  private get mapChatConversation(): MapChatConversation {
    return this.host.mapChatConversation();
  }
  private get cardTextEdit(): CardTextEdit {
    return this.host.cardTextEdit();
  }
  private get runAvailability(): RunAvailability {
    return this.host.runAvailability();
  }
  private get cardMenu(): CardMenu {
    return this.host.cardMenu();
  }
  private whenEditing(action: () => void): void {
    this.host.whenEditing(action);
  }
  private openAiCardPopover(node: MapNode | null, parent: MapNode | null): void {
    this.host.openAiCardPopover(node, parent);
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
        this.plugin.usageNoticePending?.(this.plugin.treeModelChoice().model))
    )
      return "consent";
    if (chat.isBusy || this.mapChatConversation.applying) return "building";
    return chat.pendingPlan() ? "plan" : "idle";
  }
  fillEmptyMap(box: HTMLElement): void {
    if (!this.map) return;
    const state = this.emptyCanvasState();
    box.toggleClass("is-building", state === "building");
    box.toggleClass("is-waiting", state === "plan" || state === "consent");
    box.toggleClass("is-add-first", state === "idle");
    if (state === "building") {
      // Three faint card outlines, no motion: the map is on its way.
      box.createSpan({ text: t("ui.map_chat_canvas_building") });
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
    // The AI root opens the AI card setup with no parent; the card is made only when it is saved (V3.3 A7).
    if (
      !aiCardsHidden() &&
      this.cardTextEdit.cardTextEditable() &&
      !this.runAvailability.bookLock().ai &&
      isManagedMapPath(this.plugin.settings, this.path)
    ) {
      const ai = box.createEl("button", { cls: "vam-empty-add-ai", text: t("ui.empty_add_ai_root") });
      ai.setAttr("aria-label", t("ui.empty_add_ai_root_label"));
      ai.addEventListener("click", event => {
        event.stopPropagation();
        this.whenEditing(() => this.openAiCardPopover(null, null));
      });
    }
    box.createDiv({ text: t("ui.this_mind_map_has_no_topics_click_topic_to_create_the_first") });
    add.addEventListener("click", event => {
      event.stopPropagation();
      // The menu opens under the button, also when the click came from the keyboard.
      const rect = add.getBoundingClientRect?.();
      const at =
        rect && typeof MouseEvent === "function"
          ? new MouseEvent("click", { clientX: rect.left, clientY: rect.bottom })
          : event;
      this.cardMenu.openAddMenu(at, null);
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

import { isAnnotatedImage } from "./canvas-items";
import { type MapDocument } from "../../map-model";
import { MapChatPanel } from "./map-chat";
import { chatDockedWidth, chatOverlayWidth, clampMapChatWidth, isChatNarrow } from "../../core/map-chat-layout";
import type VisualAgentMapPlugin from "../../main";

/** What placing the chat window needs from the map view. */
export interface ChatWindowHost {
  plugin(): VisualAgentMapPlugin;
  chat(): MapChatPanel | null;
  map(): MapDocument | null;
  path(): string;
  blankMapPaths(): ReadonlySet<string>;
  contentEl(): HTMLElement;
  viewportEl(): HTMLElement | null;
  closed(): boolean;
  hiddenTab(): boolean;
  followDone(mapId: string): void;
  mapWindowIsActive(): boolean;
  placeMapTools(): void;
}

/** Where the map chat window is: over an empty map or beside the canvas, how wide, and when it takes the keyboard. */
export class ChatWindow {
  private chatWorkspaceEl: HTMLElement | null = null;
  private chatOverlayEl: HTMLElement | null = null;
  /** True while the first message forces the window open: that is not the user's choice, so it is not saved. */
  private chatForcedOpen = false;
  /** The map whose opening screen has already taken the keyboard once. */
  chatHeroFocusedFor: string | null = null;
  constructor(private readonly host: ChatWindowHost) {}
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get chat(): MapChatPanel | null {
    return this.host.chat();
  }
  private get map(): MapDocument | null {
    return this.host.map();
  }
  private get path(): string {
    return this.host.path();
  }
  private get blankMapPaths(): ReadonlySet<string> {
    return this.host.blankMapPaths();
  }
  private get contentEl(): HTMLElement {
    return this.host.contentEl();
  }
  private get viewportEl(): HTMLElement | null {
    return this.host.viewportEl();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  private hiddenTab(): boolean {
    return this.host.hiddenTab();
  }
  private mapWindowIsActive(): boolean {
    return this.host.mapWindowIsActive();
  }
  private placeMapTools(): void {
    this.host.placeMapTools();
  }
  /** The page was drawn: the two places the window can be put. */
  attach(workspace: HTMLElement, overlay: HTMLElement): void {
    this.chatWorkspaceEl = workspace;
    this.chatOverlayEl = overlay;
  }
  /** The panel was opened, folded or resized. */
  layoutChanged(): void {
    const chat = this.chat;
    this.chatWorkspaceEl?.toggleClass("has-map-chat-open", !!chat?.isOpen);
    this.placeMapTools();
    this.undoMoved();
    // Only what the user chose is remembered, not the fold a narrow pane forces on the window.
    if (chat && !chat.isHero && !this.chatForcedOpen && this.plugin.settings.mapChatOpen !== chat.wantsOpen) {
      this.plugin.settings.mapChatOpen = chat.wantsOpen;
      void this.plugin.saveSettings();
    }
  }
  /** A reply with an 「復原」 came into view or left it: the header offers it only when no reply does. */
  undoMoved(): void {
    if (this.map) this.host.followDone(this.map.id);
  }
  /** Before a repaint: takes the chat window out of the page and returns what gives its controls focus back after it. */
  detachMapChat(): () => void {
    const active = this.contentEl?.ownerDocument?.activeElement ?? null;
    const held = !!active && (!!this.chat?.isInput(active) || !!this.chat?.holdsFocus?.(active));
    const restore = this.chat?.captureFocus() ?? ((): void => {});
    this.chat?.detach();
    if (!held) return restore;
    return () => {
      if (this.mapWindowIsActive()) restore();
    };
  }
  /**
   * Whether the opening screen is showing: nothing said yet, and an empty map (not an AIM one) the user did not ask to start
   * blank. A map with a picture or a text block on it is not empty: the opening screen would cover them and block their menu.
   */
  chatHero(): boolean {
    if (!this.chat || this.chat.hasMessages || !this.map || this.blankMapPaths.has(this.path)) return false;
    if (this.map.nodes.length) return false;
    // Only what the canvas draws counts: a frame whose topics are gone stays in the file until the next canvas write, and draws nothing.
    return !this.map.canvasItems?.some(item => item.kind === "image" || item.kind === "text" || isAnnotatedImage(item));
  }
  /** Mounts the panel where it belongs now: the opening screen's place, or the first child of the workspace. */
  placeChatPanel(): void {
    const chat = this.chat;
    const workspace = this.chatWorkspaceEl;
    const overlay = this.chatOverlayEl;
    if (!chat || !workspace || !overlay) return;
    if (!this.chatHero()) {
      chat.mount(workspace, "side");
      return;
    }
    // An empty map has the whole canvas.
    const slot = overlay.createDiv("vam-chat-hero-slot");
    chat.mount(slot, "hero");
    this.viewportEl?.toggleClass("has-chat-hero", true);
  }
  /** The first message was sent (or a conversation ended): the panel moves between the opening screen and the window. */
  relocateMapChat(): void {
    const chat = this.chat;
    if (!chat || this.closed) return;
    const hero = chat.isHero;
    if (hero === this.chatHero()) return;
    const restore = this.detachMapChat();
    this.contentEl.querySelectorAll<HTMLElement>(".vam-chat-hero-slot").forEach(slot => slot.remove());
    this.viewportEl?.removeClass("has-chat-hero");
    this.placeChatPanel();
    // The window the first message moves into is shown even when it was folded or closed: the conversation just began in it.
    // This is not the user's choice, so it is not remembered (see layoutChanged).
    this.chatForcedOpen = true;
    try {
      if (!chat.isOpen) chat.setOpen(true, true);
    } finally {
      this.chatForcedOpen = false;
    }
    this.chatWorkspaceEl?.toggleClass("has-map-chat-open", chat.isOpen);
    restore();
    this.placeMapTools();
  }
  focusChatHeroOnce(): void {
    const chat = this.chat;
    if (!chat || !this.map) return;
    // A map that opened with content on it uses the once up: emptying it later must leave the keyboard on the map, so Cmd+Z undoes.
    if (!chat.isHero && (this.map.nodes.length || this.map.canvasItems?.length)) this.chatHeroFocusedFor = this.map.id;
    if (!chat.isHero || this.chatHeroFocusedFor === this.map.id) return;
    // A tab that is not shown yet cannot take focus: the once is kept for when it is.
    if (this.hiddenTab()) return;
    const doc = this.contentEl.ownerDocument;
    const active = doc?.activeElement ?? null;
    // Focus in another pane the user can see is theirs to keep. Focus left in a hidden pane (the tab just switched away from) is not.
    const heldElsewhere =
      active &&
      active !== doc?.body &&
      !this.contentEl.contains(active) &&
      (active as { isShown?: () => boolean }).isShown?.() !== false;
    if (heldElsewhere) {
      // Focus in a visible pane stays theirs: the once is used up, so a later repaint cannot take it when the focus falls to BODY.
      this.chatHeroFocusedFor = this.map.id;
      return;
    }
    chat.focusInput();
    // The once is used up only when the keyboard really moved into the pane.
    const now = doc?.activeElement ?? null;
    if (now && this.contentEl.contains(now)) this.chatHeroFocusedFor = this.map.id;
  }
  /** The pane's width and what the topic panel takes of it; null while the pane has no size yet (not shown, or a test). */
  private chatPaneWidths(): { pane: number; inspector: number } | null {
    const pane = this.contentEl?.clientWidth;
    if (!pane) return null;
    const inspector = this.contentEl.querySelector<HTMLElement>(".vam-inspector");
    return { pane, inspector: inspector?.offsetWidth ?? 0 };
  }
  /** What the pane gives the window for a set width: docked beside the canvas, or laid over a narrow pane. */
  chatWidths(setWidth: number): { docked: number; overlay: number } | null {
    const measured = this.chatPaneWidths();
    if (!measured) return null;
    return {
      docked: chatDockedWidth(measured.pane, setWidth, measured.inspector),
      overlay: chatOverlayWidth(measured.pane, setWidth)
    };
  }
  /**
   * The window folds to a narrow edge only when even its narrowest form would leave the canvas under 360px; wider than that it
   * docks and gives way in width (see chatDockedWidth). A pane on the limit keeps its state until it is a little wider.
   */
  syncChatNarrow(): void {
    const measured = this.chatPaneWidths();
    if (!this.chat || !measured) return;
    const widths = this.chatWidths(this.chatWidth());
    if (!widths) return;
    this.chat.setNarrow(isChatNarrow(measured.pane, measured.inspector, this.chat.isNarrow), widths);
    this.placeMapTools();
  }
  chatWidth(): number {
    return clampMapChatWidth(this.plugin.settings.mapChatWidth);
  }
}

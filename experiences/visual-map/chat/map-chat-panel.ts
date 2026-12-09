import { findAnnotatedImage, isAnnotatedImage } from "../canvas-items";
import { skipped, type ChatOutcome } from "../chat-action-writer";
import { RELATION_NAME_KEY } from "../relation-editor";
import { t } from "../../../i18n";
import { normalizeMapChatOpen } from "../../../repository";
import { MapChatPanel } from "../map-chat";
import { type MapChatAction } from "../../../core/steps/map-chat/step";
import { mapChoiceParts, matchMapTitle } from "../../../core/map-chat-plan";
import type { VisualAgentMapView } from "../view";

/** How long the "added N cards" corner hint stays after a reply's batch. */
const CHAT_ADDED_HINT_MS = 8000;
/** How long a located card flashes (Locate on a chat result, resume item or the corner hint). */
const CHAT_LOCATE_FLASH_MS = 1200;

/** Map chat: mounting, placing and laying out the chat panel, and the on-map hints and labels it shows. Moved out of view.ts (PR #276). */
export class ChatPanelController {
  constructor(private readonly view: VisualAgentMapView) {}

  chatWorkspaceEl: HTMLElement | null = null;
  chatOverlayEl: HTMLElement | null = null;
  /** The map whose opening screen has already taken the keyboard once. */
  chatHeroFocusedFor: string | null = null;
  /** After a reply added many cards: how many, and the first one Locate goes to. Kept across renders until it times out. */
  chatAddedHint: { mapId: string; count: number; nodeId: string } | null = null;
  chatAddedHintTimer: number | null = null;
  /** Forgets the plan's preview (the plan was applied, cancelled, replaced or its map left) and takes the dots and dashed cards off the canvas. */
  clearChatPreview(): void {
    if (!this.view.chatPreview) return;
    this.view.chatPreview = null;
    this.view.syncAnchorPreview();
    this.view.paintPlanGhosts();
  }
  // ---- AI chat window -------------------------------------------------------------------------------------------
  /** Before a repaint: takes the chat window out of the page and returns what gives its controls focus back after it. */
  detachMapChat(): () => void {
    const active = this.view.contentEl?.ownerDocument?.activeElement ?? null;
    const held = !!active && (!!this.view.chat?.isInput(active) || !!this.view.chat?.holdsFocus?.(active));
    const restore = this.view.chat?.captureFocus() ?? ((): void => {});
    this.view.chat?.detach();
    if (!held) return restore;
    return () => {
      if (this.view.mapWindowIsActive()) restore();
    };
  }
  /**
   * Puts the chat window into this repaint. Normally it is the first child of `workspace`, the window left of the canvas. On an
   * empty map with no conversation yet it is the opening screen instead, in the middle of the canvas. The window itself
   * (messages, draft, chips) lives on the view.
   */
  mountMapChat(workspace: HTMLElement, overlay: HTMLElement): void {
    this.chatWorkspaceEl = workspace;
    this.chatOverlayEl = overlay;
    if (!this.view.map) return;
    if (!this.view.chat) {
      this.view.chat = new MapChatPanel(this.view.chatMapActions.chatHost());
      this.view.chat.restoreOpen(normalizeMapChatOpen(this.view.plugin.settings.mapChatOpen));
    }
    if (this.view.chatMapId !== this.view.map.id) {
      // The picture the chat was about belongs to the map it was on.
      this.view.chatImages.clearChatImage();
      this.clearChatPreview();
      if (this.view.chatRecordsCtl.chatCarryOver) {
        // The conversation opened this map itself (create_map, open_map): it goes along and its running turn goes on.
        this.view.chatMapId = this.view.map.id;
      } else {
        // Another map opened some other way: the conversation belongs to the one it was about.
        this.view.chatRecordsCtl.endChatRecord("aborted", { reason: "map_switch" });
        this.view.chatSend.abortMapChat();
        this.view.chatSend.chatPlanToken++;
        this.clearChatPreview();
        // The first map of the view has no conversation to leave: a switch turned on before the window was built stays on.
        const keepAutoApply = this.view.chatMapId === "" && this.view.chatApply.chatAutoApply;
        this.view.chat.reset();
        this.view.chatSend.resetChatResearch();
        if (keepAutoApply) {
          this.view.chatApply.chatAutoApply = true;
          this.view.chat.refreshAutoApply();
        }
        this.view.chatMapId = this.view.map.id;
        this.view.chatRecordsCtl.startChatRecords();
      }
    }
    // The map's folder may have been renamed or moved: a record not written yet goes where the map is now.
    this.view.chatRecordsCtl.chatRecords?.setTarget(this.view.chatRecordsCtl.chatRecordTarget());
    this.view.chatSend.syncChatNarrow();
    this.placeChatPanel();
    // A press on the canvas puts a window that was laid over it back to the edge.
    this.view.viewportEl?.addEventListener("pointerdown", () => this.view.chat?.collapseOverlay());
    workspace.toggleClass("has-map-chat-open", this.view.chat.isOpen);
    this.focusChatHeroOnce();
  }
  /**
   * Whether the opening screen is showing: nothing said yet, and an empty map (not an AIM one) the user did not ask to start
   * blank. A map with a picture or a text block on it is not empty: the opening screen would cover them and block their menu.
   */
  chatHero(): boolean {
    if (!this.view.chat || this.view.chat.hasMessages || !this.view.map || this.view.blankMapPaths.has(this.view.path))
      return false;
    if (this.view.map.nodes.length) return false;
    // Only what the canvas draws counts: a frame whose topics are gone stays in the file until the next canvas write, and draws nothing.
    return !this.view.map.canvasItems?.some(
      item => item.kind === "image" || item.kind === "text" || isAnnotatedImage(item)
    );
  }
  /** Mounts the panel where it belongs now: the opening screen's place, or the first child of the workspace. */
  placeChatPanel(): void {
    const chat = this.view.chat;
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
    this.view.viewportEl?.toggleClass("has-chat-hero", true);
  }
  /** True while the first message forces the window open: that is not the user's choice, so it is not saved. */
  chatForcedOpen = false;
  /** The first message was sent (or a conversation ended): the panel moves between the opening screen and the window. */
  relocateMapChat(): void {
    const chat = this.view.chat;
    if (!chat || this.view.closed) return;
    const hero = chat.isHero;
    if (hero === this.chatHero()) return;
    const restore = this.detachMapChat();
    this.view.contentEl.querySelectorAll<HTMLElement>(".vam-chat-hero-slot").forEach(slot => slot.remove());
    this.view.viewportEl?.removeClass("has-chat-hero");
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
    this.view.placeMapTools();
  }
  /** Opening screen: the keyboard starts in the message field, once per map, unless it is in another pane. */
  focusChatHero(): void {
    this.focusChatHeroOnce();
  }
  focusChatHeroOnce(): void {
    const chat = this.view.chat;
    if (!chat || !this.view.map) return;
    // A map that opened with content on it uses the once up: emptying it later must leave the keyboard on the map, so Cmd+Z undoes.
    if (!chat.isHero && (this.view.map.nodes.length || this.view.map.canvasItems?.length))
      this.chatHeroFocusedFor = this.view.map.id;
    if (!chat.isHero || this.chatHeroFocusedFor === this.view.map.id) return;
    // A tab that is not shown yet cannot take focus: the once is kept for when it is.
    if (this.view.hiddenTab()) return;
    const doc = this.view.contentEl.ownerDocument;
    const active = doc?.activeElement ?? null;
    // Focus in another pane the user can see is theirs to keep. Focus left in a hidden pane (the tab just switched away from) is not.
    const heldElsewhere =
      active &&
      active !== doc?.body &&
      !this.view.contentEl.contains(active) &&
      (active as { isShown?: () => boolean }).isShown?.() !== false;
    if (heldElsewhere) {
      // Focus in a visible pane stays theirs: the once is used up, so a later repaint cannot take it when the focus falls to BODY.
      this.chatHeroFocusedFor = this.view.map.id;
      return;
    }
    chat.focusInput();
    // The once is used up only when the keyboard really moved into the pane.
    const now = doc?.activeElement ?? null;
    if (now && this.view.contentEl.contains(now)) this.chatHeroFocusedFor = this.view.map.id;
  }
  /** The command that opens or closes the chat window and leaves the keyboard in its message field. */
  toggleMapChat(): void {
    if (!this.view.chat) return;
    this.view.chat.toggleFromCommand();
  }
  /**
   * "Locate" on a resume item, a result line or the corner hint: centres the card at the same zoom (the camera moves in memory
   * only, the viewport is not saved) and flashes it once.
   */
  locateChatTopic(id: string): boolean {
    const node = this.view.map?.nodes.find(item => item.id === id);
    if (!node) return false;
    this.view.focusNode(node, false);
    const card = this.view.cardEls.get(id);
    if (card) {
      card.removeClass("is-chat-located");
      // Read once so a second Locate restarts the flash.
      void card.offsetWidth;
      card.addClass("is-chat-located");
      window.setTimeout(() => card.removeClass("is-chat-located"), CHAT_LOCATE_FLASH_MS);
    }
    return true;
  }
  /** `selection`: the cards selected when the message was sent; an action that names no card is labelled with these. */
  chatActionLabel(
    action: MapChatAction,
    refTitles?: ReadonlyMap<string, string>,
    selection: readonly string[] = []
  ): string {
    const nodes = this.view.map?.nodes ?? [];
    const title = (id: string): string =>
      refTitles?.get(id) ??
      this.view.notes.get(id)?.title ??
      nodes.find(node => node.id === id)?.path ??
      this.view.knowledgeRefLabel(id) ??
      id;
    const targets = (ids: string[]): number => (ids.length ? ids.length : selection.length);
    switch (action.kind) {
      case "add_child": {
        // Include the complete executable configuration in the confirmation, not merely the card title.
        const label = action.parentId
          ? t("ui.map_chat_do_add_child_0", action.title)
          : t("ui.map_chat_do_add_root_0", action.title);
        const withBrief = action.question ? label + "\n" + action.question : label;
        return action.livingPrompt
          ? label + "\n" + t("ui.living_node_chat_configure_0", action.title) + "\n" + action.livingPrompt
          : withBrief;
      }
      case "configure_ai_card":
        return t("ui.living_node_chat_configure_0", title(action.nodeId)) + "\n" + action.content;
      case "rename_topic":
        return t("ui.map_chat_do_rename_0", action.title);
      case "update_summary":
        return t("ui.map_chat_do_summary_0", title(action.nodeId));
      case "edit_topic_note":
        return t("ui.map_chat_do_note_0", title(action.nodeId));
      case "move_topic":
        return action.beforeId
          ? t("ui.map_chat_do_move_before_0_1", title(action.nodeId), title(action.beforeId))
          : t("ui.map_chat_do_move_0_1", title(action.nodeId), title(action.newParentId));
      case "reorder_topics":
        return t("ui.map_chat_do_reorder_0_1", title(action.parentId), action.nodeIds.length);
      case "delete_topic":
        return t("ui.map_chat_do_delete_0", title(action.nodeId));
      case "edit_md_file":
        return t("ui.map_chat_do_edit_md_0", action.path);
      case "create_md_file":
        return t("ui.map_chat_do_create_md_0", action.path);
      case "read_md_file":
        return action.path;
      case "place_image":
        return t("ui.map_chat_do_place_image_0", action.direction || "…");
      case "edit_book_plan":
        return t("ui.map_chat_do_edit_book_plan_0", action.changes.length);
      case "edit_book_structure":
        return t("ui.map_chat_do_edit_book_structure_0", action.items.length);
      case "edit_book_thread":
        return t("ui.map_chat_do_edit_book_thread");
      case "select_topics":
        return t("ui.map_chat_do_select_0", action.all ? nodes.length : action.nodeIds.length);
      case "create_map":
        return t("ui.map_chat_do_create_map_0", action.title);
      case "open_map":
        return t("ui.map_chat_do_open_map_0", action.title);
      case "rename_map":
        return t("ui.map_chat_do_rename_map_0", action.title);
      case "collapse_topic":
        return t("ui.map_chat_do_collapse_0", title(action.nodeId));
      case "expand_topic":
        return t("ui.map_chat_do_expand_topic_0", title(action.nodeId));
      case "auto_layout":
        return t("ui.map_chat_do_auto_layout");
      case "focus_topic":
        return t("ui.map_chat_do_focus_0", title(action.nodeId));
      case "set_topic_kind": {
        const kind = this.view.chatSend.chatKindText(action.topicKind, action.strength, action.leaning);
        const text =
          action.nodeIds.length === 1
            ? t("ui.map_chat_do_set_kind_0_1", title(action.nodeIds[0]), kind)
            : t("ui.map_chat_do_set_kind_many_0_1", action.nodeIds.length, kind);
        return action.question ? text + "\n" + action.question : text;
      }
      case "ask_topic_kind":
        return t("ui.map_chat_do_ask_kind_0", this.view.chatSend.chatKindText(action.topicKind));
      case "add_relation":
        return t(
          "ui.map_chat_do_add_relation_0_1_2",
          title(action.fromId),
          title(action.toId),
          t(RELATION_NAME_KEY[action.relationKind])
        );
      case "remove_relation":
        return t("ui.map_chat_do_remove_relation_0_1", title(action.fromId), title(action.toId));
      case "add_anchor":
        return action.note ? t("ui.map_chat_do_add_anchor_0", action.note) : t("ui.map_chat_do_add_anchor_empty");
      case "move_anchor":
        return t(
          "ui.map_chat_do_move_anchor_0",
          findAnnotatedImage(this.view.map?.canvasItems ?? [], action.imageId)?.anchors.find(
            anchor => anchor.id === action.anchorId
          )?.note || t("ui.map_chat_anchor_unnamed")
        );
      case "link_anchor": {
        const anchorNote =
          refTitles?.get(action.anchorId) ||
          findAnnotatedImage(this.view.map?.canvasItems ?? [], action.imageId)?.anchors.find(
            anchor => anchor.id === action.anchorId
          )?.note ||
          t("ui.map_chat_anchor_unnamed");
        return t(
          "ui.map_chat_do_link_anchor_0_1_2",
          anchorNote,
          title(action.nodeId),
          t(RELATION_NAME_KEY[action.relationKind])
        );
      }
      case "set_appearance":
        return action.nodeIds.length === 1
          ? t("ui.map_chat_do_appearance_0", title(action.nodeIds[0]))
          : t("ui.map_chat_do_appearance_many_0", action.nodeIds.length);
      case "run_map_action":
        switch (action.action) {
          case "run_living_card":
            return t("ui.living_node_run_card") + ": " + action.nodeIds.map(title).join(", ");
          case "run_living_all":
            return t("ui.ai_run_all");
          case "research_standard":
            return (
              t("ui.map_chat_do_research") +
              this.view.chatSend.chatModelSuffix(this.view.chatSend.chatTargetModels(action.nodeIds, selection))
            );
          case "expand":
            return (
              t("ui.map_chat_do_expand_0", targets(action.nodeIds)) +
              this.view.chatSend.chatModelSuffix(this.view.chatSend.chatTargetModels(action.nodeIds, selection))
            );
          case "synthesize": {
            const ids = action.nodeIds.length ? action.nodeIds : [...selection];
            const models = this.view.chatSend.chatTargetModels(ids, selection);
            return (
              t("ui.map_chat_do_synthesize") +
              // Several cards run on the one shared override, else the current model (see selectionModel).
              this.view.chatSend.chatModelSuffix(
                ids.length > 1 && models.length > 1 ? [this.view.currentModelId()] : models
              )
            );
          }
          case "merge":
            return t("ui.map_chat_do_merge_0", action.title);
          case "find_images": {
            const ids = action.nodeIds.length ? action.nodeIds : [...selection];
            return (
              t("ui.map_chat_do_find_images_0", ids.length === 1 ? title(ids[0]) : action.direction || "…") +
              this.view.chatSend.chatModelSuffix(this.view.chatSend.chatTargetModels(ids, selection))
            );
          }
        }
    }
  }
  /** A repaint a batch is holding back happens now, for the step that needs the cards measured (layout). */
  flushChatRender(): void {
    if (!this.view.renderPending || this.view.closed) return;
    this.view.renderPending = false;
    this.view.paint();
    this.view.lockWhileLoading();
    this.view.settleCardHeights();
  }
  /** open_map: the view names the map, not the model. One match opens it; several are listed to pick from; none is a skip. */
  async chatOpenMap(
    title: string,
    anchor: { path: string; id: string | undefined },
    same: () => boolean
  ): Promise<ChatOutcome> {
    const topics = await this.view.plugin.repo.topics();
    const match = matchMapTitle(title, topics);
    if (match.kind === "none") return skipped("ui.map_chat_skip_map_not_found");
    if (match.kind === "many") {
      const parts = mapChoiceParts(match.maps);
      this.view.chat?.showChoices({
        prompt: t("ui.map_chat_choose_map"),
        options: match.maps.map((topic, index) => {
          const part = parts[index];
          const label = part.seq
            ? t("ui.map_chat_choose_label_0_1_2", part.title, part.folder ?? "", part.seq)
            : part.folder
              ? t("ui.map_chat_choose_label_0_1", part.title, part.folder)
              : part.title;
          return { label, pick: () => void this.view.chatMapActions.chatPickMap(topic) };
        }),
        picked: false
      });
      return skipped("ui.map_chat_skip_map_choose");
    }
    if (match.map.mapPath !== this.view.path && this.view.chatSend.hasRunningWorkBesideChatTurn()) {
      if (!same()) return skipped("ui.map_chat_skip_map_changed");
      return this.chatOpenMapInNewTab(match.map);
    }
    let opened = "";
    await this.view.plugin.mutate(async () => {
      if (!same()) return;
      opened = await this.chatSwitchTo(match.map.mapPath, anchor);
    });
    return opened ? { status: "done" } : skipped("ui.map_chat_skip_map_changed");
  }
  /**
   * open_map while other AI work runs on this map: the map opens in a new tab and the conversation stays here. Never called
   * inside mutate (the new tab opens its map through it).
   */
  async chatOpenMapInNewTab(topic: { title: string; mapPath: string }): Promise<ChatOutcome> {
    const view = await this.view.plugin.openMapInNewTab(topic.mapPath);
    return view
      ? { status: "done", label: t("ui.map_chat_open_map_new_tab_0", topic.title) }
      : skipped("ui.map_chat_skip_map_changed");
  }
  /**
   * Opens a map for the conversation (inside a mutate) and moves `anchor`, the map the turn belongs to, along with it; returns
   * the path, or "" when the map did not end up open. The anchor moves even when the open fails late, once the view is on it.
   */
  async chatSwitchTo(mapPath: string, anchor: { path: string; id: string | undefined }): Promise<string> {
    this.view.chatRecordsCtl.chatCarryOver = true;
    try {
      await this.view.openMapInMutation(mapPath);
      // The conversation's record goes along. Still inside the mutate: the writer only uses the Vault API and never takes the
      // map transaction, so waiting for it cannot deadlock. A move that fails leaves the file where it was (the writer reports it).
      if (
        !this.view.closed &&
        this.view.path === mapPath &&
        this.view.map &&
        this.view.chatRecordsCtl.chatRecords &&
        this.view.plugin.settings.mapChatRecords === true
      )
        await this.view.chatRecordsCtl.chatRecords.moveTo(this.view.chatRecordsCtl.chatRecordTarget());
    } finally {
      this.view.chatRecordsCtl.chatCarryOver = false;
      if (!this.view.closed && this.view.path === mapPath && this.view.map) {
        anchor.path = mapPath;
        anchor.id = this.view.map.id;
        this.view.chatMapId = this.view.map.id;
      }
    }
    return !this.view.closed && this.view.path === mapPath && this.view.map ? mapPath : "";
  }
  /** Shows "Added N cards · Locate ›" in the canvas corner for a while; the view itself does not move. */
  showChatAddedHint(created: readonly string[]): void {
    const nodeId = created.find(id => this.view.map?.nodes.some(node => node.id === id));
    if (!this.view.map || !nodeId) return;
    if (this.chatAddedHintTimer !== null) window.clearTimeout(this.chatAddedHintTimer);
    this.chatAddedHint = { mapId: this.view.map.id, count: created.length, nodeId };
    const timer = window.setTimeout(() => {
      if (this.chatAddedHintTimer === timer) this.hideChatAddedHint();
    }, CHAT_ADDED_HINT_MS);
    this.chatAddedHintTimer = timer;
    this.renderChatAddedHint();
  }
  hideChatAddedHint(): void {
    if (this.chatAddedHintTimer !== null) window.clearTimeout(this.chatAddedHintTimer);
    this.chatAddedHintTimer = null;
    this.chatAddedHint = null;
    this.renderChatAddedHint();
  }
  /** (Re)draws the hint in the corner of the last render, above the zoom controls; nothing when there is none or the map changed. */
  renderChatAddedHint(): void {
    const controls = this.view.canvasControlsEl;
    if (!controls) return;
    controls.querySelector(".vam-chat-added-hint")?.remove();
    const hint = this.chatAddedHint;
    if (!hint || this.view.map?.id !== hint.mapId) return;
    const el = controls.createDiv({ cls: "vam-chat-added-hint", attr: { role: "status" } });
    // Shown only after a batch (MAP_CHAT_AUTO_LAYOUT_MIN_NEW or more), so the count is never one.
    el.createSpan({ text: t("ui.map_chat_added_cards", String(hint.count)) });
    const locate = el.createEl("button", { text: t("ui.map_chat_locate"), cls: "vam-chat-added-locate" });
    locate.setAttr("type", "button");
    locate.addEventListener("click", event => {
      event.stopPropagation();
      this.hideChatAddedHint();
      this.locateChatTopic(hint.nodeId);
    });
  }
}

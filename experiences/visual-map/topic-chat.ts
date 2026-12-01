import { setIcon } from "obsidian";
import { t, type TranslationKey } from "../../i18n";
import { renderChatMarkdown } from "../../core/map-chat-render";
import { createProgressDisclosure } from "../../ui/progress-disclosure";
import { INTEGRATION_DEPTHS as DEPTHS, type IntegrationDepth } from "./subtree-plan";

/** The three buttons; a message typed without one is an "ask". */
export type TopicChatButtonKind = "research" | "expand" | "synthesize";
export type TopicChatKind = TopicChatButtonKind | "ask";
export type TopicChatMode = "quick" | "standard";

/** One line of the conversation. The text is always shown as plain text. */
export interface TopicChatTurn {
  role: "user" | "ai";
  /** The button the user pressed, or "ask" for free typing; only on user turns. */
  kind?: TopicChatKind;
  text: string;
  /** An AI answer to a free question: shown through the chat's markdown whitelist (every other line is plain text). */
  markdown?: boolean;
  /** The task ended in failure: the turn is drawn as the error box. */
  failed?: boolean;
  /** Additions typed while this turn's task ran, in typed order; shown under the turn. "live" went into the task, "queued" waits for it to end. */
  steers?: ReadonlyArray<{ text: string; state: "live" | "queued" }>;
}

/** The depth-choice card an integration over a deeper subtree shows before it starts: numbers from the map, the option picked so far. */
export interface TopicChatChoice {
  levels: number;
  topics: number;
  researched: number;
  /** Unresearched deepest topics the research-first choice researches. */
  leaves: number;
  /** Direct subtopics (the quick choice sends their full content). */
  children: number;
  /** AI calls per choice, in the order the options are listed. */
  calls: Record<IntegrationDepth, number>;
  selected: IntegrationDepth;
}

export interface TopicChatSession {
  turns: readonly TopicChatTurn[];
  mode: TopicChatMode;
  running: boolean;
  /** The button pressed but not yet sent; pressing it put its suggestion in the input. */
  draftKind: TopicChatButtonKind | null;
  draftText: string;
  /** The depth-choice card while it waits for an answer (it writes no record and starts no AI). */
  choice?: TopicChatChoice | null;
  /** One line of progress for the running row (a subtree integration's "step x of y"); replaces the plain running text. */
  progress?: string;
  /** Set after a deeper integration ran its quick option: the log then offers "Other ways to integrate". */
  otherWays?: object | null;
}

export interface TopicChatRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** What the window needs from its owner; the view implements it. */
export interface TopicChatHost {
  topicTitle(): string;
  /** How many map sources (saved and outside the vault) a request of this window reads besides the card's note. */
  mapSourceCount(): number;
  /** The topic card and the canvas area, both in the same (client) coordinates; null while the card is not drawn. */
  anchor(): {
    card: TopicChatRect;
    area: TopicChatRect;
    controls?: TopicChatRect | null;
    /** The open AI card editor, which this window keeps clear of. */
    avoid?: TopicChatRect | null;
  } | null;
  session(): TopicChatSession;
  /** Calls `changed` whenever the session changes; returns the unsubscribe function. */
  subscribe(changed: () => void): () => void;
  setMode(mode: TopicChatMode): void;
  /** Remembers the unsent button and text so a repaint keeps them. */
  setDraft(kind: TopicChatButtonKind | null, text: string): void;
  /** Resolves true when a run started (the input then clears), false when it was declined (the input stays). */
  submit(kind: TopicChatKind, text: string): Promise<boolean>;
  /** An addition typed while a task runs; true when it was taken (the input then clears), false when it was not (the input stays). */
  steer(text: string): boolean;
  /** True while the current run can be stopped (running, not yet aborted, not in the gap after the reply). */
  canStop(): boolean;
  /** Aborts the current run; the view's stop handling puts unsent additions back in the box. */
  stop(): void;
  close(): void;
  /** The depth card: picks an option. */
  chooseDepth(depth: IntegrationDepth): void;
  /** The depth card: starts with the picked option; resolves true when the run started. */
  confirmChoice(): Promise<boolean>;
  /** The depth card: drops it; nothing runs and nothing is written. */
  cancelChoice(): void;
  /** After a quick integration of a deeper branch: shows the depth card for the other ways. */
  showOtherWays(): void;
}

const KINDS: readonly TopicChatButtonKind[] = ["research", "expand", "synthesize"];
const WIDTH_FALLBACK = 340;
const NARROW_AREA = 360;
const GAP = 8;
/** The least height the bottom sheet keeps when the editor leaves little room under it. */
const MIN_BOTTOM_ROOM = 120;

function kindLabel(kind: TopicChatButtonKind): string {
  return t(`ui.topic_chat_${kind}`);
}

/**
 * The text a button puts in the input: one short instruction, nothing else. Where the card sits (root and path titles)
 * reaches the model through the request's context, not through this editable text.
 */
export function topicChatSuggestion(kind: TopicChatButtonKind): string {
  return t(`ui.topic_chat_suggest_${kind}`);
}

/** The ways of working that fit each task; the ＋ menu lists only the chosen task's. Each fills one editable instruction. */
export const TOPIC_CHAT_METHODS: Readonly<
  Record<TopicChatButtonKind, readonly { id: string; label: TranslationKey; text: TranslationKey }[]>
> = {
  research: [
    { id: "free", label: "ui.topic_chat_method_free", text: "ui.topic_chat_method_research_free" },
    { id: "cause", label: "ui.topic_chat_method_cause", text: "ui.topic_chat_method_research_cause" },
    { id: "compare", label: "ui.topic_chat_method_compare", text: "ui.topic_chat_method_research_compare" },
    { id: "future", label: "ui.topic_chat_method_future", text: "ui.topic_chat_method_research_future" }
  ],
  expand: [
    { id: "issue", label: "ui.topic_chat_method_issue", text: "ui.topic_chat_method_expand_issue" },
    { id: "mece", label: "ui.topic_chat_method_mece", text: "ui.topic_chat_method_expand_mece" },
    { id: "logic", label: "ui.topic_chat_method_logic", text: "ui.topic_chat_method_expand_logic" },
    { id: "5w1h", label: "ui.topic_chat_method_5w1h", text: "ui.topic_chat_method_expand_5w1h" },
    { id: "why", label: "ui.topic_chat_method_why", text: "ui.topic_chat_method_expand_why" }
  ],
  synthesize: [
    { id: "pyramid", label: "ui.topic_chat_method_pyramid", text: "ui.topic_chat_method_synthesize_pyramid" },
    { id: "compare", label: "ui.topic_chat_method_compare", text: "ui.topic_chat_method_synthesize_compare" }
  ]
};

let labelSeq = 0;

/** The small conversation window next to a topic card. Pure DOM; geometry comes from the host. */
export class TopicChatWindow {
  readonly el: HTMLElement;
  private readonly logEl: HTMLElement;
  private readonly inputEl: HTMLTextAreaElement;
  private readonly sendEl: HTMLButtonElement;
  private readonly modeHintEl: HTMLElement;
  private readonly topicEl: HTMLElement;
  private readonly chipsEl: HTMLElement;
  private readonly footEl: HTMLElement;
  private readonly plusEl: HTMLButtonElement;
  private readonly plusMenuEl: HTMLElement;
  private plusItems: HTMLElement[] = [];
  private plusOpen = false;
  private readonly settingsEl: HTMLButtonElement;
  private readonly settingsMenuEl: HTMLElement;
  private settingsOpen = false;
  private readonly webLabelEl: HTMLElement;
  private readonly sourcesEl: HTMLElement;
  private readonly webEl: HTMLInputElement;
  private stopEl: HTMLButtonElement | null = null;
  private progressOpen = false;
  private wasRunning = false;
  private readonly webNoteEl: HTMLElement;
  private stopOutside: (() => void) | null = null;
  private readonly cleanups: Array<() => void> = [];
  private parentEl: HTMLElement | null = null;
  private submitting = false;
  private destroyed = false;
  private choiceShown = false;
  private readonly doc: Document | null;

  constructor(
    private readonly host: TopicChatHost,
    private readonly opener: { focus(): void } | null,
    parent: HTMLElement
  ) {
    this.el = parent.createDiv({ cls: "vam-topic-chat" });
    this.el.setAttr("role", "dialog");
    // aria-labelledby, not aria-label: Obsidian shows an aria-label as a hover tooltip that covers the line under the input.
    const labelId = `vam-topic-chat-label-${++labelSeq}`;
    this.el.createSpan({
      cls: "vam-sr-only",
      text: t("ui.topic_chat_label_0", host.topicTitle()),
      attr: { id: labelId }
    });
    this.el.setAttr("aria-labelledby", labelId);
    const head = this.el.createDiv("vam-topic-chat-head");
    head.createSpan({ cls: "vam-topic-chat-title", text: t("ui.topic_chat_title") });
    this.topicEl = head.createSpan({ cls: "vam-topic-chat-topic", text: host.topicTitle() });
    const close = head.createEl("button", {
      cls: "vam-topic-chat-close clickable-icon",
      text: "×",
      attr: { type: "button", "aria-label": t("ui.topic_chat_close") }
    });
    this.on(close, "click", () => this.requestClose());

    this.logEl = this.el.createDiv("vam-topic-chat-log");

    const composer = this.el.createDiv("vam-topic-chat-composer");
    // The pinned topic (and the pressed task button) the next message is about; the window is never retargeted by the canvas selection.
    this.chipsEl = composer.createDiv("vam-topic-chat-chips");
    this.inputEl = composer.createEl("textarea", {
      cls: "vam-topic-chat-input",
      attr: { rows: "3", "aria-labelledby": labelId }
    });
    this.on(this.inputEl, "input", () => this.typed());
    this.on(this.inputEl, "keydown", event => this.keydown(event));
    this.doc = parent.ownerDocument ?? null;
    const foot = composer.createDiv("vam-topic-chat-foot");
    this.footEl = foot;
    const plusId = `vam-topic-chat-plus-menu-${labelSeq}`;
    this.plusEl = foot.createEl("button", {
      cls: "vam-topic-chat-plus",
      attr: {
        type: "button",
        "aria-label": t("ui.topic_chat_plus_label"),
        title: t("ui.topic_chat_plus_label"),
        "aria-haspopup": "menu",
        "aria-expanded": "false",
        "aria-controls": plusId
      }
    });
    setIcon(this.plusEl, "plus");
    const settingsId = `vam-topic-chat-settings-${labelSeq}`;
    this.settingsEl = foot.createEl("button", {
      cls: "vam-topic-chat-settings",
      attr: {
        type: "button",
        "aria-label": t("ui.map_chat_settings_label"),
        title: t("ui.map_chat_settings_label"),
        "aria-haspopup": "dialog",
        "aria-expanded": "false",
        "aria-controls": settingsId
      }
    });
    setIcon(this.settingsEl, "settings");
    // Compact sign of the web search setting (it lives in the ⚙ popover).
    this.webLabelEl = foot.createSpan({ cls: "vam-topic-chat-web-label" });
    foot.createSpan({ cls: "vam-topic-chat-spacer" });
    this.sendEl = foot.createEl("button", {
      cls: "vam-topic-chat-send",
      attr: { type: "button", "aria-label": t("ui.topic_chat_send") }
    });
    setIcon(this.sendEl, "arrow-up");
    this.on(this.sendEl, "click", () => void this.send());
    this.plusMenuEl = composer.createDiv({
      cls: "vam-topic-chat-plus-menu",
      attr: { id: plusId, role: "menu", "aria-label": t("ui.topic_chat_plus_label") }
    });
    this.plusMenuEl.hidden = true;
    this.on(this.plusEl, "click", () => (this.plusOpen ? this.closePlus(true) : this.openPlus()));
    this.on(this.plusEl, "keydown", event => {
      if (event.isComposing || this.plusOpen || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
      event.preventDefault();
      this.openPlus(event.key === "ArrowUp");
    });
    this.on(this.plusMenuEl, "keydown", event => this.onPlusKey(event));
    // ⚙: web search standard/quick is the one difference between the two AI modes (ticked is the standard mode, unticked the quick one).
    // The map remembers the mode once a research or expand is confirmed. Then the real writable scope, and what a request reads.
    this.settingsMenuEl = composer.createDiv({
      cls: "vam-topic-chat-settings-menu",
      attr: { id: settingsId, role: "dialog", "aria-label": t("ui.map_chat_settings_label"), tabindex: "-1" }
    });
    this.settingsMenuEl.hidden = true;
    const menu = this.settingsMenuEl;
    menu.createDiv({ cls: "vam-topic-chat-menu-label", text: t("ui.map_chat_settings_label") });
    const web = menu.createEl("label", { cls: "vam-topic-chat-web" });
    this.webEl = web.createEl("input", { type: "checkbox", cls: "vam-topic-chat-web-box" });
    this.on(this.webEl, "change", () => {
      if (this.host.session().running) return;
      this.host.setMode(this.webEl.checked ? "standard" : "quick");
    });
    web.createSpan({ text: t("ui.topic_chat_web_search") });
    this.webNoteEl = menu.createDiv({ cls: "vam-topic-chat-web-note", text: t("ui.topic_chat_web_locked") });
    this.webNoteEl.hidden = true;
    menu.createEl("hr", { attr: { role: "separator" } });
    menu.createDiv({ cls: "vam-topic-chat-menu-label", text: t("ui.map_chat_scope_label") });
    menu.createDiv({ cls: "vam-topic-chat-scope", text: t("ui.topic_chat_scope_text") });
    this.sourcesEl = menu.createDiv({ cls: "vam-topic-chat-sources" });
    this.on(this.settingsEl, "click", () => (this.settingsOpen ? this.closeSettings(true) : this.openSettings()));
    this.on(this.settingsMenuEl, "keydown", event => this.onSettingsKey(event));
    this.modeHintEl = composer.createDiv({
      cls: "vam-topic-chat-mode-hint",
      attr: { "aria-live": "polite" }
    });

    this.on(this.el, "keydown", event => {
      if (event.key !== "Escape") return;
      event.preventDefault?.();
      event.stopPropagation?.();
      // An open ＋ or ⚙ popover takes the first Escape, then an open depth card; only the next one closes the window.
      if (this.plusOpen) this.closePlus(true);
      else if (this.settingsOpen) this.closeSettings(true);
      else if (this.host.session().choice) this.cancelChoice();
      else this.requestClose();
    });
    this.cleanups.push(
      host.subscribe(() => this.refresh()),
      () => this.stopOutside?.()
    );
    const draft = host.session();
    this.inputEl.value = draft.draftText;
    this.refresh();
  }

  /** Puts `text` in the input (a draft handed back); a repaint alone never writes the input's value. */
  setInputText(text: string): void {
    if (this.destroyed) return;
    this.inputEl.value = text;
    this.refresh();
  }

  /** Puts the window in `parent` (again, after a repaint), places it and, unless `focus` is false, moves the focus to the input. */
  mount(parent: HTMLElement, focus = true): void {
    const attached = !parent.contains(this.el);
    if (attached) parent.appendChild(this.el);
    // JS-toggled (the map stylesheet allows no :has()): lifts this overlay above the controls overlay that follows it.
    parent.addClass("has-topic-chat");
    this.parentEl = parent;
    this.reposition();
    // Putting the element back resets its scroll to the top: bring the newest turn into view again (a mount that moved nothing keeps the reader's place).
    if (attached) this.logEl.scrollTop = this.logEl.scrollHeight;
    if (focus) this.inputEl.focus();
  }

  /**
   * Right of the card when it fits, else left; a narrow canvas puts the window at the bottom. The open AI card editor is never
   * covered: the other side of the card is tried, then the bottom, under the editor. Missing geometry leaves it as is.
   */
  reposition(): void {
    if (this.destroyed) return;
    const anchor = this.host.anchor();
    if (!anchor) return;
    const { card, area, controls } = anchor;
    const avoid =
      anchor.avoid && anchor.avoid.right > anchor.avoid.left && anchor.avoid.bottom > anchor.avoid.top
        ? anchor.avoid
        : null;
    const areaWidth = area.right - area.left;
    const areaHeight = area.bottom - area.top;
    if (!(areaWidth > 0)) return;
    const bottom = (): void => {
      this.el.addClass("is-bottom");
      // The bottom placement keeps its 8px margins; a taller window gives the room back from its log, and stays under the editor.
      let room = areaHeight - 16;
      if (avoid && avoid.bottom > area.top) room = Math.min(room, area.bottom - 8 - (avoid.bottom + GAP));
      this.el.setCssProps({
        left: "0px",
        top: "",
        "--vam-topic-chat-max": areaHeight > 16 ? `${Math.max(room, MIN_BOTTOM_ROOM)}px` : ""
      });
    };
    if (areaWidth < NARROW_AREA) {
      bottom();
      return;
    }
    const width = this.el.offsetWidth || WIDTH_FALLBACK;
    const place = (wanted: number): { left: number; top: number; floor: number; hit: boolean } => {
      const left = Math.max(0, Math.min(wanted, areaWidth - width));
      let top = card.top - area.top;
      let floor = areaHeight;
      // Keep the window off the zoom/layout controls in the bottom corner: its lower edge stops above them when they share columns.
      if (controls && controls.left < area.left + left + width && controls.right > area.left + left) {
        floor = Math.min(floor, controls.top - area.top - GAP);
      }
      // The window never grows past the space it has: only its log gives way (it scrolls), so the input and buttons stay reachable.
      const height = floor > 0 ? Math.min(this.el.offsetHeight || 0, floor) : this.el.offsetHeight || 0;
      if (floor > 0) top = Math.max(0, Math.min(top, floor - height));
      const hit =
        !!avoid &&
        area.left + left < avoid.right &&
        area.left + left + width > avoid.left &&
        area.top + top < avoid.bottom &&
        area.top + top + height > avoid.top;
      return { left, top, floor, hit };
    };
    const right = card.right - area.left + GAP;
    const leftSide = card.left - area.left - width - GAP;
    const sides = right + width > areaWidth ? [leftSide, right] : [right, leftSide];
    let chosen = place(sides[0]);
    if (chosen.hit) {
      const other = place(sides[1]);
      if (!other.hit) chosen = other;
    }
    if (chosen.hit) {
      bottom();
      return;
    }
    this.el.removeClass("is-bottom");
    this.el.setCssProps({
      left: `${chosen.left}px`,
      top: `${chosen.top}px`,
      "--vam-topic-chat-max": chosen.floor > 0 ? `${chosen.floor}px` : ""
    });
  }

  /** Releases every listener and removes the window. Does not tell the host. */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const cleanup of this.cleanups.splice(0)) cleanup();
    this.parentEl?.removeClass("has-topic-chat");
    this.el.remove();
  }

  private on<K extends keyof HTMLElementEventMap>(
    target: HTMLElement,
    name: K,
    handler: (event: HTMLElementEventMap[K]) => void
  ): void {
    target.addEventListener(name, handler);
    this.cleanups.push(() => target.removeEventListener(name, handler));
  }

  private requestClose(): void {
    this.host.close();
    this.opener?.focus();
  }

  private cancelChoice(): void {
    this.host.cancelChoice();
    if (!this.destroyed) this.inputEl.focus();
  }

  private async confirmChoice(): Promise<void> {
    const started = await this.host.confirmChoice();
    if (started && !this.destroyed) this.inputEl.focus();
  }

  private pickKind(kind: TopicChatButtonKind): void {
    if (this.host.session().running) return;
    // Step one of two: the task's suggestion goes into the input and the open menu turns to that task's ways of working.
    this.inputEl.value = topicChatSuggestion(kind);
    this.host.setDraft(kind, this.inputEl.value);
    this.refresh();
    // The box has the focus, all selected (type over it or send it); the open menu stays beside it with the ways.
    this.inputEl.focus();
    this.inputEl.select();
  }

  /**
   * Step two: a way of working. Its instruction replaces text this window filled in (or an empty box), all selected; words
   * the user typed stay, and the instruction goes after them. The task stays the same, so it runs as that task.
   */
  private pickMethod(kind: TopicChatButtonKind, text: string): void {
    if (this.host.session().running) return;
    const now = this.inputEl.value.trim();
    const filled = !now || now === topicChatSuggestion(kind) || TOPIC_CHAT_METHODS[kind].some(m => now === t(m.text));
    if (!filled) return this.appendExploration(text);
    this.closePlus(false);
    this.inputEl.value = text;
    this.host.setDraft(kind, text);
    this.refresh();
    this.inputEl.focus();
    this.inputEl.select();
  }

  /** An exploration prompt goes after what is typed, a blank line apart; the kind of the draft stays. Nothing is sent. */
  private appendExploration(text: string): void {
    this.closePlus(false);
    const before = this.inputEl.value.replace(/\s+$/, "");
    this.inputEl.value = before ? `${before}\n\n${text}` : text;
    this.host.setDraft(this.host.session().draftKind, this.inputEl.value);
    this.refresh();
    this.inputEl.focus();
    this.inputEl.setSelectionRange?.(this.inputEl.value.length, this.inputEl.value.length);
    this.inputEl.scrollTop = this.inputEl.scrollHeight;
  }

  // ---- ＋ menu: the three task buttons and the exploration prompts ---------------------------------------------------

  private renderPlusMenu(): void {
    const menu = this.plusMenuEl;
    menu.empty();
    this.plusItems = [];
    const session = this.host.session();
    const label = (text: string): void => {
      menu.createDiv({ cls: "vam-topic-chat-menu-label", text, attr: { role: "presentation" } });
    };
    const item = (text: string, enabled: boolean, checked: boolean | null, run: () => void): void => {
      const button = menu.createEl("button", {
        cls: "vam-topic-chat-plus-item",
        text,
        attr: {
          type: "button",
          role: checked === null ? "menuitem" : "menuitemradio",
          tabindex: "-1",
          ...(checked === null ? {} : { "aria-checked": String(checked) })
        }
      });
      this.plusItems.push(button);
      if (!enabled) {
        button.setAttr("aria-disabled", "true");
        button.addClass("is-disabled");
      }
      button.addEventListener("click", () => {
        if (enabled) run();
      });
    };
    label(t("ui.topic_chat_plus_actions"));
    for (const kind of KINDS)
      item(kindLabel(kind), !session.running && !this.submitting, session.draftKind === kind, () =>
        this.pickKind(kind)
      );
    menu.createEl("hr", { attr: { role: "separator" } });
    const kind = session.draftKind;
    if (!kind) return label(t("ui.topic_chat_methods_pick"));
    label(t(`ui.topic_chat_methods_${kind}`));
    for (const method of TOPIC_CHAT_METHODS[kind])
      item(t(method.label), !session.running && !this.submitting, null, () => this.pickMethod(kind, t(method.text)));
  }

  /** The open menu follows every state change; the focus stays on the same item (by position) when it was inside. */
  private repaintPlusMenu(): void {
    const at = this.plusItems.indexOf(this.doc?.activeElement as HTMLElement);
    this.renderPlusMenu();
    if (at >= 0) this.plusItems[at]?.focus();
  }

  private watchOutside(inside: HTMLElement[], close: () => void): void {
    const doc = this.doc;
    if (!doc) return;
    const outside = (event: Event): void => {
      const target = event.target as Node | null;
      if (target && inside.some(el => el.contains(target))) return;
      close();
    };
    doc.addEventListener("pointerdown", outside, true);
    this.stopOutside = () => doc.removeEventListener("pointerdown", outside, true);
  }

  private openPlus(last = false): void {
    if (this.plusOpen || this.destroyed) return;
    this.closeSettings(false);
    this.renderPlusMenu();
    this.plusOpen = true;
    this.plusMenuEl.hidden = false;
    this.plusEl.setAttr("aria-expanded", "true");
    this.watchOutside([this.plusMenuEl, this.plusEl], () => this.closePlus(false));
    this.plusItems[last ? this.plusItems.length - 1 : 0]?.focus();
  }

  /** `refocus`: the focus goes back to the ＋ key. */
  private closePlus(refocus: boolean): void {
    if (!this.plusOpen) return;
    this.plusOpen = false;
    this.stopOutside?.();
    this.stopOutside = null;
    this.plusMenuEl.hidden = true;
    this.plusEl.setAttr("aria-expanded", "false");
    if (refocus) this.plusEl.focus();
  }

  private onPlusKey(event: KeyboardEvent): void {
    if (event.isComposing) return;
    const items = this.plusItems;
    const at = items.indexOf(this.doc?.activeElement as HTMLElement);
    const move = (to: number): void => {
      event.preventDefault();
      items[(to + items.length) % items.length]?.focus();
    };
    if (event.key === "ArrowDown") move(at + 1);
    else if (event.key === "ArrowUp") move(at < 0 ? items.length - 1 : at - 1);
    else if (event.key === "Home") move(0);
    else if (event.key === "End") move(items.length - 1);
    else if (event.key === "Escape") {
      // Closes the menu only; the window keeps its place.
      event.preventDefault();
      event.stopPropagation();
      this.closePlus(true);
    } else if (event.key === "Tab") this.closePlus(false);
  }

  // ---- ⚙ settings: web search and the real writable scope ------------------------------------------------------------

  private settingsKeys(): HTMLElement[] {
    return this.webEl.disabled ? [] : [this.webEl];
  }

  private openSettings(): void {
    if (this.settingsOpen || this.destroyed) return;
    this.closePlus(false);
    this.settingsOpen = true;
    this.settingsMenuEl.hidden = false;
    this.settingsEl.setAttr("aria-expanded", "true");
    this.watchOutside([this.settingsMenuEl, this.settingsEl], () => this.closeSettings(false));
    (this.settingsKeys()[0] ?? this.settingsMenuEl).focus();
  }

  /** `refocus`: the focus goes back to the ⚙ key. */
  private closeSettings(refocus: boolean): void {
    if (!this.settingsOpen) return;
    this.settingsOpen = false;
    this.stopOutside?.();
    this.stopOutside = null;
    this.settingsMenuEl.hidden = true;
    this.settingsEl.setAttr("aria-expanded", "false");
    if (refocus) this.settingsEl.focus();
  }

  private onSettingsKey(event: KeyboardEvent): void {
    if (event.isComposing) return;
    if (event.key === "Escape") {
      // Closes the popover only; the window keeps its place.
      event.preventDefault();
      event.stopPropagation();
      this.closeSettings(true);
    } else if (event.key === "Tab") this.closeSettings(false);
  }

  private typed(): void {
    this.closePlus(false);
    const { draftKind } = this.host.session();
    this.host.setDraft(draftKind, this.inputEl.value);
    this.refresh();
  }

  private keydown(event: KeyboardEvent): void {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      void this.send();
    }
  }

  private canSend(): boolean {
    // An empty field has nothing to send, even with a button pressed. Typing alone is a question.
    return !this.submitting && this.inputEl.value.trim() !== "";
  }

  private async send(): Promise<void> {
    if (!this.canSend()) return;
    this.closePlus(false);
    const session = this.host.session();
    const text = this.inputEl.value.trim();
    if (session.running) {
      // A task is running: the text is an addition to it (the buttons and mode stay as they are).
      if (!this.host.steer(text)) return;
      this.host.setDraft(session.draftKind, "");
      if (this.destroyed) return;
      this.inputEl.value = "";
      this.refresh();
      return;
    }
    const kind: TopicChatKind = session.draftKind ?? "ask";
    this.submitting = true;
    this.refresh();
    let started = false;
    try {
      started = await this.host.submit(kind, text);
    } finally {
      this.submitting = false;
    }
    // A sent text is never a draft, even when the window was closed or replaced while the send was under way.
    if (started) this.host.setDraft(null, "");
    if (this.destroyed) return;
    if (started) this.inputEl.value = "";
    this.refresh();
  }

  /** Repaints everything from the session; cheap enough to run on every change. */
  private refresh(): void {
    if (this.destroyed) return;
    const session = this.host.session();
    const empty = this.inputEl.value === "";
    this.topicEl.setText(this.host.topicTitle());
    this.paintChips(session);
    // A new run starts with its progress line collapsed, whatever the last run left open.
    if (session.running && !this.wasRunning) this.progressOpen = false;
    this.wasRunning = session.running;
    if (this.plusOpen) this.repaintPlusMenu();
    this.webEl.checked = session.mode === "standard";
    this.webEl.disabled = session.running;
    this.webNoteEl.hidden = !session.running;
    this.webLabelEl.setText(t(session.mode === "standard" ? "ui.topic_chat_web_short" : "ui.topic_chat_quick_short"));
    this.sourcesEl.setText(this.sourcesText());
    this.modeHintEl.setText(session.running && !empty ? t("ui.map_chat_steer_hint") : "");
    this.inputEl.setAttr(
      "placeholder",
      session.running ? t("ui.map_chat_steer_placeholder") : t("ui.topic_chat_placeholder")
    );
    this.sendEl.disabled = !this.canSend();
    this.paintStop(session);
    this.paintLog(session);
    // The log changed height, so the window may no longer fit where it was put; then the newest turn is brought into view again.
    this.reposition();
    this.logEl.scrollTop = this.logEl.scrollHeight;
  }

  /** What a request reads besides what the user typed: this card's note and the map's data sources. */
  private sourcesText(): string {
    const sources = this.host.mapSourceCount();
    return sources === 0
      ? t("ui.topic_chat_sources_note")
      : t(sources === 1 ? "ui.topic_chat_sources_note_map_one" : "ui.topic_chat_sources_note_map_0", sources);
  }

  /** The chips of the composer: the pinned topic, and the task button pressed but not yet sent (it widens an integration to the branch). */
  private paintChips(session: TopicChatSession): void {
    this.chipsEl.empty();
    const topic = this.chipsEl.createSpan({ cls: "vam-topic-chat-chip is-topic" });
    topic.createSpan({ cls: "vam-topic-chat-chip-label", text: this.host.topicTitle() });
    if (session.draftKind)
      this.chipsEl.createSpan({
        cls: "vam-topic-chat-chip is-kind",
        text: kindLabel(session.draftKind),
        attr: { "data-kind": session.draftKind }
      });
  }

  /** Stop (■) takes the Send slot only while the run can be stopped (Send is hidden then, like Map Chat); a typed addition still goes by Enter. */
  private paintStop(session: TopicChatSession): void {
    const stoppable = session.running && this.host.canStop();
    this.sendEl.hidden = stoppable;
    if (!stoppable) {
      // Removing the focused Stop drops the keyboard to the page; the message field takes it (like Map Chat).
      const stopHadFocus = !!this.stopEl && this.doc?.activeElement === this.stopEl;
      this.stopEl?.remove();
      if (stopHadFocus) this.inputEl.focus();
      this.stopEl = null;
      return;
    }
    if (this.stopEl) return;
    const stop = this.footEl.createEl("button", {
      cls: "vam-topic-chat-stop",
      attr: { type: "button", "aria-label": t("ui.topic_chat_stop"), title: t("ui.topic_chat_stop") }
    });
    setIcon(stop, "square");
    stop.addEventListener("click", () => this.host.stop());
    this.footEl.insertBefore(stop, this.sendEl);
    this.stopEl = stop;
  }

  private paintLog(session: TopicChatSession): void {
    // The log is emptied and drawn again on every change: remember which part of the card held the focus and give it back.
    const active = this.doc?.activeElement as HTMLElement | null | undefined;
    const heldPart = active && this.logEl.contains(active) ? (active.getAttr("data-part") ?? null) : null;
    this.logEl.empty();
    for (const turn of session.turns) {
      const row = this.logEl.createDiv({
        cls: `vam-topic-chat-msg${turn.role === "user" ? " is-me" : ""}${turn.failed ? " is-failed" : ""}`
      });
      const who =
        turn.role === "user"
          ? turn.kind && turn.kind !== "ask"
            ? t("ui.topic_chat_you_0", kindLabel(turn.kind))
            : t("ui.map_chat_role_you")
          : t("ui.map_chat_role_ai");
      row.createSpan({ cls: "vam-topic-chat-who", text: who });
      const body = row.createSpan({ cls: `vam-topic-chat-text${turn.markdown ? " is-markdown" : ""}` });
      if (turn.markdown) renderChatMarkdown(body, turn.text, t("ui.map_chat_overflow_note"));
      else body.setText(turn.text);
      for (const steer of turn.steers ?? []) {
        const bubble = this.logEl.createDiv({
          cls: steer.state === "queued" ? "vam-topic-chat-steer is-queued" : "vam-topic-chat-steer"
        });
        bubble.createSpan({
          cls: "vam-topic-chat-steer-tag",
          text: t(steer.state === "queued" ? "ui.map_chat_steer_tag_queued" : "ui.map_chat_steer_tag_live")
        });
        bubble.createSpan({ cls: "vam-topic-chat-steer-text", text: steer.text });
      }
    }
    // Nothing said yet: one centered heading (the field below is the invitation).
    if (!session.turns.length && !session.choice && !session.running)
      this.logEl.createDiv({
        cls: "vam-topic-chat-empty",
        text: t("ui.map_chat_empty_heading"),
        attr: { "aria-hidden": "true" }
      });
    if (session.choice) this.paintChoice(session.choice, heldPart, !this.choiceShown);
    this.choiceShown = !!session.choice;
    if (session.otherWays && !session.choice && !session.running) {
      const other = this.logEl.createEl("button", {
        cls: "vam-topic-chat-other-ways",
        text: t("ui.topic_chat_other_ways"),
        attr: { type: "button" }
      });
      other.addEventListener("click", () => this.host.showOtherWays());
    }
    if (session.running) this.paintProgress(session, heldPart);
    this.logEl.scrollTop = this.logEl.scrollHeight;
  }

  /**
   * The one progress line of the running task: the real phase (the runner's own "step x of y" text, else "Running…"), collapsed.
   * Open, it lists only what exists: what the request reads (the request itself is already the bubble above).
   */
  private paintProgress(session: TopicChatSession, heldPart: string | null): void {
    const line = createProgressDisclosure(this.logEl, {
      id: `vam-topic-chat-progress-${++labelSeq}`,
      open: this.progressOpen,
      state: "running",
      boxCls: "vam-topic-chat-progress",
      buttonCls: "vam-topic-chat-progress-button",
      onToggle: open => {
        this.progressOpen = open;
        this.refresh();
      }
    });
    line.button.setAttr("data-part", "progress");
    line.label.setText(session.progress || t("ui.topic_chat_running"));
    if (heldPart === "progress") line.button.focus();
    const detail = line.detail;
    if (!detail) return;
    detail.createDiv({ cls: "vam-topic-chat-progress-row", text: this.sourcesText() });
  }

  /** The depth card: an AI message with three radio options and Start / Cancel. Arrows switch, Enter starts, Escape cancels. */
  private paintChoice(choice: TopicChatChoice, heldPart: string | null, focusNow: boolean): void {
    const row = this.logEl.createDiv({ cls: "vam-topic-chat-msg is-choice" });
    row.createSpan({ cls: "vam-topic-chat-who", text: t("ui.map_chat_role_ai") });
    const messageId = `vam-topic-chat-choice-${++labelSeq}`;
    row.createSpan({
      cls: "vam-topic-chat-text",
      text: t("ui.topic_chat_choice_message_0_1_2", choice.levels, choice.topics, choice.researched),
      attr: { id: messageId }
    });
    const group = row.createDiv({
      cls: "vam-topic-chat-choice",
      attr: { role: "radiogroup", "aria-labelledby": messageId }
    });
    let selectedEl: HTMLElement | null = null;
    for (const depth of DEPTHS) {
      const selected = choice.selected === depth;
      const optionId = `${messageId}-${depth}`;
      const option = group.createDiv({
        cls: selected ? "vam-topic-chat-choice-opt is-selected" : "vam-topic-chat-choice-opt",
        attr: {
          role: "radio",
          tabindex: selected ? "0" : "-1",
          "aria-checked": String(selected),
          "aria-labelledby": `${optionId}-label`,
          "aria-describedby": `${optionId}-hint`,
          "data-part": "radio"
        }
      });
      option.createSpan({ cls: "vam-topic-chat-choice-dot", attr: { "aria-hidden": "true" } });
      const body = option.createSpan({ cls: "vam-topic-chat-choice-body" });
      body.createSpan({
        cls: "vam-topic-chat-choice-label",
        text: depthLabel(depth),
        attr: { id: `${optionId}-label` }
      });
      body.createSpan({
        cls: "vam-topic-chat-choice-hint",
        text: depthHint(depth, choice),
        attr: { id: `${optionId}-hint` }
      });
      if (selected) selectedEl = option;
      option.addEventListener("click", () => this.host.chooseDepth(depth));
      option.addEventListener("keydown", event => {
        const step =
          event.key === "ArrowDown" || event.key === "ArrowRight"
            ? 1
            : event.key === "ArrowUp" || event.key === "ArrowLeft"
              ? -1
              : 0;
        if (step) {
          event.preventDefault();
          event.stopPropagation?.();
          this.host.chooseDepth(DEPTHS[(DEPTHS.indexOf(choice.selected) + step + DEPTHS.length) % DEPTHS.length]);
        } else if (event.key === "Enter" && !event.isComposing) {
          event.preventDefault();
          event.stopPropagation?.();
          void this.confirmChoice();
        } else if (event.key === " ") {
          event.preventDefault();
          this.host.chooseDepth(depth);
        }
      });
    }
    const actions = row.createDiv("vam-topic-chat-choice-actions");
    const start = actions.createEl("button", {
      cls: "vam-topic-chat-choice-start mod-cta",
      text: t("ui.topic_chat_choice_start"),
      attr: { type: "button", "data-part": "start" }
    });
    start.addEventListener("click", () => void this.confirmChoice());
    const cancel = actions.createEl("button", {
      cls: "vam-topic-chat-choice-cancel",
      text: t("ui.topic_chat_choice_cancel"),
      attr: { type: "button", "data-part": "cancel" }
    });
    cancel.addEventListener("click", () => this.cancelChoice());
    const focusPart = focusNow ? "radio" : heldPart;
    if (focusPart === "radio") selectedEl?.focus();
    else if (focusPart === "start") start.focus();
    else if (focusPart === "cancel") cancel.focus();
  }
}

function depthLabel(depth: IntegrationDepth): string {
  return t(
    depth === "quick"
      ? "ui.topic_chat_choice_quick"
      : depth === "bottom-up"
        ? "ui.topic_chat_choice_bottom_up"
        : "ui.topic_chat_choice_research_first"
  );
}

function depthHint(depth: IntegrationDepth, choice: TopicChatChoice): string {
  const calls = choice.calls[depth];
  if (depth === "quick") return t("ui.topic_chat_choice_quick_hint_0_1", choice.children, calls);
  if (depth === "bottom-up") return t("ui.topic_chat_choice_bottom_up_hint_0", calls);
  return t("ui.topic_chat_choice_research_first_hint_0_1", choice.leaves, calls);
}

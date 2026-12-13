import { setIcon } from "obsidian";
import { t } from "../../i18n";
import { type MapChatChip, clip, baseName } from "./map-chat-types";

/** What the ＋ menu needs from the panel. */
export interface ChatPlusMenuHost {
  id(): string;
  built(): boolean;
  ownerDocument(): Document;
  activeElement(): Element | null;
  closeSettings(refocus: boolean): void;
  closeHeadMenu(refocus: boolean): void;
  inputEl(): HTMLTextAreaElement;
  chips(): readonly MapChatChip[];
  selectedIds(): readonly string[];
  topicTitle(id: string): string | null;
  visibleNotePath(): string | null;
  hasNoteChip(): boolean;
  clearDismissedNote(): void;
  refreshNote(): void;
  renderSteerHint(): void;
}

/** The ＋ menu of the message box: references, then ways to explore. */
export class ChatPlusMenu {
  constructor(private readonly host: ChatPlusMenuHost) {}

  // ---- ＋ menu -----------------------------------------------------------------------------------------------------

  buildPlusMenu(box: HTMLElement): void {
    const id = `${this.host.id()}-plus-menu`;
    this.plusEl = box.createEl("button", {
      cls: "vam-map-chat-plus",
      attr: {
        type: "button",
        "aria-label": t("ui.map_chat_plus_label"),
        title: t("ui.map_chat_plus_label"),
        "aria-haspopup": "menu",
        "aria-expanded": "false",
        "aria-controls": id
      }
    });
    setIcon(this.plusEl, "plus");
    this.plusMenuEl = box.createDiv({
      cls: "vam-map-chat-plus-menu",
      attr: { id, role: "menu", "aria-label": t("ui.map_chat_plus_label") }
    });
    this.plusMenuEl.hidden = true;
    this.plusEl.addEventListener("click", () => (this.plusOpen ? this.closePlus(true) : this.openPlus()));
    this.plusEl.addEventListener("keydown", event => {
      if (event.isComposing || this.plusOpen || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
      event.preventDefault();
      this.openPlus(event.key === "ArrowUp");
    });
    this.plusMenuEl.addEventListener("keydown", event => this.onPlusKey(event));
  }

  private plusItems(): HTMLElement[] {
    return this.plusButtons;
  }

  private renderPlusMenu(): void {
    const menu = this.plusMenuEl;
    menu.empty();
    this.plusButtons = [];
    const label = (text: string): void => {
      menu.createDiv({ cls: "vam-map-chat-plus-label", text, attr: { role: "presentation" } });
    };
    const item = (text: string, note: string | null, enabled: boolean, run: () => void): void => {
      const button = menu.createEl("button", {
        cls: "vam-map-chat-plus-item",
        attr: { type: "button", role: "menuitem", tabindex: "-1" }
      });
      this.plusButtons.push(button);
      button.createSpan({ cls: "vam-map-chat-plus-item-text", text });
      if (note) button.createSpan({ cls: "vam-map-chat-plus-item-note", text: note });
      if (!enabled) {
        button.setAttr("aria-disabled", "true");
        button.addClass("is-disabled");
      }
      button.addEventListener("click", () => {
        if (!enabled) return;
        run();
      });
    };
    label(t("ui.map_chat_plus_refs"));
    this.host.refreshNote();
    const visible = this.host.visibleNotePath();
    if (!visible) item(t("ui.map_chat_plus_note"), t("ui.map_chat_plus_note_none"), false, () => {});
    else if (this.host.hasNoteChip())
      item(t("ui.map_chat_plus_note"), t("ui.map_chat_plus_note_added_0", clip(baseName(visible))), false, () => {});
    else
      item(t("ui.map_chat_plus_note"), clip(baseName(visible)), true, () => {
        this.host.clearDismissedNote();
        this.host.refreshNote();
        this.closePlus(true);
      });
    // The whole map goes with every message already (its outline is part of the context), so there is nothing to add.
    item(t("ui.map_chat_plus_map"), t("ui.map_chat_plus_map_read"), false, () => {});
    menu.createEl("hr", { attr: { role: "separator" } });
    label(t("ui.map_chat_plus_explore"));
    const kinds = [
      ["free", "ui.map_chat_plus_free", "ui.map_chat_plus_free_0"],
      ["issue", "ui.map_chat_plus_issue", "ui.map_chat_plus_issue_0"],
      ["cause", "ui.map_chat_plus_cause", "ui.map_chat_plus_cause_0"],
      ["compare", "ui.map_chat_plus_compare", "ui.map_chat_plus_compare_0"],
      ["future", "ui.map_chat_plus_future", "ui.map_chat_plus_future_0"]
    ] as const;
    for (const [, name, template] of kinds)
      item(t(name), null, true, () => {
        const text = t(template, this.explorationSubject());
        this.closePlus(false);
        this.appendToDraft(text);
      });
  }

  private openPlus(last = false): void {
    if (!this.host.built() || this.plusOpen) return;
    this.host.closeSettings(false);
    this.host.closeHeadMenu(false);
    this.renderPlusMenu();
    this.plusOpen = true;
    this.plusMenuEl.hidden = false;
    this.plusEl.setAttr("aria-expanded", "true");
    const doc = this.host.ownerDocument();
    const outside = (event: Event): void => {
      const target = event.target as Node | null;
      if (target && (this.plusMenuEl.contains(target) || this.plusEl.contains(target))) return;
      this.closePlus(false);
    };
    doc.addEventListener("pointerdown", outside, true);
    this.stopPlusOutside = () => doc.removeEventListener("pointerdown", outside, true);
    const items = this.plusItems();
    items[last ? items.length - 1 : 0]?.focus();
  }

  /** `refocus`: the focus goes back to the ＋ key (a close by Escape or by a reference item). */
  closePlus(refocus: boolean): void {
    if (!this.plusOpen) return;
    this.plusOpen = false;
    this.stopPlusOutside?.();
    this.stopPlusOutside = null;
    this.plusMenuEl.hidden = true;
    this.plusEl.setAttr("aria-expanded", "false");
    if (refocus) this.plusEl.focus();
  }

  private onPlusKey(event: KeyboardEvent): void {
    if (event.isComposing) return;
    const items = this.plusItems();
    const at = items.indexOf(this.host.activeElement() as HTMLElement);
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
  /** The ＋ key at the bottom left of the box and the one menu above it (references, then ways to explore). */
  plusEl!: HTMLButtonElement;
  stopPlusOutside: (() => void) | null = null;

  /** The ways to explore are about the selected cards (and the ones added as references), else about this map. */
  private explorationSubject(): string {
    const titles: string[] = [];
    const ids = [
      ...this.host.selectedIds(),
      ...this.host.chips().flatMap(chip => (chip.kind === "topic" ? [chip.id] : []))
    ];
    for (const id of new Set(ids)) {
      const title = this.host.topicTitle(id);
      if (title) titles.push(title);
    }
    return titles.length ? titles.join(t("ui.map_chat_plus_sep")) : t("ui.map_chat_plus_this_map");
  }

  /** The text goes after what is already typed, a blank line apart; the field gets the focus and the caret at the end. Nothing is sent. */
  private appendToDraft(text: string): void {
    const before = this.host.inputEl().value.replace(/\s+$/, "");
    this.host.inputEl().value = before ? `${before}\n\n${text}` : text;
    this.host.inputEl().focus();
    this.host.inputEl().setSelectionRange?.(this.host.inputEl().value.length, this.host.inputEl().value.length);
    this.host.inputEl().scrollTop = this.host.inputEl().scrollHeight;
    this.host.renderSteerHint();
  }
  private plusMenuEl!: HTMLElement;
  private plusOpen = false;
  private plusButtons: HTMLElement[] = [];
}

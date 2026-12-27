import { setIcon } from "obsidian";
import { t } from "../../i18n";
import { clip, baseName, type OwnNotesPort } from "./map-chat-types";
import { menuKey } from "./chat-head-menu";
import { fitPopover } from "./popover-fit";

/** What the ＋ menu needs from the panel. */
export interface ChatPlusMenuHost {
  id(): string;
  built(): boolean;
  ownerDocument(): Document;
  activeElement(): Element | null;
  closeSettings(refocus: boolean): void;
  closeHeadMenu(refocus: boolean): void;
  visibleNotePath(): string | null;
  hasNoteChip(): boolean;
  clearDismissedNote(): void;
  refreshNote(): void;
  ownNotes(): OwnNotesPort | undefined;
}

/** The ＋ menu of the message box: references. */
export class ChatPlusMenu {
  constructor(private readonly host: ChatPlusMenuHost) {}

  // ---- ＋ menu -----------------------------------------------------------------------------------------------------

  buildPlusMenu(box: HTMLElement): void {
    const id = `${this.host.id()}-plus-menu`;
    this.plusEl = box.createEl("button", {
      cls: "vam-map-chat-plus",
      attr: {
        type: "button",
        "aria-label": t("ui.map_chat_plus_refs"),
        title: t("ui.map_chat_plus_refs"),
        "aria-haspopup": "menu",
        "aria-expanded": "false",
        "aria-controls": id
      }
    });
    setIcon(this.plusEl, "plus");
    this.plusMenuEl = box.createDiv({
      cls: "vam-map-chat-plus-menu",
      attr: { id, role: "menu", "aria-label": t("ui.map_chat_plus_refs") }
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
    this.renderSources(item);
    // Not a row to press: the outline of the whole map (titles and summaries) goes with every message already.
    menu.createDiv({
      cls: "vam-map-chat-plus-label vam-map-chat-plus-fact",
      text: t("ui.map_chat_plus_whole_map"),
      attr: { id: `${menu.id}-whole-map`, role: "presentation" }
    });
    menu.setAttr("aria-describedby", `${menu.id}-whole-map`);
  }

  /** This vault's notes as a source of the map with one press, and the way to a folder or another vault. */
  private renderSources(item: (text: string, note: string | null, enabled: boolean, run: () => void) => void): void {
    const port = this.host.ownNotes();
    const own = port?.state();
    if (!port || !own) return;
    if (own.count)
      item(
        t("ui.map_chat_plus_vault"),
        own.added
          ? t("ui.map_chat_plus_vault_added")
          : t("ui.map_chat_plus_vault_hint_0", own.count.toLocaleString("en-US")),
        !own.added,
        // The row then says that they are in; the menu stays open to show it.
        () =>
          void port.add().then(() => {
            if (!this.plusOpen) return;
            this.renderPlusMenu();
            this.plusItems()[1]?.focus();
          })
      );
    item(t("ui.map_chat_plus_sources"), null, true, () => {
      this.closePlus(false);
      port.openSources();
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
    fitPopover(this.plusMenuEl);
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
    menuKey(event, this.plusItems(), this.host.activeElement(), refocus => this.closePlus(refocus));
  }
  /** The ＋ key at the bottom left of the box and the one menu above it (references). */
  plusEl!: HTMLButtonElement;
  stopPlusOutside: (() => void) | null = null;

  private plusMenuEl!: HTMLElement;
  private plusOpen = false;
  private plusButtons: HTMLElement[] = [];
  /** The view is closing: the page is not listened to any more. */
  dispose(): void {
    this.stopPlusOutside?.();
    this.stopPlusOutside = null;
  }
}

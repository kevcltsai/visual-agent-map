import { setIcon } from "obsidian";
import { t } from "../../i18n";
import { MapChatRunSettings } from "./map-chat-run-settings";
import { fitPopover } from "./popover-fit";

/** What the execution settings popover needs from the panel. */
export interface ChatSettingsMenuHost {
  id(): string;
  built(): boolean;
  ownerDocument(): Document;
  activeElement(): Element | null;
  closePlus(refocus: boolean): void;
  closeHeadMenu(refocus: boolean): void;
  runSettings: Pick<MapChatRunSettings, "build" | "keys" | "renderSwitches">;
}

/** The ⚙ execution settings popover. */
export class ChatSettingsMenu {
  constructor(private readonly host: ChatSettingsMenuHost) {}
  private settingsMenuEl!: HTMLElement;

  // ---- ⚙ execution settings ------------------------------------------------------------------------------------------

  buildSettings(box: HTMLElement, foot: HTMLElement): void {
    const id = `${this.host.id()}-settings`;
    this.settingsEl = foot.createEl("button", {
      cls: "vam-map-chat-settings",
      attr: {
        type: "button",
        "aria-label": t("ui.map_chat_settings_label"),
        title: t("ui.map_chat_settings_label"),
        "aria-haspopup": "dialog",
        "aria-expanded": "false",
        "aria-controls": id
      }
    });
    setIcon(this.settingsEl, "settings");
    this.autoLabelEl = foot.createSpan({ cls: "vam-map-chat-auto-label", text: t("ui.map_chat_auto_short") });
    this.autoLabelEl.hidden = true;
    this.settingsMenuEl = box.createDiv({
      cls: "vam-map-chat-settings-menu",
      attr: { id, role: "dialog", "aria-label": t("ui.map_chat_settings_label"), tabindex: "-1" }
    });
    this.settingsMenuEl.hidden = true;
    const menu = this.settingsMenuEl;
    this.settingsHeadEl = menu.createDiv({ cls: "vam-map-chat-plus-label", text: t("ui.map_chat_settings_label") });
    this.host.runSettings.build(menu, this.autoLabelEl);
    this.settingsEl.addEventListener("click", () =>
      this.settingsOpen ? this.closeSettings(true) : this.openSettings()
    );
    this.settingsEl.addEventListener("keydown", event => {
      if (event.isComposing || !this.settingsOpen || event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      this.closeSettings(true);
    });
    menu.addEventListener("keydown", event => this.onSettingsKey(event));
  }

  relabelSettings(): void {
    this.settingsEl.setAttr("aria-label", t("ui.map_chat_settings_label"));
    this.settingsEl.setAttr("title", t("ui.map_chat_settings_label"));
    this.settingsMenuEl.setAttr("aria-label", t("ui.map_chat_settings_label"));
    this.autoLabelEl.setText(t("ui.map_chat_auto_short"));
    this.settingsHeadEl.setText(t("ui.map_chat_settings_label"));
  }

  /** The keys of the popover that can be reached now, in reading order. */
  private settingsKeys(): HTMLElement[] {
    return this.host.runSettings.keys();
  }

  private openSettings(): void {
    if (!this.host.built() || this.settingsOpen) return;
    this.host.closePlus(false);
    this.host.closeHeadMenu(false);
    this.settingsOpen = true;
    this.settingsMenuEl.hidden = false;
    this.settingsEl.setAttr("aria-expanded", "true");
    this.host.runSettings.renderSwitches(); // the setting can change in the settings tab while the panel stays open
    fitPopover(this.settingsMenuEl);
    const doc = this.host.ownerDocument();
    const outside = (event: Event): void => {
      const target = event.target as Node | null;
      if (target && (this.settingsMenuEl.contains(target) || this.settingsEl.contains(target))) return;
      this.closeSettings(false);
    };
    doc.addEventListener("pointerdown", outside, true);
    this.stopSettingsOutside = () => doc.removeEventListener("pointerdown", outside, true);
    (this.settingsKeys()[0] ?? this.settingsMenuEl).focus();
  }

  /** `refocus`: the focus goes back to the ⚙ key (Escape, or a second press of it). */
  closeSettings(refocus: boolean): void {
    if (!this.settingsOpen) return;
    this.settingsOpen = false;
    this.stopSettingsOutside?.();
    this.stopSettingsOutside = null;
    this.settingsMenuEl.hidden = true;
    this.settingsEl.setAttr("aria-expanded", "false");
    if (refocus) this.settingsEl.focus();
  }

  private onSettingsKey(event: KeyboardEvent): void {
    if (event.isComposing) return;
    const keys = this.settingsKeys();
    const at = keys.indexOf(this.host.activeElement() as HTMLElement);
    const move = (to: number): void => {
      event.preventDefault();
      keys[(to + keys.length) % keys.length]?.focus();
    };
    if (event.key === "Escape") {
      // Closes the popover only; the window keeps its place.
      event.preventDefault();
      event.stopPropagation();
      this.closeSettings(true);
    } else if (!keys.length) return;
    else if (event.key === "ArrowDown" || event.key === "ArrowRight") move(at + 1);
    else if (event.key === "ArrowUp" || event.key === "ArrowLeft") move(at < 0 ? keys.length - 1 : at - 1);
    else if (event.key === "Home") move(0);
    else if (event.key === "End") move(keys.length - 1);
    else if (event.key === "Tab" && (event.shiftKey ? at <= 0 : at === keys.length - 1)) this.closeSettings(false);
  }
  stopSettingsOutside: (() => void) | null = null;
  private settingsOpen = false;
  /** The ⚙ key after the model, the popover of execution settings above the box, and the compact "Auto" word beside the key. */
  private settingsEl!: HTMLButtonElement;
  private autoLabelEl!: HTMLElement;
  private settingsHeadEl!: HTMLElement;
  /** The view is closing: the page is not listened to any more. */
  dispose(): void {
    this.stopSettingsOutside?.();
    this.stopSettingsOutside = null;
  }
}

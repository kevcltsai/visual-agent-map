/** What the menu at the top of the window needs from the panel. */
export interface ChatHeadMenuHost {
  built(): boolean;
  /** The window shows its opening screen. */
  hero(): boolean;
  headEl(): HTMLElement;
  newEl(): HTMLButtonElement | null;
  saveEl(): HTMLButtonElement | null;
  resumeOpenEl(): HTMLButtonElement | null;
  ownerDocument(): Document;
  activeElement(): Element | null;
  closePlus(refocus: boolean): void;
  closeSettings(refocus: boolean): void;
}

/** The ⋯ menu at the top of the window. */
export class ChatHeadMenu {
  constructor(private readonly host: ChatHeadMenuHost) {}

  // ---- header ⋯ menu ------------------------------------------------------------------------------------------------

  /** The menu items that exist and are shown now, in reading order: resume, new conversation, save. */
  private headMenuItems(): HTMLElement[] {
    return [this.host.resumeOpenEl(), this.host.newEl(), this.host.saveEl()].filter(
      (item): item is HTMLButtonElement => !!item && !item.hidden && !item.hasClass("is-hidden")
    );
  }

  /** The ⋯ key shows only while the menu has something to offer (the opening screen offers nothing, so it has none). */
  refreshHeadMenuVisible(): void {
    if (!this.host.built() || !this.headMenuAnchorEl) return;
    const resumeOpen = this.host.resumeOpenEl();
    if (resumeOpen) {
      resumeOpen.hidden = this.host.hero();
      resumeOpen.toggleClass("is-hidden", this.host.hero());
    }
    const any = this.headMenuItems().length > 0;
    this.headMenuAnchorEl.hidden = !any;
    this.headMenuAnchorEl.toggleClass("is-hidden", !any);
    this.host.headEl().toggleClass("is-bare", this.host.hero() && !any);
    if (!any) this.closeHeadMenu(false);
  }

  openHeadMenu(last = false): void {
    if (!this.host.built() || this.headMenuOpen) return;
    this.host.closePlus(false);
    this.host.closeSettings(false);
    this.headMenuOpen = true;
    this.headMenuEl.hidden = false;
    this.headMenuBtnEl.setAttr("aria-expanded", "true");
    const doc = this.host.ownerDocument();
    const outside = (event: Event): void => {
      const target = event.target as Node | null;
      if (target && this.headMenuAnchorEl.contains(target)) return;
      this.closeHeadMenu(false);
    };
    doc.addEventListener("pointerdown", outside, true);
    this.stopHeadMenuOutside = () => doc.removeEventListener("pointerdown", outside, true);
    const items = this.headMenuItems();
    items[last ? items.length - 1 : 0]?.focus();
  }

  /** `refocus`: the focus goes back to the ⋯ key (Escape, a second press, or after an item ran). */
  closeHeadMenu(refocus: boolean): void {
    if (!this.headMenuOpen) return;
    this.headMenuOpen = false;
    this.stopHeadMenuOutside?.();
    this.stopHeadMenuOutside = null;
    this.headMenuEl.hidden = true;
    this.headMenuBtnEl.setAttr("aria-expanded", "false");
    if (refocus) this.headMenuBtnEl.focus();
  }

  onHeadMenuKey(event: KeyboardEvent): void {
    if (event.isComposing) return;
    const items = this.headMenuItems();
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
      this.closeHeadMenu(true);
    } else if (event.key === "Tab") this.closeHeadMenu(false);
  }
  /** One menu item: its name, and under it (only while it is disabled) the reason. */
  setItemText(item: HTMLElement, name: string, reason: string): void {
    const parts = this.headItemParts.get(item);
    parts?.[0].setText(name);
    parts?.[1].setText(reason);
  }
  headMenuEl!: HTMLElement;
  /** The header ⋯ menu: resume, new conversation and save live in it (nothing else is in the head row but the title and Close). */
  headMenuBtnEl!: HTMLButtonElement;
  headMenuAnchorEl!: HTMLElement;
  headMenuOpen = false;
  headItemParts = new WeakMap<HTMLElement, [HTMLElement, HTMLElement]>();
  stopHeadMenuOutside: (() => void) | null = null;
}

import { t } from "../../i18n";
import { Menu, type MenuItem, type Modal, setIcon } from "obsidian";
import { type MapCanvas } from "./map-canvas";
import { type StylePicker } from "./note-style-picker";
import type { FieldLinks } from "./research-fields";
import { keepSubmenuBeside } from "./submenu-beside";

export interface UiPartsHost {
  mapCanvas(): MapCanvas;
  contentEl(): HTMLElement;
  stylePicker(): StylePicker | undefined;
  /** The dots on new features and the first tasks: explained in the window or the menu that opens. */
  guide(): { windowOpened(modal: Modal): void; menuOpens(menu: Menu, under: HTMLElement | null): void } | null;
}

/** The buttons, menus, dialogs and focus return every part of the view shares. */
export class UiParts {
  /** While a card renders, its buttons stay out of the tab order until that card is focused. */
  renderingCard = false;
  /** A menu of this view hid a moment ago (cleared on the next task): the Esc that closed it must not also clear the selection. */
  menuClosedByKey = false;
  private disclosureSeq = 0;

  constructor(private readonly host: UiPartsHost) {}
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get contentEl(): HTMLElement {
    return this.host.contentEl();
  }
  private stylePicker(): StylePicker | undefined {
    return this.host.stylePicker();
  }

  /** Focus moved inside the map: remember the control, so a dialog or menu that closes onto a removed opener can send it back. */
  trackMapFocus(target: EventTarget | null): void {
    const anchor = this.mapCanvas.describeMapFocus(target as Element | null);
    if (anchor) this.mapCanvas.lastMapFocus = anchor;
  }
  /** After a dialog or menu closed: Obsidian puts focus back on the opener, which a repaint may have removed. Checked twice, as the host restores late. */
  restoreMapFocusSoon(fallbackNodeId?: string): void {
    const run = (): void => this.mapCanvas.restoreMapFocus(this.mapCanvas.lastMapFocus, fallbackNodeId);
    window.setTimeout(run, 0);
    window.setTimeout(run, 120);
  }
  /** Opens a dialog from the map; when it closes, focus returns to the map if the repaint it caused removed its opener. */
  openMapModal<M extends Modal>(modal: M): M {
    const hostOnClose = (modal as { onClose?: () => void }).onClose;
    modal.onClose = (): void => {
      hostOnClose?.call(modal);
      this.restoreMapFocusSoon();
    };
    modal.open();
    this.host.guide()?.windowOpened(modal);
    return modal;
  }
  /** Every menu this view opens: Esc that closes it must not also clear the selection, and focus returns to the map. */
  newMenu(nodeId?: string): Menu {
    const menu = new Menu();
    this.restoreFocusOnMenuHide(menu, nodeId);
    return menu;
  }
  /** A menu that lists topic types is drawn by Obsidian, not the system: a native menu shows no icons, and the shapes are the point. */
  drawInDom(menu: Menu): void {
    (menu as Partial<Pick<Menu, "setUseNativeMenu">>).setUseNativeMenu?.(false);
  }
  private restoreFocusOnMenuHide(menu: Menu, nodeId?: string): void {
    (menu as unknown as { onHide?: (callback: () => void) => void }).onHide?.(() => {
      this.menuClosedByKey = true;
      window.setTimeout(() => (this.menuClosedByKey = false), 0);
      this.restoreMapFocusSoon(nodeId);
    });
  }
  /** What a research dialog shows beside its fields. */
  fieldLinks(): FieldLinks {
    return { styles: this.stylePicker() };
  }
  /** A menu entry that opens a submenu; a menu without submenus (tests) lists the entries right after it instead. */
  addSubmenu(menu: Menu, title: string, icon: string, fill: (into: Menu) => void): void {
    let sub: Menu | undefined;
    menu.addItem(item => {
      item.setTitle(title).setIcon(icon);
      sub = (item as unknown as { setSubmenu?: () => Menu }).setSubmenu?.();
      if (sub) keepSubmenuBeside(sub, menu);
    });
    if (sub) fill(sub);
    else fill(menu);
  }
  iconButton(parent: HTMLElement, icon: string, label: string, action: (event: MouseEvent) => void): HTMLButtonElement {
    const button = parent.createEl("button", { cls: "clickable-icon vam-icon-button" });
    if (this.renderingCard) button.tabIndex = -1;
    button.setAttr("aria-label", label);
    button.dataset.icon = icon;
    setIcon(button, icon);
    button.addEventListener("click", event => {
      event.stopPropagation();
      action(event);
    });
    return button;
  }
  button(parent: HTMLElement, text: string, action: () => void, disabled = false): HTMLButtonElement {
    const button = parent.createEl("button", { text });
    if (this.renderingCard) button.tabIndex = -1;
    button.disabled = disabled;
    button.addEventListener("click", event => {
      event.stopPropagation();
      action();
    });
    return button;
  }
  /**
   * "Expand N" on a folded card. A press keeps the focus where it is: focusing the card would bring its tool row up under the
   * pointer before the button is let go, and the click would be lost.
   */
  foldButton(header: HTMLElement, count: number, action: () => void): HTMLButtonElement {
    const button = this.button(header, t("ui.expand_0", count), () => {
      // Once let go the card does take the focus, so the arrow keys go on from it.
      const card = header.closest?.<HTMLElement>(".vam-node");
      card?.focus({ preventScroll: true });
      // Leaving another card's text field draws the whole canvas again on the spot: the focus goes to the new card.
      if (card && !card.isConnected)
        this.contentEl
          ?.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(card.dataset.nodeId ?? "")}"]`)
          ?.focus({ preventScroll: true });
      action();
    });
    button.addClass("vam-collapse-button", "is-collapsed");
    button.setAttr("aria-expanded", "false");
    button.addEventListener("mousedown", event => event.preventDefault());
    return button;
  }
  /** A menu row's key or click hint, drawn after its title (an Obsidian-drawn menu only); a reason goes on its own line. */
  menuHint(item: MenuItem, text: string, cls = "vam-menu-hint"): void {
    (item as unknown as { dom?: HTMLElement }).dom?.createSpan({ cls, text });
  }
  /** A header button's menu opens under the button (also from the keyboard, whose click has no pointer position). */
  showMenuUnder(menu: Menu, event?: MouseEvent): void {
    const anchor = (event?.currentTarget ?? null) as HTMLElement | null;
    this.host.guide()?.menuOpens(menu, anchor);
    const box = typeof anchor?.getBoundingClientRect === "function" ? anchor.getBoundingClientRect() : null;
    if (box) menu.showAtPosition({ x: box.left, y: box.bottom });
    else if (event) menu.showAtMouseEvent(event);
    else {
      const rect = this.contentEl?.getBoundingClientRect?.();
      menu.showAtPosition({ x: rect?.right ?? 0, y: rect?.top ?? 0 });
    }
  }
  /** A folded group: a button with `aria-expanded` that shows or hides its body. Every control inside stays in the DOM. */
  renderDisclosure(parent: HTMLElement, label: string): { toggle: HTMLButtonElement; body: HTMLElement } {
    const group = parent.createDiv("vam-disclosure");
    const toggle = group.createEl("button", { text: label, cls: "vam-disclosure-toggle" });
    toggle.type = "button";
    const body = group.createDiv("vam-disclosure-body");
    body.id = `vam-disclosure-${++this.disclosureSeq}`;
    body.hidden = true;
    toggle.setAttr("aria-expanded", "false");
    toggle.setAttr("aria-controls", body.id);
    let open = false;
    toggle.addEventListener("click", () => {
      open = !open;
      toggle.setAttr("aria-expanded", String(open));
      toggle.toggleClass("is-open", open);
      body.hidden = !open;
    });
    return { toggle, body };
  }
}

import type { ShareViewerUi } from "../share-viewer-ui";

/** The four text sizes of the Aa menu: the multiplier and the interface text that names it. */
const SCALES = [
  { value: "0.9", key: "sizeSmall" },
  { value: "1", key: "sizeStandard" },
  { value: "1.15", key: "sizeLarge" },
  { value: "1.3", key: "sizeXLarge" }
] as const;

export interface ScaleControlOptions {
  doc: Document;
  make: <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => HTMLElementTagNameMap[K];
  /** Id of the menu, so the reading page and the note panel never share one. */
  menuId: string;
  /** The raw stored string (null when nothing is stored or storage is blocked); anything but one of the four sizes counts as 1. */
  saved: () => string | null;
  save: (value: string) => void;
  /** Called with the size on start and again each time the reader picks a different one. */
  apply: (value: string) => void;
}

export interface ScaleControl {
  button: HTMLButtonElement;
  menu: HTMLElement;
  isOpen: () => boolean;
  close: (focusBack?: boolean) => void;
  /** Interface text of the button and the menu items (call again when the language changes). */
  relabel: (ui: ShareViewerUi) => void;
  /** Takes up the stored size when the other surface changed it (the reading page and the note panel share one choice). */
  sync: () => void;
}

/** The "Aa" text size button and its menu, shared by the book reading page and the note panel. */
export function createScaleControl(options: ScaleControlOptions): ScaleControl {
  const { doc, make } = options;
  const button = make("button", "vam-read-scale", "Aa");
  button.type = "button";
  button.setAttribute("aria-haspopup", "menu");
  button.setAttribute("aria-controls", options.menuId);
  button.setAttribute("aria-expanded", "false");
  const menu = make("div", "vam-read-scale-menu");
  menu.id = options.menuId;
  menu.setAttribute("role", "menu");
  menu.hidden = true;
  let items: HTMLElement[] = [];
  const stored = (): string => {
    const value = options.saved();
    return SCALES.some(item => item.value === value) ? (value as string) : "1";
  };
  let scale = stored();

  const mark = (): void => {
    for (const item of items) item.setAttribute("aria-checked", String(item.dataset.scale === scale));
  };
  const isOpen = (): boolean => !menu.hidden;
  function setOpen(open: boolean, focusBack = false): void {
    menu.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
    if (open) items.find(item => item.dataset.scale === scale)?.focus();
    else if (focusBack) button.focus();
  }
  function choose(value: string): void {
    options.save(value);
    setOpen(false, true);
    if (value === scale) return;
    scale = value;
    options.apply(value);
    mark();
  }

  button.addEventListener("click", () => setOpen(!isOpen()));
  button.addEventListener("keydown", event => {
    if (event.key === "ArrowDown" && !isOpen()) {
      event.preventDefault();
      setOpen(true);
    } else if (event.key === "Escape" && isOpen()) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false, true);
    }
  });
  menu.addEventListener("keydown", event => {
    const at = items.indexOf(doc.activeElement as HTMLElement);
    const move = (to: number): void => {
      event.preventDefault();
      items[(to + items.length) % items.length]?.focus();
    };
    if (event.key === "ArrowDown") move(at + 1);
    else if (event.key === "ArrowUp") move(at - 1);
    else if (event.key === "Home") move(0);
    else if (event.key === "End") move(items.length - 1);
    else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false, true);
    }
  });
  menu.addEventListener("focusout", event => {
    const next = event.relatedTarget as Node | null;
    if (isOpen() && next && !menu.contains(next) && next !== button) setOpen(false);
  });
  doc.addEventListener("pointerdown", event => {
    const target = event.target as Node;
    if (isOpen() && !menu.contains(target) && !button.contains(target)) setOpen(false);
  });
  options.apply(scale);

  return {
    button,
    menu,
    isOpen,
    close: (focusBack = false) => setOpen(false, focusBack),
    sync() {
      const value = stored();
      if (value === scale) return;
      scale = value;
      options.apply(value);
      mark();
    },
    relabel(ui) {
      button.setAttribute("aria-label", ui.fontSize);
      button.title = ui.fontSize;
      menu.setAttribute("aria-label", ui.fontSize);
      menu.replaceChildren();
      items = SCALES.map(({ value, key }) => {
        const item = make("button", "vam-read-scale-item", ui[key]);
        item.type = "button";
        item.setAttribute("role", "menuitemradio");
        item.dataset.scale = value;
        item.tabIndex = -1;
        item.addEventListener("click", () => choose(value));
        menu.append(item);
        return item;
      });
      mark();
    }
  };
}

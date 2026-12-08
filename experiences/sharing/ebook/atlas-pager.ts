// The 圖集's reading mode: one scrolling page (the default), or one section at a time with buttons, arrow keys and swipes.
import type { EbookViewerUi } from "../share-ebook-text";
import type { AtlasInput } from "./atlas";

export interface AtlasPager {
  /** Takes over a newly drawn atlas (also after a language change, where the place is kept). */
  attach: (page: HTMLElement, ui: EbookViewerUi, tools: HTMLElement[]) => void;
  /** Remembers the section on screen; called before the atlas is drawn again. */
  keepPlace: () => void;
  /** Shows the section with this id. */
  goTo: (id: string) => void;
}

export function createAtlasPager(options: {
  view: Window;
  make: AtlasInput["make"];
  paged: boolean;
  save: (paged: boolean) => void;
}): AtlasPager {
  const { view } = options;
  let paged = options.paged;
  let at = 0;
  let main: HTMLElement | null = null;
  let sections: HTMLElement[] = [];
  let draw = (): void => undefined;

  /** The section at the top of the screen while the atlas scrolls. */
  const reading = (): number =>
    Math.max(
      0,
      sections.findIndex(section => section.getBoundingClientRect().bottom > 1)
    );
  const turn = (to: number): void => {
    if (to < 0 || to >= sections.length || to === at) return;
    at = to;
    draw();
    view.scrollTo(0, 0);
  };
  const place = (): void => {
    if (paged) view.scrollTo(0, 0);
    else if (at) sections[at]?.scrollIntoView();
  };

  view.addEventListener("keydown", event => {
    if (!main || !paged || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if ((event.target as Element | null)?.closest?.("select, input, textarea, [role='menu']")) return;
    if (event.key === "ArrowRight") turn(at + 1);
    else if (event.key === "ArrowLeft") turn(at - 1);
  });
  let from: { x: number; y: number } | null = null;
  view.addEventListener(
    "touchstart",
    event => {
      const touch = event.touches[0];
      from = main && paged && event.touches.length === 1 ? { x: touch.clientX, y: touch.clientY } : null;
    },
    { passive: true }
  );
  view.addEventListener(
    "touchend",
    event => {
      const touch = event.changedTouches[0];
      if (!from || !touch) return;
      const [x, y] = [touch.clientX - from.x, touch.clientY - from.y];
      from = null;
      if (Math.abs(x) > 60 && Math.abs(x) > 2 * Math.abs(y)) turn(at + (x < 0 ? 1 : -1));
    },
    { passive: true }
  );

  return {
    keepPlace() {
      if (main && !paged) at = reading();
    },
    attach(page, ui, tools) {
      main = page;
      sections = Array.from(page.children).filter((el): el is HTMLElement => el.tagName === "SECTION");
      const bar = options.make("nav", "at-bar");
      const button = (cls: string, text: string, label: string, act: () => void): HTMLButtonElement => {
        const el = options.make("button", cls, text);
        el.type = "button";
        if (label) el.setAttribute("aria-label", label);
        el.addEventListener("click", act);
        return el;
      };
      const previous = button("at-turn", "←", ui.atlasPrevious, () => turn(at - 1));
      const count = options.make("span", "at-count");
      count.setAttribute("aria-live", "polite");
      const next = button("at-turn", "→", ui.atlasNext, () => turn(at + 1));
      const mode = button("at-mode", "", "", () => {
        if (!paged) at = reading();
        paged = !paged;
        options.save(paged);
        draw();
        place();
      });
      bar.append(previous, count, next, mode, ...tools);
      page.prepend(bar);
      draw = () => {
        page.classList.toggle("at-paged", paged);
        sections.forEach((section, n) => section.classList.toggle("at-on", n === at));
        mode.textContent = paged ? ui.atlasScroll : ui.atlasPages;
        count.textContent = `${at + 1} / ${sections.length}`;
        // (Not `disabled`: the button keeps the keyboard focus on the first and the last page.)
        previous.setAttribute("aria-disabled", String(at === 0));
        next.setAttribute("aria-disabled", String(at === sections.length - 1));
      };
      draw();
      place();
    },
    goTo(id) {
      const to = sections.findIndex(section => section.id === id);
      if (to < 0) return;
      at = to;
      draw();
      place();
      if (!paged) sections[to].scrollIntoView();
    }
  };
}

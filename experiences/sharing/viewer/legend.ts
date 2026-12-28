import type { ShareViewerUi } from "../share-viewer-ui";
import type { createViewerElement } from "./dom";

export type Make = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  text?: string
) => ReturnType<typeof createViewerElement<K>>;

export interface Legend {
  root: HTMLElement;
  /** Draws it in the language on screen, open or shut as it was. */
  draw(): void;
  /** While a card is read an open legend steps back to its button, until it is asked for. */
  stepBack(reading: boolean, forgets?: boolean): void;
}

/**
 * The map's legend, bottom left (map-legend.ts): a button that opens what the sheets under a card and the colour of its frame mean.
 * The way to raise the trust is left out: it starts a research, which a page cannot.
 */
export function createLegend(host: {
  doc: Document;
  make: Make;
  ui: () => ShareViewerUi;
  /** The map and what stands over it. */
  canvas: HTMLElement;
}): Legend {
  const { make, canvas } = host;
  const root = make("div", "vam-map-legend");
  let wanted = false,
    aside = false,
    open = false;
  const setOpen = (value: boolean): void => {
    wanted = value;
    aside = false;
    draw();
    root.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
  };
  const button = (cls: string, text: string): HTMLButtonElement => {
    const el = make("button", cls, text);
    el.type = "button";
    el.setAttribute("aria-expanded", String(open));
    el.addEventListener("click", event => {
      event.stopPropagation();
      setOpen(!open);
    });
    return el;
  };
  function draw(): void {
    const ui = host.ui();
    open = wanted && !aside;
    root.classList.toggle("is-open", open);
    canvas.classList.toggle("has-legend-open", open);
    if (open) drawPanel(ui);
    else {
      root.replaceChildren(button("vam-legend-button", ui.legend));
      stepDown();
    }
    // What is read moves up above it.
    canvas.style.setProperty("--vam-legend-room", open ? `${root.offsetHeight}px` : "0px");
  }
  /** On a narrow map the button stands above the zoom bar, over the cards: only where there is no room beside the bar. */
  function stepDown(): void {
    const zoom = canvas.querySelector(".vam-zoom-controls");
    if (!zoom || open) return root.classList.remove("is-low");
    root.classList.toggle("is-low", root.getBoundingClientRect().right + 8 <= zoom.getBoundingClientRect().left);
  }
  function drawPanel(ui: ShareViewerUi): void {
    const head = make("div", "vam-legend-head");
    const close = button("vam-legend-close", "×");
    close.setAttribute("aria-label", ui.close);
    head.append(make("span", "vam-legend-title", ui.legend), close);
    const groups = make("div", "vam-legend-groups");
    const group = (title: string): HTMLElement => {
      const box = make("div", "vam-legend-group");
      box.append(make("div", "vam-legend-group-title", title));
      groups.append(box);
      return box;
    };
    const depth = group(ui.legendDepth);
    [ui.legendDepthSummary, ui.legendDepthText, ui.legendDepthFull].forEach((text, level) => {
      const row = make("div", "vam-legend-row");
      const sheets = make("span", "vam-legend-sheets");
      sheets.setAttribute("aria-hidden", "true");
      sheets.dataset.depth = String(level);
      row.append(sheets, make("span", undefined, text));
      depth.append(row);
    });
    const trust = group(ui.legendTrust);
    [
      { name: ui.trustLow, text: ui.legendTrustLow },
      { name: ui.trustMid, text: ui.legendTrustMid },
      { name: ui.trustHigh, text: ui.legendTrustHigh }
    ].forEach(({ name, text }, index) => {
      const row = make("div", "vam-legend-row");
      const sample = make("span", "vam-trust-sample");
      sample.setAttribute("aria-hidden", "true");
      sample.dataset.trust = String(index + 1);
      row.append(sample, make("span", "vam-legend-level", name), make("span", undefined, text));
      trust.append(row);
    });
    root.replaceChildren(head, groups);
  }
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(stepDown).observe(canvas);
  return {
    root,
    draw,
    // On a phone it covers half the map: closed by turning a page, it stays closed.
    stepBack: (reading, forgets = false) => {
      if (reading === aside) return;
      aside = reading;
      const was = wanted;
      if (reading && forgets) wanted = false;
      if (was) draw();
    }
  };
}

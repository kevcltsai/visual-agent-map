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
}

/**
 * The map's legend, bottom left (map-legend.ts): a button that opens what the sheets under a card and the colour of its frame mean.
 * The way to raise the trust is left out: it starts a research, which a page cannot.
 */
export function createLegend(host: { doc: Document; make: Make; ui: () => ShareViewerUi }): Legend {
  const { make } = host;
  const root = make("div", "vam-map-legend");
  let open = false;
  const setOpen = (value: boolean): void => {
    open = value;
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
    root.classList.toggle("is-open", open);
    if (!open) return root.replaceChildren(button("vam-legend-button", ui.legend));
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
  return { root, draw };
}

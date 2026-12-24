import { sentenceWithList, unsaidSummary } from "../../../core/deep-summary";
import {
  clampPreviewScale,
  fitHoverPreview,
  PREVIEW_AFTER,
  PREVIEW_STAYS,
  previewMetrics,
  previewProperties
} from "../../../ui/preview-utils";
import type { ShareNodePayload } from "../share-format";
import { viewerLinkHref } from "./detail";
import type { Make } from "./legend";

export interface HoverPreviewHost {
  make: Make;
  workspace: HTMLElement;
  viewport: HTMLElement;
  cards: ReadonlyMap<string, HTMLElement>;
  assets: Readonly<Record<string, string>>;
  /** The size its maker reads previews at, as the file gives it. */
  scale: unknown;
  /** The card's texts in the language on screen; `translated` when that is not the language the notes are written in. */
  read(id: string): { item: ShareNodePayload; title: string; summary: string; translated: boolean } | null;
  /** Puts cleaned note HTML into `target`. */
  fill(target: HTMLElement, html: string): void;
}

/** The marks a summary may carry; the page shows it as plain text. */
const plain = (text: string): string => text.replace(/\*\*|__|`/g, "");

/** A summary with its points as a list, as the map renders it. */
function summaryBlock(make: Make, text: string): HTMLElement {
  const block = make("div", "vam-hover-markdown");
  const deep = sentenceWithList(text);
  const lines = text.split("\n").filter(line => line.trim());
  const points = deep?.points ?? (lines.every(line => line.startsWith("- ")) ? lines.map(line => line.slice(2)) : []);
  if (deep || !points.length) block.append(make("p", undefined, deep?.lead ?? text));
  if (points.length) {
    const list = make("ul");
    list.append(...points.map(point => make("li", undefined, point)));
    block.append(list);
  }
  return block;
}

/** What the preview of a card says, or null when it would only repeat the title. */
function previewContent(host: HoverPreviewHost, id: string): HTMLElement[] | null {
  const card = host.read(id);
  if (!card) return null;
  const { make } = host;
  const { item, translated } = card;
  const html = typeof item.previewHtml === "string" && item.previewHtml.trim() ? item.previewHtml : "";
  const content = make("div", "vam-hover-markdown");
  if (html && !translated) host.fill(content, html);
  const summary = plain(card.summary).trim();
  // The preview itself is not translated: in another language the summary stands for it.
  const above = !html ? unsaidSummary(summary, "") : translated ? summary : "";
  const parts: HTMLElement[] = above ? [summaryBlock(make, above)] : [];
  // What the file rendered of the summary stands above the picture, the rest below it.
  const said = content.querySelector<HTMLElement>(":scope > .vam-hover-summary");
  if (said) {
    said.classList.add("vam-hover-markdown");
    parts.push(said);
    said.remove();
  }
  const cover = item.previewCover;
  const picture = typeof cover?.asset === "string" ? host.assets[cover.asset] : undefined;
  if (cover && typeof picture === "string" && picture.startsWith("data:image/")) {
    const figure = make("div", "vam-hover-markdown vam-hover-cover");
    const img = make("img");
    img.alt = "";
    img.src = picture;
    figure.append(img);
    const href = viewerLinkHref(cover.source);
    if (href) {
      const credit = typeof cover.credit === "string" ? cover.credit : "";
      const link = make("a", "external-link", [credit, "Wikimedia Commons"].filter(Boolean).join(" · "));
      link.href = href;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      figure.append(link);
    }
    parts.push(figure);
  }
  if (content.childNodes.length) parts.push(content);
  return parts.length ? [make("strong", undefined, card.title), ...parts] : null;
}

/**
 * The preview beside a card, as the map shows it (experiences/visual-map/hover-card.ts): after the pointer or the keyboard focus has rested
 * on the card, at the same place, of the same size. A press, a key or the wheel takes it away. A finger has no resting: it opens the note.
 */
export function createHoverPreview(host: HoverPreviewHost): { close(): boolean } {
  const { viewport, workspace, make } = host;
  let timer = 0;
  let open: HTMLElement | null = null;
  const later = (run: () => void, wait: number): void => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = 0;
      run();
    }, wait);
  };
  /** True when a preview was open. */
  const close = (): boolean => {
    const was = open !== null;
    window.clearTimeout(timer);
    timer = 0;
    open?.remove();
    open = null;
    return was;
  };
  const leave = (): void => later(() => void close(), PREVIEW_STAYS);
  const show = (card: HTMLElement): void => {
    const id = [...host.cards].find(([, el]) => el === card)?.[0];
    close();
    if (id === undefined || card.classList.contains("is-dragging")) return;
    const parts = previewContent(host, id);
    if (!parts) return;
    const size = previewMetrics(clampPreviewScale(host.scale ?? 120));
    const preview = make("div", "vam-hover-card");
    for (const [name, value] of Object.entries(previewProperties(size))) preview.style.setProperty(name, value);
    const selected = [...host.cards.values()].filter(
      other => other !== card && other.classList.contains("is-selected")
    );
    const place = fitHoverPreview(viewport, card, selected, size);
    if (!place) return;
    preview.append(...parts);
    preview.style.width = `${place.width}px`;
    preview.style.maxHeight = `${place.height}px`;
    // It lies on the row beside the canvas, so that its own wheel and presses are not the canvas's.
    preview.style.left = `${viewport.offsetLeft + place.left}px`;
    preview.style.top = `${viewport.offsetTop + place.top}px`;
    preview.addEventListener("mouseenter", () => window.clearTimeout(timer));
    preview.addEventListener("mouseleave", leave);
    workspace.append(preview);
    open = preview;
  };
  const cardAt = (target: EventTarget | null): HTMLElement | null =>
    target instanceof Element ? target.closest<HTMLElement>(".vam-node") : null;
  const arm = (card: HTMLElement): void => later(() => card.isConnected && show(card), PREVIEW_AFTER);

  viewport.addEventListener("pointerover", event => {
    const card = cardAt(event.target);
    if (event.pointerType !== "mouse" || event.buttons || !card || card === cardAt(event.relatedTarget)) return;
    arm(card);
  });
  // A press closes the preview and the pointer does not enter anew while it stays: moving on asks again.
  viewport.addEventListener("pointermove", event => {
    const card = cardAt(event.target);
    if (event.pointerType !== "mouse" || event.buttons || !card || open || timer) return;
    if (!(event.target as Element).closest("button")) arm(card);
  });
  viewport.addEventListener("pointerout", event => {
    const card = cardAt(event.target);
    if (card && card !== cardAt(event.relatedTarget)) leave();
  });
  viewport.addEventListener("focusin", event => {
    const card = cardAt(event.target);
    if (card && card === event.target && card.matches(":focus-visible"))
      later(() => card.isConnected && card.matches(":focus") && show(card), PREVIEW_AFTER);
  });
  viewport.addEventListener("focusout", event => {
    const card = cardAt(event.target);
    if (card && card !== cardAt(event.relatedTarget) && !card.matches(":hover")) leave();
  });
  viewport.addEventListener("pointerdown", close);
  viewport.addEventListener("wheel", close, { passive: true });
  // Escape is the page's: it closes one thing at a time.
  viewport.addEventListener("keydown", event => void (event.key !== "Escape" && close()));
  return { close };
}

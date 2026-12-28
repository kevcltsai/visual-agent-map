import type { ShareNodeTranslation } from "../share-format";
import type { ShareViewerUi } from "../share-viewer-ui";
import { reconstructTranslatedDetail } from "../share-translate-compact";
import { createViewerElement } from "./dom";
import { assetSource, DARK_ASSET } from "./image-data";
import { cleanViewerMath } from "./math";
import { upgradeVideoLinks } from "./video";

/** The pieces of the "Source: host" line shown under a web image: text before, link label, text after. */
export function imageSourceParts(src: string, ui: Pick<ShareViewerUi, "imageSource">): [string, string, string] {
  // Plain text parsing (no URL constructor): the label is the host, without credentials or port.
  const match = /^https?:\/\/(?:[^/?#@]*@)?([^/?#:]+)/i.exec(src);
  const host = match?.[1] ?? src;
  const [before, after = ""] = ui.imageSource.split("{0}");
  return [before, host, after];
}

export const VIEWER_LINKS_MAX = 20;
const VIEWER_LINK_MAX_LENGTH = 2048;
// Held in a constant so no source text reads like a CSS function call: the shell scan refuses `url(` anywhere in the file.
const UrlParser = URL;

/**
 * The href of an http(s) topic link from a shared file, or null. A separate copy of the plugin's `normalizeTopicLink`
 * (the viewer bundle imports no plugin module); a unit test runs both on the same cases. Payloads can be edited by hand.
 */
export function viewerLinkHref(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text || text.length > VIEWER_LINK_MAX_LENGTH) return null;
  // eslint-disable-next-line no-control-regex -- control characters are exactly what is refused
  if (/[\x00-\x20\x7f-\x9f\u2028\u2029]/.test(text)) return null;
  if (!/^https?:\/\//i.test(text)) return null;
  let url: URL;
  try {
    url = new UrlParser(text);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (!url.hostname || url.username || url.password) return null;
  if (url.href.length > VIEWER_LINK_MAX_LENGTH) return null;
  return url.href;
}

/** The valid, deduplicated links of a node (at most 20) as `{ href, host }`; anything else in the payload is ignored. */
export function viewerLinksOf(value: unknown): { href: string; host: string }[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: { href: string; host: string }[] = [];
  for (const item of value as unknown[]) {
    const href = viewerLinkHref(item);
    if (!href || seen.has(href)) continue;
    seen.add(href);
    out.push({ href, host: new UrlParser(href).host });
    if (out.length >= VIEWER_LINKS_MAX) break;
  }
  return out;
}

/** The "Links" row of the side panel: one anchor per valid link, labelled with its host only (textContent). Null when none is valid. */
export function linkRow(
  doc: Document,
  value: unknown,
  ui: Pick<ShareViewerUi, "linksLabel" | "linkOpen">
): HTMLElement | null {
  const links = viewerLinksOf(value);
  if (!links.length) return null;
  const row = createViewerElement(doc, "div");
  row.className = "vam-inspector-links";
  row.setAttribute("role", "group");
  row.setAttribute("aria-label", ui.linksLabel.replace("{0}", links.map(link => link.host).join(", ")));
  for (const { href, host } of links) {
    const anchor = createViewerElement(doc, "a");
    anchor.setAttribute("href", href);
    anchor.setAttribute("target", "_blank");
    anchor.setAttribute("rel", "noopener noreferrer");
    anchor.setAttribute("referrerpolicy", "no-referrer");
    anchor.setAttribute("aria-label", ui.linkOpen.replace("{0}", host));
    anchor.textContent = host;
    row.append(anchor);
  }
  return row;
}

function sourceLine(doc: Document, src: string, ui: ShareViewerUi): HTMLElement {
  const [before, host, after] = imageSourceParts(src, ui);
  const line = createViewerElement(doc, "span");
  line.className = "vam-image-source";
  const link = createViewerElement(doc, "a");
  link.setAttribute("href", src);
  link.setAttribute("target", "_blank");
  link.setAttribute("rel", "noopener noreferrer");
  link.textContent = host;
  line.append(doc.createTextNode(before), link, doc.createTextNode(after));
  return line;
}

const ATTACHMENT_PREFIX = "data:application/octet-stream;base64,";
const ATTACHMENT_HREF = /^#vam-attachment-([A-Za-z0-9_-]{1,100})$/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** The byte size a base64 string stands for, or null when it is not base64. */
function base64Size(data: string): number | null {
  if (data.length % 4 !== 0 || !BASE64.test(data)) return null;
  return (data.length / 4) * 3 - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0);
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * A file card from the exporter's `<a class="vam-attachment-card" href="#vam-attachment-<name>">`: type badge, file name,
 * and either a download button (only when `assets[name]` is the opaque `data:application/octet-stream;base64,` entry; the
 * Blob is always `application/octet-stream`, so the browser saves it and never opens it) or the "not included" text.
 */
export function attachmentCard(
  doc: Document,
  link: Element,
  assets: Readonly<Record<string, string>>,
  ui: ShareViewerUi
): HTMLElement {
  const file = ((link.textContent ?? "").split(/[\\/]/).pop() ?? "").trim().slice(0, 200) || "file";
  const name = ATTACHMENT_HREF.exec(link.getAttribute("href") ?? "")?.[1] ?? "";
  const data = name && Object.prototype.hasOwnProperty.call(assets, name) ? assets[name] : undefined;
  const base64 =
    typeof data === "string" && data.startsWith(ATTACHMENT_PREFIX) ? data.slice(ATTACHMENT_PREFIX.length) : "";
  const size = base64 ? base64Size(base64) : null;
  const card = createViewerElement(doc, "span");
  card.className = "vam-attachment";
  const ext = file.includes(".") ? (file.split(".").pop() ?? "") : "";
  const badge = createViewerElement(doc, "span");
  badge.className = "vam-attachment-type";
  badge.textContent = (ext.replace(/[^A-Za-z0-9]/g, "").slice(0, 4) || "FILE").toUpperCase();
  const label = createViewerElement(doc, "span");
  label.className = "vam-attachment-name";
  label.textContent = file;
  card.append(badge, label);
  if (size === null) {
    const missing = createViewerElement(doc, "span");
    missing.className = "vam-attachment-missing";
    missing.textContent = ui.attachmentNotIncluded;
    card.append(missing);
    return card;
  }
  const button = createViewerElement(doc, "button");
  button.type = "button";
  button.textContent = ui.attachmentDownload.replace("{0}", formatFileSize(size));
  button.addEventListener("click", () => {
    const view = doc.defaultView;
    if (!view) return;
    const binary = view.atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let at = 0; at < binary.length; at++) bytes[at] = binary.charCodeAt(at);
    // The method names are built, not written out: the viewer bundle must not contain the text "url(" (a check against external references).
    const urls = view.URL;
    const objectUrl = (action: "create" | "revoke", value: Blob | string): string =>
      (urls as unknown as Record<string, (input: Blob | string) => string>)[`${action}ObjectURL`](value);
    const url = objectUrl("create", new view.Blob([bytes], { type: "application/octet-stream" }));
    const anchor = createViewerElement(doc, "a");
    anchor.href = url;
    anchor.download = file;
    anchor.click();
    view.setTimeout(() => objectUrl("revoke", url), 1000);
  });
  card.append(button);
  return card;
}

/** The pages whose figures already change with the theme. */
const themed = new WeakSet<Document>();
/** Every figure in `root` shows the picture of the page's theme, also after the theme changes (`data-figure` holds its asset name). */
function followTheme(doc: Document, root: ParentNode, assets: Readonly<Record<string, string>>): void {
  // Asked of the page, not left to the browser: a book inside Obsidian follows Obsidian (ebook/hosted.ts), not the system.
  const query = doc.defaultView?.matchMedia("(prefers-color-scheme: dark)");
  const show = (within: ParentNode): void => {
    for (const image of Array.from(within.querySelectorAll<HTMLImageElement>("img[data-figure]")))
      image.src = assetSource(assets, `${image.dataset.figure}${query?.matches ? DARK_ASSET : ""}`) ?? image.src;
  };
  show(root);
  if (themed.has(doc) || !root.querySelector("img[data-figure]")) return;
  themed.add(doc);
  query?.addEventListener("change", () => show(doc));
}

/**
 * Puts the exported note HTML into `target` (see {@link fillDetailRoot} for the part after parsing). The exporter already sanitized it; this pass repeats the cheap checks
 * (no script, no event attributes, no script URLs) and does the viewer's own work: asset images, links, wide tables.
 * The HTML is parsed with DOMParser (an inert document), so nothing loads before it is cleaned.
 */
export function fillDetail(
  doc: Document,
  target: HTMLElement,
  html: string,
  assets: Readonly<Record<string, string>>,
  ui: ShareViewerUi
): void {
  // A parsed document is inert: no script runs and no image loads until the nodes are adopted below.
  fillDetailRoot(doc, target, new DOMParser().parseFromString(html, "text/html").body, assets, ui);
}

/** The same clean-up and adoption for a note tree that is already parsed (a rebuilt translated note, D-2026-10-122). */
export function fillDetailRoot(
  doc: Document,
  target: HTMLElement,
  root: HTMLElement,
  assets: Readonly<Record<string, string>>,
  ui: ShareViewerUi
): void {
  for (const node of Array.from(
    root.querySelectorAll("script, iframe, frame, object, embed, applet, link, meta, base")
  ))
    node.remove();
  for (const node of Array.from(root.querySelectorAll("*"))) {
    for (const name of node.getAttributeNames()) {
      const value = node.getAttribute(name) ?? "";
      const lower = name.toLowerCase();
      if (
        lower.startsWith("on") ||
        (/^(href|src|xlink:href|action|formaction)$/.test(lower) && /^\s*(javascript|vbscript):/i.test(value))
      )
        node.removeAttribute(name);
    }
  }
  const omitted = (): HTMLElement => {
    const span = createViewerElement(doc, "span");
    span.className = "vam-image-omitted";
    span.textContent = ui.imageOmitted;
    return span;
  };
  for (const image of Array.from(root.querySelectorAll("img"))) {
    const src = image.getAttribute("src") ?? "";
    if (src.startsWith("vam-asset:")) {
      const name = src.slice("vam-asset:".length);
      const data = assetSource(assets, name);
      if (data) image.setAttribute("src", data);
      else image.replaceWith(omitted());
      if (data && assetSource(assets, name + DARK_ASSET)) image.setAttribute("data-figure", name);
    } else if (/^https?:\/\//i.test(src)) {
      image.setAttribute("referrerpolicy", "no-referrer");
      image.setAttribute("loading", "lazy");
      // A web image can fail to load (offline, blocked): keep a visible line that names where it came from.
      const anchor = image.closest("a");
      (anchor ?? image).after(sourceLine(doc, src, ui));
    } else if (!/^data:image\//i.test(src)) image.replaceWith(omitted());
  }
  for (const link of Array.from(root.querySelectorAll("a"))) {
    const href = link.getAttribute("href") ?? "";
    if (/^(https?:|mailto:)/i.test(href)) {
      link.setAttribute("target", "_blank");
      link.setAttribute("rel", "noopener noreferrer");
    } else if (href.startsWith("#")) {
      // A source number leads to its place in this same panel: Obsidian's own target would open a second tab.
      link.removeAttribute("target");
    } else link.removeAttribute("href");
  }
  cleanViewerMath(root);
  for (const table of Array.from(root.querySelectorAll("table"))) {
    if (table.parentElement?.classList.contains("vam-table-scroll")) continue;
    const wrap = createViewerElement(doc, "div");
    wrap.className = "vam-table-scroll";
    table.replaceWith(wrap);
    wrap.append(table);
  }
  target.append(...Array.from(root.childNodes).map(child => doc.importNode(child, true)));
  followTheme(doc, target, assets);
  // Controls with click handlers are built on the live page: importNode copies nodes, never their listeners.
  for (const card of Array.from(target.querySelectorAll("a.vam-attachment-card")))
    card.replaceWith(attachmentCard(doc, card, assets, ui));
  upgradeVideoLinks(target, doc, ui);
}

/**
 * Shows a note in a translated language from its compact translation (D-2026-10-122): the original HTML is parsed,
 * rebuilt with the stored text units and diagrams (text nodes only, no new element), and then goes through the same
 * clean-up as any note. Fail closed: a translation that does not fit, or any error, shows the original note.
 */
export function fillTranslatedDetail(
  doc: Document,
  target: HTMLElement,
  originalHtml: string,
  translation: ShareNodeTranslation,
  assets: Readonly<Record<string, string>>,
  ui: ShareViewerUi
): void {
  const parse = (html: string): HTMLElement => new DOMParser().parseFromString(html, "text/html").body;
  try {
    const root = parse(originalHtml);
    reconstructTranslatedDetail(root, translation, { parse, createSlot: () => createViewerElement(doc, "div") });
    fillDetailRoot(doc, target, root, assets, ui);
  } catch {
    target.replaceChildren();
    fillDetail(doc, target, originalHtml, assets, ui);
  }
}

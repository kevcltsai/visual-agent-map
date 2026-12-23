import { serializeShareJson, type SharePayload } from "./share-format";
import type { ShareViewerUi } from "./share-viewer-ui";
import { shareViewerUiExtras } from "./share-viewer-text";
import type { EbookPayload } from "./share-ebook-format";
import { ebookViewerUiExtras, type EbookViewerUi } from "./share-ebook-text";
import type { ReaderStart } from "./book-reader-page";
import {
  BOOK_HOSTED_JS,
  SHARE_EBOOK_CSS,
  SHARE_EBOOK_JS,
  SHARE_VIEWER_CSS,
  SHARE_VIEWER_JS
} from "./viewer-bundle.generated";
import AGPL_LICENSE_TEXT from "../../LICENSES/AGPL-3.0-only.txt";
import APACHE_LICENSE_TEXT from "../../LICENSES/Apache-2.0.txt";
import { DISTRIBUTION_IS_RELEASE, DISTRIBUTION_VERSION } from "../../core/distribution";

/**
 * Meta policy of every shared file: nothing is fetched except pictures (data: images, and the web pictures a note links),
 * frames only of YouTube's no-cookie player (after a click), no forms or connections, and no `eval`. The inline script and style are the file's own.
 */
const CONTENT_SECURITY_POLICY =
  "default-src 'none'; img-src data: https:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-src https://www.youtube-nocookie.com https://www.facebook.com https://www.instagram.com";
const CORRESPONDING_SOURCE_URL = `https://github.com/kevcltsai/visual-agent-map/releases/download/${DISTRIBUTION_VERSION}/visual-agent-map-${DISTRIBUTION_VERSION}-source.tar.gz`;
// A reader sees no build-channel wording: an unreleased build names its version like a release does.
const SOURCE_LABEL = `Corresponding Source for ${DISTRIBUTION_IS_RELEASE ? "release" : "version"} ${DISTRIBUTION_VERSION}`;

const escapeText = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** JSON for a `<script type="application/json">` block: every `<` escaped (see serializeShareJson). */
const jsonForScript = (value: unknown): string =>
  JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");

const LICENSE_NOTICE_STYLE =
  "<style>#vam-license-notice{position:fixed;inset-inline-start:8px;inset-block-end:8px;z-index:2147483647;box-sizing:border-box;max-width:calc(100vw - 16px);color:CanvasText;font:10px/1.25 system-ui,sans-serif;overflow-wrap:anywhere}#vam-license-notice summary{width:fit-content;padding:2px 8px;border:1px solid GrayText;border-radius:999px;background:Canvas;cursor:pointer;list-style:none;opacity:.7}#vam-license-notice summary::-webkit-details-marker{display:none}#vam-license-notice details[open]{box-sizing:border-box;width:min(560px,calc(100vw - 16px));max-height:60vh;overflow:auto;padding:8px;border:1px solid GrayText;border-radius:8px;background:Canvas}#vam-license-notice details[open] summary{margin-block-end:6px;opacity:1}#vam-license-notice p{margin:0 0 4px}#vam-license-notice pre{white-space:pre-wrap;overflow-wrap:anywhere}</style>";
const LICENSE_FOOTER = [
  '<footer id="vam-license-notice">',
  "<details><summary>License</summary>",
  "<p>Viewer program: AGPL-3.0-only. Copyright © 2026 Kevin Tsai. Your map and media remain your content and are not relicensed by this viewer.</p>",
  `<p>${SOURCE_LABEL}: ${CORRESPONDING_SOURCE_URL}</p>`,
  "<p>This viewer comes with no warranty. You may share it under AGPL-3.0-only; the full license text is below.</p>",
  `<h2>GNU AGPL-3.0-only</h2><pre>${escapeText(AGPL_LICENSE_TEXT)}</pre>`,
  `<h2>Retained Apache License 2.0</h2><pre>${escapeText(APACHE_LICENSE_TEXT)}</pre>`,
  "</details>",
  "</footer>"
];

/**
 * A file with translations carries the interface text of each of its languages inside the same `vam-ui` block (a file
 * without them is unchanged, byte for byte).
 */
function uiBlockFor(ui: ShareViewerUi, languages: readonly string[] | undefined): Record<string, unknown> {
  return languages && languages.length >= 2 ? { ...ui, ...shareViewerUiExtras(languages) } : { ...ui };
}

function buildHtml(
  title: string,
  ui: ShareViewerUi,
  mapJson: string,
  languages?: readonly string[],
  contentLanguage?: string
): string {
  return [
    "<!doctype html>",
    // The page language is the language of the content (the viewer updates it when the reader switches).
    `<html lang="${escapeText(contentLanguage || ui.lang)}">`,
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
    '<meta name="color-scheme" content="light dark">',
    `<meta http-equiv="Content-Security-Policy" content="${CONTENT_SECURITY_POLICY}">`,
    `<title>${escapeText(title)}</title>`,
    `<style>${SHARE_VIEWER_CSS}</style>`,
    LICENSE_NOTICE_STYLE,
    "</head>",
    "<body>",
    '<div id="vam-app"></div>',
    ...LICENSE_FOOTER,
    `<script type="application/json" id="vam-ui">${jsonForScript(uiBlockFor(ui, languages))}</script>`,
    `<script type="application/json" id="vam-map">${mapJson}</script>`,
    `<script>${SHARE_VIEWER_JS}</script>`,
    "</body>",
    "</html>",
    ""
  ].join("\n");
}

/**
 * The whole share file as text: the viewer page with `payload` in `<script type="application/json" id="vam-map">`.
 * Pure: no Obsidian, no I/O. `ui` is the viewer's interface text in the exporter's language (see shareViewerUiFor).
 */
export function renderShareHtml(payload: SharePayload, ui: ShareViewerUi): string {
  const languages = Array.isArray(payload.languages) ? payload.languages : undefined;
  return buildHtml(payload.title, ui, serializeShareJson(payload), languages, payload.contentLanguage);
}

/**
 * Everything in the file except the map payload (page, viewer script and style, interface text). Pass `languages` for a translated file so the extra interface text is scanned too. The leak gate scans
 * this whole text; the payload is scanned field by field with scanPayloadForLeaks.
 */
export function renderShareShell(ui: ShareViewerUi, languages?: readonly string[]): string {
  return buildHtml("", ui, "null", languages, languages?.[0]);
}

/** Reads the payload back out of a share file (the same single block VAM import will read). */
export function parseShareHtml(html: string): unknown {
  const match = /<script type="application\/json" id="vam-map">([\s\S]*?)<\/script>/.exec(html);
  return match ? (JSON.parse(match[1]) as unknown) : undefined;
}

/** The ebook's `vam-ui` block: the viewer and ebook text, and (with two or more languages) every language's own text. */
function ebookUiBlockFor(ui: EbookViewerUi, languages: readonly string[] | undefined): Record<string, unknown> {
  return languages && languages.length >= 2 ? { ...ui, ...ebookViewerUiExtras(languages) } : { ...ui };
}

/** Obsidian decides light or dark there (the reader's `theme-dark` class), not the system. */
const hostedCss = (css: string): string =>
  css
    .replace(/color-scheme:\s*light dark/, "color-scheme: light")
    .replace(
      /@media \(prefers-color-scheme:\s*dark\)\s*\{\s*:root\s*\{/g,
      "@media all { :root.theme-dark { color-scheme: dark;"
    );

function buildEbookHtml(
  title: string,
  ui: EbookViewerUi,
  ebookJson: string,
  languages?: readonly string[],
  contentLanguage?: string,
  hosted?: ReaderStart
): string {
  return [
    "<!doctype html>",
    `<html lang="${escapeText(contentLanguage || ui.lang)}"${hosted ? " data-vam-hosted" : ""}>`,
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
    '<meta name="color-scheme" content="light dark">',
    `<meta http-equiv="Content-Security-Policy" content="${CONTENT_SECURITY_POLICY}">`,
    `<title>${escapeText(title)}</title>`,
    ...(hosted
      ? [`<style>${hostedCss(`${SHARE_EBOOK_CSS}`)}</style>`]
      : [`<style>${SHARE_EBOOK_CSS}</style>`, LICENSE_NOTICE_STYLE]),
    "</head>",
    "<body>",
    '<div id="vam-app"></div>',
    ...(hosted ? [] : LICENSE_FOOTER),
    `<script type="application/json" id="vam-ui">${jsonForScript(ebookUiBlockFor(ui, languages))}</script>`,
    `<script type="application/json" id="vam-ebook">${ebookJson}</script>`,
    ...(hosted
      ? [
          `<script type="application/json" id="vam-hosted">${jsonForScript(hosted)}</script>`,
          `<script>${BOOK_HOSTED_JS}</script>`
        ]
      : []),
    `<script>${SHARE_EBOOK_JS}</script>`,
    "</body>",
    "</html>",
    ""
  ].join("\n");
}

/** The JSON of an ebook payload for its `<script type="application/json">` block (every `<` escaped). */
export const serializeEbookJson = (payload: EbookPayload): string => jsonForScript(payload);

/**
 * The whole ebook file as text: the reader page with `payload` in `<script type="application/json" id="vam-ebook">`.
 * Pure like {@link renderShareHtml}. The file holds no map program, style or data.
 */
export function renderEbookHtml(payload: EbookPayload, ui: EbookViewerUi): string {
  const languages = Array.isArray(payload.languages) ? payload.languages : undefined;
  return buildEbookHtml(payload.title, ui, serializeEbookJson(payload), languages, payload.contentLanguage);
}

/** The same book for its owner to read inside VAM: nothing is written to a file, so it carries no licence or colophon. */
export function renderHostedEbookHtml(payload: EbookPayload, ui: EbookViewerUi, hosted: ReaderStart): string {
  return buildEbookHtml(payload.title, ui, serializeEbookJson(payload), undefined, payload.contentLanguage, hosted);
}

/** Everything in the ebook file except the book itself (page, reader script and style, interface text); the leak gate scans it whole. */
export function renderEbookShell(ui: EbookViewerUi, languages?: readonly string[]): string {
  return buildEbookHtml("", ui, "null", languages, languages?.[0]);
}

// Writes a demo share file from a fixture payload, with no Obsidian: the same renderShareHtml the plugin uses.
// Usage: node scripts/make-share-demo.mjs --out <file.html> [--lang en|zh-TW|zh-CN] [--payload <payload.json>]
//        [--book read|map]   (marks the payload as an illustrated book that opens on the reading page or the mind map)
//        [--kind figures|atlas]   (with --ebook: the book's kind, as the exporter writes it for a 圖解書 or 圖集 run)
//        [--own-covers <card ids>]   (with --ebook: the cards whose cover the owner chose, comma-separated)
//        [--ebook]   (writes the ebook file instead: the payload projected by toEbookPayload, rendered by renderEbookHtml)
//        [--translate en,ja,zh-TW --content-language fr [--default-language ja]]
// With --translate the demo adds fake translations (each text prefixed "[<language>] ") through attachTranslations, to try
// the viewer's language menu without any AI; --content-language says which language the original text is in.
// The payload already holds its detailHtml (see tests/fixtures/sharing/viewer-payload.json).
import { build } from "esbuild";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { isReleaseBuild } from "./release-channel.mjs";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const out = option("out");
const lang = option("lang", "en");
const payloadPath = option("payload", path.join(root, "tests/fixtures/sharing/viewer-payload.json"));
if (!out) throw new Error("Usage: node scripts/make-share-demo.mjs --out <file.html> [--lang en|zh-TW|zh-CN] [--payload <file>]");
if (!["en", "zh-TW", "zh-CN"].includes(lang)) throw new Error(`Unsupported --lang ${lang}`);

const bundled = await build({
  stdin: {
    contents: [
      'export { renderShareHtml } from "./experiences/sharing/share-html";',
      'export { shareViewerUiFor } from "./experiences/sharing/share-viewer-text";',
      'export { attachTranslations } from "./experiences/sharing/share-build";',
      'export { renderEbookHtml } from "./experiences/sharing/share-html";',
      'export { toEbookPayload } from "./experiences/sharing/share-ebook-format";',
      'export { ebookViewerUiFor } from "./experiences/sharing/share-ebook-text";'
    ].join("\n"),
    resolveDir: root,
    loader: "ts"
  },
  bundle: true,
  write: false,
  platform: "node",
  format: "cjs",
  loader: { ".md": "text", ".txt": "text" },
  define: { __VAM_RELEASE_BUILD__: isReleaseBuild() ? "true" : "false" },
  external: ["obsidian"],
  logLevel: "warning"
});
const module = { exports: {} };
const forbidRequire = () => {
  throw new Error("The share renderer must not require anything.");
};
vm.runInNewContext(bundled.outputFiles[0].text, { module, exports: module.exports, require: forbidRequire, TextDecoder });
const { renderShareHtml, shareViewerUiFor, attachTranslations, renderEbookHtml, toEbookPayload, ebookViewerUiFor } =
  module.exports;

const payload = JSON.parse(readFileSync(payloadPath, "utf8"));
payload.language = lang;
const book = option("book", "");
if (book) {
  if (!["read", "map"].includes(book)) throw new Error(`Unsupported --book ${book}`);
  payload.book = { open: book };
}
let shared = payload;
const translate = option("translate", "")
  .split(",")
  .map(item => item.trim())
  .filter(Boolean);
if (translate.length) {
  const contentLanguage = option("content-language", payload.language);
  const defaultLanguage = option("default-language", undefined);
  const pieces = translate.map(language => ({
    language,
    piece: {
      top: { title: `[${language}] ${payload.title}` },
      nodes: Object.fromEntries(
        payload.nodes.map(node => [
          node.id,
          {
            title: `[${language}] ${node.title}`,
            summary: node.summary ? `[${language}] ${node.summary}` : "",
            ...(node.reason ? { reason: `[${language}] ${node.reason}` } : {}),
            ...(node.detailHtml ? { detailHtml: `<p>[${language}] translated note</p>${node.detailHtml}` } : {})
          }
        ])
      )
    }
  }));
  shared = attachTranslations(payload, { contentLanguage, pieces, defaultLanguage });
}
const ebook = args.includes("--ebook");
const html = ebook
  ? renderEbookHtml(
      toEbookPayload(shared, undefined, option("kind", undefined), new Set(option("own-covers", "").split(","))),
      ebookViewerUiFor(lang)
    )
  : renderShareHtml(shared, shareViewerUiFor(lang));
mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
writeFileSync(out, html);
process.stdout.write(`${path.resolve(out)} (${html.length} bytes, ${lang}${ebook ? ", ebook" : ""})\n`);

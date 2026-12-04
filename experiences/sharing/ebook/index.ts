// Entry of the ebook reader (S3 stub): reads the `vam-ebook` payload and the `vam-ui` text and shows the title. The
// reader proper (book.ts, main.ts, ebook.css) comes with S4-S6. Must not import viewer/main.ts, reading.ts,
// layouts/* or map-*: the ebook file carries no map code. Types come from the plugin side by `import type` only.
import { createViewerElement } from "../viewer/dom";
import type { EbookPayload } from "../share-ebook-format";
import type { EbookViewerUi } from "../share-ebook-text";

function readJson<T>(id: string): T | null {
  const element = document.getElementById(id);
  if (!element || !element.textContent) return null;
  try {
    return JSON.parse(element.textContent) as T;
  } catch {
    return null;
  }
}

const book = readJson<EbookPayload>("vam-ebook");
const ui = readJson<EbookViewerUi>("vam-ui");
const app = document.getElementById("vam-app");
if (app && book && book.format === "vam-ebook") {
  document.documentElement.lang = book.contentLanguage || ui?.lang || document.documentElement.lang;
  const heading = createViewerElement(document, "h1", "eb-title");
  heading.textContent = book.title;
  app.appendChild(heading);
}

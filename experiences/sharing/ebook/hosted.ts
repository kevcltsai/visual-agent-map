/**
 * Runs before the ebook reader when its owner reads the book inside VAM (book-reader-page.ts): the page sits in a sandboxed frame, so
 * this stands in for its storage and for Obsidian's light or dark, and answers the view's question which chapter is on screen.
 * Built into BOOK_HOSTED_JS (scripts/build-viewer.mjs); a shared file never carries it.
 */
import { READER_CHANNEL, READER_SHORTCUTS, type ReaderMessage, type ReaderStart } from "../book-reader-page";
import type { EbookViewerUi } from "../share-ebook-text";

const { memory, dark } = JSON.parse(document.getElementById("vam-hosted")?.textContent ?? "") as ReaderStart;
const tell = (message: ReaderMessage): void => window.parent.postMessage({ channel: READER_CHANNEL, ...message }, "*");

// The place is kept per book, not per build of the page: the reader's own names carry the build's time.
const kept = new Map(Object.entries(memory));
const short = (key: string): string =>
  key.startsWith("vam-read-pos:") ? "pos" : key.startsWith("vam-read-page:") ? "page" : key;
Object.defineProperty(window, "localStorage", {
  value: {
    getItem: (key: string) => kept.get(short(key)) ?? null,
    setItem: (key: string, value: string) => {
      // While the tab is hidden the page has no size, and no place in it means anything.
      if (!window.innerHeight || kept.get(short(key)) === value) return;
      kept.set(short(key), value);
      tell({ type: "keep", key: short(key), value });
    }
  }
});

let isDark = dark;
const themeListeners = new Set<() => void>();
const systemQuery = window.matchMedia.bind(window) as typeof window.matchMedia;
window.matchMedia = ((query: string) =>
  query.includes("prefers-color-scheme")
    ? {
        get matches() {
          return isDark === query.includes("dark");
        },
        addEventListener: (_: string, listener: () => void) => themeListeners.add(listener)
      }
    : systemQuery(query)) as typeof window.matchMedia;

/** The chapter on screen: the paged book remembers it; in the 圖集 it is the page shown, or the section at the middle of the screen. */
function chapterOnScreen(): string {
  const book = document.querySelector(".eb");
  if (book) return book.classList.contains("is-front") ? "" : (kept.get("pos") ?? "");
  const sections = Array.from(document.querySelectorAll("main > section"));
  let at = sections.findIndex(section => section.matches(".at-paged > .at-on"));
  if (at < 0)
    sections.forEach((section, n) => section.getBoundingClientRect().top < window.innerHeight / 2 && (at = n));
  // A long chapter goes on in sections without a name of their own.
  while (at >= 0 && !sections[at].id) at -= 1;
  return sections[at]?.id ?? "";
}

let backOnScreen = (): void => undefined;

window.addEventListener("load", () => {
  if (document.querySelector(".eb")) return addTurns();
  // The 圖集 has no memory of its own place: it is kept here, and gone to as if by a link.
  const place = kept.get("pos");
  if (place) location.hash = place;
  let timer = 0;
  let top = window.scrollY;
  const keepPlace = (): void => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (!document.body.clientHeight) return;
      top = window.scrollY;
      window.localStorage.setItem("pos", chapterOnScreen());
    }, 300);
  };
  // A hidden tab forgets how far its page was scrolled.
  backOnScreen = () => {
    window.clearTimeout(timer);
    window.scrollTo(0, top);
  };
  // In a frame made from text, "#chapter" leads out of the page: the address inside it is set instead.
  window.addEventListener("click", event => {
    const link = event.target instanceof Element ? event.target.closest('a[href^="#"]') : null;
    if (!link) return;
    event.preventDefault();
    location.hash = link.getAttribute("href") ?? "";
  });
  for (const type of ["scroll", "click", "keyup"]) window.addEventListener(type, keepPlace, { passive: true });
});

/** The page as a maker of plain elements: Obsidian's own helpers do not exist in the frame. */
const page: { createElement<K extends keyof HTMLElementTagNameMap>(tag: K): HTMLElementTagNameMap[K] } = document;

/** Two arrows beside the page number: with a mouse, nothing else on the page says how to turn it. */
function addTurns(): void {
  const { atlasPrevious, atlasNext } = JSON.parse(
    document.getElementById("vam-ui")?.textContent ?? ""
  ) as EbookViewerUi;
  const turns = page.createElement("nav");
  turns.className = "eb-turns";
  const turn = (key: string, sign: string, label: string): void => {
    const button = page.createElement("button");
    button.type = "button";
    button.textContent = sign;
    button.setAttribute("aria-label", label);
    button.addEventListener("click", event => {
      event.stopPropagation();
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    });
    turns.append(button);
  };
  turn("ArrowLeft", "‹", atlasPrevious);
  turn("ArrowRight", "›", atlasNext);
  document.querySelector(".eb-folio")?.after(turns);
}

window.addEventListener("message", event => {
  const data = event.data as { channel?: unknown; type?: unknown; dark?: unknown } | null;
  // The sender is not checked: for a tab in a window of its own it is Obsidian's main window, not the parent. All three messages are harmless.
  if (data?.channel !== READER_CHANNEL) return;
  if (data.type === "where") tell({ type: "where", id: chapterOnScreen() });
  if (data.type === "shown") backOnScreen();
  if (data.type === "theme") {
    isDark = data.dark === true;
    themeListeners.forEach(listener => listener());
  }
});

// A frame keeps every key to itself: the few shortcuts that move between tabs go on to Obsidian.
window.addEventListener("keydown", event => {
  if (event.defaultPrevented || event.altKey || !(event.metaKey || event.ctrlKey)) return;
  if (!READER_SHORTCUTS.includes(event.key.toLowerCase())) return;
  event.preventDefault();
  const { key, code, metaKey: meta, ctrlKey: ctrl, shiftKey: shift } = event;
  tell({ type: "key", key, code, meta, ctrl, shift });
});

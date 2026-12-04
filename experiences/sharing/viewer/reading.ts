import type { ShareViewerUi } from "../share-viewer-ui";

/** One row of the book's outline: the cover (first), then every topic in outline order. `number` is set only on a direct child of the root. */
export interface ReadingEntry {
  id: string;
  title: string;
  summary: string;
  number: number | null;
  /** The chapter a deeper topic belongs to (for the small line above its title). */
  parent: { number: number; title: string } | null;
  depth: number;
}

/** What the reading page needs from the viewer; it never reads the payload itself. */
export interface ReadingHost {
  doc: Document;
  make: <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => HTMLElementTagNameMap[K];
  icon: (name: string) => SVGElement;
  ui: () => ShareViewerUi;
  bookTitle: () => string;
  entries: () => ReadingEntry[];
  /** Fills the note through the viewer's one note renderer; false when the topic has no note. */
  fillNote: (container: HTMLElement, id: string) => boolean;
  languages: () => Array<{ code: string; label: string }>;
  language: () => string;
  /** The "translated by AI" line, or "" when the original is on screen. */
  translation: () => string;
  installUrl: string;
  onLanguage: (code: string) => void;
  onMap: () => void;
  isNarrow: () => boolean;
  /** The last chapter the reader was on, and the text size they chose (raw stored strings, null when nothing is stored or storage is blocked). */
  savedPlace: () => string | null;
  savePlace: (id: string) => void;
  savedScale: () => string | null;
  saveScale: (value: string) => void;
}

export interface Reading {
  root: HTMLElement;
  /** Rebuilds the text, keeping the chapter the reader is on. */
  render: () => void;
  /** Jumps to a topic's section and moves focus to its heading. */
  show: (id: string, focus?: boolean) => void;
  currentId: () => string;
  setVisible: (visible: boolean) => void;
  /** Puts the page back where the reader left it before the map; false when there is no place saved. */
  restore: (focus?: boolean) => boolean;
  /** Shuts the Aa menu or the contents drawer (phone width); true when one was open. */
  closeDrawer: (restoreFocus?: boolean) => boolean;
  /** Where the viewer puts the license while the book is on screen. */
  licenseSlot: HTMLElement;
  onResize: () => void;
}

const fill = (template: string, value: string | number): string => template.replace("{0}", String(value));
/** A section counts as the current one once its top is within this many pixels of the bottom of the sticky bar. */
const TOP_SLACK = 24;
/** Heading texts that name a Sources section: the sources names the book pipeline writes (zh-TW, zh-CN, en), with or without a closing colon. */
const SOURCES_HEADING = /^(?:來源|来源|出處|出处|參考資料|参考资料|sources?|references?)\s*[：:]?$/i;
/** The four text sizes of the Aa menu: the multiplier and the interface text that names it. */
const SCALES = [
  { value: "0.9", key: "sizeSmall" },
  { value: "1", key: "sizeStandard" },
  { value: "1.15", key: "sizeLarge" },
  { value: "1.3", key: "sizeXLarge" }
] as const;

export function createReading(host: ReadingHost): Reading {
  const { doc, make } = host;
  const root = make("div", "vam-read");
  root.hidden = true;
  const bar = make("header", "vam-read-bar");
  const menuButton = make("button", "vam-read-menu");
  menuButton.type = "button";
  menuButton.append(host.icon("list"));
  menuButton.setAttribute("aria-controls", "vam-read-toc");
  menuButton.setAttribute("aria-expanded", "false");
  const barTitle = make("span", "vam-read-current");
  const languageSelect = make("select", "vam-read-lang");
  const mapButton = make("button", "vam-read-map");
  mapButton.type = "button";
  const barInstall = make("a", "vam-read-bar-install");
  barInstall.href = host.installUrl;
  barInstall.target = "_blank";
  barInstall.rel = "noopener noreferrer";
  const scaleButton = make("button", "vam-read-scale", "Aa");
  scaleButton.type = "button";
  scaleButton.setAttribute("aria-haspopup", "menu");
  scaleButton.setAttribute("aria-controls", "vam-read-scale-menu");
  scaleButton.setAttribute("aria-expanded", "false");
  const scaleMenu = make("div", "vam-read-scale-menu");
  scaleMenu.id = "vam-read-scale-menu";
  scaleMenu.setAttribute("role", "menu");
  scaleMenu.hidden = true;
  bar.append(menuButton, barTitle, languageSelect, mapButton, scaleButton, scaleMenu, barInstall);
  const body = make("div", "vam-read-body");
  const toc = make("nav", "vam-read-toc");
  toc.id = "vam-read-toc";
  // The page itself scrolls (the document); this box only lays the column out beside the contents.
  const scroll = make("div", "vam-read-scroll");
  const column = make("div", "vam-read-column");
  scroll.append(column);
  body.append(toc, scroll);
  root.append(bar, body);
  const licenseSlot = make("div", "vam-read-license");

  let current = "";
  /** Set by a jump: while the scroll position is still where the jump put it, that section stays the current one (the last section may be too short to reach the top). */
  let jump: { id: string; top: number; bottom: boolean } | null = null;
  let dirty = true;
  /** Where the page was when the map covered it. */
  let savedTop: number | null = null;
  const view = doc.defaultView ?? window;
  const page = (): Element => doc.scrollingElement ?? doc.documentElement;
  /** Document y that puts a section right under the sticky bar. */
  /** The page is scrolled as far as it goes. */
  const atBottom = (): boolean => page().scrollTop + page().clientHeight >= page().scrollHeight - 2;
  const sectionY = (el: HTMLElement): number => el.getBoundingClientRect().top + page().scrollTop - bar.offsetHeight;
  /** The chapter to offer on the cover as "continue reading". */
  let resume: string | null = null;
  let resumeButton: HTMLButtonElement | null = null;
  let scale = "1";
  let scaleItems: HTMLElement[] = [];
  let frame = 0;
  let sections: Array<{ id: string; el: HTMLElement; heading: HTMLElement }> = [];
  let tocItems: Array<{ id: string; item: HTMLElement }> = [];
  let entryList: ReadingEntry[] = [];

  const setDrawer = (open: boolean): void => {
    toc.classList.toggle("is-open", open);
    menuButton.setAttribute("aria-expanded", String(open));
  };
  const drawerOpen = (): boolean => toc.classList.contains("is-open");

  const titleOf = (id: string): string => entryList.find(entry => entry.id === id)?.title ?? "";

  const validId = (id: string | null | undefined): string | null =>
    id && host.entries().some(entry => entry.id === id) ? id : null;
  /** The chapter goes into the address (replaced, not added to the history) and into storage; the cover only clears the hash. */
  function remember(): void {
    const cover = entryList[0]?.id;
    const next = current && current !== cover ? `#${encodeURIComponent(current)}` : "";
    if (view.location.hash !== next) {
      try {
        view.history.replaceState(view.history.state, "", view.location.pathname + view.location.search + next);
      } catch {
        /* a frame that may not touch its address: the reader just keeps the stored place */
      }
    }
    if (next) {
      resume = current;
      host.savePlace(current);
    }
  }
  function updateResume(): void {
    if (!resumeButton) return;
    const show = resume !== null && resume !== current && resume !== entryList[0]?.id;
    resumeButton.hidden = !show;
    if (show && resume) resumeButton.textContent = fill(host.ui().continueReading, titleOf(resume));
  }

  function markCurrent(): void {
    if (!root.hidden) remember();
    updateResume();
    barTitle.textContent = current === entryList[0]?.id ? host.bookTitle() : titleOf(current);
    for (const { id, item } of tocItems) {
      if (id === current) item.setAttribute("aria-current", "true");
      else item.removeAttribute("aria-current");
    }
    const active = toc.querySelector<HTMLElement>('[aria-current="true"]');
    if (active && toc.clientHeight) {
      if (active.offsetTop < toc.scrollTop) toc.scrollTop = active.offsetTop;
      else if (active.offsetTop + active.offsetHeight > toc.scrollTop + toc.clientHeight)
        toc.scrollTop = active.offsetTop + active.offsetHeight - toc.clientHeight;
    }
  }

  function computeCurrent(): string {
    // A section too short to reach the bar (the end of the book) stays the current one while the page is still at its end.
    if (jump && (Math.abs(page().scrollTop - jump.top) < 2 || (jump.bottom && atBottom()))) return jump.id;
    jump = null;
    const limit = bar.getBoundingClientRect().bottom + TOP_SLACK;
    let found = sections[0]?.id ?? "";
    for (const section of sections) {
      if (section.el.getBoundingClientRect().top <= limit) found = section.id;
      else break;
    }
    return found;
  }
  function update(): void {
    frame = 0;
    if (root.hidden) return;
    const id = computeCurrent();
    if (id === current) return;
    current = id;
    markCurrent();
  }
  view.addEventListener("scroll", () => {
    if (!frame && !root.hidden) frame = view.requestAnimationFrame(update);
  });

  function scrollToSection(id: string): HTMLElement | null {
    const section = sections.find(item => item.id === id);
    if (!section) return null;
    page().scrollTop = Math.floor(sectionY(section.el)); // never past the section's top: the heading stays clear of the bar
    const tucked = section.el.getBoundingClientRect().top - bar.getBoundingClientRect().bottom;
    if (tucked < 0) page().scrollTop -= Math.ceil(-tucked); // a touch browser may settle a pixel further down
    jump = { id, top: page().scrollTop, bottom: atBottom() };
    current = id;
    markCurrent();
    return section.heading;
  }

  function show(id: string, focus = true): void {
    if (root.hidden) return;
    if (dirty) build();
    const heading = scrollToSection(id);
    if (host.isNarrow()) setDrawer(false);
    if (focus) heading?.focus({ preventScroll: true });
  }

  function tocList(entries: ReadingEntry[], cls: string, withCover: boolean): HTMLElement {
    const list = make("ul", cls);
    for (const entry of entries.slice(withCover ? 0 : 1)) {
      const row = make("li");
      const item = make("button", `vam-read-toc-item${entry.number === null ? " is-sub" : ""}`);
      item.type = "button";
      item.style.setProperty("--depth", String(Math.max(0, entry.depth - 1)));
      if (entry.number !== null) item.append(make("span", "vam-read-toc-n", String(entry.number)));
      item.append(make("span", "vam-read-toc-t", entry === entries[0] ? host.bookTitle() : entry.title));
      item.dataset.readId = entry.id;
      item.addEventListener("click", () => show(entry.id));
      row.append(item);
      list.append(row);
      tocItems.push({ id: entry.id, item });
    }
    return list;
  }

  /** What the reading page adds to a rendered note: folded Sources sections and pictures that open full screen. */
  function decorate(note: HTMLElement): void {
    foldSources(note);
    for (const image of Array.from(note.querySelectorAll("img"))) {
      if (image.closest("a")) continue; // a picture that is a link keeps its link
      const ui = host.ui();
      image.setAttribute("role", "button");
      image.tabIndex = 0;
      image.setAttribute("aria-label", image.alt ? `${ui.enlargeImage}: ${image.alt}` : ui.enlargeImage);
      image.addEventListener("click", () => openPicture(image));
      image.addEventListener("keydown", event => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        openPicture(image);
      });
    }
  }
  /** A heading that names a Sources section (the names the book pipeline writes, in any of its languages) is folded with its entries into a details element. */
  function foldSources(note: HTMLElement): void {
    const level = (el: Element): number => (/^H[1-6]$/.test(el.tagName) ? Number(el.tagName[1]) : 0);
    for (const head of Array.from(note.children)) {
      if (!level(head) || !SOURCES_HEADING.test((head.textContent ?? "").trim())) continue;
      const body: Element[] = [];
      for (let el = head.nextElementSibling; el && /^[OU]L$/.test(el.tagName); el = el.nextElementSibling)
        body.push(el); // only the lists right after the heading; the first other element ends the section
      const count = body.reduce((sum, el) => sum + el.children.length, 0);
      if (!count) continue; // nothing recognisable as entries: leave the section as it is
      const details = make("details", "vam-read-sources");
      details.append(make("summary", "vam-read-sources-summary", fill(host.ui().sourcesCount, count)), ...body);
      head.replaceWith(details);
    }
  }

  // ---- a picture opened full screen
  let box: HTMLElement | null = null;
  let boxPicture: HTMLImageElement;
  let boxCaption: HTMLElement;
  let boxClose: HTMLButtonElement;
  let boxOpener: HTMLElement | null = null;
  let boxScroll = 0;
  const boxOpen = (): boolean => box !== null && !box.hidden;
  function closePicture(): void {
    if (!box || box.hidden) return;
    box.hidden = true;
    doc.documentElement.classList.remove("vam-lightbox-open");
    page().scrollTop = boxScroll; // a touch browser may ignore the scroll lock; the page stays where it was
    boxPicture.removeAttribute("src");
    const back = boxOpener;
    boxOpener = null;
    if (back?.isConnected) back.focus({ preventScroll: true });
  }
  function openPicture(image: HTMLImageElement): void {
    if (!box) {
      const frame = make("div", "vam-read-lightbox");
      frame.hidden = true;
      frame.setAttribute("role", "dialog");
      frame.setAttribute("aria-modal", "true");
      boxClose = make("button", "vam-read-lightbox-close");
      boxClose.type = "button";
      boxPicture = make("img");
      boxPicture.setAttribute("referrerpolicy", "no-referrer");
      const figure = make("div", "vam-read-lightbox-figure");
      figure.append(boxPicture);
      boxCaption = make("p", "vam-read-lightbox-caption");
      frame.append(figure, boxCaption, boxClose);
      frame.addEventListener("click", event => {
        if (event.target !== boxPicture && event.target !== boxCaption) closePicture();
      });
      frame.addEventListener("keydown", event => {
        if (event.key === "Tab") {
          event.preventDefault();
          boxClose.focus({ preventScroll: true });
        }
      });
      doc.addEventListener(
        "keydown",
        event => {
          if (event.key !== "Escape" || !boxOpen()) return;
          event.preventDefault();
          event.stopPropagation();
          closePicture();
        },
        true
      );
      root.append(frame);
      box = frame;
    }
    const caption = image.closest("figure")?.querySelector("figcaption")?.textContent?.trim() || image.alt.trim();
    boxClose.textContent = host.ui().close;
    boxPicture.alt = image.alt;
    boxPicture.src = image.currentSrc || image.src;
    boxCaption.textContent = caption;
    boxCaption.hidden = !caption;
    box.setAttribute("aria-label", caption || host.ui().enlargeImage);
    boxOpener = image;
    boxScroll = page().scrollTop;
    box.hidden = false;
    doc.documentElement.classList.add("vam-lightbox-open");
    boxClose.focus({ preventScroll: true });
  }

  function build(): void {
    dirty = false;
    const ui = host.ui();
    const entries = host.entries();
    entryList = entries;
    const cover = entries[0];
    sections = [];
    tocItems = [];
    // Interface text of the bar.
    mapButton.textContent = ui.mindMap;
    menuButton.setAttribute("aria-label", ui.outline);
    menuButton.title = ui.outline;
    barInstall.textContent = ui.install;
    scaleButton.setAttribute("aria-label", ui.fontSize);
    scaleButton.title = ui.fontSize;
    scaleMenu.setAttribute("aria-label", ui.fontSize);
    scaleMenu.replaceChildren();
    scaleItems = SCALES.map(({ value, key }) => {
      const item = make("button", "vam-read-scale-item", ui[key]);
      item.type = "button";
      item.setAttribute("role", "menuitemradio");
      item.dataset.scale = value;
      item.tabIndex = -1;
      item.addEventListener("click", () => chooseScale(value));
      scaleMenu.append(item);
      return item;
    });
    markScale();
    toc.setAttribute("aria-label", ui.outline);
    const languages = host.languages();
    languageSelect.replaceChildren();
    languageSelect.hidden = languages.length < 2;
    for (const language of languages) {
      const option = make("option", undefined, language.label);
      option.value = language.code;
      languageSelect.append(option);
    }
    languageSelect.value = host.language();
    languageSelect.setAttribute("aria-label", ui.language);
    languageSelect.title = ui.language;
    // Contents: the drawer or side column (cover first), and on a phone the same list again under the cover.
    toc.replaceChildren(tocList(entries, "vam-read-toc-list", true));
    const chapters = entries.filter(entry => entry.number !== null).length;
    column.replaceChildren();
    if (!cover) return;
    const coverEl = make("section", "vam-read-section vam-read-cover");
    const heading = make("h1", "vam-read-title", host.bookTitle());
    heading.tabIndex = -1;
    coverEl.append(heading);
    if (cover.summary.trim()) coverEl.append(make("p", "vam-read-summary", cover.summary));
    if (chapters) coverEl.append(make("p", "vam-read-count", fill(ui.chapterCount, chapters)));
    resume = validId(resume ?? host.savedPlace());
    resumeButton = make("button", "vam-read-resume");
    resumeButton.type = "button";
    resumeButton.hidden = true;
    resumeButton.addEventListener("click", () => {
      if (resume) show(resume);
    });
    coverEl.append(resumeButton);
    const note = host.translation();
    if (note) coverEl.append(make("p", "vam-read-translation", note));
    const prologue = make("div", "vam-read-note vam-sample-detail");
    if (host.fillNote(prologue, cover.id)) {
      decorate(prologue);
      coverEl.append(prologue);
    }
    column.append(coverEl);
    coverEl.dataset.readId = cover.id;
    sections.push({ id: cover.id, el: coverEl, heading });
    const inline = make("nav", "vam-read-intoc");
    inline.setAttribute("aria-label", ui.outline);
    inline.append(tocList(entries, "vam-read-toc-list", false));
    column.append(inline);
    entries.slice(1).forEach((entry, index) => {
      const next = entries[index + 2];
      const section = make("section", "vam-read-section vam-read-chapter");
      if (entry.parent)
        section.append(
          make("p", "vam-read-kicker", `${fill(ui.chapterLabel, entry.parent.number)} · ${entry.parent.title}`)
        );
      else if (entry.number !== null) section.append(make("p", "vam-read-kicker", fill(ui.chapterLabel, entry.number)));
      const title = make("h2", "vam-read-chapter-title", entry.title);
      title.tabIndex = -1;
      section.append(title);
      if (entry.summary.trim()) section.append(make("p", "vam-read-summary", entry.summary));
      const content = make("div", "vam-read-note vam-sample-detail");
      if (host.fillNote(content, entry.id)) {
        decorate(content);
        section.append(content);
      }
      if (next) {
        const link = make("button", "vam-read-next");
        link.type = "button";
        link.append(
          make("span", "vam-read-next-label", ui.nextChapter),
          make("span", "vam-read-next-title", `${next.title} →`)
        );
        link.addEventListener("click", () => show(next.id));
        section.append(link);
      }
      column.append(section);
      section.dataset.readId = entry.id;
      sections.push({ id: entry.id, el: section, heading: title });
    });
    const end = make("footer", "vam-read-end");
    const install = make("a", "vam-read-install", ui.install);
    install.href = host.installUrl;
    install.target = "_blank";
    install.rel = "noopener noreferrer";
    end.append(
      make("p", "vam-read-made", ui.madeWithVam),
      install,
      make("p", "vam-read-readonly", ui.readOnly),
      licenseSlot
    );
    column.append(end);
    if (!sections.some(section => section.id === current)) current = cover.id;
  }

  function render(): void {
    if (root.hidden) {
      dirty = true;
      return;
    }
    const keep = current;
    const wasOpen = drawerOpen();
    build();
    scrollToSection(keep || sections[0]?.id || "");
    setDrawer(wasOpen && host.isNarrow());
  }

  function markScale(): void {
    for (const item of scaleItems) item.setAttribute("aria-checked", String(item.dataset.scale === scale));
  }
  const menuOpen = (): boolean => !scaleMenu.hidden;
  function setScaleMenu(open: boolean, focusBack = false): void {
    scaleMenu.hidden = !open;
    scaleButton.setAttribute("aria-expanded", String(open));
    if (open) scaleItems.find(item => item.dataset.scale === scale)?.focus();
    else if (focusBack) scaleButton.focus();
  }
  /** Rescales the text and keeps the reader where they were: the same chapter, the same distance below the bar. */
  function chooseScale(value: string): void {
    host.saveScale(value);
    setScaleMenu(false, true);
    if (value === scale) return;
    const section = sections.find(item => item.id === current);
    const jumped = jump !== null && (Math.abs(page().scrollTop - jump.top) < 2 || (jump.bottom && atBottom()));
    const before = section?.el.getBoundingClientRect().top ?? 0;
    scale = value;
    root.style.setProperty("--vam-read-scale", value);
    markScale();
    if (!section) return;
    if (jumped) scrollToSection(current);
    else page().scrollTop += section.el.getBoundingClientRect().top - before;
  }
  scale = SCALES.some(item => item.value === host.savedScale()) ? (host.savedScale() as string) : "1";
  root.style.setProperty("--vam-read-scale", scale);
  scaleButton.addEventListener("click", () => setScaleMenu(!menuOpen()));
  scaleButton.addEventListener("keydown", event => {
    if (event.key === "ArrowDown" && !menuOpen()) {
      event.preventDefault();
      setScaleMenu(true);
    } else if (event.key === "Escape" && menuOpen()) {
      event.preventDefault();
      event.stopPropagation();
      setScaleMenu(false, true);
    }
  });
  scaleMenu.addEventListener("keydown", event => {
    const at = scaleItems.indexOf(doc.activeElement as HTMLElement);
    const move = (to: number): void => {
      event.preventDefault();
      scaleItems[(to + scaleItems.length) % scaleItems.length]?.focus();
    };
    if (event.key === "ArrowDown") move(at + 1);
    else if (event.key === "ArrowUp") move(at - 1);
    else if (event.key === "Home") move(0);
    else if (event.key === "End") move(scaleItems.length - 1);
    else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setScaleMenu(false, true);
    }
  });
  scaleMenu.addEventListener("focusout", event => {
    const next = event.relatedTarget as Node | null;
    if (menuOpen() && next && !scaleMenu.contains(next) && next !== scaleButton) setScaleMenu(false);
  });

  menuButton.addEventListener("click", event => {
    event.stopPropagation();
    if (menuOpen()) setScaleMenu(false);
    setDrawer(!drawerOpen());
  });
  languageSelect.addEventListener("change", () => host.onLanguage(languageSelect.value));
  mapButton.addEventListener("click", () => host.onMap());
  doc.addEventListener("pointerdown", event => {
    if (root.hidden) return;
    const target = event.target as Node;
    if (menuOpen() && !scaleMenu.contains(target) && !scaleButton.contains(target)) setScaleMenu(false);
    if (drawerOpen() && !toc.contains(target) && !menuButton.contains(target)) setDrawer(false);
  });

  return {
    root,
    render,
    show,
    currentId: () => current,
    setVisible(visible) {
      if (!visible) closePicture();
      if (!visible && !root.hidden) savedTop = page().scrollTop;
      root.hidden = !visible;
      doc.documentElement.classList.toggle("vam-reading-page", visible);
      if (visible) {
        if (dirty) build();
        else if (current) scrollToSection(current);
        if (!current) current = sections[0]?.id ?? "";
        markCurrent();
      }
    },
    restore(focus = true) {
      if (root.hidden || savedTop === null) return false;
      page().scrollTop = savedTop;
      jump = null;
      savedTop = null;
      current = computeCurrent();
      markCurrent();
      if (focus) sections.find(item => item.id === current)?.heading.focus({ preventScroll: true });
      return true;
    },
    closeDrawer(restoreFocus = false) {
      if (menuOpen()) {
        setScaleMenu(false, restoreFocus);
        return true;
      }
      if (!drawerOpen()) return false;
      setDrawer(false);
      if (restoreFocus) menuButton.focus();
      return true;
    },
    licenseSlot,
    onResize() {
      if (!host.isNarrow()) setDrawer(false);
    }
  };
}

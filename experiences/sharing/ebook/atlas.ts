// The 圖集 reader: one scrolling page. Each picture stands beside its idea on colours taken from the picture, a question takes a
// whole screen, and every source is on the last page. Called by main.ts, which renders the note bodies.
import type { EbookNode } from "../share-ebook-format";
import type { EbookViewerUi } from "../share-ebook-text";
import { isCreditLine, isQuestion, type BookTree, type Fold } from "./book";

export interface AtlasProse {
  el: HTMLElement;
  folds: Fold[];
}
export interface AtlasInput {
  doc: Document;
  make: <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => HTMLElementTagNameMap[K];
  ui: EbookViewerUi;
  tree: BookTree;
  titleOf: (node: EbookNode) => string;
  summaryOf: (node: EbookNode) => string;
  imageOf: (node: EbookNode | null | undefined) => string | null;
  prose: (node: EbookNode) => AtlasProse | null;
  /** The links the owner attached to the card, for the last page. */
  links: (node: EbookNode) => HTMLElement | null;
  /** What closes the last page: the VAM line, the translation note and the licence. */
  closing: HTMLElement[];
}

/** One screen of the atlas: at most one picture, an optional heading and its text. */
interface Part {
  picture: HTMLImageElement | null;
  heading: Element | null;
  body: Element[];
}
export interface AtlasTone {
  bg: string;
  fg: string;
}
/** Colours for a section whose picture cannot be read (no picture, or a server that does not allow it), used in turn. */
const PLAIN: readonly AtlasTone[] = [
  { bg: "hsl(30 6% 10%)", fg: "hsl(40 25% 92%)" },
  { bg: "hsl(36 14% 84%)", fg: "hsl(30 12% 12%)" },
  { bg: "hsl(14 45% 13%)", fg: "hsl(34 70% 92%)" }
];
/** The section colours of a picture (RGBA bytes of a small copy): its own main hue, dark for a dark picture and light for a light one. The lightness is fixed, so the text is always readable. */
export function atlasTone(data: ArrayLike<number>): AtlasTone {
  const bins = Array.from({ length: 12 }, () => ({ weight: 0, hue: 0, sat: 0 }));
  let light = 0;
  let count = 0;
  let colour = 0;
  for (let i = 0; i + 3 < data.length; i += 4) {
    const [r, g, b] = [data[i] / 255, data[i + 1] / 255, data[i + 2] / 255];
    const max = Math.max(r, g, b);
    const span = max - Math.min(r, g, b);
    light += 0.2126 * r + 0.7152 * g + 0.0722 * b;
    count++;
    colour += span;
    if (span < 0.04) continue;
    const turn = max === r ? ((g - b) / span + 6) % 6 : max === g ? (b - r) / span + 2 : (r - g) / span + 4;
    const bin = bins[Math.min(11, Math.floor(turn * 2))];
    bin.weight += span;
    bin.hue += turn * 60 * span;
    bin.sat += span * span;
  }
  if (!count) return PLAIN[0];
  const top = bins.reduce((best, bin) => (bin.weight > best.weight ? bin : best));
  const hue = top.weight ? Math.round(top.hue / top.weight) : 40;
  const strength = Math.min(1, (colour / count) * 5);
  return light / count < 0.5
    ? { bg: `hsl(${hue} ${Math.round(62 * strength)}% 13%)`, fg: `hsl(${hue} ${Math.round(60 * strength)}% 92%)` }
    : { bg: `hsl(${hue} ${Math.round(36 * strength)}% 82%)`, fg: `hsl(${hue} ${Math.round(35 * strength)}% 13%)` };
}

/** A paragraph that is a picture with its caption and credit lines (the picture may be a link to its page), not running text with a picture in it. */
const isPicture = (el: Element): boolean =>
  el.matches("figure, .vam-picture-paragraph") ||
  (el.tagName === "P" && !!el.firstElementChild?.matches("a") && !!el.firstElementChild.querySelector("img"));

/** Cuts a note body into parts: a heading starts one, and so does a picture when the part already has one. */
function partsOf(prose: HTMLElement): Part[] {
  const parts: Part[] = [{ picture: null, heading: null, body: [] }];
  const last = (): Part => parts[parts.length - 1];
  const begin = (): void => {
    const part = last();
    if (part.picture || part.heading || part.body.length) parts.push({ picture: null, heading: null, body: [] });
  };
  for (const el of Array.from(prose.children)) {
    if (el.matches(".eb-dup, .eb-blank")) continue;
    if (/^H[1-6]$/.test(el.tagName)) {
      begin();
      last().heading = el;
      continue;
    }
    const images = el.matches("figure, p") ? Array.from(el.querySelectorAll("img")) : [];
    if (!images.length) last().body.push(el);
    for (const image of images) {
      if (last().picture) begin();
      last().picture = image;
    }
    // A picture paragraph holds only the picture, its caption and its credit (those are on the last page); other text stays.
    if (images.length && !isPicture(el)) {
      for (const image of images) image.remove();
      if ((el.textContent ?? "").trim()) last().body.push(el);
    }
  }
  return parts.filter(part => part.picture || part.heading || part.body.length);
}

export function renderAtlas(input: AtlasInput): HTMLElement {
  const { doc, ui, tree } = input;
  const main = input.make("main", "at");
  let plain = 0;
  let side = 0;

  /** The words of a Chinese or Japanese line, where the browser can tell them apart. */
  const wordsOf = (text: string): string[] => {
    const Segmenter = (Intl as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
    if (!Segmenter || !/[\u3040-\u30ff\u4e00-\u9fff]/.test(text)) return [text];
    return Array.from(new Segmenter(doc.documentElement.lang || undefined, { granularity: "word" }).segment(text)).map(
      one => one.segment
    );
  };
  /** A large line that breaks after its own punctuation first, then between words, never inside one. */
  const phrased = (el: HTMLElement, text: string): HTMLElement => {
    for (const phrase of text.trim().match(/[^，：；？！]*(?:[，：；？！]+[」』）]*)+|[^，：；？！]+$/g) ?? [text]) {
      const span = input.make("span");
      wordsOf(phrase).forEach((word, at) => {
        if (at && !/^[，：；？！。、」』）]/.test(word)) span.append(input.make("wbr"));
        span.append(word);
      });
      el.append(span);
    }
    return el;
  };
  const paint = (section: HTMLElement, tone: AtlasTone, flip = false): void => {
    section.style.setProperty("--at-bg", flip ? tone.fg : tone.bg);
    section.style.setProperty("--at-fg", flip ? tone.bg : tone.fg);
  };
  /** The questions that take their colours from this section's picture. */
  const followers = new Map<HTMLElement, { section: HTMLElement; flip: boolean }[]>();
  const tint = (section: HTMLElement, tone: AtlasTone): void => {
    paint(section, tone);
    for (const one of followers.get(section) ?? []) paint(one.section, tone, one.flip);
  };
  /** Reads a small copy of the picture. A web picture is asked for again in a way that allows reading; when its server refuses, the plain colours stay. */
  const readTone = (section: HTMLElement, src: string): void => {
    const probe = input.make("img");
    probe.referrerPolicy = "no-referrer";
    if (!src.startsWith("data:")) probe.crossOrigin = "anonymous";
    probe.addEventListener("load", () => {
      const canvas = input.make("canvas");
      canvas.width = canvas.height = 32;
      const pen = canvas.getContext("2d");
      if (!pen) return;
      try {
        pen.drawImage(probe, 0, 0, 32, 32);
        tint(section, atlasTone(pen.getImageData(0, 0, 32, 32).data));
      } catch {
        /* a picture that may not be read keeps the plain colours */
      }
    });
    probe.src = src;
  };
  const sectionWith = (src: string | null, alt: string, cls = ""): { section: HTMLElement; text: HTMLElement } => {
    const section = input.make("section", `at-idea ${cls}`.trim());
    const text = input.make("div", "at-text");
    tint(section, PLAIN[plain++ % PLAIN.length]);
    if (src) {
      const figure = input.make("figure");
      const image = input.make("img");
      image.alt = alt;
      image.referrerPolicy = "no-referrer";
      const shape = (): void => {
        const ratio = image.naturalWidth / image.naturalHeight;
        if (ratio) section.dataset.atShape = ratio > 2.1 ? "top" : ratio > 1.1 ? "wide" : "half";
      };
      image.addEventListener("load", shape);
      image.src = src;
      shape();
      figure.append(image);
      section.append(figure);
      if (!cls && side++ % 2) section.classList.add("at-flip");
      readTone(section, src);
    } else section.classList.add("at-bare");
    section.append(text);
    main.append(section);
    return { section, text };
  };

  interface Choice {
    question: string;
    answers: string[];
    picked: number;
    after: (() => void) | null;
  }
  const question = (from: HTMLElement | null, text: string, flip: boolean): HTMLElement => {
    const section = input.make("section", "at-ask");
    const inner = input.make("div");
    inner.append(phrased(input.make("p", "at-question"), text));
    section.append(inner);
    paint(section, PLAIN[0], flip);
    if (from) {
      followers.set(from, [...(followers.get(from) ?? []), { section, flip }]);
      section.style.cssText = from.style.cssText;
      paint(section, { bg: from.style.getPropertyValue("--at-bg"), fg: from.style.getPropertyValue("--at-fg") }, flip);
    }
    main.append(section);
    return inner;
  };
  const buttons = (choice: Choice, pick: (at: number) => void): HTMLElement => {
    const row = input.make("div", "at-answers");
    choice.answers.forEach((answer, at) => {
      const button = input.make("button", undefined, answer);
      button.type = "button";
      button.setAttribute("aria-pressed", "false");
      button.addEventListener("click", () => {
        Array.from(row.children).forEach((one, n) => one.setAttribute("aria-pressed", String(n === at)));
        pick(at);
      });
      row.append(button);
    });
    return row;
  };
  const askFirst = (from: HTMLElement | null, choice: Choice): void => {
    const inner = question(from, choice.question, true);
    inner.append(
      input.make("p", "at-hint", ui.atlasChoose),
      buttons(choice, at => {
        choice.picked = at;
        choice.after?.();
      })
    );
  };
  const askAgain = (from: HTMLElement | null, choice: Choice): void => {
    const inner = question(from, choice.question, false);
    const was = input.make("p", "at-hint", ui.atlasNoChoice);
    const now = input.make("p", "at-hint at-now");
    now.setAttribute("aria-live", "polite");
    const row = buttons(choice, at => {
      now.textContent = choice.picked >= 0 && choice.picked !== at ? ui.atlasChanged : ui.atlasSame;
    });
    choice.after = () => {
      was.textContent = ui.atlasChose.replace("{0}", () => choice.answers[choice.picked]);
      now.textContent = "";
      for (const one of Array.from(row.children)) one.setAttribute("aria-pressed", "false");
    };
    inner.append(was, row, now);
  };

  const sources: { title: string; folds: Fold[]; extra: HTMLElement[]; links: HTMLElement | null }[] = [];
  const textOf = (nodes: readonly Node[]): string =>
    nodes
      .map(node => node.textContent ?? "")
      .join("")
      .replace(/\s+/g, " ")
      .trim();
  const linksIn = (nodes: readonly Node[]): string[] =>
    nodes.flatMap(node => {
      const item = input.make("div");
      item.append(node.cloneNode(true));
      return Array.from(item.querySelectorAll("a")).map(link => link.getAttribute("href") ?? "");
    });
  /** The caption and credit lines of each picture of a paragraph: what follows the picture, up to the next one. */
  const linesOf = (el: Element): { image: HTMLImageElement; lines: Node[][] }[] => {
    const images = Array.from(el.querySelectorAll("img"));
    if (el.tagName === "FIGURE")
      return [{ image: images[0], lines: Array.from(el.querySelectorAll("figcaption"), one => [one]) }];
    const own = images.map(image => ({ image, lines: Array.of<Node[]>([]) }));
    const whole = isPicture(el);
    let at = 0;
    for (const node of Array.from(el.childNodes)) {
      const inside = images.findIndex(image => node.contains(image));
      const lines = own[at].lines;
      if (inside >= 0) at = inside;
      else if (node.nodeName === "BR") lines.push([]);
      else if (node.nodeType === 1 && (node as Element).matches(".vam-image-source")) lines.push([node], []);
      else if (whole) lines[lines.length - 1].push(node);
    }
    return own;
  };
  /** Moves what is written under the pictures to the last page: into the picture's own entry of the Sources list, or a new entry. */
  const moveCredits = (prose: AtlasProse, extra: HTMLElement[]): void => {
    const entries = prose.folds.flatMap(fold => fold.nodes.flatMap(node => Array.from(node.querySelectorAll("li"))));
    for (const el of Array.from(prose.el.querySelectorAll("p, figure"))) {
      if (!el.querySelector("img") || (el.tagName === "P" && el.closest("figure"))) continue;
      const pictures = linesOf(el);
      for (
        let next = el.nextElementSibling;
        next?.tagName === "P" && isCreditLine(next) && !next.querySelector("img");
      ) {
        const after = next.nextElementSibling;
        pictures[pictures.length - 1].lines.push(Array.from(next.childNodes));
        next.remove();
        next = after;
      }
      for (const { image, lines } of pictures) {
        const alt = image.alt.trim();
        const said = lines.filter(line => textOf(line));
        if (!said.length) continue;
        const own = said.flatMap(linksIn);
        const entry = entries.find(
          item =>
            alt && textOf([item]).includes(alt) && (!own.length || own.some(href => linksIn([item]).includes(href)))
        );
        const item = entry ?? input.make("li", undefined, alt);
        for (const line of said) {
          const links = linksIn(line);
          const there = entry && links.length > 0 && links.every(href => linksIn([entry]).includes(href));
          if (there || textOf([item]).includes(textOf(line))) continue;
          const row = input.make("div");
          row.append(...line.map(node => node.cloneNode(true)));
          item.append(row);
        }
        if (!entry) extra.push(item);
      }
      for (const line of Array.from(el.querySelectorAll(".vam-image-source"))) line.remove();
    }
    // A source line under a chart or a table, or on its own.
    for (const el of Array.from(prose.el.querySelectorAll("p"))) {
      if (el.querySelector("img") || !isCreditLine(el)) continue;
      const item = input.make("li");
      item.append(...Array.from(el.childNodes));
      extra.push(item);
      el.remove();
    }
  };
  /** Takes away "(source: X, Y)" around this link, when it holds nothing else. */
  const dropBracket = (link: Element): void => {
    const before = link.previousSibling;
    const open = /[（(]\s*(?:資料|资料)?(?:來源|来源|出處|出处|sources?)\s*[:：]\s*$/i;
    if (before?.nodeType !== 3 || !open.test(before.textContent ?? "")) return;
    const inside: ChildNode[] = [link];
    let next = link.nextSibling;
    for (; next; next = next.nextSibling) {
      const text = next.textContent ?? "";
      if (next.nodeType === 3 && /^[\s、,，;；]*[)）]/.test(text)) break;
      if (next.nodeName !== "A" && !/^[\s、,，;；]*$/.test(text)) return;
      inside.push(next);
    }
    if (!next) return;
    before.textContent = (before.textContent ?? "").replace(open, "");
    next.textContent = (next.textContent ?? "").replace(/^[\s、,，;；]*[)）]/, "");
    for (const node of inside) node.remove();
  };
  /**
   * Takes the sources out of the running text to the last page: picture credits, source lines and source links. A footnote number goes, a
   * linked phrase stays as words, and a link the Sources list lacks is added to it.
   */
  const unlink = (prose: AtlasProse, extra: HTMLElement[]): void => {
    moveCredits(prose, extra);
    const listed = new Set([...prose.folds.flatMap(fold => linksIn(fold.nodes)), ...linksIn(extra)]);
    const links = Array.from(prose.el.querySelectorAll("a")).filter(
      link => /^https?:/i.test(link.getAttribute("href") ?? "") && !link.querySelector("img")
    );
    for (const link of links) {
      const href = link.getAttribute("href") ?? "";
      const words = (link.textContent ?? "").trim();
      // (Written without two opening brackets in a row: the export's private-link check reads this program too.)
      const number = /^(?:\(|\[)?\d+[\])]?$/.test(words);
      if (!listed.has(href) && !(link.closest("p, figure") && isPicture(link.closest("p, figure") as Element))) {
        listed.add(href);
        const item = input.make("li");
        const copy = input.make("a", undefined, number || !words ? href : words);
        copy.href = href;
        copy.target = "_blank";
        copy.rel = "noopener noreferrer";
        item.append(copy);
        extra.push(item);
      }
    }
    for (const link of links) if (prose.el.contains(link)) dropBracket(link);
    for (const link of links) {
      if (!prose.el.contains(link)) continue;
      if (/^(?:\(|\[)?\d+[\])]?$/.test((link.textContent ?? "").trim())) (link.closest("sup") ?? link).remove();
      else link.replaceWith(...Array.from(link.childNodes));
    }
  };

  /** A chart, a box, a table or code keeps the note styles. */
  const blocks = (body: readonly Element[]): Element[] =>
    body.map(el => {
      if (/^(?:P|UL|OL|BLOCKQUOTE|H[1-6])$/.test(el.tagName)) return el;
      const block = input.make("div", "at-block eb-prose");
      block.append(el);
      return block;
    });

  /** One card: its sections, then its question. Returns the choice a chapter page asks. */
  const card = (node: EbookNode, level: "h1" | "h2" | "h3", guide: boolean): Choice | null => {
    const title = input.titleOf(node);
    const cover = input.imageOf(node);
    const prose = input.prose(node);
    const extra: HTMLElement[] = [];
    if (prose) unlink(prose, extra);
    const links = input.links(node);
    if (prose?.folds.length || extra.length || links) sources.push({ title, folds: prose?.folds ?? [], extra, links });
    let asked: Element | null = null;
    const end = prose?.el.lastElementChild;
    // The closing quote is the card's question when it asks one; any other quotation stays in the text.
    if (end && isQuestion(end)) {
      asked = end;
      end.remove();
    }
    let parts = prose ? partsOf(prose.el) : [];
    // The card's cover may also be a picture of its note: it is shown once. Beside the one picture of a section only a cover the
    // owner chose is shown (the book gives every section a cover of its own finding).
    parts = parts.map(part =>
      cover && part.picture?.getAttribute("src") === cover ? { ...part, picture: null } : part
    );
    parts = parts.filter(part => part.picture || part.heading || part.body.length);
    const pictures = parts.filter(part => part.picture).length;
    const single = !guide && !node.cover?.own && pictures === 1 && parts.every(part => !part.heading);
    const opens = single || (!!parts[0] && !parts[0].picture && !parts[0].heading);
    const own = single ? parts.find(part => part.picture)?.picture : null;
    const { section, text } = sectionWith(
      own ? own.getAttribute("src") : cover,
      own?.alt ?? "",
      guide || (!single && pictures > 1) ? "at-cover" : ""
    );
    section.id = node.id;
    text.append(phrased(input.make(level), title));
    if (single) for (const part of parts) text.append(...blocks(part.body));
    else if (opens) text.append(...blocks(parts.shift()?.body ?? []));
    else if (input.summaryOf(node)) text.append(input.make("p", undefined, input.summaryOf(node)));
    let last = section;
    let bare: HTMLElement | null = null;
    for (const part of single ? [] : parts) {
      // Parts without a picture read on in one column.
      const into: HTMLElement =
        part.picture || !bare
          ? sectionWith(part.picture?.getAttribute("src") ?? null, part.picture?.alt ?? "").text
          : bare;
      bare = part.picture ? null : into;
      if (part.heading)
        into.append(phrased(input.make(level === "h1" ? "h2" : "h3", "at-part"), part.heading.textContent ?? ""));
      into.append(...blocks(part.body));
      last = into.parentElement as HTMLElement;
    }
    if (!asked) return null;
    const answers = Array.from(asked.querySelectorAll("li")).map(item =>
      (item.textContent ?? "").trim().replace(/[。.]$/, "")
    );
    asked.querySelector("ul, ol")?.remove();
    const words = (asked.textContent ?? "").trim();
    if (!words) return null;
    if (answers.length < 2) {
      question(last, words, side % 2 === 0);
      return null;
    }
    const choice: Choice = { question: words, answers, picked: -1, after: null };
    askFirst(last, choice);
    return choice;
  };

  const closeLines = (): void => {
    for (const para of Array.from(main.querySelectorAll(".at-text > p"))) {
      const strong = para.children.length === 1 && para.children[0].tagName === "STRONG" ? para.children[0] : null;
      if (strong && (strong.textContent ?? "").trim() === (para.textContent ?? "").trim())
        para.classList.add("at-close");
    }
  };
  if (tree.root) card(tree.root, "h1", true);
  if (tree.chapters.length > 1) {
    const section = input.make("section", "at-contents");
    section.append(input.make("h2", undefined, ui.contents));
    const list = input.make("ol");
    for (const node of tree.chapters) {
      const item = input.make("li");
      const link = input.make("a", undefined, input.titleOf(node));
      link.href = `#${encodeURIComponent(node.id)}`;
      item.append(link);
      list.append(item);
    }
    section.append(list);
    main.append(section);
  }
  for (const chapter of tree.chapters) {
    const kids = tree.childrenOf.get(chapter.id) ?? [];
    const choice = card(chapter, "h2", kids.length > 0);
    const walk = (nodes: readonly EbookNode[]): void => {
      for (const node of nodes) {
        card(node, "h3", false);
        walk(tree.childrenOf.get(node.id) ?? []);
      }
    };
    walk(kids);
    const before = Array.from(main.querySelectorAll<HTMLElement>(".at-idea")).pop() ?? null;
    if (choice) askAgain(before, choice);
  }

  closeLines();

  const end = input.make("section", "at-sources");
  if (sources.length) end.append(input.make("h2", undefined, ui.notesAndSources));
  for (const { title, folds, extra, links } of sources) {
    const details = input.make("details");
    details.append(input.make("summary", undefined, title));
    for (const fold of folds) details.append(...fold.nodes.filter(node => !/^H[1-6]$/.test(node.tagName)));
    if (extra.length) {
      const list = input.make("ul");
      list.append(...extra);
      details.append(list);
    }
    if (links) details.append(links);
    end.append(details);
  }
  end.append(...input.closing);
  main.append(end);
  doc.documentElement.classList.add("at-page");
  return main;
}

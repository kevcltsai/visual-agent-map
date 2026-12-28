/**
 * The pictures that stand on the pages a look-up named: read by the program, without a model call. The writer gets a numbered list of
 * what each picture is said to show and answers with numbers, never addresses, so nothing it makes up can become a picture.
 */
import { allowedUrl } from "./argument-map/source-proof";
import type { ImageCandidate } from "./image-candidates";
import { imageKey } from "./image-keys";
import { instructionLanguageOf, type ContentLanguage } from "../i18n";
import { MAX_PICTURE_SLOTS, type PictureSlot } from "./picture-slots";

/** A picture of a page: `title` is what the page says about it, `source` the page. */
export type PagePicture = ImageCandidate;

/** The writer's choice: the number of a listed picture, where it goes and the line under it. */
export interface ChosenPicture {
  picture: number;
  slot: PictureSlot;
}

const PER_PAGE = 8;
/** More than this many usable pictures on one page: the rest is not looked at. */
const PAGE_MOST = 200;
const SAID_MAX = 110;
/** A picture that says it is narrower or lower than this is an icon, a button or a tracking pixel. */
const SMALLEST_EDGE = 150;

/** What is not the article: nothing in it is read. */
const APART = new Set(["nav", "footer", "aside", "header", "form", "button", "svg", "template", "select"]);
/** Their content is not markup. */
const RAW = new Set(["script", "style", "textarea", "title", "iframe"]);
const BLOCK = /^(?:p|div|li|ul|ol|h[1-6]|tr|td|th|table|section|article|main|blockquote|pre|figure|figcaption|br|hr)$/;
const TOKEN = /<!--[\s\S]*?(?:-->|$)|<(\/?)([a-z][a-z0-9]*)/gi;
const NOT_CONTENT =
  /(?:^|[^a-z])(?:logo|icon|favicon|avatar|gravatar|sprite|badge|emoji|smiley|spacer|pixel|placeholder|loading|spinner|banner|advert|ads?|promo|share|social)(?:s?[^a-z]|$)/i;
/** A file name or number is no description. */
const FILE_NAME =
  /\.(?:jpe?g|png|gif|webp|svg|avif|bmp)$|^(?:img|dsc|image|photo|screenshot)?[\s_-]*\d*$|^[a-z]?\d+[a-z]?$/i;

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decoded = (text: string): string =>
  text.replace(
    /&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,6}));/gi,
    (all, dec?: string, hex?: string, name?: string) => {
      if (name) return NAMED[name.toLowerCase()] ?? all;
      const code = dec ? Number(dec) : parseInt(hex ?? "", 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
    }
  );
/** One plain line for a prompt: no tag, link, address or list separator of ours survives. */
const plain = (text: string): string =>
  decoded(text)
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/[\p{Cc}\u2028\u2029<>[\]`|｜]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
const cut = (text: string, max: number): string => [...text].slice(0, max).join("");

const attribute = (attributes: string, name: string): string => {
  const found = new RegExp(`(?:^|[\\s"'])${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(attributes);
  return decoded(found?.[1] ?? found?.[2] ?? found?.[3] ?? "").trim();
};

/** The picture's address: a page that loads pictures late keeps the real one in a data attribute, beside a placeholder. */
function addressOf(attributes: string, page: string): string {
  const srcset = attribute(attributes, "data-srcset") || attribute(attributes, "srcset");
  const tries = [
    ...["data-src", "data-lazy-src", "data-original", "src"].map(name => attribute(attributes, name)),
    srcset.split(/\s*,\s+|\s+/)[0] ?? ""
  ];
  for (const raw of tries) {
    if (!raw || /^(?:data|blob|about):/i.test(raw)) continue;
    try {
      const url = new URL(raw, page);
      if (url.protocol === "https:" && allowedUrl(url.href)) return url.href;
    } catch {
      /* Not an address: the next one is tried. */
    }
  }
  return "";
}

/** Where the tag whose attributes start at `from` ends, or -1. A quote only counts after `=`, as in a browser: an apostrophe elsewhere is text. */
function tagEnd(html: string, from: number): number {
  let value = false;
  for (let at = from; at < html.length; at++) {
    const char = html[at] ?? "";
    if (char === ">") return at;
    if (value && (char === '"' || char === "'")) {
      at = html.indexOf(char, at + 1);
      if (at < 0) return -1;
      value = false;
    } else if (char.trim()) value = char === "=";
  }
  return -1;
}

interface Found {
  picture: PagePicture;
  /** 3: the page has a caption for it, 2: it has a description, 1: only the words before it. */
  said: number;
}

/**
 * The article's pictures that the page says something about, in their order, and its text. The markup is only read as text: nothing
 * runs or loads. A picture with a caption or a description goes before one that only has words before it.
 */
export function picturesOfPage(html: string, page: string): { pictures: PagePicture[]; text: string } {
  const found: Found[] = [];
  const seen = new Set<string>();
  let text = "";
  let block = "";
  let before = "";
  let heading = "";
  let apart = "";
  let depth = 0;
  let caption: string | null = null;
  let inFigure: Found[] | null = null;
  let last = 0;
  const say = (raw: string): void => {
    if (depth || !raw.trim()) return;
    const words = ` ${decoded(raw)} `.replace(/\s+/g, " ");
    text += words;
    block += words;
    if (caption !== null) caption += words;
  };
  const endBlock = (): string => {
    const words = plain(block);
    if (words) before = words;
    block = "";
    return words;
  };
  TOKEN.lastIndex = 0;
  for (let token = TOKEN.exec(html); token; token = TOKEN.exec(html)) {
    say(html.slice(last, token.index));
    last = TOKEN.lastIndex;
    const [, close, rawName = ""] = token;
    const name = rawName.toLowerCase();
    if (!name) continue;
    const end = tagEnd(html, last);
    // A tag that never ends takes the rest of the page with it. Searching on from here would read that rest again for every tag in it.
    if (end < 0) {
      last = html.length;
      break;
    }
    const attributes = html.slice(last, end);
    TOKEN.lastIndex = last = end + 1;
    if (RAW.has(name) && !close) {
      const closing = new RegExp(`</${name}\\b`, "gi");
      closing.lastIndex = last;
      if (!closing.exec(html)) {
        last = html.length;
        break;
      }
      const after = html.indexOf(">", closing.lastIndex);
      TOKEN.lastIndex = last = after < 0 ? html.length : after + 1;
      continue;
    }
    if (depth) {
      if (name === apart && !/\/\s*$/.test(attributes)) depth += close ? -1 : 1;
      continue;
    }
    if (APART.has(name) && !close && !/\/\s*$/.test(attributes)) {
      apart = name;
      depth = 1;
      continue;
    }
    if (name === "figure") inFigure = close ? null : [];
    if (name === "figcaption" && !close) caption = "";
    if (BLOCK.test(name)) {
      const words = endBlock();
      if (close && /^h[1-6]$/.test(name)) heading = words;
    }
    if (name === "figcaption" && close && caption !== null) {
      const words = plain(caption);
      caption = null;
      if (words)
        for (const item of inFigure ?? []) {
          item.picture.title = cut(words, SAID_MAX);
          item.said = 3;
        }
    }
    if (name !== "img") continue;
    const url = addressOf(attributes, page);
    const small = ["width", "height"].some(side => {
      const size = parseInt(attribute(attributes, side), 10);
      return size > 0 && size < SMALLEST_EDGE;
    });
    if (found.length >= PAGE_MOST || !url || small || seen.has(imageKey(url))) continue;
    const alt = plain(attribute(attributes, "alt"));
    if (NOT_CONTENT.test(`${new URL(url).pathname} ${attribute(attributes, "class")} ${alt}`)) continue;
    const described = alt.length > 1 && !FILE_NAME.test(alt) ? alt : "";
    const near = plain(block.slice(-300)) || before;
    const title = [described, heading, [...near].slice(-50).join("")].filter(Boolean).join(" / ");
    if (!title) continue;
    seen.add(imageKey(url));
    const item: Found = { picture: { title: cut(title, SAID_MAX), url, source: page }, said: described ? 2 : 1 };
    found.push(item);
    inFigure?.push(item);
  }
  if (last < html.length) say(html.slice(last));
  const kept = new Set([...found].sort((a, b) => b.said - a.said).slice(0, PER_PAGE));
  return { pictures: found.filter(item => kept.has(item)).map(item => item.picture), text };
}

const HEADING = {
  zh: "來源頁上的圖（編號｜頁面上的說明；程式讀到的，沒有人看過圖）：",
  en: "Pictures on the source pages (number | what the page says; read by the program, nobody has seen them):"
} as const;

/** The list as the writing call reads it; empty without pictures. */
export function pagePicturesText(pictures: readonly PagePicture[], language: ContentLanguage): string {
  if (!pictures.length) return "";
  const lines = pictures.map((picture, at) => `- ${at + 1}｜${picture.title}`);
  return `${HEADING[instructionLanguageOf(language)]}\n${lines.join("\n")}`;
}

/** The writer's choices that name a listed picture, each picture once. Nothing else in them is trusted. */
export function parseChosenPictures(value: unknown, listed: number): ChosenPicture[] {
  if (!Array.isArray(value)) return [];
  const line = (raw: unknown, max: number): string => (typeof raw === "string" ? cut(plain(raw), max) : "");
  const taken = new Set<number>();
  return value
    .flatMap((item: Record<string, unknown> | null) => {
      const picture = Number(item?.picture);
      if (!Number.isInteger(picture) || picture < 1 || picture > listed || taken.has(picture)) return [];
      taken.add(picture);
      return [
        {
          picture,
          slot: { section: line(item?.section, 120), after: line(item?.after, 60), want: line(item?.caption, 60) }
        }
      ];
    })
    .slice(0, MAX_PICTURE_SLOTS);
}

/** Words that only join others: two texts that share these share nothing. */
const JOINING = /[的與与和及或在是了]|\b(?:the|and|for|with|from|into|its|are|how|what|that|this|which)\b/g;

/** Pairs of letters, for words of a language without spaces too. */
export function pairsOf(text: string): Set<string> {
  const pairs = new Set<string>();
  for (const word of text
    .toLowerCase()
    .replace(JOINING, " ")
    .match(/[\p{L}\p{N}]+/gu) ?? []) {
    const letters = [...word];
    // A word of an alphabet counts as a whole: pairs of its letters are in every text.
    if (/^[\p{Script=Latin}\p{N}]+$/u.test(word)) {
      if (letters.length > 2) pairs.add(word.replace(/(?:es|s)$/, ""));
    } else for (let i = 0; i + 1 < letters.length; i++) pairs.add(letters[i] + letters[i + 1]);
  }
  return pairs;
}

/** How much of what a slot asks for the page must say about a picture; below it no picture is better than a wrong one. */
const SAID_SHARE = 0.5;
const SAID_LEAST = 2;

/** For each slot the listed picture whose words on the page say most of what it asks for; none when none says enough. The line under it is what the page says: nobody has
 * seen that the picture shows what the slot asked for. */
export function picturesForSlots(slots: readonly PictureSlot[], pictures: readonly PagePicture[]): ChosenPicture[] {
  const used = new Set<number>();
  return slots.flatMap(slot => {
    const wanted = pairsOf(slot.want);
    let best = { at: -1, share: 0 };
    pictures.forEach((picture, at) => {
      if (used.has(at)) return;
      const said = pairsOf(picture.title);
      const both = [...wanted].filter(pair => said.has(pair)).length;
      const share = both >= SAID_LEAST ? both / wanted.size : 0;
      if (share >= SAID_SHARE && share > best.share) best = { at, share };
    });
    if (best.at < 0) return [];
    used.add(best.at);
    const said = pictures[best.at].title.split(" / ")[0];
    return [{ picture: best.at + 1, slot: { ...slot, want: said } }];
  });
}

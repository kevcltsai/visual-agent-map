/**
 * Words of the original language that a translation still shows (Kevin 2026-12-31: everything in the English version is
 * to be English). The look is at what the reader sees in the end, not at a list of what was sent. Only a script the
 * target language does not use can be told apart: Chinese characters in English, but not in Japanese, and not one
 * Chinese in the other. Pure: plain Node members only, no obsidian import.
 */
import { SLOT_CLASS } from "./share-translate-compact";

const HAN = "\\u3400-\\u9fff\\uf900-\\ufaff\\u{20000}-\\u{3ffff}";
const KANA = "\\u3041-\\u30ff\\uff66-\\uff9f";
const HANGUL = "\\uac00-\\ud7a3\\u1100-\\u11ff\\u3130-\\u318f";
/** The letters a text in `language` has no use for; null when nothing can be told. */
function foreignTo(language: string): RegExp | null {
  const base = language.toLowerCase().split("-")[0];
  const scripts =
    base === "zh" ? KANA + HANGUL : base === "ja" ? HANGUL : base === "ko" ? HAN + KANA : HAN + KANA + HANGUL;
  return new RegExp(`[${scripts}]`, "gu");
}

/** What stays as it is in every language: addresses, tags, file names. */
const KEPT =
  /(?:https?:\/\/|www\.)[^\s<>"'，。、；：）」』】》]+|(?<![\p{L}\p{N}&])#[\p{L}\p{N}_/-]+|(?:(?<![^\s「」『』《》（）()"“”:：，。、])|(?![\p{L}\p{N}_/-])(?<=#[\p{L}\p{N}_/-]+)|(?=[\s<>"'，。、；：）」』】》])(?<=(?:https?:\/\/|www\.)[^\s<>"'，。、；：）」』】》]+))[^\s「」『』《》（）()"“”:：，。、]+\.(?:md|pdf|png|jpe?g|gif|svg|webp|html?|docx?|xlsx?|pptx?|csv|txt|zip|mp[34])\b/giu;

/** How many letters of `text` are still in a script that `language` does not use. */
export function leftoverLetters(text: string, language: string): number {
  const foreign = foreignTo(language);
  return foreign ? (text.replace(KEPT, " ").match(foreign)?.length ?? 0) : 0;
}

const SKIP_TAGS = new Set(["pre", "code", "kbd", "samp", "math", "script", "style"]);
/** Not prose, or put in the reader's language by the page itself (`detailMarks`). */
const SKIP_CLASSES = new Set([
  "math",
  "katex",
  "mjx-container",
  "tag",
  "notranslate",
  "vam-image-omitted",
  "vam-mermaid-note",
  "vam-attachment-card",
  "vam-media-link",
  "vam-media-text",
  SLOT_CLASS
]);

/** The words a reader sees under `root`; a picture's `alt` counts, a diagram is left to the caller unless `root` is one. */
export function visibleWords(root: Element): string {
  const out: string[] = [];
  const visit = (parent: Element): void => {
    for (const node of Array.from(parent.childNodes)) {
      if (node.nodeType === 3) out.push(node.nodeValue ?? "");
      if (node.nodeType !== 1) continue;
      const element = node as Element;
      const tag = element.localName.toLowerCase();
      if (tag === "svg" || SKIP_TAGS.has(tag)) continue;
      if ((element.getAttribute("class") ?? "").split(/\s+/).some(name => SKIP_CLASSES.has(name))) continue;
      if (tag === "img") out.push(` ${element.getAttribute("alt") ?? ""} `);
      visit(element);
    }
  };
  visit(root);
  return out.join("");
}

/** Where a part of a map that is not a card stands; the results name it in the user's words. */
export type ShareTextKind =
  "text" | "bracket" | "frame" | "relation" | "image" | "anchor" | "anchor-relation" | "reference";
export interface ShareMapText {
  kind: ShareTextKind;
  text: string;
}
/** One thing that may still show the original language: a card by its title, or a text of the map by itself. */
export interface ShareLeftover {
  kind: "card" | "body" | "diagram" | ShareTextKind;
  name: string;
}

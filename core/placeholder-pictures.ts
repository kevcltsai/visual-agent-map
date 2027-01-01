import { fencedLines } from "../ai/markdown-blocks";
import { imageKey } from "./image-keys";

/** What tells a picture that is really there from one the AI only meant to add. */
export interface PictureCheck {
  /** Whether a local link target is a file of the vault; without it only targets that name no file at all are dropped. */
  exists?: (target: string) => boolean;
  /** The note as it was: a link it already has is the user's to keep, unless its target is itself a placeholder. */
  old?: string;
}

// Every run that could scan to the end of a line without a match is bounded, so a very long line costs linear time.
const ALT = String.raw`!\[(?:[^[\]\n]|\[[^[\]\n]{0,200}\]){0,500}\]`;
const LINK = new RegExp(String.raw`${ALT}\(((?:[^()\n]|\([^()\n]{0,500}\)){0,1500})\)`, "g");
const WIKI = /!\[\[([^[\]\n]{0,500})\]\]/g;
const TAG = /<img\b[^<>\n]{0,1500}>/gi;
/** Inline code and math, over the lines of one paragraph. */
const CODE = /(?<!`)(`+)(?!`)(?:[^\n]|\n(?![ \t]*\n)){0,2000}?(?<!`)\1(?!`)/g;
const MATH = /\$\$(?:[^\n]|\n(?![ \t]*\n)){1,2000}?\$\$|(?<![\\$])\$(?=[^\s$])[^$\n]{1,500}(?<=\S)\$(?![\d$])/g;
const FRAME = /^\s*(?:>\s*)*(?:[-*+]\s+|\d{1,9}[.)]\s+)?$/;

/** A link target that says a picture is still to come: 待補, TODO, placeholder. */
const WORD =
  /^(?:(?:圖片?|图片?|圖像|图像|照片|網址|网址|連結|链接|image|picture|photo|url|link)?[\s_:：-]*(?:待補充?|待补充?|待定|待查|待找|待加入?|待插入|暫缺|暂缺|尚缺|to[\s_-]?do|tbd|tba|placeholder|to be added|coming soon)[\s_-]*(?:圖片?|图片?|image|picture|photo|url|link)?)(?:\.(?:png|jpe?g|gif|webp|svg))?$/i;
/** The address of `![alt](address)` left as the word for an address. */
const GENERIC = /^(?:圖片?|图片?|網址|网址|連結|链接|image|picture|url|link|none|n\/a|無|无|\.{3,}|…+|[?？]+|x{3,})$/i;
const PLACEHOLDER_HOST = /(?:^|\.)(?:placeholder\.com|placehold\.(?:it|co)|placekitten\.com|dummyimage\.com)$/i;

/** A whole line in brackets that only promises a picture: `[圖片待補]`, `（此處插入圖片：…）`, `[Image placeholder: …]`. */
const PROMISE =
  /^\s*(?:>\s*)*(?:[-*+]\s+)?[*_]{0,2}!?[[(（【［]([^\]\n)）】］]{1,120})[\])）】］][*_]{0,2}\s*(?:[。.]\s*)?$/;
const PICTURE = "(?:示意|插|附|配)?(?:圖片|图片|圖像|图像|圖表|图表|照片|圖|图)";
const LATER = "(?:待補充?|待补充?|待插入|待加入|待附上?)";
const DRAWN = "(?:image|picture|photo|figure|illustration|diagram)";
/** What such a line says from its first word: a caption that only holds one of these words is none. */
const PENDING = new RegExp(
  [
    String.raw`^${PICTURE}\s*[:：]?\s*${LATER}(?:$|[\s:：,，。;；-])`,
    String.raw`^${LATER}\s*[:：]?\s*(?:一?[張张幅])?${PICTURE}(?:$|[\s:：,，。;；-])`,
    String.raw`^(?:此處|此处|這裡|这里)?(?:可|請|请|應|应)?(?:插入|放入|加入|補上|补上)(?:一?[張张幅])?${PICTURE}(?:$|[\s:：,，。;；-])`,
    String.raw`^${DRAWN}\s*[:-]?\s*(?:placeholder|todo|tbd|to be added|coming soon|goes here|here)(?:$|[\s:,.;-])`,
    String.raw`^(?:placeholder|todo|tbd)\s*[:-]?\s*(?:for\s+|add\s+|insert\s+)?(?:an?\s+|the\s+)?${DRAWN}(?:$|[\s:,.;-])`,
    String.raw`^insert\s+(?:an?\s+|the\s+)?${DRAWN}(?:$|[\s:,.;-])`
  ].join("|"),
  "i"
);

const decoded = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** The target of `![alt](inner)`: without the angle brackets, the title, a size and the zero-width space the note writer puts in. */
function targetOf(inner: string): string {
  const text = inner.replace(/\u200b/g, "").trim();
  const angle = /^<([^>]*)>/.exec(text);
  return (angle ? angle[1] : text.replace(/(?<!\s)\s+(?:"[^"]*"|'[^']*'|\([^()]*\)|=\d*x\d*)$/, "")).trim();
}
const wikiTarget = (inner: string): string => inner.split("|")[0].replace(/\\$/, "").trim();
function sourceOf(tag: string): string {
  const src = /\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(tag);
  return src?.[1] ?? src?.[2] ?? src?.[3] ?? "";
}

/** "placeholder": names no picture at all. "missing": a file the vault does not have, or the address of a service for dummy pictures. */
function judge(target: string, wiki: boolean, exists: PictureCheck["exists"]): "placeholder" | "missing" | undefined {
  const text = decoded(target).trim();
  if (!text || (!wiki && text === "#")) return "placeholder";
  const web = /^(?:https?:)?\/\/([^/?#\s]*)([^?#]*)/i.exec(text);
  if (web) {
    const host = web[1].replace(/:\d+$/, "");
    // Only a file that is called nothing else (placeholder.png): `todo-list.png` is a picture of a list.
    return PLACEHOLDER_HOST.test(host) || WORD.test(web[2].split("/").pop() || "-") || WORD.test(host)
      ? "missing"
      : undefined;
  }
  if (/^[a-z][a-z0-9+.-]+:/i.test(text) || text.startsWith("#")) return undefined;
  const file = text.split("#")[0].trim();
  // A file that is there is a picture, whatever its name says.
  if (exists?.(file) || exists?.(file.split("?")[0])) return undefined;
  if (WORD.test(file.split("/").pop() ?? file) || (!wiki && GENERIC.test(file))) return "placeholder";
  return exists ? "missing" : undefined;
}

/** The lines that are code or math without a fence: an indented block, `<pre>`. */
function codeLines(lines: readonly string[], fenced: readonly boolean[]): boolean[] {
  let pre = false;
  let list = false;
  let before = "";
  let indented = false;
  return lines.map((line, index) => {
    if (fenced[index]) return true;
    const inPre = pre || /<pre\b/i.test(line);
    pre = inPre && !/<\/pre>/i.test(line);
    if (/^\s*(?:[-*+]|\d{1,9}[.)])\s/.test(line) && !/^(?: {4}|\t)/.test(line)) list = true;
    else if (/^\S/.test(line)) list = false;
    // Below a list item an indent is the item's own text; after a line of text it continues that line.
    const deep = /^(?: {4}|\t)/.test(line);
    if (line.trim()) indented = deep && !list && (!before.trim() || indented);
    before = line;
    return inPre || (indented && deep);
  });
}

/**
 * AI text on its way into a note: takes out the pictures that were only promised, so the note never shows a broken one. A picture goes when
 * its target is empty or a placeholder word, or names a file the vault does not have; a line that only promises a picture in brackets goes
 * too. Web pictures, files that exist, and whatever the note already had stay; code is never changed. Text around a dropped picture stays; a
 * line that held nothing else goes with it, and so does a blank line that would be left doubled.
 */
export function dropPlaceholderPictures(markdown: string, check: PictureCheck = {}): string {
  if (!/!\[|<img\b|[[(（【［]/i.test(markdown)) return markdown;
  const lines = markdown.split("\n");
  const code = codeLines(lines, fencedLines(lines.map(line => line.replace(/^\s*(?:>\s?)*/, ""))));
  // Code and math keep their place but never match.
  const blank = (text: string): string => text.replace(/[^\n]/g, "\0");
  const shown = lines.map((line, index) => (code[index] ? "" : line)).join("\n");
  const visible = shown.replace(CODE, blank).replace(MATH, blank).split("\n");
  const oldLines = new Set((check.old ?? "").split("\n").map(line => line.trim()));
  const oldTargets = new Set<string>();
  for (const [pattern, read] of [
    [LINK, targetOf],
    [WIKI, wikiTarget],
    [TAG, sourceOf]
  ] as const)
    for (const match of (check.old ?? "").matchAll(pattern)) oldTargets.add(imageKey(read(match[1] ?? match[0])));
  const gone = (target: string, wiki: boolean): boolean => {
    const why = judge(target, wiki, check.exists);
    return why === "placeholder" || (why === "missing" && !oldTargets.has(imageKey(target)));
  };
  const out: string[] = [];
  let dropped = false;
  lines.forEach((line, index) => {
    if (dropped && !line.trim() && (out.length === 0 || !out[out.length - 1].trim())) return;
    dropped = false;
    if (code[index]) return void out.push(line);
    const masked = visible[index];
    const cuts: Array<[number, number]> = [];
    const cut = (match: RegExpMatchArray): void => void cuts.push([match.index!, match.index! + match[0].length]);
    for (const match of masked.matchAll(WIKI)) if (gone(wikiTarget(match[1]), true)) cut(match);
    for (const match of masked.matchAll(LINK)) if (gone(targetOf(match[1]), false)) cut(match);
    for (const match of masked.matchAll(TAG)) if (gone(sourceOf(match[0]), false)) cut(match);
    if (!cuts.length) {
      const promise = PROMISE.exec(masked);
      if (promise && PENDING.test(promise[1].trim()) && !oldLines.has(line.trim())) {
        dropped = true;
        return;
      }
      return void out.push(line);
    }
    cuts.sort((a, b) => a[0] - b[0]);
    let text = "";
    let at = 0;
    for (const [start, end] of cuts) {
      if (start < at) continue;
      // `[![alt](target)](page)`: the link around the picture has nothing left to show.
      const tail = line[start - 1] === "[" ? /^\]\([^()\n]{0,1500}\)/.exec(masked.slice(end)) : null;
      text += line.slice(at, tail ? start - 1 : start);
      at = end + (tail ? tail[0].length : 0);
    }
    text += line.slice(at);
    if (FRAME.test(text)) dropped = true;
    else out.push(text.trimEnd());
  });
  return out.join("\n");
}

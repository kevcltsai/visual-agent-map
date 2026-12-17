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
const CODE = /(?<!`)(`+)(?!`)[^\n]{0,2000}?(?<!`)\1(?!`)/g;
const FRAME = /^\s*(?:>\s*)*(?:[-*+]\s+|\d{1,9}[.)]\s+)?$/;

/** A link target that says a picture is still to come: 待補, TODO, placeholder. */
const WORD =
  /^(?:(?:圖片?|图片?|圖像|图像|照片|網址|网址|連結|链接|image|picture|photo|url|link)?[\s_:：-]*(?:待補充?|待补充?|待定|待查|待找|待加入?|待插入|暫缺|暂缺|尚缺|to[\s_-]?do|tbd|tba|placeholder|to be added|coming soon)[\s_-]*(?:圖片?|图片?|image|picture|photo|url|link)?)(?:\.(?:png|jpe?g|gif|webp|svg))?$/i;
/** The address of `![alt](address)` left as the word for an address. */
const GENERIC = /^(?:圖片?|图片?|網址|网址|連結|链接|image|picture|url|link|none|n\/a|無|无|\.{3,}|…+|[?？]+|x{3,})$/i;
const PLACEHOLDER_HOST = /(?:^|\.)(?:placeholder\.com|placehold\.(?:it|co)|placekitten\.com|dummyimage\.com)$/i;

/** A whole line in brackets that only promises a picture: `[圖片待補]`, `（此處插入圖片：…）`, `[Image placeholder: …]`. */
const PROMISE =
  /^\s*(?:>\s*)*(?:[-*+]\s+)?[*_]{0,2}!?[[(（【［]([^\]\n)）】］]{1,120})[\])）】］][*_]{0,2}\s*[。.]?\s*$/;
const PICTURE = /圖|图|照片|\b(?:image|picture|photo|figure|illustration)\b/i;
const PENDING =
  /待補|待补|待插入|待加入|(?:此處|此处|這裡|这里)(?:可|請|请|應|应)?(?:插入|放|加入|補|补)|\b(?:placeholder|todo|tbd|to be added|insert (?:an? |the )?(?:image|picture|photo|figure|illustration)|(?:image|picture|photo|figure|illustration) here)\b/i;

const decoded = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** The target of `![alt](inner)`: without the angle brackets, the title and the zero-width space the note writer puts in. */
function targetOf(inner: string): string {
  const text = inner.replace(/\u200b/g, "").trim();
  const angle = /^<([^>]*)>/.exec(text);
  return (angle ? angle[1] : text.replace(/\s+(?:"[^"]*"|'[^']*')$/, "")).trim();
}

/** "placeholder": names no picture at all. "missing": a file the vault does not have. */
function judge(target: string, wiki: boolean, exists: PictureCheck["exists"]): "placeholder" | "missing" | undefined {
  const text = decoded(target).trim();
  if (!text || (!wiki && text === "#")) return "placeholder";
  const web = /^https?:\/\/([^/?#\s]*)([^?#]*)/i.exec(text);
  if (web) {
    const host = web[1].replace(/:\d+$/, "");
    const file = web[2].split("/").pop() ?? "";
    return PLACEHOLDER_HOST.test(host) || (file && PENDING.test(file)) || WORD.test(host) ? "placeholder" : undefined;
  }
  if (/^[a-z][a-z0-9+.-]+:/i.test(text) || text.startsWith("#")) return undefined;
  const file = text.split("#")[0].trim();
  // A file that is there is a picture, whatever its name says.
  if (exists?.(file)) return undefined;
  if (WORD.test(file.split("/").pop() ?? file) || (!wiki && GENERIC.test(file))) return "placeholder";
  return exists ? "missing" : undefined;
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
  const code = fencedLines(lines.map(line => line.replace(/^\s*(?:>\s?)*/, "")));
  const oldLines = new Set((check.old ?? "").split("\n").map(line => line.trim()));
  const oldTargets = new Set<string>();
  for (const [pattern, read] of [
    [LINK, targetOf],
    [WIKI, (inner: string) => inner.split("|")[0].replace(/\\$/, "").trim()]
  ] as const)
    for (const match of (check.old ?? "").matchAll(pattern)) oldTargets.add(imageKey(read(match[1])));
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
    // Inline code keeps its place but never matches.
    const masked = line.replace(CODE, text => "\0".repeat(text.length));
    const cuts: Array<[number, number]> = [];
    const cut = (match: RegExpMatchArray): void => void cuts.push([match.index!, match.index! + match[0].length]);
    for (const match of masked.matchAll(WIKI))
      if (gone(match[1].split("|")[0].replace(/\\$/, "").trim(), true)) cut(match);
    for (const match of masked.matchAll(LINK)) if (gone(targetOf(match[1]), false)) cut(match);
    for (const match of masked.matchAll(TAG)) {
      const src = /\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(match[0]);
      if (gone(src?.[1] ?? src?.[2] ?? src?.[3] ?? "", false)) cut(match);
    }
    if (!cuts.length) {
      const promise = PROMISE.exec(masked);
      if (promise && PICTURE.test(promise[1]) && PENDING.test(promise[1]) && !oldLines.has(line.trim())) {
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

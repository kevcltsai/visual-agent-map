/**
 * Obsidian makes a tag of every `#` that starts a word and is followed by more than digits, and a full-width mark does not end it: the
 * text 「第 #12：晨跑」 puts the tag `#12：晨跑` in the user's tag list. In the file such a `#` is written `\#`, which reads as the
 * same text and is no tag. Only the file holds the backslash: a note is read without it ({@link readTags}), so every text VAM
 * shows, compares or hashes is as it was before, and {@link writeTags} puts it back.
 *
 * Code, formulas, wikilinks, addresses, HTML and `%%` comments are left alone: a backslash would show there, or break them.
 */

/** What a tag may be made of, as Obsidian reads it. */
const TAG = /#([^\u2000-\u206F\u2E00-\u2E7F'!"#$%&()*+,.:;<=>?@^`{|}~[\]\\\s]+)/uy;
/** What stands right before a tag, apart from a space: the start or end of a mark. */
const BEFORE = /[\s*_=~[>|]/;
/** Marks nobody puts in a tag on purpose. */
const SENTENCE_MARK = /[，。、：；！？（）「」『』【】《》〈〉［］｛｝…—～]/u;

/** A stretch in which a `#` is no tag for us; the longest forms first. Each is tried only at a character that can start one. */
const SKIPPED: readonly RegExp[] = [
  /(`+)(?!`)(?:(?!\n[ \t]*\n)[\s\S])*?(?<!`)\1(?!`)/y, // a code span ends in its paragraph
  /<!--[\s\S]*?-->/y,
  /%%[\s\S]*?%%/y,
  /\$\$[\s\S]*?\$\$/y,
  /\$(?![\s$])(?:\\.|[^$\\\n])*?(?<!\s)\$(?!\d)/y,
  /\[\[[^\n]*?\]\]/y,
  /\]\((?:<[^>\n]*>|(?:[^()\s\\]|\\.|\([^()\s]*\))*)(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'))?[ \t]*\)/y,
  /<\/?[A-Za-z][^<>\n]*>/y,
  /https?:\/\/[^\s<>]+/y
];
const STARTS = /[`<%$[\]h]/;
const FENCE = /^(?:[ \t]*(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t])))*[ \t]*(`{3,}(?!`)|~{3,}(?!~))(.*)$/;

interface Found {
  /** Where the `#` is, or the backslash before it. */
  at: number;
  /** The tag without its `#`. */
  name: string;
  escaped: boolean;
}

const bodyStart = (text: string): number => /^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(text)?.[0].length ?? 0;

/** The stretches of `text` outside its properties and its code blocks. */
function* prose(text: string): Generator<[from: number, to: number]> {
  let from = bodyStart(text);
  let fence = "";
  for (let at = from; at < text.length;) {
    const newline = text.indexOf("\n", at);
    const end = newline < 0 ? text.length : newline + 1;
    const mark = FENCE.exec(text.slice(at, end).replace(/\r?\n$/, ""));
    if (fence) {
      if (mark && mark[1].startsWith(fence) && !mark[2].trim()) {
        fence = "";
        from = end;
      }
    } else if (mark && !(mark[1][0] === "`" && mark[2].includes("`"))) {
      if (at > from) yield [from, at];
      fence = mark[1];
    }
    at = end;
  }
  if (!fence && from < text.length) yield [from, text.length];
}

/** Every `#` Obsidian makes a tag of, and every `\#` it would make one of without the backslash. */
function tagsIn(text: string): Found[] {
  const found: Found[] = [];
  if (!text.includes("#")) return found;
  for (const [from, to] of prose(text)) {
    const part = text.slice(from, to);
    for (let at = 0; at < part.length;) {
      if (STARTS.test(part[at])) {
        const skipped = SKIPPED.map(form => {
          form.lastIndex = at;
          return form.exec(part)?.[0].length ?? 0;
        }).find(Boolean);
        if (skipped) {
          at += skipped;
          continue;
        }
      }
      const escaped = part[at] === "\\" && part[at + 1] === "#";
      if (part[at] === "\\" && !escaped) {
        at += 2;
        continue;
      }
      if ((escaped || part[at] === "#") && (at === 0 || BEFORE.test(part[at - 1]))) {
        TAG.lastIndex = at + (escaped ? 1 : 0);
        const name = TAG.exec(part)?.[1];
        if (name && !/^\d+$/.test(name)) {
          found.push({ at: from + at, name, escaped });
          at += name.length;
        }
      }
      at++;
    }
  }
  return found;
}

const namesOf = (found: readonly Found[], escaped: boolean): Set<string> =>
  new Set(found.filter(tag => tag.escaped === escaped).map(tag => tag.name));

/** `text` with each tag `pick` names changed; from the end, so the places stay right. */
function changed(text: string, found: readonly Found[], pick: (tag: Found) => boolean, change: string): string {
  let next = text;
  for (const tag of [...found].reverse())
    if (pick(tag)) next = `${next.slice(0, tag.at)}${change}${next.slice(tag.at + (tag.escaped ? 2 : 1))}`;
  return next;
}

/** The text of a file without the backslashes of {@link writeTags}. One the user has as a real tag too keeps its backslash, so both stay what they are. */
export function readTags(text: string): string {
  if (!text.includes("\\#")) return text;
  const found = tagsIn(text);
  const real = namesOf(found, false);
  return changed(text, found, tag => tag.escaped && !real.has(tag.name), "#");
}

/**
 * Whose text is written: `ai`: the AI's, in a card; `unsure`: what somebody else may have meant as a tag stays one; `copied`: from other
 * cards or files, where only the part of a sentence is no tag; `user`: the user's own, where every tag is meant.
 */
export type TagWriter = "ai" | "unsure" | "copied" | "user";

/** Which names are tags in a note, and which have a backslash there. It goes with a text that is put in another note, or back in its own. */
export interface TagNames {
  real: readonly string[];
  plain: readonly string[];
}
/** The names in a note's file, as a field of the note; absent when there are none. */
export function tagNamesOf(text: string): { tagNames?: TagNames } {
  if (!/(?:^|[\s*_=~[>|])\\?#[^\s#]/.test(text)) return {}; // almost every note, and quick
  const found = tagsIn(text);
  return found.length ? { tagNames: { real: [...namesOf(found, false)], plain: [...namesOf(found, true)] } } : {};
}
/** The names of several notes together. */
export const joinTagNames = (notes: readonly { tagNames?: TagNames }[]): TagNames => ({
  real: notes.flatMap(note => note.tagNames?.real ?? []),
  plain: notes.flatMap(note => note.tagNames?.plain ?? [])
});

/** A line of nothing but tags, with a label or without: there the AI was asked for tags. */
const TAG_LINE =
  /^(?:[ \t]*(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t])))*[ \t]*(?:[^#\n]{0,16}[:：][*_]*[ \t]*)?(?:#[^\s#]+(?:[ \t][ \t,、]*)?)+$/u;
function onTagLine(text: string, at: number): boolean {
  return TAG_LINE.test(lineOf(text, at).replace(/\r$/, ""));
}
/** `#12：晨跑`, `#N`: part of a sentence, whoever wrote it. */
const neverMeant = (name: string): boolean => SENTENCE_MARK.test(name) || /^[A-Za-z]$/.test(name);

/**
 * `text` as it goes into the file: each `#` that would make a tag nobody asked for gets a backslash. `before` is the file as it was: its
 * tags stay tags, and what was no tag there does not become one; `from`: the same for the notes the text comes from.
 */
export function writeTags(text: string, writer: TagWriter, before = "", from?: TagNames): string {
  if (!text.includes("#")) return text;
  const found = tagsIn(text);
  if (!found.length) return text;
  const old = tagsIn(before);
  const real = new Set([...namesOf(old, false), ...(from?.real ?? [])]);
  const plain = new Set([...namesOf(old, true), ...(from?.plain ?? [])]);
  const meant = ({ at, name }: Found): boolean =>
    real.has(name) ||
    (!plain.has(name) &&
      (writer === "user" ||
        (!neverMeant(name) &&
          (onTagLine(text, at) || writer === "copied" || (writer === "unsure" && !/^\d/.test(name))))));
  // One name is a tag everywhere in a note or nowhere, so that reading gives back exactly what was written.
  const kept = new Set(found.filter(tag => !tag.escaped && meant(tag)).map(tag => tag.name));
  return changed(text, found, tag => !tag.escaped && !kept.has(tag.name), "\\#");
}

/** A number, or one letter, with a mark of a sentence after it: `#12：晨跑`, `#N，再看`. */
const unmistakable = (name: string): boolean => SENTENCE_MARK.test(name) && /^(?:\d|[A-Za-z](?![A-Za-z]))/.test(name);

const lineOf = (text: string, at: number): string => {
  const end = text.indexOf("\n", at);
  return text.slice(text.lastIndexOf("\n", at - 1) + 1, end < 0 ? text.length : end);
};
/** A line without the marks of a quote or a callout, which a card is read without. */
const plainLine = (line: string): string => line.replace(/^[\s>]+/, "").trim();

/**
 * The tags in a card's file that were never meant, for the one repair of older cards. `aiText`: the parts the AI is known to have written
 * and nobody changed since; there every tag of a sentence goes, but not one of `own`, the tags the user has in other notes. Anywhere else
 * only the unmistakable one.
 */
export function repairTags(text: string, aiText: readonly string[], own: ReadonlySet<string> = new Set()): string {
  const ai = new Set(aiText.flatMap(part => part.split("\n").map(plainLine)).filter(line => line.includes("#")));
  return changed(
    text,
    tagsIn(text),
    ({ at, name, escaped }) =>
      !escaped &&
      (unmistakable(name) ||
        (!own.has(name) && ai.has(plainLine(lineOf(text, at))) && (neverMeant(name) || !onTagLine(text, at)))),
    "\\#"
  );
}

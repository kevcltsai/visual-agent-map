import { isPlainTabId } from "./tabs";

/**
 * Where the texts of tabs are in a note, and the note without them. It depends on nothing of Obsidian: every reader of notes for
 * a provider uses it. The keys and sections themselves are note-store.ts's.
 */
export type PlainPart = "plain" | "plain-detail";
export const plainOpen = (tab: string, part: PlainPart = "plain") => `<!-- vam-${part}:${tab} -->`;
export const plainClose = (tab: string, part: PlainPart = "plain") => `<!-- /vam-${part}:${tab} -->`;

/** Where the section of a tab is in a note: from its heading line to the end of its closing marker. */
export function sectionBounds(
  content: string,
  tab: string,
  part: PlainPart = "plain"
): { from: number; to: number; body: string } | undefined {
  const start = content.indexOf(plainOpen(tab, part));
  if (start < 0) return undefined;
  const end = content.indexOf(plainClose(tab, part), start);
  if (end < 0) return undefined;
  const bodyFrom = start + plainOpen(tab, part).length;
  const before = content.slice(0, start);
  const heading = /(?:^|\n)(## [^\r\n]*(?:\r?\n)+)$/.exec(before);
  const from = heading ? start - heading[1].length : start;
  return { from, to: end + plainClose(tab, part).length, body: content.slice(bodyFrom, end).trim() };
}

/** The note without the two sections of this tab, with the blank line before each; every other byte stays. */
export function withoutTabSections(content: string, tab: string): string {
  let next = content;
  for (const part of ["plain", "plain-detail"] as const) {
    // A merge of two versions of the note can leave a section twice.
    for (let bounds = sectionBounds(next, tab, part); bounds; bounds = sectionBounds(next, tab, part)) {
      const tail = next.slice(bounds.to);
      // Text the user put right behind the section keeps its distance to what stood before it.
      const alone = !tail.trim() || /^\r?\n\r?\n/.test(tail);
      next = next.slice(0, bounds.from).replace(alone ? /\r?\n\r?\n$/ : /$^/, "") + tail;
    }
  }
  return next;
}

const FRONTMATTER = /^(\uFEFF?---\r?\n)([\s\S]*?)(\r?\n---(?:\r?\n|$))/;
const TAB_KEY = /^["']?plain-(?:detail-)?(?:summary|source|hash)-/;

/**
 * The note without anything of any tab: what may reach a provider, and what a source's revision is taken of. A note that
 * holds no tab is returned unchanged.
 */
export function withoutPlainTabs(content: string): string {
  const tabs = new Set([...content.matchAll(/<!-- vam-plain(?:-detail)?:(\S+) -->/g)].map(match => match[1]));
  let next = [...tabs].filter(isPlainTabId).reduce(withoutTabSections, content);
  const match = FRONTMATTER.exec(next);
  if (match && /(^|\n)["']?plain-/.test(match[2])) {
    let held = false;
    const kept = match[2].split(/\r?\n/).filter(line => {
      // A value may run over the lines below its key.
      if (/^[^\s#-]|^-\S/.test(line) || /^["']/.test(line)) held = TAB_KEY.test(line);
      return !held;
    });
    next = match[1] + kept.join("\n") + match[3] + next.slice(match[0].length);
  }
  return next;
}

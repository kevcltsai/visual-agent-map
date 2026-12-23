// Marks the sentence of a card that talks about the topic the user came from, on the screen only.
import { lettersOf, shownLetters } from "./find-related";

const MARK = "vam-related-mark";

/** Marks `quote` where it stands in the shown text of `root`; the first mark, or null when the text does not show it. */
export function markPassage(root: HTMLElement, quote: string): HTMLElement | null {
  const said = shownLetters(quote);
  const doc = root.ownerDocument;
  if (!said || !doc) return null;
  let text = "";
  /** Which text node, and which place in it, each letter of `text` comes from. */
  const from: [Text, number][] = [];
  const walk = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
  for (let node = walk.nextNode() as Text | null; node; node = walk.nextNode() as Text | null) {
    // Footnote numbers are not in the sentence.
    if (node.parentElement?.closest("sup, button")) continue;
    for (let at = 0; at < node.data.length; at++)
      for (const letter of lettersOf(node.data[at])) {
        text += letter;
        from.push([node, at]);
      }
  }
  const start = text.indexOf(said);
  if (start < 0) return null;
  const places = new Map<Text, [number, number]>();
  for (const [node, at] of from.slice(start, start + said.length))
    places.set(node, [places.get(node)?.[0] ?? at, at + 1]);
  const last = from[start + said.length - 1][0];
  let first: HTMLElement | null = null;
  for (const [node, [begin, end]] of places) {
    const range = doc.createRange();
    range.setStart(node, begin);
    // The full stop belongs to the sentence.
    range.setEnd(node, node === last && /^[\p{P}]/u.test(node.data.slice(end)) ? end + 1 : end);
    const mark = doc.createElement("mark");
    mark.className = MARK;
    range.surroundContents(mark);
    first ??= mark;
  }
  return first;
}

export function clearPassage(root: HTMLElement): void {
  for (const mark of Array.from(root.querySelectorAll(`mark.${MARK}`))) {
    const parent = mark.parentNode;
    mark.replaceWith(...Array.from(mark.childNodes));
    parent?.normalize();
  }
}

// Adjacent full-width punctuation squeeze for Chinese ebook prose (clreq 6.3.2.2: two marks side by side take one and a
// half character widths, not two). Browsers do this only with `text-spacing-trim` and a font that has the halt/chws
// features; Safari and the Apple Song/Ming faces have neither, so the ebook wraps the first mark of each pair in a span
// that the stylesheet pulls half a character closer (`.eb-pc`). Only the DOM changes, never the text.

const OPEN = "「『（〈《【〔";
const CLOSE = "」』）〉》】〕";
const MARKS = OPEN + CLOSE + "，。、；：？！";

/**
 * Offsets of every full-width mark whose following mark can safely move half a character closer: only where the half
 * between them is blank in Taiwan-style fonts, i.e. the first is a closing bracket (blank right half) or the second an
 * opening bracket (blank left half). Centred marks before a closing bracket (。」 ？」) stay apart, or their ink collides.
 * Pure.
 */
export function squeezeOffsets(text: string): number[] {
  const out: number[] = [];
  for (let i = 0; i + 1 < text.length; i++) {
    const a = text[i];
    const b = text[i + 1];
    if ((CLOSE.includes(a) && MARKS.includes(b)) || (OPEN.includes(b) && MARKS.includes(a))) out.push(i);
  }
  return out;
}

/** True when the page's prose font still sets 」。 two characters wide, i.e. the browser did not squeeze it. */
export function needsSqueeze(doc: Document, probeParent: HTMLElement): boolean {
  const probe = doc.createElement("span");
  probe.style.cssText = "position:absolute;visibility:hidden;white-space:nowrap";
  probe.textContent = "」。";
  probeParent.append(probe);
  const ratio = probe.getBoundingClientRect().width / parseFloat(getComputedStyle(probe).fontSize || "16");
  probe.remove();
  return ratio > 1.75;
}

/** Wraps the first mark of each adjacent pair under `root` (code and preformatted text are left alone). */
export function squeezePunctuation(doc: Document, root: HTMLElement): void {
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text;
    if (text.parentElement?.closest("code, pre, .eb-pc")) continue;
    if (squeezeOffsets(text.data).length) texts.push(text);
  }
  for (const text of texts) {
    const offsets = squeezeOffsets(text.data);
    let rest = text;
    let consumed = 0;
    for (const at of offsets) {
      const mark = at > consumed ? rest.splitText(at - consumed) : rest;
      rest = mark.splitText(1);
      consumed = at + 1;
      const span = doc.createElement("span");
      span.className = "eb-pc";
      mark.replaceWith(span);
      span.append(mark);
    }
  }
}

/** Start and end of a span in a text. */
type Span = [number, number];

/**
 * A run of backticks opens a code span up to the next run of the same length. A run without such a partner may still open one with its
 * last backticks (the last two of three, when a run of two follows), the most of them first. A pattern would read every backtick of a
 * long run again for each of its starts; here each run is looked at once. `ends`: a span does not go past one of these.
 */
function spans(text: string, ends: RegExp | null): Span[] {
  const runs = Array.from(text.matchAll(/`+/g), match => ({ at: match.index, size: match[0].length }));
  const ofSize = new Map<number, { list: number[]; next: number }>();
  runs.forEach(({ size }, index) => {
    const known = ofSize.get(size);
    if (known) known.list.push(index);
    else ofSize.set(size, { list: [index], next: 0 });
  });
  const stops = ends ? Array.from(text.matchAll(ends), match => match.index) : [];
  const found: Span[] = [];
  let stop = 0;
  for (let index = 0; index < runs.length; index++) {
    const { at, size } = runs[index];
    while (stop < stops.length && stops[stop] < at) stop++;
    const limit = stops[stop] ?? text.length;
    for (let ticks = size; ticks > 0; ticks--) {
      const same = ofSize.get(ticks);
      if (!same) continue;
      while (same.next < same.list.length && same.list[same.next] <= index) same.next++;
      const close = same.list[same.next];
      if (close === undefined || runs[close].at > limit) continue;
      found.push([at + size - ticks, runs[close].at + ticks]);
      index = close;
      break;
    }
  }
  return found;
}

/** The code spans of a text, as start and end. */
export const codeSpans = (text: string): Span[] => spans(text, null);

/** The code spans of a text that open and close on the same line. */
export const lineCodeSpans = (text: string): Span[] => spans(text, /[\n\r\u2028\u2029]/g);

/** The text without the code spans that open and close on the same line. */
export function withoutLineCode(text: string): string {
  let kept = "",
    from = 0;
  for (const [start, end] of lineCodeSpans(text)) {
    kept += text.slice(from, start);
    from = end;
  }
  return kept + text.slice(from);
}

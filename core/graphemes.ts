type GraphemeSegmenter = new (
  locale?: string,
  options?: { granularity: "grapheme" }
) => { segment(input: string): Iterable<{ segment: string }> };

/** Splits text into grapheme clusters (code points when `Intl.Segmenter` is unavailable). */
export function graphemes(value: string): string[] {
  const Segmenter = (Intl as { Segmenter?: GraphemeSegmenter }).Segmenter;
  if (Segmenter)
    return Array.from(new Segmenter(undefined, { granularity: "grapheme" }).segment(value), part => part.segment);
  return Array.from(value);
}

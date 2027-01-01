/** Characters that end a link in prose: space, quotes, brackets, full-width punctuation. A balanced `(…)` group is part of a link (`Foo_(bar)`). */
const URL_STOP = "\\s<>\"'`，。、；：！？（）「」『』《》【】〔〕“”‘’()\\]\\u3000-\\u303f\\uff00-\\uffef";
const CJK_TEXT = "\\u3040-\\u30ff\\u3400-\\u4dbf\\u4e00-\\u9fff";
const URL_GROUP = "\\([^\\s()]*\\)";
const URL_FULL = new RegExp(`https?://(?:[^${URL_STOP}]|${URL_GROUP})+`, "g");
const URL_SHORT_AT_START = new RegExp(`^https?://(?:[^${URL_STOP}${CJK_TEXT}]|${URL_GROUP})+`);
const trimUrl = (url: string): string => url.replace(/(?<![.,;:!?])[.,;:!?]+$/, "");

/**
 * A link found in the user's own text, where it stands. `readings[0]` is the link as written (a Chinese path included);
 * `readings[1]` is the same link cut before the Chinese that follows its ASCII part, present only when the two differ.
 * `https://x/wiki/咖啡` is a path and `https://x/a的成本` is a link and prose: the text alone cannot tell, so both readings
 * go on, as candidates of ONE link, to whatever reads it (video, known source and full-text checks each recognise the right one).
 */
export interface UrlMatch {
  raw: string;
  index: number;
  readings: string[];
}

/** The ONE place that cuts links out of the user's text (research plan, and the sources a planned run carries). */
export function findUrls(text: string): UrlMatch[] {
  return [...text.matchAll(URL_FULL)].map(match => {
    const raw = match[0];
    const full = trimUrl(raw);
    const short = trimUrl(full.match(URL_SHORT_AT_START)?.[0] ?? full);
    return { raw, index: match.index ?? 0, readings: short === full ? [full] : [full, short] };
  });
}

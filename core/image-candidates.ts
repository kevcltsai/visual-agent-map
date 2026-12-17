/** One web image the model offered: its https image link, a title, and the https page it came from. */
export interface ImageCandidate {
  /** A picture-slot search: which picture this is for (1-based). */
  slot?: number;
  title: string;
  url: string;
  source: string;
  /** The page that shows the picture says it shows what was asked for. */
  matches?: true;
}

/** An address as it is written into a note: a backtick or backslash (which `new URL` leaves in a query or fragment) is percent-encoded, nothing else, so it cannot open an inline code span. */
export function noteImageLink(url: string): string {
  return url.replace(/`/g, "%60").replace(/\\/g, "%5C");
}

/** Markdown for a chosen image and a link to the page it came from. */
export function imageMarkdown(candidate: ImageCandidate): string {
  const title = candidate.title.replace(/[`\]\\\r\n[<>]/g, " ");
  return `![${title}](<${noteImageLink(candidate.url)}>)\n\n[${title}](<${noteImageLink(candidate.source)}>)`;
}

const WIKIMEDIA_ORIGINAL =
  /^https:\/\/upload\.wikimedia\.org\/wikipedia\/([^/]+)\/([0-9a-f])\/([0-9a-f]{2})\/([^/?#]+\.(?:jpe?g|png|gif|webp))$/i;

const WIKIMEDIA_THUMB =
  /^(https:\/\/upload\.wikimedia\.org\/wikipedia\/[^/]+\/thumb\/[0-9a-f]\/[0-9a-f]{2}\/[^/?#]+\/)(\d+)(px-[^/?#]+)$/i;
/** The thumbnail widths Wikimedia serves; any other width answers 400 (measured 2026-11-14: 320, 640 and 800 fail). */
const WIKIMEDIA_THUMB_WIDTHS = new Set([20, 40, 60, 120, 250, 330, 500, 960, 1280, 1920, 3840]);

/**
 * A Wikimedia original (can be hundreds of MB, which Obsidian renders blank) as its 1280px thumbnail, and a thumbnail at a
 * width Wikimedia does not serve (it shows as a broken image) moved to 1280px; any other link unchanged.
 */
export function wikimediaThumbnail(url: string): string {
  const thumb = WIKIMEDIA_THUMB.exec(url);
  if (thumb) return WIKIMEDIA_THUMB_WIDTHS.has(Number(thumb[2])) ? url : `${thumb[1]}1280${thumb[3]}`;
  const match = WIKIMEDIA_ORIGINAL.exec(url);
  if (!match) return url;
  const [, project, a, ab, file] = match;
  return `https://upload.wikimedia.org/wikipedia/${project}/thumb/${a}/${ab}/${file}/1280px-${file}`;
}

/** A small Wikimedia thumbnail (under 960px wide) as the 1280px one of the same file; any other link unchanged. */
export function largeWikimediaThumbnail(url: string): string {
  const thumb =
    /^(https:\/\/(?:upload|thumb)\.wikimedia\.org\/wikipedia\/[^/]+\/thumb\/[0-9a-f]\/[0-9a-f]{2}\/[^/?#]+\/)(\d+)(px-[^/?#]+)$/i.exec(
      url
    );
  return thumb && Number(thumb[2]) < 960 ? `${thumb[1]}1280${thumb[3]}` : url;
}

/**
 * The addresses to try, in order, for a picture a search found: a small Wikimedia thumbnail as its 1280px one (a file narrower than 1280px has
 * none and Wikimedia answers an error), then the original file, then the address as given. Any other address is tried alone.
 */
export function probeAddresses(url: string): string[] {
  const large = largeWikimediaThumbnail(url);
  if (large === url) return [url];
  const thumb =
    /^https:\/\/(?:upload|thumb)\.wikimedia\.org\/wikipedia\/([^/]+)\/thumb\/([0-9a-f])\/([0-9a-f]{2})\/([^/?#]+)\//i.exec(
      url
    );
  return thumb
    ? [large, `https://upload.wikimedia.org/wikipedia/${thumb[1]}/${thumb[2]}/${thumb[3]}/${thumb[4]}`, url]
    : [large, url];
}

/** Every Markdown image embed of the text, `![alt](url)` or `![alt](<url>)`, with Wikimedia originals swapped for thumbnails. */
export function wikimediaThumbnails(markdown: string): string {
  return markdown.replace(
    /(!\[[^\]\n]*\]\(<?)(https:\/\/upload\.wikimedia\.org\/[^\s)>]+)/g,
    (_, head: string, url: string) => head + wikimediaThumbnail(url)
  );
}

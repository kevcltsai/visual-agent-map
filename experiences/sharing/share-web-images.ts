/**
 * Web pictures in a shared file: the notes' `<img src="https://…">` are downloaded at export time and carried like the
 * vault's pictures (`vam-asset:<name>`), so the file reads offline. Only raster pictures whose own bytes say so (PNG, JPEG,
 * GIF, WebP) are taken; the server's Content-Type is not trusted. SVG and anything that fails stay web links.
 * No imports of Obsidian, so a unit test can load it directly.
 */

/** One picture larger than this stays a link. */
export const WEB_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
/** Once the file carries this many downloaded bytes, the remaining web pictures stay links. */
export const WEB_IMAGES_MAX_TOTAL_BYTES = 40 * 1024 * 1024;
/** A download that has not finished by then is given up (the picture stays a link). */
export const WEB_IMAGE_TIMEOUT_MS = 15_000;
/** The asset names of downloaded pictures: `web-1`, `web-2` … (vault pictures are `image-N`, files `file-N`). */
export const WEB_ASSET_PREFIX = "web-";

/** The picture type the bytes start with, or null for anything that is not PNG, JPEG, GIF or WebP (SVG and HTML included). */
export function sniffRasterMime(buffer: ArrayBuffer): "image/png" | "image/jpeg" | "image/gif" | "image/webp" | null {
  const b = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 12));
  const ascii = (from: number, text: string): boolean =>
    b.length >= from + text.length && [...text].every((char, at) => b[from + at] === char.charCodeAt(0));
  if (b.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((value, at) => b[at] === value))
    return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (ascii(0, "GIF87a") || ascii(0, "GIF89a")) return "image/gif";
  if (ascii(0, "RIFF") && ascii(8, "WEBP")) return "image/webp";
  return null;
}

const WEB_IMG = /<img\b(?<!<img\b[^>]*?<img)[^>]*?\ssrc="(https:\/\/[^"]+)"[^>]*>/g;

/** The address an attribute value stands for (the serializer escapes `&` and `"`). */
export const webImageAddress = (attribute: string): string =>
  attribute
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

/** The distinct `src` attribute values (as written in the HTML) of the web pictures in note HTML, in order. */
export function webImageSources(html: string): string[] {
  return [...new Set([...html.matchAll(WEB_IMG)].map(match => match[1]))];
}

/**
 * Points every web picture whose `src` value has a name in `names` at that asset (`vam-asset:<name>`) and drops its
 * `srcset` (which would load from the web). Every other picture and the rest of the HTML are left as they are.
 */
export function embedWebImages(html: string, names: ReadonlyMap<string, string>): string {
  if (!names.size) return html;
  return html.replace(WEB_IMG, (tag, src: string) => {
    const name = names.get(src);
    if (!name) return tag;
    return tag
      .replace(/\ssrcset="[^"]*"/gi, "")
      .replace(/(\s)src="[^"]*"/, (_, space: string) => `${space}src="vam-asset:${name}"`);
  });
}

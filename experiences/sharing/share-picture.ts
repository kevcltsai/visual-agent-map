import { fitWithin, SHARE_IMAGE_MAX_EDGE } from "./share-format";

/** Embedded images are re-encoded as WebP at this quality (OQ-8). */
export const SHARE_WEBP_QUALITY = 0.82;
/** For a picture the file shows only as a card's cover: small print on it stays readable at the map's largest zoom. */
// Cut: inside, the whole picture is there, only with fewer pixels; the original stays in the vault
export const SHARE_COVER_MAX_EDGE = 1024;
export const SHARE_COVER_WEBP_QUALITY = 0.75;

const blobToDataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(reader.error ?? new Error("read failed"));
    reader.readAsDataURL(blob);
  });

async function drawable(
  bytes: ArrayBuffer,
  mime: string
): Promise<{ source: CanvasImageSource; width: number; height: number; release(): void }> {
  const blob = new Blob([bytes], { type: mime });
  if (mime !== "image/svg+xml") {
    const bitmap = await createImageBitmap(blob);
    return { source: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() };
  }
  // SVG: an <img> rasterizes it without running anything inside it.
  const url = URL.createObjectURL(blob);
  const image = new Image();
  try {
    image.src = url;
    await image.decode();
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
  // An SVG without width/height has no intrinsic size (the browser reports 300x150): take the viewBox instead.
  const markup = new TextDecoder().decode(bytes);
  const box = /<svg\b[^>]*\sviewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(markup);
  const sized = /<svg\b[^>]*\swidth\s*=/i.test(markup);
  const fromBox = !sized && box && Number(box[1]) > 0 && Number(box[2]) > 0;
  return {
    source: image,
    width: fromBox ? Number(box[1]) : image.naturalWidth || 1024,
    height: fromBox ? Number(box[2]) : image.naturalHeight || 768,
    release: () => URL.revokeObjectURL(url)
  };
}

/** Re-encodes one image: longest edge at most `edge` px, WebP (PNG if the engine cannot produce WebP). Null when it cannot be decoded. */
export async function encodeShareImage(
  bytes: ArrayBuffer,
  mime: string,
  edge: number = SHARE_IMAGE_MAX_EDGE,
  quality: number = SHARE_WEBP_QUALITY
): Promise<string | null> {
  let picture: Awaited<ReturnType<typeof drawable>> | null = null;
  try {
    picture = await drawable(bytes, mime);
    const size = fitWithin(picture.width, picture.height, edge);
    const canvas = createEl("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.drawImage(picture.source, 0, 0, size.width, size.height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/webp", quality));
    if (blob) return await blobToDataUrl(blob);
    const png = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
    return png ? await blobToDataUrl(png) : null;
  } catch {
    return null;
  } finally {
    picture?.release();
  }
}

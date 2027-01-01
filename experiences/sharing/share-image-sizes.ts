import { assetNamesInHtml } from "./share-build";
import type { ShareToneText } from "./share-format";
import { SHARE_COVER_MAX_EDGE, SHARE_COVER_WEBP_QUALITY } from "./share-picture";
import { PREVIEW_COVER_EDGE } from "./share-preview";

type ImageSize = "full" | "cover" | "preview";
/** Longest edge and quality (encodeShareImage) for each; `full` takes that function's own. */
const SIZES: Record<ImageSize, [edge?: number, quality?: number]> = {
  full: [],
  cover: [SHARE_COVER_MAX_EDGE, SHARE_COVER_WEBP_QUALITY],
  preview: [PREVIEW_COVER_EDGE]
};

/** How large each picture goes into the file, by its asset name. */
export class ShareImageSizes {
  /** Pictures only a preview shows, as the picture VAM puts there. */
  private readonly previews = new Set<string>();
  private readonly covers = new Set<string>();
  /** What each picture was converted to: leaving a picture out of a note, or taking it back, can change that. */
  private readonly converted = new Map<string, ImageSize>();

  clear(): void {
    this.previews.clear();
    this.covers.clear();
  }
  addPreview(name: string): void {
    this.previews.add(name);
  }
  /**
   * Finds the pictures that are a cover and nothing else. Anything a reader may look at closely keeps its size: a picture a card's
   * text shows, one on the map, or a cropped cover (a crop shows a part of it at the card's full width). One file can have two names
   * (written with its folder or without), so the file decides: `files` is asset name -> vault path.
   */
  findCovers(
    files: ReadonlyMap<string, string>,
    coverNames: ReadonlyMap<string, string>,
    looks: ReadonlyMap<string, { frame?: object | null }> | undefined,
    shownElsewhere: Iterable<string>
  ): void {
    const fileOf = (name: string): string => files.get(name) ?? name;
    const keep = new Set([...shownElsewhere].map(fileOf));
    for (const [id, name] of coverNames) if (looks?.get(id)?.frame) keep.add(fileOf(name));
    const covers = new Set([...coverNames.values()].map(fileOf).filter(file => !keep.has(file)));
    for (const name of [...files.keys(), ...coverNames.values()]) if (covers.has(fileOf(name))) this.covers.add(name);
  }

  private of(name: string): ImageSize {
    return this.covers.has(name) ? "cover" : this.previews.has(name) ? "preview" : "full";
  }
  /** Longest edge and quality to convert it with. */
  settings(name: string): [edge?: number, quality?: number] {
    return SIZES[this.of(name)];
  }
  done(name: string): void {
    this.converted.set(name, this.of(name));
  }
  isCurrent(name: string): boolean {
    return this.converted.get(name) === this.of(name);
  }
}

/** The pictures a card's texts show by themselves (note, preview, tone tabs). `coverOnTop`: the vault path of the cover the exporter put above the note; `files`: asset name -> vault path. */
export function picturesInTexts(
  note: { html: string; preview?: string; tones?: Record<string, ShareToneText> },
  coverOnTop: string | undefined,
  files: ReadonlyMap<string, string>
): string[] {
  const detail = assetNamesInHtml(note.html);
  if (coverOnTop && files.get(detail[0]) === coverOnTop) detail.shift();
  const beside = Object.values(note.tones ?? {}).flatMap(tone => [tone.previewHtml, tone.detailHtml]);
  return [...detail, ...[note.preview, ...beside].flatMap(html => assetNamesInHtml(html ?? ""))];
}

/** The pictures that stand on the map itself, annotated or not. */
export function picturesOnMap(items: readonly unknown[] | undefined): { id: string; path: string }[] {
  return (items ?? []).flatMap(item => {
    const { kind, id, path } = item as Record<string, unknown>;
    const isPicture = kind === "annotated-image" || kind === "image";
    return isPicture && typeof id === "string" && typeof path === "string" && path ? [{ id, path }] : [];
  });
}

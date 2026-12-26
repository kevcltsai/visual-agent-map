// The cover picture of a card in 「閱讀」: small on the whole map and on the cards below an open one, whole on the card's own page. The map's
// own card shows it as the user framed it (cover-layout.ts); here the same part of the picture is shown. The file is never changed.
import type { CoverFrame } from "../card-cover";
import type { LevelCard } from "./level-face";

export interface LevelPicture {
  src: string;
  /** What tells one picture from another; `src` can be the whole picture in an exported page. */
  key: string;
  /** The part the user chose for the card; null: the whole picture. */
  frame: CoverFrame | null;
  /** Who made it and the page it comes from, where that is known. */
  credit?: string;
  source?: string;
  /** The card's own text shows this picture too. */
  inText?: boolean;
}

/** Width over height of a small picture: every one has the same, so names and conclusions stand in line. */
const SMALL_SHAPE = 3 / 2;
/** On the card's own page; lower where cards follow, so that they stay in sight. */
const TALLEST = 340;
const TALLEST_OVER_CARDS = 170;
/** A small picture shows this much of what is cut off above and below it from the top: heads are up there. */
const FROM_TOP = 1 / 3;
/** The room a small card gives its picture, with the gap to its name (styles.css), and the same where names are a size smaller. */
export const smallPictureRoom = (tight?: boolean): number => (tight ? 34 : 53);

/** Width over height of the pictures seen so far, so that one drawn again has its place at once. */
const shapes = new Map<string, number>();

/** The part of the picture that fills a box of this shape: as much of what the user chose as goes in, never stretched. */
export function partFor(shape: number, frame: CoverFrame | null, box: number): CoverFrame {
  const { x, y, w, h } = frame ?? { x: 0, y: 0, w: 1, h: 1 };
  const own = (shape * w) / h;
  if (own > box) {
    const width = (w * box) / own;
    return { x: x + (w - width) / 2, y, w: width, h };
  }
  const height = (h * own) / box;
  return { x, y: y + (h - height) * FROM_TOP, w, h: height };
}

function lay(img: HTMLElement, { x, y, w, h }: CoverFrame): void {
  Object.assign(img.style, {
    width: `${100 / w}%`,
    height: `${100 / h}%`,
    left: `${(-x / w) * 100}%`,
    top: `${(-y / h) * 100}%`
  });
}

function draw(
  parent: HTMLElement,
  picture: LevelPicture,
  cls: string,
  lazy: boolean,
  fit: (shape: number, img: HTMLElement, box: HTMLElement) => void,
  settled: () => void = () => {}
): HTMLElement {
  const box = parent.createDiv({ cls: `vam-level-picture ${cls}`, attr: { "aria-hidden": "true" } });
  const img = box.createEl("img", {
    attr: { alt: "", draggable: "false", decoding: "async", loading: lazy ? "lazy" : "eager" }
  });
  img.dataset.picture = picture.key;
  const known = shapes.get(picture.key);
  if (known) fit(known, img, box);
  img.addEventListener("load", () => {
    const shape = img.naturalWidth / img.naturalHeight;
    if (shape > 0 && Number.isFinite(shape)) {
      shapes.set(picture.key, shape);
      fit(shape, img, box);
    }
    settled();
  });
  // A picture that cannot be read leaves its room to the words; 「編輯」 says which file it is.
  img.addEventListener("error", () => {
    parent.removeClass("has-picture", "is-picture-above");
    (box.closest(".vam-read-picture") ?? box).remove();
    settled();
  });
  img.src = picture.src;
  return box;
}

/** A small picture beside or above the words of a card. `square`: narrower, where names need the room. */
export function drawSmallPicture(parent: HTMLElement, picture: LevelPicture, square = false): void {
  const box = square ? 1 : SMALL_SHAPE;
  const cls = square ? "is-small is-square" : "is-small";
  draw(parent, picture, cls, true, (shape, img) => lay(img, partFor(shape, picture.frame, box)));
}

/** The picture on the card's own page, all of the part the user chose. The promise ends when its height is known. */
export function drawPagePicture(parent: HTMLElement, picture: LevelPicture, overCards: boolean): Promise<void> {
  const figure = parent.createDiv("vam-read-picture");
  const seen = shapes.has(picture.key);
  const known = new Promise<void>(resolve => {
    draw(
      figure,
      picture,
      "is-page",
      false,
      (shape, img, box) => {
        const part = picture.frame ?? { x: 0, y: 0, w: 1, h: 1 };
        const own = (shape * part.w) / part.h;
        box.style.aspectRatio = String(own);
        box.style.width = `min(100%, ${Math.round((overCards ? TALLEST_OVER_CARDS : TALLEST) * own)}px)`;
        lay(img, part);
      },
      resolve
    );
    if (seen) resolve();
  });
  if (picture.source) {
    const text = [picture.credit, "Wikimedia Commons"].filter(Boolean).join(" · ");
    figure.createEl("a", {
      text,
      cls: "external-link",
      attr: { href: picture.source, target: "_blank", rel: "noopener" }
    });
  }
  return known;
}

/** Pictures already on the screen move into what is drawn next: a new one would be blank for a moment at every repaint. */
export class KeptPictures {
  private kept = new Map<string, HTMLImageElement[]>();
  private static in(root: HTMLElement | null): HTMLImageElement[] {
    return Array.from(root?.querySelectorAll?.<HTMLImageElement>(".vam-level-picture > img") ?? []);
  }
  take(...roots: ReadonlyArray<HTMLElement | null>): void {
    for (const img of roots.flatMap(root => KeptPictures.in(root))) {
      if (!img.complete || !img.naturalWidth) continue;
      const src = img.getAttribute("src") ?? "";
      this.kept.set(src, [...(this.kept.get(src) ?? []), img]);
    }
  }
  /** What is not used again is let go. */
  give(...roots: ReadonlyArray<HTMLElement | null>): void {
    for (const img of roots.flatMap(root => KeptPictures.in(root))) {
      const old = this.kept.get(img.getAttribute("src") ?? "")?.pop();
      if (!old) continue;
      old.setAttribute("style", img.getAttribute("style") ?? "");
      img.replaceWith(old);
    }
    this.kept.clear();
  }
}

/** The same stamp: the picture need not be drawn anew. */
export const pictureStamp = ({ picture }: LevelCard): string =>
  picture
    ? JSON.stringify([picture.key, picture.frame, picture.credit, picture.src.startsWith("data:") ? "" : picture.src])
    : "";

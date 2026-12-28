// 「圖片展開｜閱讀」: at the lower left of every picture with cards around it, and over its text while it is read.
import { t } from "./level-words";
import type { LevelViewHost } from "./level-host";
import { picturesWithParts } from "./picture-tree";

/** The two buttons. `reading`: which of them is pressed now. */
export function drawPicturePick(into: HTMLElement, reading: boolean, choose: () => void): void {
  const pick = into.createDiv({ cls: "vam-level-pick", attr: { role: "group" } });
  for (const read of [false, true]) {
    const text = read ? t("ui.level_view") : t("ui.picture_ring");
    const button = pick.createEl("button", {
      text,
      attr: { type: "button", "aria-pressed": String(read === reading) }
    });
    button.addEventListener("click", event => {
      event.stopPropagation();
      if (read === reading) return;
      // What opens takes the keyboard; it must not stay on a button that is behind it now.
      button.blur?.();
      choose();
    });
  }
}

export class PictureSwitches {
  constructor(
    private readonly host: LevelViewHost,
    private readonly read: (imageId: string) => void
  ) {}
  private readonly bars = new Map<
    string,
    { bar: HTMLElement; picture: HTMLElement; follow: MutationObserver | null }
  >();
  /** Under each picture, over the lines that leave it (the pictures themselves lie under them) and under the cards. */
  place(): void {
    const { map } = this.host.session();
    const { canvasImageEls, stageEl } = this.host.mapCanvas();
    const shows = !!map && !map.aim && !this.host.suspended();
    const parts = shows ? picturesWithParts(map.canvasItems, map.nodes) : new Set<string>();
    for (const [id, { bar, picture, follow }] of this.bars) {
      if (parts.has(id) && bar.isConnected && canvasImageEls.get(id) === picture) continue;
      follow?.disconnect();
      bar.remove();
      this.bars.delete(id);
    }
    const lines = stageEl?.querySelector(":scope > .vam-edges");
    for (const [id, picture] of canvasImageEls) {
      if (!stageEl || !parts.has(id) || this.bars.has(id)) continue;
      const bar = stageEl.createDiv("vam-level-switch vam-picture-switch");
      bar.dataset.pictureId = id;
      lines?.after?.(bar);
      // A press here moves no picture and selects none for the chat.
      for (const type of ["pointerdown", "mousedown", "dblclick", "click", "keydown"])
        bar.addEventListener(type, event => event.stopPropagation());
      drawPicturePick(bar, false, () => this.read(id));
      const move = (): void => {
        const { left, top, height } = picture.style;
        bar.style.left = left;
        bar.style.top = `${parseFloat(top) + parseFloat(height)}px`;
      };
      move();
      // Dragged or resized, alone or with its cards: it goes along.
      const follow = typeof MutationObserver === "undefined" ? null : new MutationObserver(move);
      follow?.observe(picture, { attributes: true, attributeFilter: ["style"] });
      this.bars.set(id, { bar, picture, follow });
    }
  }
  /** Back on the map, the keyboard is where the reading started. */
  focus(imageId: string): void {
    const bar = this.bars.get(imageId)?.bar;
    bar?.querySelector<HTMLElement>("button:last-child")?.focus({ preventScroll: true });
  }
}

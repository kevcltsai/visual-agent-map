/**
 * Follows one pointer drag on `el` (its pointer already captured by the caller): `move` for every move, then exactly one of
 * `release` (pointer up) or `cancel` (pointer cancel, or the capture was lost). The listeners are removed before either runs,
 * and nothing runs after the drag ended. The resize handles of cards, texts and pictures and the canvas drags share it.
 * The returned `stop` ends the drag from outside (Escape, a repaint) without either callback: true when it was still running.
 */
export function followPointerDrag(
  el: HTMLElement,
  drag: { move: (event: PointerEvent) => void; release: () => void; cancel: () => void }
): () => boolean {
  let done = false;
  const stop = (): boolean => {
    if (done) return false;
    done = true;
    el.removeEventListener("pointermove", drag.move);
    el.removeEventListener("pointerup", up);
    el.removeEventListener("pointercancel", cancel);
    el.removeEventListener("lostpointercapture", cancel);
    return true;
  };
  const up = (): void => {
      if (stop()) drag.release();
    },
    cancel = (): void => {
      if (stop()) drag.cancel();
    };
  el.addEventListener("pointermove", drag.move);
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", cancel);
  el.addEventListener("lostpointercapture", cancel);
  return stop;
}

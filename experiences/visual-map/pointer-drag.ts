/**
 * Follows one pointer drag on `el` (its pointer already captured by the caller): `move` for every move, then exactly one of
 * `release` (pointer up) or `cancel` (pointer cancel, or the capture was lost). The listeners are removed before either runs,
 * and nothing runs after the drag ended. The resize handles of cards, texts and pictures and the canvas drags share it.
 */
export function followPointerDrag(
  el: HTMLElement,
  drag: { move: (event: PointerEvent) => void; release: () => void; cancel: () => void }
): void {
  let done = false;
  const end = (then: () => void) => (): void => {
    if (done) return;
    done = true;
    el.removeEventListener("pointermove", drag.move);
    el.removeEventListener("pointerup", up);
    el.removeEventListener("pointercancel", cancel);
    el.removeEventListener("lostpointercapture", cancel);
    then();
  };
  const up = end(() => drag.release()),
    cancel = end(() => drag.cancel());
  el.addEventListener("pointermove", drag.move);
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", cancel);
  el.addEventListener("lostpointercapture", cancel);
}

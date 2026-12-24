/** The redraws of a run's progress: however many steps come together, one redraw shows them all. The end of a run draws at once. */
export class ProgressRender {
  private timer: number | null = null;
  /** `step` tells a redraw on the way from the one at the end: a big map paces the first kind (paint-pace.ts). */
  constructor(private readonly draw: (step: boolean) => void) {}
  /** Draws within 150 ms, with whatever has changed by then. */
  soon(): void {
    this.timer ??= window.setTimeout(() => {
      this.timer = null;
      this.draw(true);
    }, 150);
  }
  /** Draws now; a redraw still waiting is not needed any more. */
  now(): void {
    this.cancel();
    this.draw(false);
  }
  cancel(): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = null;
  }
}

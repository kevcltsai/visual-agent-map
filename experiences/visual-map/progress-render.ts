/** The redraws of a run's progress: however many steps come together, one redraw shows them all. The end of a run draws at once. */
export class ProgressRender {
  private timer: number | null = null;
  constructor(private readonly draw: () => void) {}
  /** Draws within 150 ms, with whatever has changed by then. */
  soon(): void {
    this.timer ??= window.setTimeout(() => {
      this.timer = null;
      this.draw();
    }, 150);
  }
  /** Draws now; a redraw still waiting is not needed any more. */
  now(): void {
    this.cancel();
    this.draw();
  }
  cancel(): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = null;
  }
}

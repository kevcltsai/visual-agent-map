/** A redraw that took less than this is not felt: such a map is redrawn at every step of a run, as it always was. */
const CHEAP_MS = 100;
/** After a costly redraw the map leaves this many times its length free for the work itself before a run may ask for the next. */
const REST = 4;

/**
 * How often the steps of AI runs may redraw the whole map. A map of several hundred cards takes seconds to redraw, and the write of
 * a finished note waits for the same thread: twelve cards at once then spent minutes on redraws nobody could follow, with their
 * finished answers unsaved. What the user does is never paced, and every step shows: the last one asked for is always drawn.
 */
export class PaintPace {
  private ended = -Infinity;
  private cost = 0;
  /** A redraw that began at `from` is over. */
  drew(from: number, now = Date.now()): void {
    this.cost = now - from;
    this.ended = now;
  }
  /** How long the next redraw a run asks for has to wait; 0 = draw now. */
  wait(now = Date.now()): number {
    return this.cost < CHEAP_MS ? 0 : Math.max(0, this.ended + REST * this.cost - now);
  }
}

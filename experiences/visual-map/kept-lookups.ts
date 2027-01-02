import { PathMap } from "../../core/moved-paths";
import { contentHash } from "../../core/content-hash";

/** What was found on the web a day ago is looked for again. */
const KEPT_MS = 24 * 60 * 60_000;
// Cut: inside, only what was looked up on the web is let go: the next research looks it up again
const KEPT_CARDS = 200;

/**
 * What a look-up found (`T`), until the text made from it is written: a research that broke off after it (a time limit, an error, a
 * used-up quota) is tried again from there, not from the start. Only in memory, and only for the same question.
 */
export class KeptLookups<T> {
  private readonly kept = new PathMap<{ asked: string; found: T; at: number }>();
  constructor(
    private readonly now: () => number = Date.now,
    private readonly worth: (found: T) => boolean = Boolean
  ) {}

  /** `key`: what is looked up for, a card or a tree. Nothing found is not kept. */
  async of(key: string, question: unknown, look: () => Promise<T>): Promise<T> {
    const asked = contentHash(JSON.stringify(question));
    const before = this.kept.get(key);
    if (before?.asked === asked && this.now() - before.at < KEPT_MS) return before.found;
    const found = await look();
    this.kept.delete(key);
    if (!this.worth(found)) return found;
    this.kept.set(key, { asked, found, at: this.now() });
    const [oldest] = this.kept.keys();
    if (oldest !== undefined && this.kept.size > KEPT_CARDS) this.kept.delete(oldest);
    return found;
  }

  /** The text is written, or the user stopped the research: the next one looks for itself. */
  drop(key: string): void {
    this.kept.delete(key);
  }
}

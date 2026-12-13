// What a book's chapters hold, so that one picture (by address key) and one work (by work key, even under another file name) is shown once.
// Chapters are made side by side: a caller chooses with `taken` and claims in the same synchronous turn.
import { bodyImageUrls } from "./body-safety";
import { coverSourceKey } from "./cover-block";
import { imageKey } from "./image-dedupe";

/** The claims set aside for a chapter before it is written (an atlas chapter's arranged pictures). */
export interface Holding {
  keys: string[];
  works: string[];
}

export class PictureClaims<R extends Holding = Holding> {
  /** Address keys of the pictures the run already embedded. */
  readonly images = new Set<string>();
  /** Work keys the run placed, by the card that placed them. */
  readonly works = new Map<string, string>();
  /** Address keys a reservation claimed, by the card that holds it (only that card may give them back). */
  private readonly owners = new Map<string, string>();
  /** In memory only: a retry in the same run reuses a reservation, a reload searches again. */
  readonly reservations = new Map<string, R>();

  /** True when the card may not take this picture or work: the run holds it, or another card (`others`: their pictures and covers) shows it. */
  taken(key: string, nodeId: string, others: ReadonlySet<string>): boolean {
    return this.images.has(key) || others.has(key) || (this.works.get(key) ?? nodeId) !== nodeId;
  }

  /** Claims what a fill placed. Returns the work keys this call claimed (not the ones already held). */
  claim(nodeId: string, keys: readonly string[], works: readonly string[]): string[] {
    for (const key of keys) this.images.add(key);
    const fresh = works.filter(work => !this.works.has(work));
    for (const work of fresh) this.works.set(work, nodeId);
    return fresh;
  }

  /** Gives back claims whoever made them. */
  release(keys: readonly string[], works: readonly string[]): void {
    for (const key of keys) this.images.delete(key);
    for (const work of works) this.works.delete(work);
  }

  /** A card's own pictures are free to be picked again: its body pictures and its cover (see {@link coverSourceKey}). */
  releaseCard(card: { detail: string; raw: string }): void {
    for (const url of bodyImageUrls(card.detail)) this.images.delete(imageKey(url));
    const cover = coverSourceKey(card.raw);
    if (cover) this.images.delete(cover);
  }

  reservation(nodeId: string): R | undefined {
    return this.reservations.get(nodeId);
  }

  /** Claims the holding's keys and works for the card and keeps it. */
  reserve(nodeId: string, held: R): void {
    for (const key of held.keys) {
      this.images.add(key);
      this.owners.set(key, nodeId);
    }
    for (const work of held.works) this.works.set(work, nodeId);
    this.reservations.set(nodeId, held);
  }

  /** True while every claim of the card's reservation is still its own. */
  holds(nodeId: string): boolean {
    const held = this.reservations.get(nodeId);
    return (
      !!held &&
      held.keys.every(key => this.owners.get(key) === nodeId) &&
      held.works.every(work => this.works.get(work) === nodeId)
    );
  }

  /** A reservation being made keeps only these: the rest goes back to the book. */
  narrow(held: R, keys: ReadonlySet<string>, works: ReadonlySet<string>): void {
    for (const key of held.keys)
      if (!keys.has(key)) {
        this.images.delete(key);
        this.owners.delete(key);
      }
    for (const work of held.works) if (!works.has(work)) this.works.delete(work);
    held.keys = held.keys.filter(key => keys.has(key));
    held.works = held.works.filter(work => works.has(work));
  }

  /** Gives back these of the card's reserved pictures (only the ones it still holds). */
  returnImages(nodeId: string, keys: readonly string[]): void {
    for (const key of keys)
      if (this.owners.get(key) === nodeId) {
        this.images.delete(key);
        this.owners.delete(key);
      }
  }

  /** Gives back these of the card's works (only the ones it still holds). */
  returnWorks(nodeId: string, works: readonly string[]): void {
    for (const work of works) if (this.works.get(work) === nodeId) this.works.delete(work);
  }

  /** Stopped, paused or failed for good: the reservation's claims go back so another chapter may use them. */
  releaseReservation(nodeId: string): void {
    const held = this.reservations.get(nodeId);
    if (!held) return;
    this.returnImages(nodeId, held.keys);
    this.returnWorks(nodeId, held.works);
    this.reservations.delete(nodeId);
  }

  /** The chapter was written: the reservation goes, what it placed stays claimed for the book. */
  settleReservation(nodeId: string): void {
    for (const key of this.reservations.get(nodeId)?.keys ?? [])
      if (this.owners.get(key) === nodeId) this.owners.delete(key);
    this.reservations.delete(nodeId);
  }
}

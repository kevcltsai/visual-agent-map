import { RunClock } from "./cards-progress";
import type { CheckedCard, NoteCheck, NoteChecks } from "./note-check-run";

/** How many cards are compared at the same time. */
const AT_ONCE = 3;
/** So many failures one after another are not about the cards: the others would fail the same way. */
const FAILURES = 3;

/** Several cards checked with one press. In memory only, as their results are. */
export interface CheckBatch {
  mapId: string;
  mapPath: string;
  cards: CheckedCard[];
  /** Not begun yet. */
  waiting: CheckedCard[];
  /** Being compared now, by id. */
  now: Set<string>;
  /** What its last check of a card came to, by id. */
  ended: Map<string, NoteCheck>;
  /** Until its last card has ended, also after Stop. */
  running: boolean;
  /** No further card is begun: Stop, the usage limit, or too many failures. */
  ending: boolean;
  /** What was known of its cards when it began to compare them, by id. */
  was: Map<string, NoteCheck | undefined>;
  /** The user put its line away. */
  seen: boolean;
  clock: RunClock;
}

/** 核對 of several cards: a few at a time, told as one. Each card's result is the card's own (`NoteChecks`). */
export class NoteCheckBatches {
  private readonly batches = new Map<string, CheckBatch>();
  constructor(
    private readonly checks: Pick<NoteChecks, "start" | "stop" | "of" | "isRunning" | "see">,
    /** Told of every change of a batch. */
    private readonly told: (batch: CheckBatch) => void,
    /** A check has sentences left that can be compared. */
    private readonly hasRest: (check: NoteCheck) => boolean
  ) {}

  of(mapId: string): CheckBatch | undefined {
    return this.batches.get(mapId);
  }
  all(): CheckBatch[] {
    return [...this.batches.values()];
  }
  /** The batch that is comparing this card now, which tells of it. */
  holding(id: string): CheckBatch | undefined {
    return this.all().find(batch => batch.now.has(id));
  }
  /** Its cards that are not through: not begun, or ended early. */
  left(batch: CheckBatch): CheckedCard[] {
    return batch.cards.filter(card => {
      const check = this.checks.of(card.id);
      // Checked as a whole by itself since then, it is through.
      const alone = !!check && check !== batch.was.get(card.id) && !check.picked && !check.gone && !this.hasRest(check);
      if (batch.waiting.includes(card)) return !alone;
      if (!check) return false;
      if (this.hasRest(check)) return true;
      // It came to nothing, and the result before it was opened: that one is the check of the card again.
      const ended = batch.ended.get(card.id);
      return !!ended && ended.previous === check && this.hasRest(ended);
    });
  }
  /** How many are through or have ended early. */
  done(batch: CheckBatch): number {
    return batch.cards.length - batch.waiting.length - batch.now.size;
  }

  /** Settles when all of it ended; never throws. */
  async start(cards: readonly CheckedCard[]): Promise<void> {
    const [first] = cards;
    if (!first || this.batches.get(first.mapId)?.running) return;
    const { mapId, mapPath } = first;
    const batch = {
      mapId,
      mapPath,
      cards: [...cards],
      waiting: [],
      now: new Set<string>(),
      ended: new Map<string, NoteCheck>(),
      running: false,
      ending: false,
      was: new Map<string, NoteCheck | undefined>(),
      seen: false,
      clock: new RunClock("groups")
    };
    this.batches.set(mapId, batch);
    await this.run(batch, cards, new Set());
  }
  /** Goes on with the cards that are not through; one that was begun keeps what it has. */
  async rest(mapId: string): Promise<void> {
    const batch = this.batches.get(mapId);
    if (!batch || batch.running) return;
    const left = this.left(batch);
    const begun = left.filter(card => {
      const check = this.checks.of(card.id);
      return !batch.waiting.includes(card) && !!check && this.hasRest(check);
    });
    if (left.length) await this.run(batch, left, new Set(begun));
  }
  private async run(batch: CheckBatch, cards: readonly CheckedCard[], begun: ReadonlySet<CheckedCard>): Promise<void> {
    const was = new Map(cards.map(({ id }) => [id, this.checks.of(id)]));
    Object.assign(batch, { waiting: [...cards], running: true, ending: false, was, seen: false });
    batch.clock = new RunClock(cards.length > 1 ? "groups" : "group");
    let failures = 0;
    const work = async (): Promise<void> => {
      while (!batch.ending) {
        // One that is being checked by itself waits; at the end it is told as not done, unless that check does all of it.
        const card = batch.waiting.find(({ id }) => !this.checks.isRunning(id));
        if (!card) return;
        batch.waiting = batch.waiting.filter(other => other !== card);
        batch.now.add(card.id);
        const check = await this.checks.start(card, begun.has(card));
        batch.now.delete(card.id);
        if (check) batch.ended.set(card.id, check);
        if (check && !check.why && !check.gone) batch.clock.moved();
        failures = check?.why === "failed" || check?.why === "timeout" ? failures + 1 : 0;
        if (check?.why === "budget" || failures >= FAILURES) batch.ending = true;
        this.tell(batch);
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, work));
    batch.running = false;
    this.tell(batch);
  }
  /** Obsidian closed, or the plugin did: nobody is there to be told. */
  private tell(batch: CheckBatch): void {
    if (this.batches.get(batch.mapId) === batch) this.told(batch);
  }
  stop(mapId: string): void {
    const batch = this.batches.get(mapId);
    if (!batch?.running) return;
    batch.ending = true;
    for (const id of batch.now) this.checks.stop(id);
  }
  /** Its line is put away; what it found stays. */
  see(mapId: string): void {
    const batch = this.batches.get(mapId);
    if (!batch || batch.running || batch.seen) return;
    batch.seen = true;
    for (const { id } of batch.cards) this.checks.see(id);
    this.told(batch);
  }
  dispose(): void {
    for (const batch of this.batches.values()) batch.ending = true;
    this.batches.clear();
  }
}

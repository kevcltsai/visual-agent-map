import { t } from "../../i18n";
import type { TaskBatch } from "./map-chat-types";

/** What a card that is being researched says of it right now, in the words the card itself shows. */
export interface CardStage {
  text: string;
  /** Different web pages opened so far. */
  pages: number;
  startedAt: number;
  /** The AI has not answered for a long while; `resend` asks it anew. */
  slow?: boolean;
  resend?: () => void;
}

/** The same for the line of a running turn. */
export type StageWords = Pick<CardStage, "text" | "slow" | "resend">;

/** How far a batch was seen to be: since when, and the pages of each of its cards (a finished card keeps its number). */
interface BatchSeen {
  since: number;
  pages: Map<string, number>;
}
// Keyed by the batch itself, so that closing and opening the chat window loses neither the seconds nor the pages.
const seenBatches = new WeakMap<object, BatchSeen>();

export interface ChatLiveStageHost {
  elapsed(since: number): string;
  cardStage(id: string): CardStage | null;
  startTimer(tick: () => void): void;
  cancelTimer(): void;
}

interface BatchEls {
  batch: object;
  items: TaskBatch["items"];
  label: HTMLElement;
  elapsed: HTMLElement;
  /** Only while the record is open: the words behind each card, and what they say while nothing runs on it. */
  cards: Map<string, { el: HTMLElement; own: string }>;
}

const withSlow = (words: string): string => t("ui.research_step_with_stage_0_1", words, t("ui.research_slow_waiting"));
const said = ({ text, slow }: CardStage): string => (slow ? withSlow(text) : text);

/** The line of a research batch the chat started: it says what its cards say, and changes in place. */
export class ChatLiveStage {
  private els: BatchEls | null = null;
  constructor(private readonly host: ChatLiveStageHost) {}

  /** The line of a running batch was built. */
  show(els: Omit<BatchEls, "cards">): void {
    this.els = { ...els, cards: new Map() };
    this.paint();
    this.host.startTimer(() => this.paint());
  }
  /** The record of the same line was built: `el` says where the card `id` is. */
  showCard(id: string, el: HTMLElement): void {
    this.els?.cards.set(id, { el, own: el.textContent ?? "" });
    this.paint();
  }
  /** The batch does not run (any more): running it again counts anew. */
  ended(batch: object): void {
    seenBatches.delete(batch);
    if (this.els?.batch === batch) this.clear();
  }
  private clear(): void {
    this.els = null;
    this.host.cancelTimer();
  }

  paint(): void {
    const { els } = this;
    if (!els) return;
    if (els.label.isConnected === false) return this.clear();
    // A card whose note is written can still be compared with its sources, and says so.
    const live = els.items.flatMap(({ id }) => {
      const stage = this.host.cardStage(id);
      return stage ? [{ id, stage }] : [];
    });
    let seen = seenBatches.get(els.batch);
    if (!seen && live.length) {
      seen = { since: Math.min(...live.map(({ stage }) => stage.startedAt)), pages: new Map() };
      seenBatches.set(els.batch, seen);
    }
    for (const { id, stage } of live) seen!.pages.set(id, Math.max(stage.pages, seen!.pages.get(id) ?? 0));
    const words = this.words(els, live, seen);
    if (els.label.textContent !== words) els.label.setText(words);
    els.elapsed.setText(seen ? this.host.elapsed(seen.since) : "");
    for (const [id, { el, own }] of els.cards) {
      const stage = live.find(card => card.id === id)?.stage;
      const text = stage ? said(stage) : own;
      if (el.textContent !== text) el.setText(text);
    }
  }
  /** One card: its own words. Several: the pages of all of them, because each is somewhere else. */
  private words(els: BatchEls, live: readonly { stage: CardStage }[], seen: BatchSeen | undefined): string {
    const running = t("ui.map_chat_task_batch_running");
    if (els.items.length === 1) return live[0] ? said(live[0].stage) : running;
    const pages = [...(seen?.pages.values() ?? [])].reduce((sum, count) => sum + count, 0);
    const words = pages ? t("ui.research_step_with_stage_0_1", running, t("ui.research_pages_read_0", pages)) : running;
    return live.length && live.every(({ stage }) => stage.slow) ? withSlow(words) : words;
  }
}

import type { AiCalls } from "../../core/ai-calls";
import { deepSummaryOf, summaryLead } from "../../core/deep-summary";
import { summaryOwner, summaryWhoseTagsStay } from "../../core/detail-ai-hash";
import { summaryAsText } from "../../ai/markdown-neutralize";
import { isPlaceholder } from "../../core/note-placeholder";
import {
  acceptedSentences,
  conclusionTargets,
  nextConclusionCall,
  runParentConclusions,
  type ConclusionCard,
  type ConclusionTarget
} from "../../core/parent-conclusions";
import type { ContentLanguage } from "../../i18n";
import { joinSteps } from "../../map-history";
import { isBookRoot, type MapDocument, type MapNode } from "../../map-model";
import type { Note, NotePatch } from "../../repository";
import type { ModelChoice } from "../../ai/model-resolution";
import type { ChatReplyStep } from "./merge-drafts";
import { IDLE_CHECK_MS, CardsProgress } from "./cards-progress";
import type { Action, MapSession } from "./session/map-session";

/** A reply that makes fewer cards than this is a small change, not a map: it costs no second call. */
export const CONCLUDE_MIN_NEW = 5;

/** A card before and after its points were written. */
export interface PointsChange {
  id: string;
  before: Note;
  after: Note;
}
export interface ParentConclusionsHost {
  session(): MapSession;
  aiCalls(): AiCalls;
  /** Still this open map in this view (see MapQueue.captureBackgroundSession). */
  captureSession(): () => boolean;
  /** The chat works on the map (a reply, its actions, a continuation). */
  chatBusy(): boolean;
  mutate(work: () => Promise<void>): Promise<unknown>;
  freshNotesOf(ids: readonly string[]): Promise<Map<string, Note>>;
  /** `read`: the note the patch was made from; words typed there since stay. */
  noteChange: (
    node: MapNode,
    patch: NotePatch,
    sink: (entry: Action) => void,
    read?: Note
  ) => Promise<"written" | "discarded">;
  /** Other points of the same sentence and text are nothing new for the cards built on these: their marks follow, also in the undo. */
  pointsChanged(step: Action, changes: readonly PointsChange[]): Promise<Action>;
  /** An AI run or a merge holds the card, or it stands on a tab. */
  held(node: MapNode): boolean;
  /** The AI may not write the card (AI lock, an old argument map). */
  locked(id: string, fresh: ReadonlyMap<string, Note>): boolean;
  isFinalQuestion(id: string): boolean;
  /** The picture book this card belongs to is still being made. */
  bookAtWork(id: string): boolean;
  language(asked: string): ContentLanguage;
  usageMapField(): { usageMapPath?: string };
  updateHistoryButtons(): void;
  /** The map is redrawn once after `work`, not at each card it writes: on a big map every redraw stops the window. */
  drawnOnce(work: () => Promise<void>): Promise<void>;
  /** A run started or ended: the bar with its Stop comes or goes. */
  runningChanged(): void;
  /** The run got further: the bar shows it at once. */
  progressed(): void;
}
export interface ConcludeOptions {
  /** Only these cards; absent: every card of the map that has cards below it. */
  only?: ReadonlySet<string>;
  /** The user's request the map was made for. */
  asked?: string;
  model: ModelChoice;
  /** The undo step of the reply that made the cards: while it is the newest, the sentences go back and forth with it. */
  replyStep?: ChatReplyStep;
  label: string;
}

/** What a run came to: the sentences it wrote, and the failure that ended it early. */
export interface ConcludeResult {
  written: number;
  /** Cards whose old points were taken off (quick-points.ts). */
  cleared?: number;
  /** The user pressed Stop, or the map was closed: what was written stays. */
  stopped?: true;
  error?: Error;
}

/**
 * The step after a map is built: the cards with cards under them get a sentence that says what those show. It runs behind the finished
 * map, changes nothing but that sentence, and leaves every card alone that anyone touched meanwhile. A failure leaves the map as it is.
 */
export class ParentConclusions {
  private running: AbortController | null = null;
  /** How far the run is that goes on now, or the last one. */
  progress: CardsProgress | null = null;
  constructor(private readonly host: ParentConclusionsHost) {}

  get busy(): boolean {
    return this.running !== null;
  }
  stop(): void {
    this.running?.abort();
  }
  /** How many cards there are to look at (nothing is sent). */
  async count(only?: ReadonlySet<string>): Promise<number> {
    return (await this.targets(only)).length;
  }

  /** One run at a time: a second one waits for the first. When a call fails, what earlier calls wrote stays and is counted. */
  run(options: ConcludeOptions): Promise<ConcludeResult> {
    const same = this.host.captureSession();
    const turn = this.last.then(() => (same() ? this.start(options, same) : { written: 0 }));
    this.last = turn.catch(() => undefined);
    return turn;
  }
  private last: Promise<unknown> = Promise.resolve();
  private async start(options: ConcludeOptions, same: () => boolean): Promise<ConcludeResult> {
    const controller = new AbortController();
    this.running = controller;
    const progress = (this.progress = new CardsProgress(() => this.host.progressed()));
    this.host.runningChanged();
    const alive = (): boolean => same() && !controller.signal.aborted;
    // The map was closed or another one opened: its answer would have nowhere to go, so the call ends too.
    const watch = window.setInterval(() => {
      if (!same()) controller.abort();
    }, IDLE_CHECK_MS);
    const written = new Map<string, string>();
    try {
      await this.write(options, controller.signal, alive, written, progress);
      return { written: written.size, ...(alive() ? {} : { stopped: true as const }) };
    } catch (error) {
      return {
        written: written.size,
        ...(alive() ? { error: error instanceof Error ? error : new Error(String(error)) } : { stopped: true as const })
      };
    } finally {
      window.clearInterval(watch);
      this.running = null;
      if (same()) this.host.runningChanged();
    }
  }

  /** Adds every sentence to `written` once it is in its note. */
  private async write(
    options: ConcludeOptions,
    signal: AbortSignal,
    alive: () => boolean,
    written: Map<string, string>,
    progress: CardsProgress
  ): Promise<void> {
    let left = await this.targets(options.only);
    const total = left.length;
    const own: OwnStep = { entries: [], step: null };
    while (left.length && alive()) {
      const call = nextConclusionCall(left, written);
      const done = new Set([...call.targets, ...call.tooLong]);
      left = left.filter(target => !done.has(target));
      // What the later calls hold depends on the answers, but not whether there are any.
      if (done.size + left.length === total) progress.asks(total, left.length ? 2 : 1);
      if (!call.cards.length) {
        progress.finished(done.size);
        continue;
      }
      const reply = await runParentConclusions(
        this.host.aiCalls(),
        {
          asked: options.asked ?? "",
          cards: call.cards,
          language: this.host.language(options.asked ?? ""),
          model: options.model.model,
          reasoning: options.model.reasoning,
          ...this.host.usageMapField()
        },
        signal
      );
      const accepted = acceptedSentences(call, reply, written);
      // A reply that is being made was asked about the old sentences: they stay until it is done. One may start while this waits for its
      // turn to write, so `save` looks again.
      if (accepted.size)
        await progress.afterChat(
          () => this.host.chatBusy(),
          alive,
          async () => (await this.save(call.targets, accepted, written, options, own, alive)) || null
        );
      if (alive()) progress.finished(done.size);
    }
  }

  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  /** Every card with its words on disk, and the ones to write for. */
  private async targets(only?: ReadonlySet<string>): Promise<ConclusionTarget[]> {
    const map = this.map;
    if (!map) return [];
    const notes = await this.host.freshNotesOf(map.nodes.map(node => node.id));
    const byId = new Map(map.nodes.map(node => [node.id, node]));
    return conclusionTargets(
      map.nodes.map(node => cardOf(node, notes.get(node.id))),
      id => (!only || only.has(id)) && this.writable(byId.get(id)!, notes, byId)
    );
  }
  /**
   * A card whose sentence is only the first one, written with the map: not the user's words (nor words of an older note, where nobody
   * recorded whose they are), not a research's or an integration's answer,
   * not a claim of its own (a hypothesis, evidence, an action), not a book's plan and not a final question, which has its own way.
   */
  private writable(node: MapNode, notes: ReadonlyMap<string, Note>, byId: ReadonlyMap<string, MapNode>): boolean {
    const note = notes.get(node.id);
    if (!note || note.status !== "idea" || note.detail.trim() || deepSummaryOf(note.summary)) return false;
    if (!["ai", "none"].includes(summaryOwner(note))) return false;
    if (!["topic", "atomic", "conclusion"].includes(note.topicKind ?? "topic")) return false;
    let root = node;
    const seen = new Set([node.id]);
    for (let up = byId.get(root.parentId ?? ""); up && !seen.has(up.id); up = byId.get(up.parentId ?? "")) {
      seen.add(up.id);
      root = up;
    }
    if (isBookRoot(root) || this.host.isFinalQuestion(node.id)) return false;
    return !this.host.locked(node.id, notes) && !this.host.held(node);
  }

  /** Writes the sentences whose card and cards below still say what the AI read. False: the chat is at work. */
  private async save(
    sent: readonly ConclusionTarget[],
    accepted: ReadonlyMap<string, string>,
    written: Map<string, string>,
    options: ConcludeOptions,
    own: OwnStep,
    alive: () => boolean
  ): Promise<boolean> {
    const saved = new Set<string>();
    let busy = false;
    await this.host.mutate(async () => {
      const map = this.map;
      if (!alive() || !map) return;
      busy = this.host.chatBusy();
      if (busy) return;
      const byId = new Map(map.nodes.map(node => [node.id, node]));
      const notes = await this.host.freshNotesOf(map.nodes.map(node => node.id));
      const now = new Map(map.nodes.map(node => [node.id, cardOf(node, notes.get(node.id))]));
      const { history } = this.host.session();
      const reply = options.replyStep;
      const joins = !!reply && history.undoEntry === reply.entry && (await reply.intact());
      const entries: Action[] = [];
      try {
        await this.host.drawnOnce(async () => {
          for (const target of sent) {
            if (!alive()) break;
            if (!accepted.has(target.id)) continue;
            // It was written from the new sentence of a card below that is not kept: it goes with it.
            if (target.under.some(child => accepted.has(child.id) && !saved.has(child.id))) continue;
            const node = byId.get(target.id);
            if (!node) continue;
            // Read again right before its write: the file may have been typed in while the cards before it were written.
            for (const [id, note] of await this.host.freshNotesOf([
              target.id,
              ...target.under.map(child => child.id)
            ])) {
              notes.set(id, note);
              now.set(id, cardOf(byId.get(id)!, note));
            }
            if (!stillAs(target, now, written) || !this.writable(node, notes, byId)) continue;
            // As the note will hold it: the cards above compare with it.
            const summary = summaryAsText(accepted.get(target.id)!, summaryWhoseTagsStay(notes.get(target.id)));
            const outcome = await this.host.noteChange(
              node,
              { summary, aiDetail: "result" },
              entry => entries.push(entry),
              notes.get(node.id)
            );
            if (outcome === "written") {
              saved.add(target.id);
              written.set(target.id, summary);
            }
          }
        });
      } finally {
        if (entries.length) {
          if (joins) await reply.absorb(joinSteps(entries, options.label));
          // The next call of the same run: one undo takes back all of them, unless something was done in between.
          else if (own.step && history.undoEntry === own.step) own.entries.push(...entries);
          else {
            own.entries = entries;
            own.step = joinSteps(entries, options.label);
            history.push(own.step);
          }
          this.host.updateHistoryButtons();
        }
      }
    });
    return !busy;
  }
}

function cardOf(node: MapNode, note: Note | undefined): ConclusionCard {
  const summary = note?.summary ?? "";
  return {
    id: node.id,
    parentId: node.parentId,
    title: note?.title ?? "",
    text: isPlaceholder(summary) ? "" : summaryLead(summary).trim()
  };
}

/** The card, its place above the same cards and all their words are what the AI was sent (`written`: what this run changed since). */
function stillAs(
  target: ConclusionTarget,
  now: ReadonlyMap<string, ConclusionCard>,
  written: ReadonlyMap<string, string>
): boolean {
  const card = now.get(target.id);
  if (!card || card.title !== target.title || card.text !== target.now) return false;
  const below = [...now.values()].filter(other => other.parentId === target.id);
  return (
    below.length === target.under.length &&
    target.under.every(sent => {
      const child = now.get(sent.id);
      return (
        child?.parentId === target.id &&
        child.title === sent.title &&
        child.text === (written.get(sent.id) ?? sent.text)
      );
    })
  );
}

/** The undo step of a run that joins no reply; its later calls add to it. */
export interface OwnStep {
  entries: Action[];
  step: Action | null;
}

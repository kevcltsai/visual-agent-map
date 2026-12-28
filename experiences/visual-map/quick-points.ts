import { composeDeepSummary, sentenceWithList } from "../../core/deep-summary";
import { summaryOwner } from "../../core/detail-ai-hash";
import { mapPool } from "../../core/map-pool";
import { isPlaceholder } from "../../core/note-placeholder";
import {
  pointsCalls,
  pointsOfReply,
  pointsTargets,
  runQuickPoints,
  type PointsCall,
  type PointsCard,
  type PointsTarget
} from "../../core/quick-points";
import { isBookRoot, type MapDocument, type MapNode } from "../../map-model";
import type { Note } from "../../repository";
import {
  IDLE_CHECK_MS,
  joined,
  type ConcludeOptions,
  type ConcludeResult,
  type OwnStep,
  type ParentConclusionsHost
} from "./parent-conclusions";
import { hasDetailSummary } from "./research-levels";
import type { Action } from "./session/map-session";

/** Calls at the same time; each group of cards shows its points as soon as they are written. */
const CALLS_AT_ONCE = 4;

/**
 * 淺摘要: the step after a map is built that puts three points beside the sentence of each new card. It runs behind the finished map,
 * leaves the sentence as it is, and every card alone that anyone touched meanwhile. A failure leaves the map as it is.
 */
export class QuickPoints {
  private running: AbortController | null = null;
  private last: Promise<unknown> = Promise.resolve();
  constructor(private readonly host: ParentConclusionsHost) {}

  get busy(): boolean {
    return this.running !== null;
  }
  stop(): void {
    this.running?.abort();
  }
  /** How many cards there are to write for (nothing is sent). */
  async count(only?: ReadonlySet<string>): Promise<number> {
    return (await this.targets(only)).length;
  }
  /** One run at a time: a second one waits for the first. When a call fails, what the others wrote stays and is counted. */
  run(options: ConcludeOptions): Promise<ConcludeResult> {
    const same = this.host.captureSession();
    const turn = this.last.then(() => (same() ? this.start(options, same) : { written: 0 }));
    this.last = turn.catch(() => undefined);
    return turn;
  }

  private async start(options: ConcludeOptions, same: () => boolean): Promise<ConcludeResult> {
    // Stop: nothing lost, every card keeps its sentence and the points already written stay; the command writes the rest.
    const controller = new AbortController();
    this.running = controller;
    this.host.runningChanged();
    const alive = (): boolean => same() && !controller.signal.aborted;
    const watch = window.setInterval(() => {
      if (!same()) controller.abort();
    }, IDLE_CHECK_MS);
    const own: OwnStep = { entries: [], step: null };
    let written = 0;
    let failure: Error | undefined;
    try {
      await mapPool(pointsCalls(await this.targets(options.only)), CALLS_AT_ONCE, async call => {
        // After a failure the calls under way are used, and no new one is sent.
        if (!alive() || failure) return;
        try {
          // Calls run at once: `written += await …` would read the count before waiting and lose what the others added.
          const saved = await this.write(call, options, controller.signal, own, alive);
          written += saved;
        } catch (error) {
          failure ??= error instanceof Error ? error : new Error(String(error));
        }
      });
    } catch (error) {
      failure = error instanceof Error ? error : new Error(String(error));
    } finally {
      window.clearInterval(watch);
      this.running = null;
      if (same()) this.host.runningChanged();
    }
    return { written, ...(!alive() ? { stopped: true as const } : failure ? { error: failure } : {}) };
  }

  private async write(
    call: PointsCall,
    options: ConcludeOptions,
    signal: AbortSignal,
    own: OwnStep,
    alive: () => boolean
  ): Promise<number> {
    const asked = options.asked ?? "";
    const reply = await runQuickPoints(
      this.host.aiCalls(),
      {
        asked,
        cards: call.cards,
        language: this.host.language(asked),
        model: options.model.model,
        reasoning: options.model.reasoning,
        ...this.host.usageMapField()
      },
      signal
    );
    const points = pointsOfReply(reply, call, asked);
    // A reply that is being made was asked about the cards as they are: they stay until it is done.
    while (points.size && alive()) {
      if (this.host.chatBusy()) await new Promise(resolve => window.setTimeout(resolve, IDLE_CHECK_MS));
      else {
        const saved = await this.save(points, options, own, alive);
        if (saved !== null) return saved;
      }
    }
    return 0;
  }

  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private async targets(only?: ReadonlySet<string>): Promise<PointsTarget[]> {
    const { map } = this;
    if (!map) return [];
    const notes = await this.host.freshNotesOf(map.nodes.map(node => node.id));
    const byId = new Map(map.nodes.map(node => [node.id, node]));
    return pointsTargets(
      map.nodes.map(node => cardOf(node, notes.get(node.id))),
      id => (!only || only.has(id)) && this.writable(byId.get(id)!, notes, byId)
    );
  }
  /**
   * A card that has only the sentence it came with: not the user's words, no text, preview or points of its own, not a book's plan and
   * not a final question. An evidence card says what was found, which nobody can add to from memory.
   */
  private writable(node: MapNode, notes: ReadonlyMap<string, Note>, byId: ReadonlyMap<string, MapNode>): boolean {
    const note = notes.get(node.id);
    if (!note || note.status !== "idea" || note.detail.trim()) return false;
    // A new note's preview repeats its sentence.
    if (note.preview.trim() && note.preview.trim() !== note.summary.trim()) return false;
    if (summaryOwner(note) !== "ai" || sentenceWithList(note.summary) || hasDetailSummary(note)) return false;
    if (/[\r\n]/.test(note.summary.trim()) || note.topicKind === "evidence") return false;
    let root = node;
    const seen = new Set([node.id]);
    for (let up = byId.get(root.parentId ?? ""); up && !seen.has(up.id); up = byId.get(up.parentId ?? "")) {
      seen.add(up.id);
      root = up;
    }
    if (isBookRoot(root) || this.host.isFinalQuestion(node.id)) return false;
    return !this.host.locked(node.id, notes) && !this.host.held(node);
  }

  /** Writes the points of the cards that still say what the AI read; how many, or null while the chat is at work. */
  private async save(
    points: ReadonlyMap<PointsTarget, readonly string[]>,
    options: ConcludeOptions,
    own: OwnStep,
    alive: () => boolean
  ): Promise<number | null> {
    let saved = 0;
    let busy = false;
    await this.host.mutate(async () => {
      const { map } = this;
      if (!alive() || !map) return;
      busy = this.host.chatBusy();
      if (busy) return;
      const byId = new Map(map.nodes.map(node => [node.id, node]));
      const { history } = this.host.session();
      const reply = options.replyStep;
      const joins = !!reply && history.undoEntry === reply.entry && (await reply.intact());
      const entries: Action[] = [];
      try {
        await this.host.drawnOnce(async () => {
          for (const [target, said] of points) {
            if (!alive()) break;
            const node = byId.get(target.id);
            if (!node) continue;
            // Read right before its write: the file may have been typed in meanwhile.
            const notes = await this.host.freshNotesOf([node.id]);
            const now = cardOf(node, notes.get(node.id));
            if (now.title !== target.title || now.text !== target.now || !this.writable(node, notes, byId)) continue;
            const outcome = await this.host.noteChange(
              node,
              { summary: composeDeepSummary(target.now, said), aiDetail: "result" },
              entry => entries.push(entry)
            );
            if (outcome === "written") saved++;
          }
        });
      } finally {
        if (entries.length) {
          if (joins) await reply.absorb(joined(entries, options.label));
          // Another call of the same run: one undo takes back all of them, unless something was done in between.
          else if (own.step && history.undoEntry === own.step) own.entries.push(...entries);
          else {
            own.entries = entries;
            own.step = joined(own.entries, options.label);
            history.push(own.step);
          }
          this.host.updateHistoryButtons();
        }
      }
    });
    return busy ? null : saved;
  }
}

function cardOf(node: MapNode, note: Note | undefined): PointsCard {
  const summary = note?.summary ?? "";
  return {
    id: node.id,
    parentId: node.parentId,
    title: note?.title ?? "",
    text: isPlaceholder(summary) ? "" : summary.trim()
  };
}

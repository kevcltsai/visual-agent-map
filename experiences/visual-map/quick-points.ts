import { composeDeepSummary, deepSummaryOf, sentenceWithList, summaryLead } from "../../core/deep-summary";
import { detailAiHash, SUMMARY_MANUAL, summaryOwner, summaryTextHash, writtenBy } from "../../core/detail-ai-hash";
import { mapPool } from "../../core/map-pool";
import { isPlaceholder } from "../../core/note-placeholder";
import { previewIsTheirs, previewOf } from "../../core/card-points-reply";
import {
  pointsCalls,
  pointsOfReply,
  pointsTargets,
  pointsTree,
  runQuickPoints,
  titlesAbove,
  type PointsCard,
  type PointsTarget
} from "../../core/quick-points";
import type { PointsTree } from "../../core/steps/quick-points/step";
import { pointsFromMark, pointsFromText, textIsAnother } from "../../core/points-from";
import {
  runTextPoints,
  textPointsCalls,
  textPointsOfReply,
  textPointsTarget,
  textPointsTokens,
  type TextPointsTarget
} from "../../core/text-points";
import { joinSteps } from "../../map-history";
import { isBookRoot, type MapDocument, type MapNode } from "../../map-model";
import type { Note, NotePatch } from "../../repository";
import { pointsOf } from "./levels/card-points";
import type {
  ConcludeOptions,
  ConcludeResult,
  OwnStep,
  ParentConclusionsHost,
  PointsChange
} from "./parent-conclusions";
import { hasDetailSummary } from "./research-levels";
import { IDLE_CHECK_MS, CardsProgress } from "./cards-progress";
import type { Action } from "./session/map-session";

/**
 * What a run writes for: "new" the new cards that have only their sentence, "texts" the chapters of a book just written, also
 * those that show sentences the AI wrote before, "all" both without those, and "again"
 * the cards whose points were read from a text that says something else now. "rewrite": "all", and also the cards whose place on the right
 * shows sentences of the AI that were not written as points: of its preview, of the conclusion of its text, or a list from a research.
 */
export type PointsScope = "new" | "texts" | "again" | "all" | "rewrite";
/**
 * How the points of a card with a text stand. "lacks": it has none, or its text changed since they were read. "old": what stands there is
 * the AI's, from before points were written for what the card has to do. "theirs": the user wrote it, or nobody can tell who did.
 */
type Standing = "lacks" | "old" | "theirs" | null;
/** A card and the points it gets. `hash`: they were read from its text, which was this. */
type Writing = Pick<PointsTarget, "id" | "title" | "now"> & Partial<Pick<TextPointsTarget, "hash" | "bare">>;
/** One call: how many cards it asks about, and what it answers by card. */
interface Ask {
  cards: number;
  send: (options: ConcludeOptions, signal: AbortSignal) => Promise<ReadonlyMap<Writing, readonly string[]>>;
}
/** The cards of a run, and what the AI is told of the trees some of them stand in. */
interface PointsWork {
  cards: PointsTarget[];
  texts: TextPointsTarget[];
  old: ReadonlySet<string>;
  theirs: number;
  trees: (of: readonly { id: string }[]) => PointsTree[];
}
/** What the user is told before a run that reads texts. */
export interface PointsPlan {
  cards: number;
  texts: number;
  /** Of them, those that show something now, which gives way to the new points. */
  old: number;
  /** Cards that stay as they are because what they show is the user's, or may be. */
  theirs: number;
  calls: number;
  tokens: number;
}

/** What a run did, for its undo. `cleared`: cards that lost points, because their text says something else now and has none. */
type PointsStep = OwnStep & { cleared: number };

/** Calls at the same time; each group of cards shows its points as soon as they are written. */
const CALLS_AT_ONCE = 4;

/**
 * 淺摘要: the step after a map is built that puts key points beside the sentence of each new card. It runs behind the finished map,
 * leaves the sentence as it is, and every card alone that anyone touched meanwhile. A failure leaves the map as it is.
 * A card with a text but without a conclusion, as the chapters of a picture book, gets points read from that text.
 */
export class QuickPoints {
  private running: AbortController | null = null;
  private last: Promise<unknown> = Promise.resolve();
  /** How far the run is that goes on now, or the last one. */
  progress: CardsProgress | null = null;
  constructor(private readonly host: ParentConclusionsHost) {}

  get busy(): boolean {
    return this.running !== null;
  }
  stop(): void {
    this.running?.abort();
  }
  /** What a run would write for and send, on the whole map or only on these cards (nothing is sent). */
  async plan(scope: PointsScope = "all", only?: ReadonlySet<string>): Promise<PointsPlan> {
    const { cards, texts, old, theirs } = await this.targets(scope, only);
    const calls = textPointsCalls(texts);
    const short = pointsCalls(cards);
    return {
      cards: cards.length + calls.reduce((sum, call) => sum + call.targets.length, 0),
      texts: calls.reduce((sum, call) => sum + call.targets.length, 0),
      old: calls.reduce((sum, call) => sum + call.targets.filter(({ id }) => old.has(id)).length, 0),
      theirs,
      calls: calls.length + short.length,
      tokens: textPointsTokens([...calls, ...short])
    };
  }
  /** One run at a time: a second one waits for the first. When a call fails, what the others wrote stays and is counted. */
  run(options: ConcludeOptions, scope: PointsScope = "new"): Promise<ConcludeResult> {
    const same = this.host.captureSession();
    const turn = this.last.then(() => (same() ? this.start(options, scope, same) : { written: 0 }));
    this.last = turn.catch(() => undefined);
    return turn;
  }

  private async start(options: ConcludeOptions, scope: PointsScope, same: () => boolean): Promise<ConcludeResult> {
    // Stop: nothing lost, every card keeps its sentence and the points already written stay; the command writes the rest.
    const controller = new AbortController();
    this.running = controller;
    const progress = (this.progress = new CardsProgress(() => this.host.progressed()));
    this.host.runningChanged();
    const alive = (): boolean => same() && !controller.signal.aborted;
    const watch = window.setInterval(() => {
      if (!same()) controller.abort();
    }, IDLE_CHECK_MS);
    const own: PointsStep = { entries: [], step: null, cleared: 0 };
    let written = 0;
    let failure: Error | undefined;
    try {
      const asks = this.asks(await this.targets(scope, options.only));
      progress.asks(
        asks.reduce((sum, { cards }) => sum + cards, 0),
        asks.length
      );
      await mapPool(asks, CALLS_AT_ONCE, async ask => {
        // After a failure the calls under way are used, and no new one is sent.
        if (!alive() || failure) return;
        try {
          // Calls run at once: `written += await …` would read the count before waiting and lose what the others added.
          const saved = await this.write(ask, options, controller.signal, own, alive, scope, progress);
          written += saved;
          if (alive()) progress.finished(ask.cards);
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
    const { cleared } = own;
    return { written, cleared, ...(!alive() ? { stopped: true as const } : failure ? { error: failure } : {}) };
  }

  private asks({ cards, texts, trees }: PointsWork): Ask[] {
    const by = ({ asked = "", model }: ConcludeOptions) => ({
      language: this.host.language(asked),
      model: model.model,
      reasoning: model.reasoning,
      ...this.host.usageMapField()
    });
    return [
      ...pointsCalls(cards).map((call): Ask => ({
        cards: call.targets.length,
        send: async (options, signal) => {
          const { asked = "" } = options;
          const request = { asked, trees: trees(call.targets), cards: call.cards, ...by(options) };
          const given = `${asked}\n${JSON.stringify(request.trees)}`;
          return pointsOfReply(await runQuickPoints(this.host.aiCalls(), request, signal), call, given);
        }
      })),
      ...textPointsCalls(texts).map((call): Ask => ({
        cards: call.targets.length,
        send: async (options, signal) => {
          const request = { trees: trees(call.targets), cards: call.cards, ...by(options) };
          return textPointsOfReply(await runTextPoints(this.host.aiCalls(), request, signal), call);
        }
      }))
    ];
  }
  private async write(
    ask: Ask,
    options: ConcludeOptions,
    signal: AbortSignal,
    own: PointsStep,
    alive: () => boolean,
    scope: PointsScope,
    progress: CardsProgress
  ): Promise<number> {
    const points = await ask.send(options, signal);
    if (!points.size) return 0;
    // A reply that is being made was asked about the cards as they are: they stay until it is done.
    const saved = await progress.afterChat(
      () => this.host.chatBusy(),
      alive,
      () => this.save(points, options, own, alive, scope)
    );
    return saved ?? 0;
  }

  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private async targets(scope: PointsScope, only?: ReadonlySet<string>): Promise<PointsWork> {
    const { map } = this;
    if (!map) return { cards: [], texts: [], old: new Set(), theirs: 0, trees: () => [] };
    const notes = await this.host.freshNotesOf(map.nodes.map(node => node.id));
    const byId = new Map(map.nodes.map(node => [node.id, node]));
    const titleOf = ({ id }: MapNode): string => notes.get(id)?.title.trim() ?? "";
    const asked = map.nodes.filter(({ id }) => !only || only.has(id));
    const bare = new Set(
      scope === "texts" || scope === "again" ? [] : asked.filter(node => this.writable(node, notes, byId))
    );
    const standing = new Map(scope === "new" ? [] : asked.map(node => [node.id, this.standing(node, notes)]));
    const withStanding = (which: Standing): string[] =>
      [...standing].filter(([, stands]) => stands === which).map(([id]) => id);
    return {
      old: new Set(withStanding("old")),
      theirs: withStanding("theirs").length,
      cards: pointsTargets(
        map.nodes.map(node => cardOf(node, notes.get(node.id))),
        id => bare.has(byId.get(id)!)
      ),
      texts:
        scope === "new"
          ? []
          : asked
              .filter(
                node =>
                  mayWrite(standing.get(node.id) ?? null, scope) &&
                  (scope !== "again" || textIsAnother(notes.get(node.id)!))
              )
              .map(node => {
                const { id } = node;
                const { title, summary, detail, preview } = notes.get(id)!;
                const above = titlesAbove(cardsOver(node, byId).map(titleOf).filter(Boolean));
                return textPointsTarget({
                  id,
                  title,
                  now: isPlaceholder(summary) ? "" : summaryLead(summary).trim(),
                  detail,
                  instead: preview,
                  above
                });
              }),
      trees: of => {
        const roots = new Set(of.map(({ id }) => byId.get(id)!).map(node => cardsOver(node, byId)[0] ?? node));
        return [...roots].map(root => this.treeOf(root, map, notes));
      }
    };
  }
  /** What the AI is told of the tree under this root topic. */
  private treeOf(root: MapNode, map: MapDocument, notes: ReadonlyMap<string, Note>): PointsTree {
    const wordsOf = (node: MapNode): PointsCard => cardOf(node, notes.get(node.id));
    const { title, text } = wordsOf(root);
    // With several of them nobody can tell which one this tree is for.
    const questions = map.nodes.filter(node => node.id !== root.id && this.host.isFinalQuestion(node.id));
    const { reader, goal } = (isBookRoot(root) && notes.get(root.id)?.bookSettings) || {};
    return pointsTree({
      topic: title,
      says: summaryLead(text),
      parts: map.nodes.filter(node => node.parentId === root.id).map(node => wordsOf(node).title),
      question: questions.length === 1 ? wordsOf(questions[0]).title : "",
      reader,
      goal
    });
  }
  /**
   * How the points of a card with a text, or with a preview that says more than its sentence, stand; null when there is nothing to read or
   * the card may not be touched. Never a sentence of the user's, and not a book that is still being made.
   */
  private standing(node: MapNode, notes: ReadonlyMap<string, Note>): Standing {
    const note = notes.get(node.id);
    if (!note?.title.trim() || note.status === "running" || note.aiLocked) return null;
    const stands = standingOf(note);
    if (!stands || this.host.isFinalQuestion(node.id) || this.host.bookAtWork(node.id)) return null;
    return this.host.locked(node.id, notes) || this.host.held(node) ? null : stands;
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
    if (isBookRoot(cardsOver(node, byId)[0] ?? node) || this.host.isFinalQuestion(node.id)) return false;
    return !this.host.locked(node.id, notes) && !this.host.held(node);
  }

  /** What puts the points on the card, or null when it is not the card any more that the AI was asked about. */
  private patchOf(
    target: Writing,
    said: readonly string[],
    node: MapNode,
    notes: ReadonlyMap<string, Note>,
    byId: ReadonlyMap<string, MapNode>,
    scope: PointsScope
  ): NotePatch | null {
    const now = cardOf(node, notes.get(node.id));
    const summary = composeDeepSummary(target.now, said);
    if (now.title !== target.title) return null;
    if (!target.hash)
      return now.text === target.now && this.writable(node, notes, byId) ? { summary, aiDetail: "result" } : null;
    const note = notes.get(node.id)!;
    const { detail } = note;
    if (summaryLead(now.text) !== (target.bare ? "" : target.now) || detailAiHash(detail) !== target.hash) return null;
    const stands = this.standing(node, notes);
    // The text says something else now and has no points: the old ones would contradict it. Those the user changed are not "before".
    if (!said.length)
      return stands === "lacks" && pointsFromText(note) === "before"
        ? { summary: target.now, aiDetail: "follow-up", pointsFrom: "" }
        : null;
    if (!mayWrite(stands, scope)) return null;
    // A preview that says more than the sentence keeps its words: a new Summary would take the first paragraph of an older one.
    const kept = previewOf(note) ? { previewSection: note.previewSection ?? note.preview } : {};
    // A program step on the sentence: who wrote it, and what it was checked against, stays as it is.
    const owner = target.bare
      ? { summaryTextHash: summaryTextHash(summary) }
      : summaryOwner(note) === "user"
        ? { summaryTextHash: SUMMARY_MANUAL }
        : {};
    return { summary, ...kept, ...owner, aiDetail: "follow-up", pointsFrom: pointsFromMark(summary, detail) };
  }

  /** Writes the points of the cards that still say what the AI read; how many, or null while the chat is at work. */
  private async save(
    points: ReadonlyMap<Writing, readonly string[]>,
    options: ConcludeOptions,
    own: PointsStep,
    alive: () => boolean,
    scope: PointsScope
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
      const changes: PointsChange[] = [];
      try {
        await this.host.drawnOnce(async () => {
          for (const [target, said] of points) {
            if (!alive()) break;
            const node = byId.get(target.id);
            if (!node) continue;
            // Read right before its write: the file may have been typed in meanwhile.
            const notes = await this.host.freshNotesOf([node.id]);
            const patch = this.patchOf(target, said, node, notes, byId, scope);
            if (!patch) continue;
            const outcome = await this.host.noteChange(node, patch, entry => entries.push(entry), notes.get(node.id));
            const after = outcome === "written" && (await this.host.freshNotesOf([node.id])).get(node.id);
            if (after) changes.push({ id: node.id, before: notes.get(node.id)!, after });
            if (outcome === "written" && said.length) saved++;
            else if (outcome === "written") own.cleared++;
          }
        });
      } finally {
        if (changes.length)
          entries.splice(0, Infinity, await this.host.pointsChanged(joinSteps([...entries]), changes));
        if (entries.length) {
          if (joins) await reply.absorb(joinSteps(entries, options.label));
          // Another call of the same run: one undo takes back all of them, unless something was done in between.
          else if (own.step && history.undoEntry === own.step) own.entries.push(...entries);
          else {
            own.entries = entries;
            own.step = joinSteps(own.entries, options.label);
            history.push(own.step);
          }
          this.host.updateHistoryButtons();
        }
      }
    });
    return busy ? null : saved;
  }
}

const mayWrite = (stands: Standing, scope: PointsScope): boolean =>
  stands === "lacks" || (stands === "old" && (scope === "rewrite" || scope === "texts"));
export function standingOf(note: Note): Standing {
  const hasText = !!note.detail.trim();
  const preview = previewOf(note);
  if (!hasText && !preview) return null;
  const from = pointsFromText(note);
  if (from) return from === "before" && hasText ? "lacks" : null;
  const owner = summaryOwner(note);
  const summary = owner === "none" ? "" : note.summary;
  // Who wrote the sentence does not matter here: it stays. Only whose the words on the right are counts.
  if (deepSummaryOf(summary)) {
    if (owner === "user") return "theirs";
    // Without a text the list is the only place its words stand in.
    if (!hasText) return null;
    return owner === "ai" ? "old" : "theirs";
  }
  // Text of another form has no sentence that points can stand under.
  if (/[\r\n]/.test(summary.trim())) return "theirs";
  if (!pointsOf(summary, preview, note.detail).length) return hasText ? "lacks" : null;
  if (pointsOf(summary, preview, "").length) return previewIsTheirs(note) ? "theirs" : "old";
  return writtenBy(note.detailAiHash, detailAiHash(note.detail)) === "user" ? "theirs" : "old";
}

/** The root topic of a card first, then what stands between it and the card. */
function cardsOver(node: MapNode, byId: ReadonlyMap<string, MapNode>): MapNode[] {
  const over: MapNode[] = [];
  const seen = new Set([node.id]);
  for (let up = byId.get(node.parentId ?? ""); up && !seen.has(up.id); up = byId.get(up.parentId ?? "")) {
    seen.add(up.id);
    over.unshift(up);
  }
  return over;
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

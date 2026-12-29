import { composeDeepSummary, sentenceWithList, summaryLead } from "../../core/deep-summary";
import { detailAiHash, summaryOwner } from "../../core/detail-ai-hash";
import { isPlaceholder } from "../../core/note-placeholder";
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
import { isBookRoot, type MapDocument, type MapNode } from "../../map-model";
import type { Note, NotePatch } from "../../repository";
import { pointsOf } from "./levels/card-points";
import type { BackgroundRunOptions, CardCall, CardsNow, CardWrite, CardWriteSource } from "./background-card-writes";
import type { MadeCardsHost } from "./parent-conclusions";
import { hasDetailSummary } from "./research-levels";

/**
 * What a run writes for: "new" the new cards that have only their sentence, "texts" the cards that have a text, "all" both, and "again"
 * the cards whose points were read from a text that says something else now.
 */
export type PointsScope = "new" | "texts" | "again" | "all";
/** A card and the points it gets. `hash`: they were read from its text, which was this. */
type Writing = Pick<PointsTarget, "id" | "title" | "now"> & Partial<Pick<TextPointsTarget, "hash">>;
/** The cards of a run, and what the AI is told of the trees some of them stand in. */
interface PointsWork {
  cards: PointsTarget[];
  texts: TextPointsTarget[];
  trees: (of: readonly { id: string }[]) => PointsTree[];
}
/** What the user is told before a run that reads texts. */
export interface PointsPlan {
  cards: number;
  texts: number;
  calls: number;
  tokens: number;
}

/**
 * 淺摘要: the step after a map is built that puts key points beside the sentence of each new card. It leaves the sentence as it is, and
 * every card alone that anyone touched meanwhile (background-card-writes.ts runs it).
 * A card with a text but without a conclusion, as the chapters of a picture book, gets points read from that text.
 */
export class QuickPoints implements CardWriteSource<PointsScope> {
  /** Each group of cards shows its points as soon as they are written. */
  readonly atOnce = 4;
  constructor(private readonly host: MadeCardsHost) {}

  /** What a run on the whole map would write for and send (nothing is sent). */
  async plan(): Promise<PointsPlan> {
    const { cards, texts } = await this.targets("all");
    const calls = textPointsCalls(texts);
    const short = pointsCalls(cards);
    return {
      cards: cards.length + calls.reduce((sum, call) => sum + call.targets.length, 0),
      texts: calls.reduce((sum, call) => sum + call.targets.length, 0),
      calls: calls.length + short.length,
      tokens: textPointsTokens([...calls, ...short])
    };
  }
  async calls(options: BackgroundRunOptions, scope: PointsScope = "new"): Promise<() => CardCall | null> {
    const { cards, texts, trees } = await this.targets(scope, options.only);
    const { asked = "", model } = options;
    const by = () => ({
      language: this.host.language(asked),
      model: model.model,
      reasoning: model.reasoning,
      ...this.host.usageMapField()
    });
    const calls = [
      ...pointsCalls(cards).map((call): CardCall => async signal => {
        const request = { asked, trees: trees(call.targets), cards: call.cards, ...by() };
        const given = `${asked}\n${JSON.stringify(request.trees)}`;
        return this.writes(pointsOfReply(await runQuickPoints(this.host.aiCalls(), request, signal), call, given));
      }),
      ...textPointsCalls(texts).map((call): CardCall => async signal => {
        const request = { trees: trees(call.targets), cards: call.cards, ...by() };
        return this.writes(textPointsOfReply(await runTextPoints(this.host.aiCalls(), request, signal), call));
      })
    ];
    return () => calls.shift() ?? null;
  }
  private writes(points: ReadonlyMap<Writing, readonly string[]>): CardWrite[] {
    return [...points].map(([target, said]) => ({
      id: target.id,
      patch: (node, now) => this.patchOf(target, said, node, now),
      ...(said.length ? {} : { clears: true as const })
    }));
  }

  private async targets(scope: PointsScope, only?: ReadonlySet<string>): Promise<PointsWork> {
    const map = this.host.map();
    if (!map) return { cards: [], texts: [], trees: () => [] };
    const notes = await this.host.freshNotesOf(map.nodes.map(node => node.id));
    const byId = new Map(map.nodes.map(node => [node.id, node]));
    const titleOf = ({ id }: MapNode): string => notes.get(id)?.title.trim() ?? "";
    const asked = map.nodes.filter(({ id }) => !only || only.has(id));
    const bare = new Set(
      scope === "texts" || scope === "again" ? [] : asked.filter(node => this.writable(node, notes, byId))
    );
    return {
      cards: pointsTargets(
        map.nodes.map(node => cardOf(node, notes.get(node.id))),
        id => bare.has(byId.get(id)!)
      ),
      texts:
        scope === "new"
          ? []
          : asked
              .filter(
                node => this.lacksOfText(node, notes) && (scope !== "again" || textIsAnother(notes.get(node.id)!))
              )
              .map(node => {
                const { id } = node;
                const { title, summary, detail } = notes.get(id)!;
                const above = titlesAbove(cardsOver(node, byId).map(titleOf).filter(Boolean));
                return textPointsTarget({ id, title, now: summaryLead(summary).trim(), detail, above });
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
   * A card with a text whose place on the right has no points: neither its own nor a conclusion in the text. Also one whose text was
   * changed since its points were read from it. Never a sentence of the user's, and not a book that is still being made.
   */
  private lacksOfText(node: MapNode, notes: ReadonlyMap<string, Note>): boolean {
    const note = notes.get(node.id);
    if (!note?.detail.trim() || !note.title.trim() || note.status === "running") return false;
    const owner = summaryOwner(note);
    if (owner === "user" || owner === "none" || note.aiLocked) return false;
    if (pointsFromText(note) !== "before") {
      const preview = note.preview.trim() === note.summary.trim() ? "" : note.preview;
      if (/[\r\n]/.test(note.summary.trim()) || pointsOf(note.summary, preview, note.detail).length) return false;
    }
    if (this.host.isFinalQuestion(node.id) || this.host.bookAtWork(node.id)) return false;
    return !this.host.locked(node.id, notes) && !this.host.held(node);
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
    { notes, byId }: CardsNow
  ): NotePatch | null {
    const now = cardOf(node, notes.get(node.id));
    const summary = composeDeepSummary(target.now, said);
    if (now.title !== target.title) return null;
    if (!target.hash)
      return now.text === target.now && this.writable(node, notes, byId) ? { summary, aiDetail: "result" } : null;
    const note = notes.get(node.id)!;
    const { detail } = note;
    if (summaryLead(now.text) !== target.now || detailAiHash(detail) !== target.hash) return null;
    // The text says something else now and has no points: the old ones would contradict it. Those the user changed are not "before".
    if (!said.length)
      return this.lacksOfText(node, notes) && pointsFromText(note) === "before"
        ? { summary: target.now, aiDetail: "follow-up", pointsFrom: "" }
        : null;
    // A program step on the sentence: who wrote it, and what it was checked against, stays as it is.
    return this.lacksOfText(node, notes)
      ? { summary, aiDetail: "follow-up", pointsFrom: pointsFromMark(summary, detail) }
      : null;
  }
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

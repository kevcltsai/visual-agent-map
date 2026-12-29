import type { AiCalls } from "../../core/ai-calls";
import { deepSummaryOf, summaryLead } from "../../core/deep-summary";
import { summaryOwner } from "../../core/detail-ai-hash";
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
import { isBookRoot, type MapDocument, type MapNode } from "../../map-model";
import type { Note } from "../../repository";
import type { BackgroundRunOptions, CardCall, CardsNow, CardWrite, CardWriteSource } from "./background-card-writes";

/** A reply that makes fewer cards than this is a small change, not a map: it costs no second call. */
export const CONCLUDE_MIN_NEW = 5;

/** What choosing and asking about the cards behind a finished map needs of it. */
export interface MadeCardsHost {
  map(): MapDocument | null;
  aiCalls(): AiCalls;
  freshNotesOf(ids: readonly string[]): Promise<Map<string, Note>>;
  /** An AI run or a merge holds the card, or it stands on a tab. */
  held(node: MapNode): boolean;
  /** The AI may not write the card (AI lock, an old argument map). */
  locked(id: string, fresh: ReadonlyMap<string, Note>): boolean;
  isFinalQuestion(id: string): boolean;
  /** The picture book this card belongs to is still being made. */
  bookAtWork(id: string): boolean;
  language(asked: string): ContentLanguage;
  usageMapField(): { usageMapPath?: string };
}

/**
 * The step after a map is built: the cards with cards under them get a sentence that says what those show. It changes nothing but that
 * sentence, and leaves every card alone that anyone touched meanwhile (background-card-writes.ts runs it).
 */
export class ParentConclusions implements CardWriteSource<unknown> {
  /** A call carries the new sentences of the ones before it. */
  readonly atOnce = 1;
  constructor(private readonly host: MadeCardsHost) {}

  /** How many cards there are to look at (nothing is sent). */
  async count(only?: ReadonlySet<string>): Promise<number> {
    return (await this.targets(only)).length;
  }

  async calls({ only, asked = "", model }: BackgroundRunOptions): Promise<() => CardCall | null> {
    let left = await this.targets(only);
    const written = new Map<string, string>();
    return () => {
      while (left.length) {
        const call = nextConclusionCall(left, written);
        const done = new Set([...call.targets, ...call.tooLong]);
        left = left.filter(target => !done.has(target));
        if (!call.cards.length) continue;
        return async signal => {
          const request = {
            asked,
            cards: call.cards,
            language: this.host.language(asked),
            model: model.model,
            reasoning: model.reasoning,
            ...this.host.usageMapField()
          };
          const reply = await runParentConclusions(this.host.aiCalls(), request, signal);
          return this.writes(call.targets, acceptedSentences(call, reply, written), written);
        };
      }
      return null;
    };
  }
  /** `written` gets every sentence once it is in its note. */
  private writes(
    sent: readonly ConclusionTarget[],
    accepted: ReadonlyMap<string, string>,
    written: Map<string, string>
  ): CardWrite[] {
    return sent.flatMap((target): CardWrite[] => {
      const { id, under } = target;
      const summary = accepted.get(id);
      if (summary === undefined) return [];
      return [
        {
          id,
          madeFrom: under.map(child => child.id),
          patch: (node, now) => {
            // It was written from the new sentence of a card below that is not kept: it goes with it.
            if (under.some(child => accepted.has(child.id) && !written.has(child.id))) return null;
            return stillAs(target, now, written) && this.writable(node, now.notes, now.byId)
              ? { summary, aiDetail: "result" }
              : null;
          },
          written: () => void written.set(id, summary)
        }
      ];
    });
  }

  /** Every card with its words on disk, and the ones to write for. */
  private async targets(only?: ReadonlySet<string>): Promise<ConclusionTarget[]> {
    const map = this.host.map();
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
  { map, byId, notes }: CardsNow,
  written: ReadonlyMap<string, string>
): boolean {
  const now = (id: string): ConclusionCard | undefined => {
    const node = byId.get(id);
    return node && cardOf(node, notes.get(id));
  };
  const card = now(target.id);
  if (!card || card.title !== target.title || card.text !== target.now) return false;
  return (
    map.nodes.filter(other => other.parentId === target.id).length === target.under.length &&
    target.under.every(sent => {
      const child = now(sent.id);
      return (
        child?.parentId === target.id &&
        child.title === sent.title &&
        child.text === (written.get(sent.id) ?? sent.text)
      );
    })
  );
}

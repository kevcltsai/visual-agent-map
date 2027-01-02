import { movedPaths } from "../../core/moved-paths";
import { MAP_CHAT_NEW_PREFIX, type MapChatAction } from "../../core/steps/map-chat/step";
import type { ReferenceGroup } from "../../ai/reference-materials";
import type { MapChatFinalQuestion } from "../../core/map-chat-context";
import type { CardRuns } from "./card-runs";
import type { ChatChainRun } from "./map-chat-chain-run";
import { basisIds, rollupOrder, supportOf, type BasisLink } from "./question-plan";
import type { MapSession } from "./session/map-session";
import type { PlanNode } from "./subtree-plan";
import { Notice } from "obsidian";
import { t } from "../../i18n";
import { errorMessage } from "../../core/error-message";
import { LOCAL_TO_CHECK } from "../../i18n/section-names";

export interface ChatRollupHost {
  session: MapSession;
  runs: Pick<CardRuns, "holds">;
  closed(): boolean;
  /** The chain the chat is running now, or null. */
  chain(): ChatChainRun | null;
  selectionIds(): string[];
  planNodes(): PlanNode[];
  basisRelations(): BasisLink[];
  isFinalQuestion(id: string): boolean;
  /** True when the AI may not write this card. */
  locked(id: string): boolean;
  readSources(signal: AbortSignal): Promise<ReferenceGroup[]>;
  integrate(
    id: string,
    signal: AbortSignal,
    referenceGroups: ReferenceGroup[],
    alive: () => boolean
  ): Promise<"written" | "failed" | "stopped" | "none" | "skipped">;
}

/**
 * The chat's roll-up of final questions: which answers it may integrate again, the facts and the plan of a chain, the existing
 * answers a reply would rewrite, and the integration of one card. It holds the map sources read once per roll-up.
 */
export class ChatRollup {
  constructor(private readonly host: ChatRollupHost) {}

  /**
   * The cards that already have an answer and may still be rewritten by the chat's roll-up: only what this chain made and what the user
   * agreed to redo. One judgement for the facts, the plan and the listed rewrites; no answer is rewritten upward on its own.
   */
  private rewritable(extra: Iterable<string> = []): Set<string> {
    const run = this.host.chain();
    return new Set([...(run?.createdIds ?? []), ...(run?.rollupAllowed ?? []), ...extra]);
  }
  /** The final questions of the map this chain works on (see MapChatChainPorts.finalFacts); null when there is none. */
  finalFacts(input: {
    researched: ReadonlySet<string>;
    briefChanged: ReadonlySet<string>;
    created: readonly string[];
    asked: boolean;
  }): { due: boolean; leaves: boolean } | null {
    const nodes = this.host.planNodes();
    const relations = this.host.basisRelations();
    const questions = new Map(this.finalQuestions().map(question => [question.id, question]));
    const rewritable = this.rewritable(input.created);
    let active = false;
    let due = false;
    let leaves = false;
    for (const [id, question] of questions) {
      const support = new Set(supportOf(nodes, relations, id));
      if (
        !input.asked &&
        !input.briefChanged.has(id) &&
        !input.created.includes(id) &&
        ![...input.researched].some(other => support.has(other))
      )
        continue;
      active = true;
      due = due || rollupOrder(nodes, relations, id, input.researched, rewritable).length > 0;
      leaves = leaves || question.unresearched.length > 0;
    }
    return active ? { due, leaves } : null;
  }
  /** The cards a roll-up integrates for every final question of the map: bottom-up, each question last, no card twice. */
  plan(changed: ReadonlySet<string>): { cards: { id: string; title: string }[]; finals: string[] } {
    const nodes = this.host.planNodes();
    const relations = this.host.basisRelations();
    const finals = this.finalQuestions().map(question => question.id);
    const ids: string[] = [];
    const rewritable = this.rewritable();
    for (const id of finals)
      for (const other of rollupOrder(nodes, relations, id, changed, rewritable))
        if (!ids.includes(other)) ids.push(other);
    return {
      cards: ids.map(id => ({ id, title: this.host.session.notes.get(id)?.title ?? id })),
      finals: finals.filter(id => ids.includes(id))
    };
  }
  /**
   * The existing cards a roll-up after this reply would integrate again that nobody agreed to: not made by the chain (or this reply),
   * not on a plan the user already applied in it. Only for a final question whose support the reply researches, or that it asks to
   * synthesize. Predicted from the notes as they are now, with the reply's researched cards counted as researched; a card this
   * misses is skipped by the roll-up itself (it writes only the cards the chain made and the cards a plan listed).
   */
  rewrites(run: ChatChainRun, actions: readonly MapChatAction[]): { id: string; title: string }[] {
    const finals = this.finalQuestions().map(question => question.id);
    // A brief that turns an existing root card into a final question makes it one: it is rolled up after Apply, so it is listed.
    for (const action of actions)
      if (action.kind === "set_topic_kind" && action.question)
        for (const id of action.nodeIds)
          if (
            !finals.includes(id) &&
            this.host.session.map?.nodes.some(node => node.id === id && node.parentId === null)
          )
            finals.push(id);
    if (!finals.length) return [];
    const selection = run.aiSelection ?? this.host.selectionIds();
    const targets = new Set<string>();
    const synthesized = new Set<string>();
    for (const action of actions) {
      if (action.kind !== "run_map_action") continue;
      const ids = action.nodeIds.length ? action.nodeIds : selection;
      if (action.action === "research_standard") for (const id of ids) targets.add(id);
      if (action.action === "synthesize") for (const id of ids) synthesized.add(id);
    }
    // The reply's own new cards, under the parents they name: a parent gains a researched card.
    const added = actions.flatMap((action): PlanNode[] =>
      action.kind === "add_child" && action.ref
        ? [
            {
              id: `${MAP_CHAT_NEW_PREFIX}${action.ref}`,
              parentId: action.parentId || null,
              title: action.title,
              summary: "",
              researched: targets.has(`${MAP_CHAT_NEW_PREFIX}${action.ref}`)
            }
          ]
        : []
    );
    const nodes = [
      ...this.host.planNodes().map(node => (targets.has(node.id) ? { ...node, researched: true } : node)),
      ...added
    ];
    // The reply's own links count too: a parent it cites gains a basis the map does not hold yet.
    const relations: BasisLink[] = [
      ...this.host.basisRelations(),
      ...actions.flatMap((action): BasisLink[] =>
        action.kind === "add_relation" ? [{ kind: action.relationKind, from: action.fromId, to: action.toId }] : []
      )
    ];
    const changed = new Set([...run.researched, ...targets]);
    const out: string[] = [];
    // An answer is redone only when this reply asks for it (synthesize, or a brief that makes the card a final question).
    const rewritable = this.rewritable([
      ...run.createdIds,
      ...synthesized,
      ...actions.flatMap(action => (action.kind === "set_topic_kind" && action.question ? action.nodeIds : []))
    ]);
    for (const id of finals) {
      const touched =
        synthesized.has(id) ||
        actions.some(action => action.kind === "set_topic_kind" && !!action.question && action.nodeIds.includes(id)) ||
        [...targets, ...added.map(node => node.id)].some(other => supportOf(nodes, relations, id).includes(other));
      if (!touched) continue;
      for (const card of rollupOrder(nodes, relations, id, changed, rewritable))
        if (
          !out.includes(card) &&
          !card.startsWith(MAP_CHAT_NEW_PREFIX) &&
          !run.createdIds.has(card) &&
          !run.rollupAllowed.has(card)
        )
          out.push(card);
    }
    return out.map(id => ({ id, title: this.host.session.notes.get(id)?.title ?? id }));
  }
  /** One card of the roll-up: skipped when it is gone, locked or busy; the map sources are read once per roll-up. */
  private readonly sources = new WeakMap<AbortSignal, Promise<ReferenceGroup[]>>();
  async card(id: string, signal: AbortSignal): Promise<"written" | "failed" | "stopped" | "none" | "skipped"> {
    const node = this.host.session.map?.nodes.find(item => item.id === id);
    if (!node || this.host.locked(id) || this.host.runs.holds(node, "chat")) return "skipped";
    let sources = this.sources.get(signal);
    if (!sources) {
      sources = this.host.readSources(signal).catch((error: unknown) => {
        if (!signal.aborted) new Notice(t("ui.map_chat_rollup_no_sources_0", errorMessage(error)));
        return [];
      });
      this.sources.set(signal, sources);
    }
    const referenceGroups = await sources;
    if (signal.aborted) return "skipped";
    const mapPath = this.host.session.path;
    const mapId = this.host.session.map?.id;
    return this.host.integrate(
      id,
      signal,
      referenceGroups,
      () =>
        !this.host.closed() && movedPaths.same(this.host.session.path, mapPath) && this.host.session.map?.id === mapId
    );
  }
  /** The map's final-question cards as the map chat sees them (see MapChatContextInput.finalQuestions). */
  finalQuestions(): MapChatFinalQuestion[] {
    const nodes = this.host.planNodes();
    const relations = this.host.basisRelations();
    // A summary that is still open starts with "To check", in the language it is written in.
    const stillOpen = (summary: string): boolean =>
      ["尚未確定", "To check", "Not settled", ...LOCAL_TO_CHECK].some(start => summary.startsWith(start));
    return (this.host.session.map?.nodes ?? []).flatMap(node => {
      if (!this.host.isFinalQuestion(node.id)) return [];
      const note = this.host.session.notes.get(node.id);
      if (!note) return [];
      const support = new Set(supportOf(nodes, relations, node.id));
      const unresearched = [...support].flatMap(id => {
        const card = this.host.session.notes.get(id);
        return card && (card.status === "idea" || card.status === "error") && !nodes.some(n => n.parentId === id)
          ? [{ id, title: card.title }]
          : [];
      });
      return [
        {
          id: node.id,
          title: note.title,
          brief: note.prompt,
          uses: basisIds(nodes, relations, node.id),
          unresearched,
          open: note.status === "idea" || note.status === "error" || stillOpen(note.summary.trim())
        }
      ];
    });
  }
}

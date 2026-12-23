import { Modal, type App } from "obsidian";
import { noWebSource, trustLevel, type TrustLevel } from "../../core/card-trust";
import { t } from "../../i18n";
import type { Note } from "../../repository";
import { actionStatus, modalActions } from "../../ui/modals/action-bar";
import { researchDepthHints } from "./ai-mode";
import { bookTokensNumber } from "./book-tokens-text";
import { trustSample } from "./card-trust";
import type { PlanNode } from "./subtree-plan";
import type { PickableTree } from "./tree-picker";
import { FULL_RESEARCH_TOKENS, ownText } from "./trust-research";

export type ResearchDepth = "full" | "quick";

/**
 * Tokens one card's 快速研究 takes: 38k to 51k a card on the main model (vam-ai-team assets/leon/2026-12-22-sections-run, -run-2,
 * assets/nora/2026-12-20-vam-trial-notes.md, assets/felix/2026-12-21-token-usage-ranking.md) x `ALL_MODELS_FACTOR`, and the 98k of the
 * one run counted with every model; rounded. An estimate, and called one on the screen.
 */
export const QUICK_RESEARCH_TOKENS = { low: 70_000, high: 100_000 } as const;

/** One card of the list 全部研究 opens. */
export interface ResearchPickCard {
  id: string;
  title: string;
  level: TrustLevel;
  /** How far below its tree's root it is. */
  depth: number;
  /** It has a text already, from a look-up or not: not ticked at first. */
  written: false | "researched" | "filled";
  /** Its text is or may be the user's. 完整研究 would replace it, so it is not ticked at first there; 快速研究 leaves that text. */
  own: boolean;
  /** 快速研究 does not take it: a short note never replaces a full text, and a final question rests on the other cards. */
  fullOnly: boolean;
}
export interface ResearchPickTree {
  rootId: string;
  title: string;
  cards: ResearchPickCard[];
}

/** The cards of these trees a research may write, each tree from its root down in the map's order. `barred`: locked for the AI. */
export function researchPickTrees(
  trees: readonly PickableTree[],
  nodes: readonly PlanNode[],
  notes: ReadonlyMap<string, Note>,
  barred: (id: string) => boolean,
  isFinalQuestion: (id: string) => boolean
): ResearchPickTree[] {
  const below = new Map<string, PlanNode[]>();
  for (const node of nodes)
    if (node.parentId !== null) below.set(node.parentId, [...(below.get(node.parentId) ?? []), node]);
  const listed = (node: PlanNode, depth: number, seen: Set<string>): ResearchPickCard[] => {
    // A cycle in a damaged map must not hang the window.
    if (seen.has(node.id)) return [];
    seen.add(node.id);
    const note = notes.get(node.id);
    const card: ResearchPickCard[] =
      note && !barred(node.id)
        ? [
            {
              id: node.id,
              title: note.title,
              level: trustLevel(note) ?? 1,
              depth,
              written: !node.researched ? false : noWebSource(note) ? "filled" : "researched",
              own: ownText(note),
              fullOnly: isFinalQuestion(node.id) || (node.researched && !node.overview)
            }
          ]
        : [];
    return [...card, ...(below.get(node.id) ?? []).flatMap(child => listed(child, depth + 1, seen))];
  };
  return trees.flatMap(({ rootId, title }) => {
    const root = nodes.find(node => node.id === rootId);
    const cards = root ? listed(root, 0, new Set()) : [];
    return cards.length ? [{ rootId, title, cards }] : [];
  });
}

/** The cards ticked at first: those with no text yet, but not one whose text 完整研究 would take from the user. `all`: every one it can take. */
export function firstPicks(
  trees: readonly ResearchPickTree[],
  roots: readonly string[],
  depth: ResearchDepth,
  all = false
): string[] {
  return trees
    .filter(tree => roots.includes(tree.rootId))
    .flatMap(tree => tree.cards)
    .filter(card => (all || !card.written) && (depth === "full" ? all || !card.own : !card.fullOnly))
    .map(card => card.id);
}

export interface ResearchPickOptions {
  trees: readonly ResearchPickTree[];
  /** The trees whose cards are ticked at first. */
  roots: readonly string[];
  /** Set when it opens; the user can change it there. */
  depth: ResearchDepth;
  /** 全部重新研究: every card is ticked at first. */
  all: boolean;
  /** Whether 快速研究 is offered on this map. */
  quick: boolean;
  /** 上網研究 is on. */
  web: boolean;
  start(depth: ResearchDepth, ids: string[]): void;
}

/** What this many cards take, as an estimate; "" while 上網研究 is off: the measured runs all looked things up. */
function tokensText(depth: ResearchDepth, count: number, web: boolean): string {
  const tokens = depth === "full" ? FULL_RESEARCH_TOKENS : QUICK_RESEARCH_TOKENS;
  return count && web
    ? t("ui.research_pick_tokens_0_1", bookTokensNumber(count * tokens.low), bookTokensNumber(count * tokens.high))
    : "";
}

/** 「把剩下 N 張做完」: what it takes, and its start. */
export class ResearchRestModal extends Modal {
  constructor(
    app: App,
    private readonly options: { depth: ResearchDepth; count: number; web: boolean; start: () => void }
  ) {
    super(app);
  }
  onOpen(): void {
    const { depth, count, web, start } = this.options;
    this.titleEl.setText(t("ui.research_rest_0", count));
    const actions = modalActions(this);
    actionStatus(actions).setText(tokensText(depth, count, web));
    const go = actions.createEl("button", {
      cls: "mod-cta",
      text: t(depth === "full" ? "ui.trust_pick_start_0" : "ui.research_pick_start_quick_0", count)
    });
    go.addEventListener(
      "click",
      () => {
        this.close();
        start();
      },
      { once: true }
    );
  }
  onClose(): void {
    this.contentEl.empty();
  }
}

/** What 全部研究 opens: which cards, and quick or full. Nothing runs before its start button. */
export class ResearchPickModal extends Modal {
  private depth: ResearchDepth;
  private picked: Set<string>;
  /** The user ticked something: another depth no longer sets the ticks anew. */
  private touched = false;
  private submitted = false;
  constructor(
    app: App,
    private readonly options: ResearchPickOptions
  ) {
    super(app);
    this.depth = options.depth;
    this.picked = new Set(firstPicks(options.trees, options.roots, this.depth, options.all));
  }
  private get cards(): ResearchPickCard[] {
    return this.options.trees.flatMap(tree => tree.cards);
  }
  /** The ticked cards the depth takes, in the map's order. */
  private chosen(): string[] {
    return this.cards.filter(card => this.picked.has(card.id) && this.takes(card)).map(card => card.id);
  }
  private takes(card: ResearchPickCard): boolean {
    return this.depth === "full" || !card.fullOnly;
  }
  onOpen(): void {
    const { contentEl, options } = this;
    this.titleEl.setText(t(this.options.all ? "ui.research_all_again" : "ui.research_all"));
    this.modalEl.addClass("vam-trust-modal");
    if (!options.trees.length) {
      contentEl.createEl("p", { cls: "vam-modal-intro", text: t("ui.research_pick_none") });
      return;
    }
    const updates: Array<() => void> = [];
    const update = (): void => updates.forEach(run => run());
    if (options.quick) updates.push(this.depthChoice(contentEl, update));
    const head = contentEl.createDiv("vam-trust-pick-head");
    const every = head.createEl("button", { attr: { type: "button" } });
    const list = contentEl.createDiv("vam-trust-pick");
    for (const tree of options.trees) {
      if (options.trees.length > 1) updates.push(this.treeRow(list, tree, update));
      for (const card of tree.cards) updates.push(this.cardRow(list, card, update));
    }
    const rewrites = contentEl.createEl("p", { cls: "vam-trust-note", text: t("ui.research_pick_rewrites") });
    const actions = modalActions(this);
    const status = actionStatus(actions);
    const go = actions.createEl("button", { cls: "mod-cta" });
    // The user's own texts are ticked one by one, as in the ⓘ window's list.
    const wanted = (): ResearchPickCard[] =>
      this.cards.filter(card => this.takes(card) && (this.depth === "quick" || !card.own));
    every.addEventListener("click", () => {
      this.touched = true;
      this.picked = new Set(this.chosen().length ? [] : wanted().map(card => card.id));
      update();
    });
    go.addEventListener("click", () => {
      const ids = this.chosen();
      if (this.submitted || !ids.length) return;
      this.submitted = true;
      this.close();
      options.start(this.depth, ids);
    });
    updates.push(() => {
      const count = this.chosen().length;
      const full = this.depth === "full";
      every.setText(
        t(
          count
            ? "ui.trust_pick_clear"
            : full && this.cards.some(card => card.own)
              ? "ui.trust_pick_all_ai"
              : "ui.trust_pick_all"
        )
      );
      every.disabled = !count && !wanted().length;
      // Said only when a ticked card has a text to lose.
      rewrites.hidden = !full || !this.cards.some(card => (card.written || card.own) && this.picked.has(card.id));
      go.setText(
        count ? t(full ? "ui.trust_pick_start_0" : "ui.research_pick_start_quick_0", count) : t("ui.trust_pick_first")
      );
      go.disabled = !count;
      status.setText(tokensText(this.depth, count, options.web));
    });
    update();
  }
  private depthChoice(parent: HTMLElement, update: () => void): () => void {
    const hints = researchDepthHints(this.options.web);
    const group = parent.createDiv({
      cls: "vam-research-pick-depth",
      attr: { role: "radiogroup", "aria-label": t("ui.research_pick_depth") }
    });
    const boxes = (["full", "quick"] as const).map(depth => {
      const row = group.createEl("label", { cls: "vam-research-pick-depth-row" });
      const box = row.createEl("input", { attr: { type: "radio", name: "vam-research-pick-depth" } });
      row.createSpan({ text: t(depth === "full" ? "ui.research_all_notes" : "ui.research_all_preview") });
      row.createSpan({ cls: "vam-trust-pick-own", text: hints[depth] });
      box.addEventListener("change", () => {
        this.depth = depth;
        if (!this.touched)
          this.picked = new Set(firstPicks(this.options.trees, this.options.roots, depth, this.options.all));
        update();
      });
      return { box, depth };
    });
    return () => {
      for (const { box, depth } of boxes) box.checked = this.depth === depth;
    };
  }
  /** One tick for the tree's cards that `firstPicks` would take, or for all of them when there are none. */
  private treeRow(list: HTMLElement, tree: ResearchPickTree, update: () => void): () => void {
    const row = list.createEl("label", { cls: "vam-trust-pick-row vam-research-pick-tree" });
    const box = row.createEl("input", { attr: { type: "checkbox" } });
    row.createSpan({ cls: "vam-trust-pick-title", text: tree.title, attr: { dir: "auto" } });
    const open = (): ResearchPickCard[] => tree.cards.filter(card => this.takes(card));
    const ticked = (): number => open().filter(card => this.picked.has(card.id)).length;
    box.addEventListener("change", () => {
      this.touched = true;
      const first = firstPicks([tree], [tree.rootId], this.depth, this.options.all);
      const ids = first.length
        ? first
        : open()
            .filter(card => this.depth === "quick" || !card.own)
            .map(card => card.id);
      if (ticked()) for (const card of tree.cards) this.picked.delete(card.id);
      else for (const id of ids) this.picked.add(id);
      update();
    });
    return () => {
      box.checked = ticked() > 0;
      box.indeterminate = ticked() > 0 && ticked() < open().length;
      box.disabled = !open().length;
    };
  }
  private cardRow(list: HTMLElement, card: ResearchPickCard, update: () => void): () => void {
    const row = list.createEl("label", { cls: "vam-trust-pick-row" });
    row.style.setProperty("--vam-pick-depth", String(Math.min(card.depth, 5)));
    const box = row.createEl("input", { attr: { type: "checkbox" } });
    trustSample(row, card.level);
    row.createSpan({ cls: "vam-trust-pick-title", text: card.title, attr: { dir: "auto" } });
    const tag = row.createSpan({ cls: "vam-trust-pick-own" });
    box.addEventListener("change", () => {
      this.touched = true;
      if (box.checked) this.picked.add(card.id);
      else this.picked.delete(card.id);
      update();
    });
    return () => {
      const takes = this.takes(card);
      box.disabled = !takes;
      box.checked = takes && this.picked.has(card.id);
      row.toggleClass("is-disabled", !takes);
      // In words only what the user would lose; why another card is not ticked shows on hover.
      tag.setText(card.own && this.depth === "full" ? t("ui.trust_pick_own") : "");
      const why = !takes
        ? "ui.research_pick_full_only"
        : card.written === "filled"
          ? "ui.research_pick_filled"
          : "ui.research_pick_done";
      row.setAttr("title", !takes || card.written ? t(why) : "");
    };
  }
  onClose(): void {
    this.contentEl.empty();
  }
}

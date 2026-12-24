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
 * Tokens one card's 快速研究 takes, all models added up. Its look-up took 108k to 176k in the 47 cards of one run (Sonnet 5.6, level
 * 中; vam-ai-team assets/felix/2026-12-24-full-research-tokens); writing a note took 31k to 36k in the full researches measured, and
 * is taken to be the same here. Rounded. An estimate, and called one on the screen.
 */
export const QUICK_RESEARCH_TOKENS = { low: 140_000, high: 210_000 } as const;

/**
 * Minutes from the press to the last text, for this many cards: a card alone, then what each more adds, since cards run side by side.
 * Measured on 2026-12-24 (Sonnet 5.6 and Opus 5.6, level 中): 快速研究 1 card 1.0 to 1.3, 47 cards 4.4; 完整研究 1 card 4.6 and 7.9,
 * 3 cards 6.1, 47 cards 22.7. An estimate, and called one on the screen.
 */
const MINUTES = { quick: { alone: 1.2, more: 0.07 }, full: { alone: 6, more: 0.36 } } as const;
export const researchMinutes = (depth: ResearchDepth, count: number): number =>
  Math.max(1, Math.round(MINUTES[depth].alone + (count - 1) * MINUTES[depth].more));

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

/** The depth nobody asked for by name: 快速研究 while it can take one of these cards, 完整研究 once all of them need it. */
export function firstDepth(trees: readonly ResearchPickTree[], roots: readonly string[]): ResearchDepth {
  const cards = trees.filter(tree => roots.includes(tree.rootId)).flatMap(tree => tree.cards);
  return cards.length && cards.every(card => card.fullOnly) ? "full" : "quick";
}

export interface ResearchPickOptions {
  trees: readonly ResearchPickTree[];
  /** The trees whose cards are ticked at first. */
  roots: readonly string[];
  /** The depth the user pressed by name; without one the window picks it (`firstDepth`). The user can change it there. */
  depth?: ResearchDepth;
  /** 全部重新研究: every card is ticked at first. */
  all: boolean;
  /** Only these cards are ticked at first, written or not: 「再研究」 of cards a research found nothing on the web for. */
  only?: readonly string[];
  /** Whether 快速研究 is offered on this map. */
  quick: boolean;
  /** 上網研究 is on. */
  web: boolean;
  /** 研究時找圖 is on. */
  images: boolean;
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
    const { trees, roots, depth, all, only } = options;
    const asked = only && trees.map(tree => ({ ...tree, cards: tree.cards.filter(card => only.includes(card.id)) }));
    const possible = firstDepth(asked ?? trees, roots);
    // 快速研究 pressed where every card needs the full one: that one is shown, but nothing is ticked for it.
    const refused = options.quick && depth === "quick" && possible === "full";
    this.depth = !options.quick || refused ? "full" : (depth ?? possible);
    this.picked = new Set(only ?? (refused ? [] : firstPicks(trees, roots, this.depth, all)));
    this.touched = !!only;
  }
  private get cards(): ResearchPickCard[] {
    return this.options.trees.flatMap(tree => tree.cards);
  }
  /** Every card may hold the user's words: said once under the list instead of on each row. */
  private get allOwn(): boolean {
    return this.cards.every(card => card.own);
  }
  /** The cards ticked under a depth: what is ticked now, or the depth's own first ticks while the user has ticked nothing. */
  private ticked(depth: ResearchDepth): ResearchPickCard[] {
    const { trees, roots, all } = this.options;
    const ids = this.touched || depth === this.depth ? this.picked : new Set(firstPicks(trees, roots, depth, all));
    return this.cards.filter(card => ids.has(card.id));
  }
  /** The ticked cards the depth takes, in the map's order. */
  private chosen(depth = this.depth): string[] {
    return this.ticked(depth)
      .filter(card => this.takes(card, depth))
      .map(card => card.id);
  }
  private takes(card: ResearchPickCard, depth = this.depth): boolean {
    return depth === "full" || !card.fullOnly;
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
    const stay = contentEl.createEl("p", { cls: "vam-trust-note" });
    const rewrites = contentEl.createEl("p", {
      cls: "vam-trust-note",
      text: t(this.allOwn ? "ui.research_pick_rewrites_own" : "ui.research_pick_rewrites")
    });
    const actions = modalActions(this);
    const go = actions.createEl("button", { cls: "mod-cta vam-research-pick-go" });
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
      // Cards left out by the depth are said, not only greyed: on a phone nothing can be pointed at.
      // 全部重新研究 was asked for every card, so there each one left out counts, whatever was ticked since.
      const asked = options.all ? this.cards : this.ticked(this.touched ? "quick" : "full");
      const left = full ? 0 : asked.filter(card => card.fullOnly).length;
      stay.hidden = !left;
      stay.setText(left ? t("ui.research_pick_stay_0", left) : "");
      go.setText(
        count
          ? [
              t(full ? "ui.trust_pick_start_0" : "ui.research_pick_start_quick_0", count),
              tokensText(this.depth, count, options.web)
            ]
              .filter(Boolean)
              .join(" · ")
          : t("ui.trust_pick_first")
      );
      go.disabled = !count;
    });
    update();
  }
  /** The two depths side by side, each with what it gives and what the ticked cards would take of it. */
  private depthChoice(parent: HTMLElement, update: () => void): () => void {
    const { web, images } = this.options;
    const hints = researchDepthHints({ webResearch: web, mapChatFindImages: images });
    const group = parent.createDiv({
      cls: "vam-research-pick-depth",
      attr: { role: "radiogroup", "aria-label": t("ui.research_pick_depth") }
    });
    const possible = this.cards.some(card => this.takes(card, "quick"));
    const boxes = (["quick", "full"] as const).map(depth => {
      const row = group.createEl("label", { cls: "vam-research-pick-depth-row" });
      const box = row.createEl("input", { attr: { type: "radio", name: "vam-research-pick-depth" } });
      const words = row.createDiv();
      words.createDiv({ text: t(depth === "full" ? "ui.research_all_notes" : "ui.research_all_preview") });
      words.createDiv({ cls: "vam-trust-pick-own", text: hints[depth] });
      if (web)
        words.createDiv({
          cls: "vam-trust-pick-own",
          text: t(depth === "full" ? "ui.research_pick_checked" : "ui.research_pick_unchecked")
        });
      const takes = words.createDiv("vam-research-pick-takes");
      box.disabled = depth === "quick" && !possible;
      row.toggleClass("is-disabled", box.disabled);
      box.addEventListener("change", () => {
        this.picked = new Set(this.ticked(depth).map(card => card.id));
        this.depth = depth;
        update();
      });
      return { row, box, depth, takes };
    });
    return () => {
      for (const { row, box, depth, takes } of boxes) {
        box.checked = this.depth === depth;
        row.toggleClass("is-chosen", box.checked);
        const count = this.chosen(depth).length;
        const lines = box.disabled
          ? [t("ui.research_pick_full_only")]
          : count && web
            ? [tokensText(depth, count, web), t("ui.research_pick_minutes_0", researchMinutes(depth, count))]
            : [];
        takes.empty();
        for (const line of lines) takes.createDiv({ text: line });
      }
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
      tag.setText(card.own && this.depth === "full" && !this.allOwn ? t("ui.trust_pick_own") : "");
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

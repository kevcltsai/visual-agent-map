import { Modal, setIcon, type App } from "obsidian";
import { noWebSource, trustLevel, type TrustLevel } from "../../core/card-trust";
import { t } from "../../i18n";
import type { Note } from "../../repository";
import { actionStatus, modalActions } from "../../ui/modals/action-bar";
import { researchDepthHints } from "./ai-mode";
import { bookTokensNumber } from "./book-tokens-text";
import { trustSample } from "./card-trust";
import type { PlanNode } from "./subtree-plan";
import {
  choiceForest,
  firstScope,
  researchScopes,
  scopeCards,
  type ChoiceNode,
  type ResearchScope
} from "./research-scopes";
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
  /** The nearest card above it that is in the list; none for the first of a tree. */
  parentId?: string;
  /** It has a text already, from a look-up or not: 「還沒研究的」 leaves it. */
  written: false | "researched" | "filled";
  /** Its text is or may be the user's. 完整研究 would replace it, so only a tick of its own or a group done again takes it there; 快速研究 leaves that text. */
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
  const listed = (node: PlanNode, parentId: string | undefined, seen: Set<string>): ResearchPickCard[] => {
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
              ...(parentId ? { parentId } : {}),
              written: !node.researched ? false : noWebSource(note) ? "filled" : "researched",
              own: ownText(note),
              fullOnly: isFinalQuestion(node.id) || (node.researched && !node.overview)
            }
          ]
        : [];
    const above = card[0]?.id ?? parentId;
    return [...card, ...(below.get(node.id) ?? []).flatMap(child => listed(child, above, seen))];
  };
  return trees.flatMap(({ rootId, title }) => {
    const root = nodes.find(node => node.id === rootId);
    const cards = root ? listed(root, undefined, new Set()) : [];
    return cards.length ? [{ rootId, title, cards }] : [];
  });
}

/** The depth nobody asked for by name: 快速研究 while it can take one of these cards, 完整研究 once all of them need it. */
export function firstDepth(trees: readonly ResearchPickTree[], roots: readonly string[]): ResearchDepth {
  const cards = trees.filter(tree => roots.includes(tree.rootId)).flatMap(tree => tree.cards);
  return cards.length && cards.every(card => card.fullOnly) ? "full" : "quick";
}

/** Up to this many cards the list opens with nothing closed. */
const SHORT_LIST = 12;

export interface ResearchPickOptions {
  trees: readonly ResearchPickTree[];
  /** The cards selected on the map. */
  selected: readonly string[];
  /** The tree it was opened for, by name. */
  only?: string;
  /** The depth the user pressed by name; without one the window picks it (`firstDepth`). The user can change it there. */
  depth?: ResearchDepth;
  /** 全部重新研究: the whole map again is chosen at first. */
  all: boolean;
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

/**
 * What 全部研究 opens: quick or full, and which cards. The first look offers whole groups, each one press (research-scopes.ts); 「自己挑」 opens
 * the list of cards, closed into branches. Nothing runs before its start button.
 */
export class ResearchPickModal extends Modal {
  private depth: ResearchDepth;
  private readonly groups: ResearchScope[];
  private readonly cards: ResearchPickCard[];
  /** The group chosen; "own": the cards ticked in the list. */
  private group: ResearchScope | "own" | undefined;
  private readonly picked: Set<string>;
  /** The user chose which cards: another depth no longer chooses for them. */
  private touched = false;
  private submitted = false;
  constructor(
    app: App,
    private readonly options: ResearchPickOptions
  ) {
    super(app);
    const { trees, depth, all, only, selected } = options;
    this.cards = trees.flatMap(tree => tree.cards);
    this.groups = researchScopes(trees, { selected, only, all });
    const possible = firstDepth(trees, only ? [only] : trees.map(tree => tree.rootId));
    // 快速研究 pressed where every card needs the full one: that one is shown, but nothing is chosen for it.
    const refused = options.quick && depth === "quick" && possible === "full";
    this.depth = !options.quick || refused ? "full" : (depth ?? possible);
    this.touched = refused;
    const listed = new Set(this.cards.map(card => card.id));
    this.picked = new Set(selected.length > 1 ? selected.filter(id => listed.has(id)) : []);
    this.group = this.groupAt(this.depth);
  }
  /** The group chosen under a depth: the user's own choice, else the first one that depth can do something for. */
  private groupAt(depth: ResearchDepth): ResearchScope | "own" | undefined {
    return this.touched ? this.group : firstScope(this.groups, depth);
  }
  /** Every card the choice names, also those the depth leaves as they are. */
  private named(depth = this.depth): ResearchPickCard[] {
    const scope = this.groupAt(depth);
    return scope === "own" ? this.cards.filter(card => this.picked.has(card.id)) : [...(scope?.cards ?? [])];
  }
  /** The cards a start would take, in the map's order. */
  private chosen(depth = this.depth): ResearchPickCard[] {
    const scope = this.groupAt(depth);
    if (scope === "own") return this.named(depth).filter(card => this.takes(card, depth));
    return scope ? scopeCards(scope, depth) : [];
  }
  private takes(card: ResearchPickCard, depth = this.depth): boolean {
    return depth === "full" || !card.fullOnly;
  }
  /** Taken without a tick of its own: a text of the user's is not, where the depth would replace it. */
  private freely(card: ResearchPickCard): boolean {
    return this.takes(card) && (this.depth === "quick" || !card.own);
  }
  onOpen(): void {
    const { contentEl, options } = this;
    this.titleEl.setText(t(this.options.all ? "ui.research_all_again" : "ui.research_all"));
    this.modalEl.addClass("vam-trust-modal", "vam-research-pick");
    if (!options.trees.length) {
      contentEl.createEl("p", { cls: "vam-modal-intro", text: t("ui.research_pick_none") });
      return;
    }
    const updates: Array<() => void> = [];
    const update = (): void => updates.forEach(run => run());
    if (options.quick) updates.push(this.depthChoice(contentEl, update));
    updates.push(
      this.scopeChoice(contentEl, () => {
        update();
        // In a low window the list opens below the edge: its first rows come into view.
        if (this.group !== "own") return;
        list.querySelectorAll?.(".vam-trust-pick-row")[1]?.scrollIntoView?.({ block: "nearest" });
      })
    );
    const own = contentEl.createDiv("vam-research-pick-own");
    const head = own.createDiv("vam-trust-pick-head");
    const every = head.createEl("button", { attr: { type: "button" } });
    const list = own.createDiv("vam-trust-pick");
    const forest = options.trees.flatMap(choiceForest);
    // The branches of a single tree show at once; a list that is short anyway has nothing closed.
    const open = new Set(this.cards.length <= SHORT_LIST ? this.cards.map(card => card.id) : []);
    if (forest.length === 1 && forest[0].id) open.add(forest[0].id);
    const parents = new Map(this.cards.map(card => [card.id, card.parentId]));
    for (const id of options.selected)
      for (let up = parents.get(id); up && !open.has(up); up = parents.get(up)) open.add(up);
    for (const node of forest) this.branch(list, node, 0, open, updates, update);
    const note = contentEl.createEl("p", { cls: "vam-trust-note" });
    const actions = modalActions(this);
    const go = actions.createEl("button", { cls: "mod-cta vam-research-pick-go" });
    const wanted = (): ResearchPickCard[] => this.cards.filter(card => this.freely(card));
    every.addEventListener("click", () => {
      const ids = this.chosen().length ? [] : wanted().map(card => card.id);
      this.picked.clear();
      for (const id of ids) this.picked.add(id);
      update();
    });
    go.addEventListener("click", () => {
      const ids = this.chosen().map(card => card.id);
      if (this.submitted || !ids.length) return;
      this.submitted = true;
      this.close();
      options.start(this.depth, ids);
    });
    updates.push(() => {
      const count = this.chosen().length;
      own.hidden = this.group !== "own";
      every.setText(
        t(
          count
            ? "ui.trust_pick_clear"
            : this.depth === "full" && this.cards.some(card => card.own)
              ? "ui.trust_pick_all_ai"
              : "ui.trust_pick_all"
        )
      );
      every.disabled = !count && !wanted().length;
      const said = this.said();
      note.hidden = !said;
      note.setText(said);
      go.setText(
        count
          ? [
              t(this.depth === "full" ? "ui.trust_pick_start_0" : "ui.research_pick_start_quick_0", count),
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
  /** Under the choice, only when it matters: which cards stay as they are, and which texts are replaced. */
  private said(): string {
    // Nothing is chosen because the depth leaves every card of the group that would have been: that needs saying too.
    const blocked = this.groupAt(this.depth) ? undefined : this.groups.find(group => group.first);
    const named = blocked && !scopeCards(blocked, this.depth).length ? blocked.cards : this.named();
    const chosen = this.chosen();
    // Cards the depth leaves are said, not only greyed: on a phone nothing can be pointed at.
    if (this.depth === "quick") {
      const left = named.length - chosen.length;
      return left ? t("ui.research_pick_stay_0", left) : "";
    }
    const own = chosen.filter(card => card.own).length;
    const kept = named.length - chosen.length;
    return [
      own && own === chosen.length
        ? t("ui.research_pick_rewrites_own")
        : own
          ? t("ui.research_pick_rewrites_own_0", own)
          : chosen.some(card => card.written)
            ? t("ui.research_pick_rewrites")
            : "",
      kept ? t("ui.research_pick_own_stay_0", kept) : ""
    ]
      .filter(Boolean)
      .join(" ");
  }
  /** The groups, each with how many cards a press on it would take; last 「自己挑」. */
  private scopeChoice(parent: HTMLElement, update: () => void): () => void {
    const group = parent.createDiv({
      cls: "vam-research-pick-which",
      attr: { role: "radiogroup", "aria-label": t("ui.research_pick_which") }
    });
    const row = (label: string, scope: ResearchScope | "own"): (() => void) => {
      const el = group.createEl("label", { cls: "vam-research-pick-which-row" });
      const box = el.createEl("input", { attr: { type: "radio", name: "vam-research-pick-which" } });
      el.createSpan({ cls: "vam-trust-pick-title", text: label, attr: { dir: "auto" } });
      const side = el.createSpan({ cls: "vam-research-pick-count" });
      box.addEventListener("change", () => {
        this.touched = true;
        this.group = scope;
        update();
      });
      return () => {
        box.checked = this.group === scope;
        el.toggleClass("is-chosen", box.checked);
        if (scope === "own") return;
        const count = scopeCards(scope, this.depth).length;
        // Nothing it could do: why, in place of the number.
        box.disabled = !count;
        el.toggleClass("is-disabled", !count);
        side.setText(
          count
            ? t("ui.research_pick_count_0", count)
            : t(this.depth === "quick" ? "ui.research_pick_full_only" : "ui.research_pick_own")
        );
      };
    };
    const rows = this.groups.map(scope => row(scope.label, scope));
    if (this.cards.length > 1) rows.push(row(t("ui.research_pick_by_hand"), "own"));
    return () => rows.forEach(run => run());
  }
  /** The two depths side by side, each with what it gives and what the chosen cards would take of it. */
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
        this.group = this.groupAt(depth);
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
  /**
   * A card of the list with the cards below it closed under it. Its tick takes the whole branch, the cards with no text yet first (as the
   * groups above do); opened, its first row is the card alone. The rows below are made when it is opened: a map can have hundreds.
   */
  private branch(
    parent: HTMLElement,
    node: ChoiceNode,
    depth: number,
    open: ReadonlySet<string>,
    updates: Array<() => void>,
    update: () => void
  ): void {
    if (!node.below.length && node.card)
      return void updates.push(this.cardRow(parent, node.card, node.title, depth, update));
    const row = parent.createDiv("vam-trust-pick-row vam-research-pick-branch");
    row.style.setProperty("--vam-pick-depth", String(Math.min(depth, 5)));
    const fold = row.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": node.title } });
    const label = row.createEl("label");
    const box = label.createEl("input", { attr: { type: "checkbox" } });
    label.createSpan({ cls: "vam-trust-pick-title", text: node.title, attr: { dir: "auto" } });
    const part = row.createSpan({ cls: "vam-research-pick-count" });
    const below = parent.createDiv("vam-research-pick-below");
    let made = false;
    const show = (on: boolean): void => {
      setIcon(fold, on ? "chevron-down" : "chevron-right");
      fold.setAttr("aria-expanded", String(on));
      below.hidden = !on;
      if (!on || made) return;
      made = true;
      if (node.card) updates.push(this.cardRow(below, node.card, t("ui.research_pick_only_this"), depth + 1, update));
      for (const child of node.below) this.branch(below, child, depth + 1, open, updates, update);
    };
    show(!!node.id && open.has(node.id));
    fold.addEventListener("click", () => {
      show(!!below.hidden);
      update();
    });
    const wanted = (): ResearchPickCard[] => {
      const free = node.cards.filter(card => this.freely(card));
      const fresh = free.filter(card => !card.written);
      return fresh.length ? fresh : free;
    };
    const ticked = (): ResearchPickCard[] => node.cards.filter(card => this.takes(card) && this.picked.has(card.id));
    const complete = (): boolean => {
      const cards = wanted();
      return cards.length > 0 && cards.every(card => this.picked.has(card.id));
    };
    box.addEventListener("change", () => {
      const cards = complete() || !wanted().length ? [] : wanted();
      if (!cards.length) for (const card of node.cards) this.picked.delete(card.id);
      for (const card of cards) this.picked.add(card.id);
      update();
    });
    updates.push(() => {
      const count = ticked().length;
      box.checked = complete();
      box.indeterminate = count > 0 && !box.checked;
      box.disabled = !count && !wanted().length;
      row.toggleClass("is-disabled", box.disabled);
      part.setText(`${count}/${node.cards.length}`);
    });
  }
  private cardRow(
    list: HTMLElement,
    card: ResearchPickCard,
    title: string,
    depth: number,
    update: () => void
  ): () => void {
    const row = list.createEl("label", { cls: "vam-trust-pick-row" });
    row.style.setProperty("--vam-pick-depth", String(Math.min(depth, 5)));
    const box = row.createEl("input", { attr: { type: "checkbox" } });
    trustSample(row, card.level);
    row.createSpan({ cls: "vam-trust-pick-title", text: title, attr: { dir: "auto" } });
    const tag = row.createSpan({ cls: "vam-trust-pick-own" });
    box.addEventListener("change", () => {
      if (box.checked) this.picked.add(card.id);
      else this.picked.delete(card.id);
      update();
    });
    return () => {
      const takes = this.takes(card);
      box.disabled = !takes;
      box.checked = takes && this.picked.has(card.id);
      row.toggleClass("is-disabled", !takes);
      // In words only what the user would lose; what another card has already shows on hover.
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

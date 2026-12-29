import { Modal, setIcon, type App } from "obsidian";
import { noWebSource, trustLevel, type TrustLevel } from "../../core/card-trust";
import { t } from "../../i18n";
import type { Note } from "../../repository";
import { actionStatus, modalActions } from "../../ui/modals/action-bar";
import { researchDepthHints, type QuickSettings } from "./ai-mode";
import { bookTokensNumber } from "./book-tokens-text";
import { trustSample } from "./card-trust";
import type { PlanNode } from "./subtree-plan";
import {
  choiceForest,
  firstScope,
  possibleCards,
  researchScopes,
  scopeCards,
  type ChoiceNode,
  type ResearchScope
} from "./research-scopes";
import type { PickableTree } from "./tree-picker";
import type { ResearchOwnWords } from "./research-all-control";
import type { StylePicker } from "./note-style-picker";
import { styleChoiceField } from "./research-fields";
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
 * 3 cards 6.1, 47 cards 22.7. Those still compared the text with its pages, 57 to 65 seconds a card (vam-ai-team
 * 2026-12-24-full-research-slow/seconds.md); a full research no longer does, so that minute is off the first card: worked out, not
 * measured again. An estimate, and called one on the screen.
 */
const MINUTES = { quick: { alone: 1.2, more: 0.07 }, full: { alone: 5, more: 0.36 } } as const;
export const researchMinutes = (depth: ResearchDepth, count: number): number =>
  Math.max(1, Math.round(MINUTES[depth].alone + (count - 1) * MINUTES[depth].more));

/** How long this many cards take, in the words every place that offers both depths uses. */
export const minutesText = (depth: ResearchDepth, count: number, settings: Partial<QuickSettings>): string =>
  t(
    depth === "quick" && quickExtras(settings) ? "ui.research_pick_minutes_least_0" : "ui.research_pick_minutes_0",
    researchMinutes(depth, count)
  );

/** One card of the list 全部研究 opens. */
export interface ResearchPickCard {
  id: string;
  title: string;
  level: TrustLevel;
  /** The nearest card above it that is in the list; none for the first of a tree. */
  parentId?: string;
  /** It has a text already, from a look-up or not: 「還沒研究的」 leaves it. */
  written: false | "researched" | "filled";
  /** Its text is or may be the user's. 完整研究 would replace it, so only a tick of its own or a row that says so takes it there; 快速研究 leaves that text. */
  own: boolean;
  /** 快速研究 does not take it: a short note never replaces a full text, and a final question rests on the other cards. */
  fullOnly: boolean;
  /** Its note style leaves the text it has and adds the new one. 完整研究 of several cards rewrites it, with a backup. */
  kept?: boolean;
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
  isFinalQuestion: (id: string) => boolean,
  kept: (note: Note) => boolean = () => false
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
              fullOnly: isFinalQuestion(node.id) || (node.researched && !node.overview),
              ...(kept(note) ? { kept: true } : {})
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
  tree?: string;
  /** The depth the user pressed by name; without one the window picks it (`firstDepth`). The user can change it there. */
  depth?: ResearchDepth;
  /** The list opens with only these cards ticked, written or not: 「再研究」 of cards a research found nothing on the web for. */
  only?: readonly string[];
  /** The names of the trees that show a tab now, whose cards are not listed. */
  onTab?: readonly string[];
  /** Whether 快速研究 is offered on this map. */
  quick: boolean;
  /** 上網研究 is on. */
  web: boolean;
  /** What a quick research does besides, as the user set it. */
  settings: Partial<QuickSettings>;
  /** The note styles that can be chosen for this run. */
  styles?: StylePicker;
  /** What the fields hold at first: the words of the run whose cards are tried again. */
  own?: ResearchOwnWords;
  start(depth: ResearchDepth, ids: string[], own: ResearchOwnWords): void;
}

/** Whether 快速研究 does more than the measured runs did: what the switches add is not measured, so the estimate becomes a floor. */
const quickExtras = (settings: Partial<QuickSettings>): boolean =>
  !!(settings.quickFindImages || settings.quickFindVideos || settings.quickProof);

/** What this many cards take, as an estimate; "" while 上網研究 is off: the measured runs all looked things up. */
function tokensText(depth: ResearchDepth, count: number, web: boolean, settings: Partial<QuickSettings>): string {
  const tokens = depth === "full" ? FULL_RESEARCH_TOKENS : QUICK_RESEARCH_TOKENS;
  if (!count || !web) return "";
  const low = bookTokensNumber(count * tokens.low);
  return depth === "quick" && quickExtras(settings)
    ? t("ui.research_pick_tokens_least_0", low)
    : t("ui.research_pick_tokens_0_1", low, bookTokensNumber(count * tokens.high));
}

/** 「把剩下 N 張做完」: what it takes, and its start. */
export class ResearchRestModal extends Modal {
  constructor(
    app: App,
    private readonly options: {
      depth: ResearchDepth;
      count: number;
      web: boolean;
      settings: Partial<QuickSettings>;
      start: () => void;
    }
  ) {
    super(app);
  }
  onOpen(): void {
    const { depth, count, web, settings, start } = this.options;
    this.titleEl.setText(t("ui.research_rest_0", count));
    const actions = modalActions(this);
    actionStatus(actions).setText(tokensText(depth, count, web, settings));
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
  /** What the list has ticked at first: the cards the window was opened for (`only`), else those selected on the map. */
  private readonly atFirst: readonly string[];
  private readonly picked: Set<string>;
  /** The cards ticked on their own row: 完整研究 takes a text of the user's only from here. */
  private readonly named = new Set<string>();
  /** The user ticked something in the list: nothing else changes the ticks. */
  private ticked = false;
  /** The user chose which cards: another depth no longer chooses for them. */
  private touched = false;
  /** The user pressed one of the groups. */
  private groupPressed = false;
  private submitted = false;
  /** The branches of the list that are open when they are made, how to open one, and the row of each card made so far. */
  private readonly opened = new Set<string>();
  private readonly folds = new Map<string, (on: boolean) => void>();
  private readonly rows = new Map<string, HTMLElement>();
  constructor(
    app: App,
    private readonly options: ResearchPickOptions
  ) {
    super(app);
    const { trees, depth, tree, only, selected } = options;
    this.cards = trees.flatMap(item => item.cards);
    this.groups = researchScopes(trees, { selected, tree });
    const listed = new Set(this.cards.map(card => card.id));
    const asked = only && [{ ...trees[0], cards: this.cards.filter(card => only.includes(card.id)) }];
    const possible = firstDepth(asked ?? trees, tree && !asked ? [tree] : (asked ?? trees).map(item => item.rootId));
    // 快速研究 pressed where every card needs the full one: that one is shown, but nothing is chosen for it.
    const refused = options.quick && depth === "quick" && possible === "full";
    this.depth = !options.quick || refused ? "full" : (depth ?? possible);
    this.touched = refused || !!only;
    this.atFirst = (only ?? (selected.length > 1 ? selected : [])).filter(id => listed.has(id));
    this.picked = new Set(this.atFirst);
    this.group = only ? "own" : this.groupAt(this.depth);
  }
  /** The group chosen under a depth: the user's own choice, else the first one that depth can do something for. */
  private groupAt(depth: ResearchDepth): ResearchScope | "own" | undefined {
    // Quick takes the user's cards of the selection anyway: the row that adds them is only there for the full one.
    if (depth === "quick" && this.group !== "own" && this.group?.ownToo)
      return this.groups[this.groups.indexOf(this.group) - 1];
    return this.touched ? this.group : firstScope(this.groups, depth);
  }
  /** What the sentence under the choice is about: the group chosen, or the one that would be if the depth did not leave all of its cards. */
  private meant(): ResearchScope | "own" | undefined {
    if (this.group) return this.group;
    const none = (group: ResearchScope): boolean => !scopeCards(group, this.depth).length;
    const first = this.groups.find(group => group.first);
    if (first) return none(first) ? first : undefined;
    return this.groups.every(none) ? [...this.groups].sort((a, b) => b.cards.length - a.cards.length)[0] : undefined;
  }
  /** The cards of it that the depth leaves as they are. */
  private left(): ResearchPickCard[] {
    const scope = this.meant();
    const cards = scope === "own" ? this.cards.filter(card => this.picked.has(card.id)) : (scope?.cards ?? []);
    const taken = new Set(scope && scope !== "own" ? possibleCards(scope, this.depth) : this.chosen());
    return cards.filter(card => !taken.has(card));
  }
  /** The cards a start would take, in the map's order. */
  private chosen(depth = this.depth): ResearchPickCard[] {
    const scope = this.groupAt(depth);
    if (scope === "own") return this.cards.filter(card => this.on(card, depth));
    return scope ? scopeCards(scope, depth) : [];
  }
  private takes(card: ResearchPickCard, depth = this.depth): boolean {
    return depth === "full" || !card.fullOnly;
  }
  /** Ticked in the list, as far as this depth goes: a branch, 全選 or the map's selection never takes a text of the user's to 完整研究. */
  private on(card: ResearchPickCard, depth = this.depth): boolean {
    return (
      this.picked.has(card.id) && this.takes(card, depth) && (depth === "quick" || !card.own || this.named.has(card.id))
    );
  }
  /** Taken without a tick of its own: a text of the user's is not, where the depth would replace it. */
  private freely(card: ResearchPickCard): boolean {
    return this.takes(card) && (this.depth === "quick" || !card.own);
  }
  onOpen(): void {
    const { contentEl, options } = this;
    this.titleEl.setText(t("ui.research_all"));
    this.modalEl.addClass("vam-trust-modal", "vam-research-pick");
    if (!options.trees.length) {
      contentEl.createEl("p", { cls: "vam-modal-intro", text: t("ui.research_pick_none") });
      return;
    }
    const updates: Array<() => void> = [];
    const update = (): void => updates.forEach(run => run());
    if (options.quick) updates.push(this.depthChoice(contentEl, update));
    updates.push(
      this.scopeChoice(contentEl, kept => {
        for (const node of forest) this.reveal(node, new Set(kept));
        update();
        if (this.group !== "own") return;
        // In a low window the list opens below the edge: its first rows, or the first card that was left out, come into view.
        const row = kept.length ? this.rows.get(kept[0].id) : list.querySelectorAll?.(".vam-trust-pick-row")[1];
        row?.scrollIntoView?.({ block: "nearest" });
      })
    );
    if (options.onTab?.length) {
      const names = options.onTab.map(name => `「${name}」`).join("");
      contentEl.createEl("p", { cls: "vam-trust-note", text: t("ui.research_pick_on_tab_0", names) });
    }
    const own = contentEl.createDiv("vam-research-pick-own");
    const head = own.createDiv("vam-trust-pick-head");
    const every = head.createEl("button", { attr: { type: "button" } });
    const list = own.createDiv("vam-trust-pick");
    const forest = options.trees.flatMap(choiceForest);
    // The branches of a single tree show at once; a list that is short anyway has nothing closed.
    const { opened } = this;
    if (this.cards.length <= SHORT_LIST) for (const card of this.cards) opened.add(card.id);
    if (forest.length === 1) opened.add(forest[0].id);
    const parents = new Map(this.cards.map(card => [card.id, card.parentId]));
    for (const id of options.only ?? options.selected)
      for (let up = parents.get(id); up && !opened.has(up); up = parents.get(up)) opened.add(up);
    for (const node of forest) this.branch(list, node, 0, updates, update);
    const words = this.ownWords(contentEl);
    const actions = modalActions(this);
    // Beside the start button, which stays in view: below a long list nobody would read it before the press.
    const note = actionStatus(actions);
    note.addClass("vam-trust-note");
    const go = actions.createEl("button", { cls: "mod-cta vam-research-pick-go" });
    const wanted = (): ResearchPickCard[] => this.cards.filter(card => this.freely(card));
    every.addEventListener("click", () => {
      const ids = this.chosen().length ? [] : wanted().map(card => card.id);
      this.ticked = true;
      this.picked.clear();
      this.named.clear();
      for (const id of ids) this.picked.add(id);
      update();
    });
    go.addEventListener("click", () => {
      const ids = this.chosen().map(card => card.id);
      if (this.submitted || !ids.length) return;
      this.submitted = true;
      this.close();
      options.start(this.depth, ids, words());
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
              tokensText(this.depth, count, options.web, options.settings)
            ]
              .filter(Boolean)
              .join(" · ")
          : t(this.group === "own" ? "ui.trust_pick_first" : "ui.research_pick_first")
      );
      go.disabled = !count;
    });
    update();
  }
  /** The note style and the user's own words for this run, on both depths. */
  private ownWords(parent: HTMLElement): () => ResearchOwnWords {
    const { styles, own = {} } = this.options;
    // What the window has no field for goes along as it was asked.
    const { requirements: _asked, noteStyle: _style, ...once } = own;
    const style = styleChoiceField(parent, { styles, current: t("ui.note_style_each_topic") });
    void style.reload().then(() => style.set(own.noteStyle));
    const label = parent.createEl("label", { cls: "vam-field" });
    label.createSpan({ text: t("ui.additional_requirements") });
    const field = label.createEl("textarea", { attr: { "aria-label": t("ui.additional_requirements") } });
    field.rows = 2;
    field.value = own.requirements ?? "";
    return () => {
      const requirements = field.value.trim();
      const noteStyle = style.style();
      return {
        ...(requirements ? { requirements } : {}),
        ...(noteStyle ? { noteStyle } : {}),
        ...once
      };
    };
  }
  /** Under the choice, only when it matters: which cards are done again or replaced, and which stay as they are. */
  private said(): string {
    const scope = this.meant();
    const ownRow = !!scope && scope !== "own" && this.groups[this.groups.indexOf(scope) + 1]?.ownToo;
    const chosen = this.chosen();
    const left = this.left().length;
    const full = this.depth === "full";
    // Two or more cards of 完整研究 are written whole, as one work; one alone follows its note style, as 快速研究 does.
    const above = full && chosen.length > 1 ? [] : chosen.filter(card => card.kept);
    const changed = chosen.filter(card => !above.includes(card));
    const own = changed.filter(card => card.own);
    const redone = changed.filter(card => card.written).length;
    // Cards the depth leaves are said, not only greyed: on a phone nothing can be pointed at.
    const stay = !left
      ? ""
      : !full
        ? t("ui.research_pick_stay_0", left)
        : chosen.length
          ? t(ownRow ? "ui.research_pick_own_stay_selected_0" : "ui.research_pick_own_stay_0", left)
          : ownRow
            ? t("ui.research_pick_own_stay_selected_0", left)
            : t("ui.research_pick_own_all_stay_0_1", left, t("ui.research_pick_again_short"));
    // How many are written again, and that nothing is lost by it, for every choice and both depths.
    return [
      redone && t("ui.research_pick_redo_0", redone),
      // 「其中」 only while it is true: a card nobody researched can hold the user's text too.
      own.length &&
        t(
          redone && own.every(card => card.written)
            ? "ui.research_pick_keeps_own_of_0"
            : "ui.research_pick_keeps_own_0",
          own.length
        ),
      above.length && t("ui.research_pick_kept_0", above.length),
      stay
    ]
      .filter(Boolean)
      .join(" ");
  }
  /** The groups, each with how many cards a press on it would take; last 「自己挑」. */
  private scopeChoice(parent: HTMLElement, update: (kept: readonly ResearchPickCard[]) => void): () => void {
    parent.createDiv({
      cls: "vam-research-pick-ask",
      text: t("ui.research_pick_which"),
      attr: { "aria-hidden": "true" }
    });
    const group = parent.createDiv({
      cls: "vam-research-pick-which",
      attr: { role: "radiogroup", "aria-label": t("ui.research_pick_which") }
    });
    const row = (label: string, scope: ResearchScope | "own", head = ""): (() => void) => {
      const el = group.createEl("label", { cls: "vam-research-pick-which-row" });
      el.toggleClass("is-under", !!head);
      const box = el.createEl("input", { attr: { type: "radio", name: "vam-research-pick-which" } });
      // The same words stand under every heading: heard alone, a row has to say which one it is under.
      if (head) box.setAttr("aria-label", `${head} ${label}`);
      el.createSpan({ cls: "vam-trust-pick-title", text: label, attr: { dir: "auto" } });
      const side = el.createSpan({ cls: "vam-research-pick-count" });
      box.addEventListener("change", () => {
        this.touched = true;
        if (scope !== "own") this.groupPressed = true;
        // A group whose cards are all left out as maybe the user's leads to them in the list.
        const byHand = scope === "own" || this.allMine(scope);
        const kept = byHand ? this.openList(scope) : [];
        this.group = byHand ? "own" : scope;
        update(kept);
      });
      return () => {
        const count = scope === "own" ? 1 : scopeCards(scope, this.depth).length;
        box.checked = this.group === scope && !!count;
        el.toggleClass("is-chosen", box.checked);
        if (scope === "own") return;
        el.hidden = !!scope.ownToo && (this.depth === "quick" || !scope.cards.some(card => card.own));
        // Nothing it could do: why, in place of the number.
        box.disabled = !count && !this.allMine(scope);
        el.toggleClass("is-disabled", box.disabled);
        side.setText(
          count
            ? t("ui.research_pick_count_0", count)
            : !scope.cards.length
              ? t("ui.research_pick_count_0", 0)
              : t(this.depth === "quick" ? "ui.research_pick_full_only" : "ui.research_pick_own_group")
        );
      };
    };
    const heads = new Set(this.groups.map(scope => scope.head));
    const rows = this.groups.map((scope, at) => {
      if (heads.size > 1 && scope.head && scope.pair !== this.groups[at - 1]?.pair)
        group.createDiv({ cls: "vam-research-pick-head", text: scope.head, attr: { dir: "auto" } });
      return row(scope.label, scope, (heads.size > 1 && scope.head) || "");
    });
    if (this.cards.length > 1) rows.push(row(t("ui.research_pick_by_hand"), "own"));
    return () => rows.forEach(run => run());
  }
  /**
   * 「自己挑」 is pressed: while the window says that cards of the user's stay out of a group, the list has the rest of that group ticked,
   * and those cards are returned, to be shown. A group the user pressed stays ticked too: that one, but without two of its cards. Else the
   * list starts from the cards selected on the map. Ticks of the user's own are left alone.
   */
  private openList(pressed: ResearchScope | "own"): readonly ResearchPickCard[] {
    if (pressed !== "own") this.group = pressed;
    const kept = this.depth === "full" && this.group !== "own" ? this.left() : [];
    if (!this.ticked) {
      const carried = kept.length || (this.group !== "own" && this.groupPressed);
      const ids = carried ? this.chosen().map(card => card.id) : this.atFirst;
      this.picked.clear();
      for (const id of ids) this.picked.add(id);
    }
    return kept;
  }
  /** 完整研究 leaves every card of the group: each may hold a text of the user's. */
  private allMine(scope: ResearchScope): boolean {
    return this.depth === "full" && scope.cards.length > 0 && !scopeCards(scope, "full").length;
  }
  /** Opens every branch that holds one of these cards. */
  private reveal(node: ChoiceNode, cards: ReadonlySet<ResearchPickCard>): void {
    if (!node.below.length || !node.cards.some(card => cards.has(card))) return;
    this.opened.add(node.id);
    this.folds.get(node.id)?.(true);
    for (const child of node.below) this.reveal(child, cards);
  }
  /** The two depths side by side, each with what it gives and what the chosen cards would take of it. */
  private depthChoice(parent: HTMLElement, update: () => void): () => void {
    const { web, settings } = this.options;
    const hints = researchDepthHints({ ...settings, webResearch: web });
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
      if (web && depth === "quick" && settings.quickProof)
        words.createDiv({ cls: "vam-trust-pick-own", text: t("ui.research_pick_checked") });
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
            ? [tokensText(depth, count, web, settings), minutesText(depth, count, settings)]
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
    const mine = row.createSpan({ cls: "vam-trust-pick-own" });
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
      for (const child of node.below) this.branch(below, child, depth + 1, updates, update);
    };
    this.folds.set(node.id, show);
    show(this.opened.has(node.id));
    fold.addEventListener("click", () => {
      show(!!below.hidden);
      update();
    });
    const wanted = (): ResearchPickCard[] => {
      const free = node.cards.filter(card => this.freely(card));
      const fresh = free.filter(card => !card.written);
      return fresh.length ? fresh : free;
    };
    const ticked = (): ResearchPickCard[] => node.cards.filter(card => this.on(card));
    const complete = (): boolean => {
      const cards = wanted();
      return cards.length > 0 && cards.every(card => this.picked.has(card.id));
    };
    box.addEventListener("change", () => {
      this.ticked = true;
      const cards = complete() || !wanted().length ? [] : wanted();
      if (!cards.length)
        for (const { id } of node.cards) {
          this.picked.delete(id);
          this.named.delete(id);
        }
      for (const card of cards) this.picked.add(card.id);
      update();
    });
    updates.push(() => {
      const count = ticked().length;
      // Full only when every card below is ticked: cards done before are left out of its first press.
      box.checked = count === node.cards.length;
      box.indeterminate = count > 0 && !box.checked;
      box.disabled = !count && !wanted().length;
      row.toggleClass("is-disabled", box.disabled);
      // Closed, it says that cards the tick leaves out are in it; open, their own rows do.
      mine.setText(
        below.hidden && this.depth === "full" && node.cards.some(card => card.own) ? t("ui.research_pick_own") : ""
      );
      part.setText(
        count
          ? t("ui.research_pick_ticked_0_1", count, node.cards.length)
          : t("ui.research_pick_count_0", node.cards.length)
      );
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
    row.createSpan({ cls: "vam-trust-pick-title", text: title, attr: { dir: "auto" } });
    trustSample(row, card.level);
    this.rows.set(card.id, row);
    const tag = row.createSpan({ cls: "vam-trust-pick-own" });
    box.addEventListener("change", () => {
      this.ticked = true;
      for (const set of [this.picked, this.named])
        if (box.checked) set.add(card.id);
        else set.delete(card.id);
      update();
    });
    return () => {
      const takes = this.takes(card);
      box.disabled = !takes;
      box.checked = this.on(card);
      row.toggleClass("is-disabled", !takes);
      // In words, not only on hover: a researched card is not ticked with its branch, and nothing else says why.
      tag.setText(
        !takes
          ? t("ui.research_pick_full_only")
          : card.own
            ? t(this.depth === "full" ? "ui.trust_pick_own" : "ui.research_pick_own")
            : card.written
              ? t(card.written === "filled" ? "ui.research_pick_filled" : "ui.research_pick_done")
              : ""
      );
    };
  }
  onClose(): void {
    this.contentEl.empty();
  }
}

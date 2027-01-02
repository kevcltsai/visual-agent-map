import { briefKey } from "./multi-research-request";
import { withoutBookTrees } from "../../core/book-tree";
import { groupByRoot } from "../../core/research-plan";
import { t } from "../../i18n";
import { researchDepthHints } from "./ai-mode";
import type VisualAgentMapPlugin from "../../main";
import { researchSwitchItems, type ResearchSwitchItem } from "./web-switch";
import { Notice, setIcon } from "obsidian";
import type { MapDocument } from "../../map-model";
import { type ConcludeMap } from "./conclude-map";
import { type CardTaskContext } from "./card-task-context";
import { researchAllMenu, type ResearchAllRuns } from "./research-all";
import { type ResearchAllControl } from "./research-all-control";
import { type ResearchLevel } from "./research-levels";
import { justDoneOf } from "./just-done";
import type { CardRuns } from "./card-runs";
import type { HistoryTravel } from "./history-travel";
import type { ResearchStageClock } from "./research-stage-clock";
import { NumberFix } from "./number-fix";
import { ResearchPickModal, researchPickTrees, ResearchRestModal, type ResearchDepth } from "./research-pick";
import { type RunAvailability } from "./run-availability";
import { type MapSession } from "./session/map-session";
import { type TopicSelection } from "./topic-selection";
import { type TreeProofControl } from "./tree-proof-control";
import { type TreeProofMenu } from "./tree-proof-menu";
import { openTreePicker, pickableTrees, pickedFirst, type PickableTree } from "./tree-picker";
import { type UiParts } from "./ui-parts";

/** What the toolbar's run buttons need from the map view. */
export interface ResearchBarHost {
  plugin(): VisualAgentMapPlugin;
  session(): MapSession;
  treeProof(): TreeProofControl;
  researchAll(): ResearchAllControl;
  researchAllRuns(): ResearchAllRuns;
  runAvailability(): RunAvailability;
  treeProofMenu(): TreeProofMenu;
  cardContext(): CardTaskContext;
  selection(): TopicSelection;
  notesLoading(): boolean;
  whenEditing(action: () => void, ids: readonly string[]): void;
  contentEl(): HTMLElement;
  /** The view: `revealPath` opens folded branches, selects the card and centres it. */
  owner(): {
    readonly uiParts: Pick<UiParts, "iconButton" | "openMapModal">;
    readonly historyTravel: Pick<HistoryTravel, "undoStep">;
    readonly cardRuns: Pick<CardRuns, "holds" | "treeProofRunning">;
    readonly conclude: Pick<ConcludeMap, "asked">;
    readonly researchStageClock: Pick<ResearchStageClock, "showRun">;
    revealPath(path: string): Promise<boolean>;
    render(): void;
  };
}

/** The toolbar's 全部執行 and 全部研究 buttons, and what a press of 全部研究 opens or starts. */
export class ResearchBar {
  /** The cards behind a number that changed: told above the map, and brought in line in one press. */
  readonly numberFix: NumberFix;
  constructor(private readonly host: ResearchBarHost) {
    this.numberFix = new NumberFix({
      session: () => host.session(),
      plugin: () => host.plugin(),
      treeProof: () => host.treeProof(),
      researchBar: () => this,
      historyTravel: () => host.owner().historyTravel,
      uiParts: () => host.owner().uiParts,
      writing: () => !!this.map?.nodes.some(node => host.owner().cardRuns.holds(node, "write")),
      show: id => {
        const node = this.map?.nodes.find(item => item.id === id);
        if (node) void host.owner().revealPath(node.path);
      },
      render: () => {
        // The map was closed while the cards were written.
        if (host.contentEl()?.isConnected !== false) host.owner().render();
      }
    });
  }
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  /**
   * The toolbar's 「⚗ 全部研究」 (owner 2026-12-03, moved out of ⋯): it opens the choice of cards and depth (owner 2026-12-23: a press
   * used to start every card at once); while a run is on it is 「■ 停止全部研究」.
   */
  renderResearchAllButton(parent: HTMLElement): void {
    if (!this.map) return;
    const fixing = this.numberFix.isRunning;
    const proofing = !fixing && this.host.owner().cardRuns.treeProofRunning();
    const running = !fixing && (proofing || this.researchRunning());
    const button = parent.createEl("button", { cls: "vam-research-all vam-header-wide", attr: { type: "button" } });
    // While 全部校對 runs this key is its progress, and a press stops it.
    const proof = this.host.treeProof().proof;
    const label = proofing
      ? proof?.total
        ? t(proof.refit ? "ui.refit_running_0_1" : "ui.tree_proof_running_0_1", proof.done, proof.total)
        : t(proof?.refit ? "ui.refit_running" : "ui.tree_proof_running")
      : this.runLabel(running);
    setIcon(button.createSpan("vam-run-all-icon"), running ? "square" : "flask-conical");
    // The word always stays: in a narrow pane the header drops secondary things instead (styles.css, the container rules).
    button.createSpan({ cls: "vam-research-all-label", text: label });
    // A press stops it: the word stands last, after the time and "may be stuck", which would read as stopped behind it.
    const ends = proofing ? `\u3000${t("ui.book_stop")}` : "";
    for (const name of ["title", "aria-label"]) button.setAttr(name, label + ends);
    if (running) button.addClass("is-running");
    // Where the header is narrow these have their Stop nowhere else.
    if (proofing || (running && this.host.treeProof().levels.outlineProgress())) button.addClass("is-only-stop");
    if (proofing)
      this.host.owner().researchStageClock.showRun(button, proof?.clock, quiet => {
        const whole = (quiet ? t("ui.aim_stage_with_elapsed_0_1", label, quiet) : label) + ends;
        // Obsidian's own tooltip shows the aria-label.
        if (button.getAttribute("aria-label") !== whole)
          for (const name of ["title", "aria-label"]) button.setAttr(name, whole);
      });
    if (proofing) button.createSpan({ cls: "vam-research-all-stop", text: t("ui.book_stop") });
    button.disabled = fixing;
    // The arrow beside it opens the research levels and switches, and 全部校對 (with the number of cards the user changed) where it applies.
    const more = this.host
      .owner()
      .uiParts.iconButton(parent, "chevron-down", t("ui.tree_proof_more"), event =>
        this.host.treeProofMenu().openTreeProofMenu(event, more)
      );
    more.addClass("vam-research-all-more");
    more.addClass("vam-header-wide");
    button.addEventListener("click", () => {
      if (this.host.owner().cardRuns.treeProofRunning()) {
        this.host.treeProof().stopTreeProof();
        return;
      }
      // Looked at again on the press: the run may have ended since the header was drawn.
      if (researchAllMenu(this.researchRunning())[0]?.kind === "stop") {
        this.host.researchAll().stopByUser();
        return;
      }
      this.pressResearchAll(button);
    });
  }
  /** A tab is being rewritten: it holds the run key of 全部研究, but the toolbar stays the research button. */
  rewriting(): boolean {
    return this.host.treeProof().levels.plainRunning;
  }
  /** A run of 全部研究 or one of its levels is on (a tab's rewrite is not one). */
  researchRunning(): boolean {
    return !this.rewriting() && this.host.researchAllRuns().isRunning(this.host.runAvailability().researchAllKey());
  }
  /** 全部校對 from elsewhere on the map: the picker opens under the header's button, and its Start starts it. */
  chooseProof(): void {
    const anchor = this.researchAllButtons().find(button => button.getBoundingClientRect().width > 0);
    if (anchor) this.pressResearchAll(anchor, true, undefined, undefined, true);
  }
  /** The name of the run button: what it starts, or the run it stops. */
  runLabel(running: boolean): string {
    return t(running ? "ui.research_all_stop" : "ui.research_all");
  }
  /**
   * 全部研究 pressed, or 快速研究 (`level` "preview") or 完整研究 in its menu: the window to choose the cards in. The
   * others: one tree (or none to choose from) starts at once; two or more, also one that shows a tab, open the picker under `anchor`. `proof`: 全部校對 (it is not
   * offered where the trees get no areas); `level` "outline": 詳細摘要. `chosen`: these trees, without asking. `ask`: the picker opens for one tree
   * too, for a press that is not on a button of the header.
   */
  pressResearchAll(
    anchor: HTMLElement,
    proof = false,
    chosen?: readonly string[],
    level?: ResearchLevel | "notes",
    ask = false
  ): void {
    if (!this.map || (proof && (!this.host.researchAll().zonesAllowed() || this.host.treeProof().treeProofBlocked())))
      return;
    // A tab's rewrite holds the run: it is stopped from the ⋯ of its bookmark, where it was started.
    if (this.rewriting()) return void new Notice(t("ui.plain_rewrite_running"));
    const menu = this.host.treeProofMenu();
    menu.treePicker?.pop.close();
    const every = this.pickableTrees();
    // A tree on a tab is not researched: it is researched on its original.
    const { plain } = this.host.treeProof();
    const trees = every.filter(tree => !plain.locks(tree.rootId));
    const onTab = every.filter(tree => !trees.includes(tree));
    if (every.length && !trees.length) return void plain.refuses(every.map(tree => tree.rootId));
    if (trees.length && !proof && level !== "outline")
      return this.openCardChoice(
        trees,
        level === "preview" ? "quick" : level === "notes" ? "full" : undefined,
        chosen,
        undefined,
        onTab.map(tree => tree.title)
      );
    const start = (roots?: readonly string[]): void =>
      void (proof
        ? menu.startTreeProof(roots)
        : level && level !== "notes"
          ? this.host.treeProof().levels.start(level, roots)
          : this.host.researchAll().startResearchAll(roots));
    if (chosen) return start(chosen);
    if (every.length < 2 && !(ask && trees.length)) return start();
    const host = this.host.contentEl().querySelector?.<HTMLElement>(".vam-canvas-overlay") ?? this.host.contentEl();
    const mapId = this.map.id;
    const { selected, multiSelected } = this.host.selection().state;
    const picked = pickedFirst(
      this.host.cardContext().subtreePlanNodes(),
      trees,
      multiSelected.size ? multiSelected : selected ? [selected] : []
    );
    const pop = openTreePicker(host, anchor, {
      title: t(proof ? "ui.tree_proof_pick_title" : "ui.research_all_outline_pick_title"),
      buttonText: t(proof ? "ui.tree_proof_pick_start" : "ui.research_all_pick_start"),
      trees,
      onTab,
      picked,
      onStart: roots => start(roots),
      onPick: roots => {
        if (menu.treePicker?.pop !== pop) return;
        menu.treePicker = { mapId, pop, picked: new Set(roots) };
        menu.markPickedZones();
      },
      onClose: () => {
        if (menu.treePicker?.pop !== pop) return;
        menu.treePicker = null;
        pop.el.ownerDocument?.removeEventListener("pointerdown", outside, true);
        menu.markPickedZones();
      }
    });
    const outside = (event: PointerEvent): void => {
      const target = event.target as Node | null;
      if (
        target &&
        !pop.el.contains(target) &&
        !anchor.contains(target) &&
        !this.researchAllButtons().some(b => b.contains(target))
      )
        pop.close();
    };
    pop.el.ownerDocument?.addEventListener("pointerdown", outside, true);
    menu.treePicker = { mapId, pop, picked: new Set(picked) };
    menu.markPickedZones();
    menu.placeTreePicker();
  }
  private pickableTrees(): PickableTree[] {
    return pickableTrees(
      this.host.cardContext().subtreePlanNodes(),
      id => this.host.researchAll().isQuestionRootId(id),
      id => this.host.cardContext().isFinalQuestionId(id)
    );
  }
  /** Whether a press of 全部研究 opens its window: without a tree to choose from it starts at once, and a run or unread notes refuse it. */
  opensWindow(): boolean {
    if (!this.map || this.rewriting() || this.host.notesLoading() || this.host.owner().cardRuns.treeProofRunning())
      return false;
    const { plain } = this.host.treeProof();
    return this.pickableTrees().some(tree => !plain.locks(tree.rootId));
  }
  /** 「再研究」 of these cards: 全部研究's window with only them ticked. False: it does not list all of them (a card without a tree, a tree on a tab). */
  chooseAgain(ids: readonly string[]): boolean {
    if (this.rewriting()) {
      new Notice(t("ui.plain_rewrite_running"));
      return true;
    }
    const { plain } = this.host.treeProof();
    const trees = this.pickableTrees().filter(tree => !plain.locks(tree.rootId));
    const nodes = this.map?.nodes ?? [];
    const roots = groupByRoot(nodes, ids).keys();
    if (![...roots].every(root => trees.some(tree => tree.rootId === root))) return false;
    this.openCardChoice(
      trees,
      undefined,
      trees.map(tree => tree.rootId),
      ids
    );
    return true;
  }
  /** 「把剩下 N 張做完」: the cards the last research was closed on. */
  finishRest(): void {
    const { map } = this;
    const researchAll = this.host.researchAll();
    if (!map || this.host.notesLoading() || researchAll.blockedByProof()) return;
    const rest = justDoneOf(this.host.plugin()).restOf(map.id, map.nodes);
    if (!rest) return;
    const ids = new Set(rest.ids);
    this.host.owner().uiParts.openMapModal(
      new ResearchRestModal(this.host.plugin().app, {
        depth: rest.depth,
        count: ids.size,
        web: this.host.plugin().settings.webResearch !== false,
        settings: this.host.plugin().settings,
        start: () =>
          void (rest.depth === "quick"
            ? this.host.treeProof().levels.start("preview", undefined, undefined, ids)
            : researchAll.startResearchAll(undefined, false, ids))
      })
    );
  }
  /** 全部研究's window: the cards of these trees, and what is selected on the map for its first choice. `chosen`: opened for that tree. */
  private openCardChoice(
    every: readonly PickableTree[],
    depth: ResearchDepth | undefined,
    chosen?: readonly string[],
    only?: readonly string[],
    onTab: readonly string[] = []
  ): void {
    const researchAll = this.host.researchAll();
    if (this.host.notesLoading() || researchAll.blockedByProof()) return;
    const nodes = this.host.cardContext().subtreePlanNodes();
    const runs = this.host.runAvailability();
    // A picture book's chapters are written by the book, not researched.
    const mine = new Set(withoutBookTrees(this.map?.nodes ?? []).map(node => node.id));
    const trees = every.filter(tree => mine.has(tree.rootId));
    const roots = trees.map(tree => tree.rootId);
    const { selected, multiSelected } = this.host.selection().state;
    this.host.owner().uiParts.openMapModal(
      new ResearchPickModal(this.host.plugin().app, {
        trees: researchPickTrees(
          trees,
          nodes,
          this.host.session().notes,
          id => !!runs.aiLockReason("write", [id]),
          id => this.host.cardContext().isFinalQuestionId(id),
          note => this.host.cardContext().textAfterResearch(note) === "kept"
        ),
        selected: multiSelected.size ? [...multiSelected] : selected ? [selected] : [],
        ...(chosen?.length === 1 ? { tree: chosen[0] } : {}),
        ...(depth ? { depth } : {}),
        ...(only ? { only } : {}),
        onTab,
        quick: researchAll.zonesAllowed(),
        web: this.host.plugin().settings.webResearch !== false,
        settings: this.host.plugin().settings,
        start: (depth, ids) =>
          void (depth === "quick"
            ? this.startQuick(ids, roots)
            : researchAll.startResearchAll(roots, false, new Set(ids)))
      })
    );
  }
  /** 快速研究 from the window. While 全部研究 runs, these cards are a batch of their own beside it, as from a card's menu. */
  private startQuick(ids: readonly string[], roots: readonly string[]): Promise<unknown> {
    const { levels } = this.host.treeProof();
    return this.researchAllRunning()
      ? levels.cards(ids, { key: briefKey(this.host.session().path, ids) })
      : levels.start("preview", roots, undefined, new Set(ids));
  }
  /** A 全部研究 or 全部校對 run is on for this map. */
  researchAllRunning(): boolean {
    return (
      this.host.owner().cardRuns.treeProofRunning() ||
      this.host.researchAllRuns().isRunning(this.host.runAvailability().researchAllKey())
    );
  }
  /** 全部校對 is offered only where the trees get areas. */
  proofOffered(): boolean {
    return this.host.researchAll().zonesAllowed();
  }
  /**
   * The levels of 全部研究 (outline, preview, notes; a tab's rewrite is not one: it starts from a tab); the first two only where the trees get areas.
   * `hint`: what the level gives, shown grey beside its name (快速研究 and 完整研究), with 「不上網」 while the web switch is off.
   */
  levelItems(
    anchor: HTMLElement,
    roots?: readonly string[]
  ): Array<{ title: string; hint?: string; icon: string; run: () => void }> {
    const press = (level: ResearchLevel | "notes") => (): void => this.pressResearchAll(anchor, false, roots, level);
    const hints = researchDepthHints(this.host.plugin().settings);
    return [
      ...(this.proofOffered()
        ? [
            { title: t("ui.research_all_outline"), icon: "list-tree", run: press("outline") },
            {
              title: t("ui.research_all_preview"),
              hint: hints.quick,
              icon: "scan-text",
              run: press("preview")
            }
          ]
        : []),
      {
        title: t("ui.research_all_notes"),
        hint: hints.full,
        icon: "flask-conical",
        run: press("notes")
      }
    ];
  }
  /** The web switch for the map chat's ⚙: the one research setting, the same one as on the settings page. */
  switchItems(): ResearchSwitchItem[] {
    return researchSwitchItems(this.host.plugin());
  }
  /** 「補上每張卡的重點」, the same as its command: how a map made earlier gets the points on the right written anew. */
  pointsItem(): { title: string; hint: string; icon: string; run: () => void } {
    return {
      title: t("ui.command_quick_points"),
      hint: t("ui.quick_points_hint"),
      icon: "list-checks",
      run: () => this.host.owner().conclude.asked(true)
    };
  }
  /** 「研究設定…」, last in both menus: opens the 研究 section of the settings (Advanced), where 上網研究 and 詳細摘要字數 are. */
  settingsItem(): { title: string; icon: string; run: () => void } {
    return {
      title: t("ui.research_settings_open"),
      icon: "settings",
      run: () => this.host.plugin().openSettingsTab("research")
    };
  }
  /** The toolbar's 全部研究 button and ⋯ (a click on them is not "outside" the picker). */
  researchAllButtons(): HTMLElement[] {
    const found: HTMLElement[] = [];
    this.host
      .contentEl()
      .querySelectorAll?.<HTMLElement>(".vam-research-all, .vam-research-all-more, .vam-map-actions-button")
      .forEach(el => found.push(el));
    return found;
  }
}

import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import { DEEP_SUMMARY_MAX_RANGE } from "../../core/repository-settings";
import { NameModal } from "../../ui/modals/name-modal";
import { researchSwitchItems, type ResearchSwitchItem } from "./web-switch";
import { setIcon } from "obsidian";
import type { MapDocument } from "../../map-model";
import { type CardTaskContext } from "./card-task-context";
import { researchAllMenu, type ResearchAllRuns } from "./research-all";
import { type ResearchAllControl } from "./research-all-control";
import { type ResearchLevel } from "./research-levels";
import { type RunAvailability } from "./run-availability";
import { type MapSession } from "./session/map-session";
import { type TopicSelection } from "./topic-selection";
import { type TreeProofControl } from "./tree-proof-control";
import { type TreeProofMenu } from "./tree-proof-menu";
import { openTreePicker, pickableTrees, pickedFirst } from "./tree-picker";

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
  iconButton(parent: HTMLElement, icon: string, label: string, action: (event: MouseEvent) => void): HTMLButtonElement;
}

/** The toolbar's 全部執行 and 全部研究 buttons, and what a press of 全部研究 opens or starts. */
export class ResearchBar {
  constructor(private readonly host: ResearchBarHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  /**
   * The toolbar's 「⚗ 全部研究」 (owner 2026-12-03, moved out of ⋯): it starts the run at once (no web choice: the AI
   * decides); while it runs it is 「■ 停止全部研究」.
   */
  renderResearchAllButton(parent: HTMLElement): void {
    if (!this.map) return;
    const proofing = this.host.treeProof().proofRuns.isRunning(this.host.researchAll().treeProofKey());
    const running = proofing || this.host.researchAllRuns().isRunning(this.host.runAvailability().researchAllKey());
    const button = parent.createEl("button", { cls: "vam-research-all vam-header-wide", attr: { type: "button" } });
    // While 全部校對 runs this key is its progress, and a press stops it.
    const proof = this.host.treeProof().proof;
    const label = proofing
      ? proof?.total
        ? t("ui.tree_proof_running_0_1", proof.done, proof.total)
        : t("ui.tree_proof_running")
      : this.runLabel(running);
    const rewrites = this.rewrites();
    setIcon(button.createSpan("vam-run-all-icon"), running ? "square" : rewrites ? "pen-line" : "flask-conical");
    // The word hides in a pane under 900px (only the icon stays, the toolbar keeps one row); the name stays for the tooltip.
    button.createSpan({ cls: "vam-research-all-label", text: label });
    button.setAttr("aria-label", label);
    button.setAttr("title", label);
    button.dataset.rewrites = String(rewrites);
    if (running) button.addClass("is-running");
    if (!rewrites) {
      // The arrow beside it opens the research switches, and 全部校對 (with the number of cards the user changed) where it applies.
      const more = this.host.iconButton(parent, "chevron-down", t("ui.tree_proof_more"), event =>
        this.host.treeProofMenu().openTreeProofMenu(event, more)
      );
      more.addClass("vam-research-all-more");
      more.addClass("vam-header-wide");
    }
    button.addEventListener("click", () => {
      if (this.host.treeProof().proofRuns.isRunning(this.host.researchAll().treeProofKey())) {
        this.host.treeProof().stopTreeProof();
        return;
      }
      // Looked at again on the press: the run may have ended since the header was drawn.
      if (
        researchAllMenu(this.host.researchAllRuns().isRunning(this.host.runAvailability().researchAllKey()))[0]
          ?.kind === "stop"
      ) {
        this.host.researchAll().stopResearchAll();
        return;
      }
      if (this.rewrites()) void this.host.treeProof().rewritePlain();
      else this.pressResearchAll(button);
    });
  }
  /** The picked cards' trees (none picked: any tree) show a tab: the one thing to run is 全部改寫 (a tab is not researched). */
  rewrites(): boolean {
    const { plain } = this.host.treeProof();
    const { selected, multiSelected } = this.host.selection().state;
    const picked = multiSelected.size ? [...multiSelected] : selected ? [selected] : [];
    return picked.length ? picked.some(id => plain.holds(id)) : plain.any();
  }
  /** The selection moved to a tree that is run another way: the run button shows what it did for the last one. */
  runButtonStale(): boolean {
    const button = this.host.contentEl()?.querySelector?.<HTMLElement>("button.vam-research-all");
    return !!button && (button.dataset.rewrites === "true") !== this.rewrites();
  }
  /** The name of the run button: what it starts, or the run it stops. */
  runLabel(running: boolean): string {
    if (running) return t(this.host.treeProof().levels.plainRunning ? "ui.plain_rewrite_stop" : "ui.research_all_stop");
    return t(this.rewrites() ? "ui.plain_rewrite_all" : "ui.research_all");
  }
  /**
   * 全部研究 pressed: one tree (or none to choose from) starts at once; two or more open the picker under `anchor`. `proof`: the same
   * steps for 全部校對 (it is not offered where the trees get no areas); `again`: for 全部重新研究, which takes `chosen`
   * trees without asking; `onlyNew`: 全部研究筆記; `level`: 全部研究大綱 or 全部研究預覽. A press that finds every card researched opens the arrow menu, with 全部重新研究 for those trees.
   */
  pressResearchAll(
    anchor: HTMLElement,
    proof = false,
    again = false,
    chosen?: readonly string[],
    onlyNew = false,
    level?: ResearchLevel
  ): void {
    if (!this.map || (proof && (!this.host.researchAll().zonesAllowed() || this.host.treeProof().treeProofBlocked())))
      return;
    const menu = this.host.treeProofMenu();
    menu.treePicker?.pop.close();
    const every = pickableTrees(
      this.host.cardContext().subtreePlanNodes(),
      id => this.host.researchAll().isQuestionRootId(id),
      id => this.host.cardContext().isFinalQuestionId(id)
    );
    // A tree on a tab is not researched: it is researched on its original.
    const { plain } = this.host.treeProof();
    const trees = every.filter(tree => !plain.holds(tree.rootId));
    if (every.length && !trees.length) return void plain.refuses(every.map(tree => tree.rootId));
    const start = (roots?: readonly string[]): void =>
      void (proof
        ? menu.startTreeProof(roots)
        : level
          ? this.host.treeProof().levels.start(level, roots)
          : this.host
              .researchAll()
              .startResearchAll(roots, again, onlyNew)
              .then(nothingLeft => {
                if (!nothingLeft) return;
                // The toolbar was drawn again: the menu hangs under the button that is there now.
                const under = this.researchAllButtons().find(el => el.getBoundingClientRect?.().width) ?? anchor;
                menu.openTreeProofMenu(undefined, under, roots);
              }));
    if (chosen) return start(chosen);
    if (trees.length < 2) {
      start(trees.length < every.length ? trees.map(tree => tree.rootId) : undefined);
      return;
    }
    const host = this.host.contentEl().querySelector?.<HTMLElement>(".vam-canvas-overlay") ?? this.host.contentEl();
    const mapId = this.map.id;
    const { selected, multiSelected } = this.host.selection().state;
    const picked = pickedFirst(
      this.host.cardContext().subtreePlanNodes(),
      trees,
      multiSelected.size ? multiSelected : selected ? [selected] : []
    );
    const pop = openTreePicker(host, anchor, {
      title: t(
        proof
          ? "ui.tree_proof_pick_title"
          : again
            ? "ui.research_all_again_pick_title"
            : level === "outline"
              ? "ui.research_all_outline_pick_title"
              : level === "preview"
                ? "ui.research_all_preview_pick_title"
                : onlyNew
                  ? "ui.research_all_notes_pick_title"
                  : "ui.research_all_pick_title"
      ),
      buttonText: t(proof ? "ui.tree_proof_pick_start" : "ui.research_all_pick_start"),
      trees,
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
  /** A 全部研究 or 全部校對 run is on for this map. */
  researchAllRunning(): boolean {
    return (
      this.host.treeProof().proofRuns.isRunning(this.host.researchAll().treeProofKey()) ||
      this.host.researchAllRuns().isRunning(this.host.runAvailability().researchAllKey())
    );
  }
  /** 全部校對 and 全部重新研究 are offered only where the trees get areas. */
  proofOffered(): boolean {
    return this.host.researchAll().zonesAllowed();
  }
  /** The levels of 全部研究 (outline, preview, notes; a tab's rewrite is not one: it starts from a tab); the first two only where the trees get areas. */
  levelItems(anchor: HTMLElement, roots?: readonly string[]): Array<{ title: string; icon: string; run: () => void }> {
    const press = (onlyNew: boolean, level?: ResearchLevel) => (): void =>
      this.pressResearchAll(anchor, false, false, roots, onlyNew, level);
    return [
      ...(this.proofOffered()
        ? [
            { title: t("ui.research_all_outline"), icon: "list-tree", run: press(false, "outline") },
            { title: t("ui.research_all_preview"), icon: "scan-text", run: press(false, "preview") }
          ]
        : []),
      { title: t("ui.research_all_notes"), icon: "flask-conical", run: press(true) }
    ];
  }
  switchItems(): ResearchSwitchItem[] {
    return researchSwitchItems(this.host.plugin());
  }
  /** 深摘要字數上限, under the switches in both menus: the next 深摘要 uses it, nothing is rewritten now. */
  summaryMaxItem(): { title: string; icon: string; run: () => void } {
    const plugin = this.host.plugin();
    const { min, max } = DEEP_SUMMARY_MAX_RANGE;
    const chars = plugin.settings.deepSummaryMax;
    return {
      title: t("ui.research_summary_max_0", chars),
      icon: "ruler",
      run: () =>
        new NameModal(
          plugin.app,
          t("ui.research_summary_max_title_0_1", min, max),
          String(chars),
          value => {
            plugin.settings.deepSummaryMax = Number(value);
            void plugin.saveSettings();
          },
          {
            problem: value =>
              /^\d+$/.test(value) && Number(value) >= min && Number(value) <= max
                ? ""
                : t("ui.research_summary_max_problem_0_1", min, max)
          }
        ).open()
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

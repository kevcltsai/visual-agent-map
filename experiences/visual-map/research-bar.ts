import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import { researchSwitchItems, type ResearchSwitchItem } from "./web-switch";
import { setIcon } from "obsidian";
import type { MapDocument } from "../../map-model";
import { type CardTaskContext } from "./card-task-context";
import { type LivingRunControl } from "./living-run";
import { aiCardsHidden, hasAiCard } from "./prompt-run";
import { researchAllMenu, type ResearchAllRuns } from "./research-all";
import { type ResearchAllControl } from "./research-all-control";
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
  livingRun(): LivingRunControl;
  treeProof(): TreeProofControl;
  researchAll(): ResearchAllControl;
  researchAllRuns(): ResearchAllRuns;
  runAvailability(): RunAvailability;
  treeProofMenu(): TreeProofMenu;
  cardContext(): CardTaskContext;
  selection(): TopicSelection;
  notesLoading(): boolean;
  whenEditing(action: () => void): void;
  contentEl(): HTMLElement;
  iconButton(parent: HTMLElement, icon: string, label: string, action: (event: MouseEvent) => void): HTMLButtonElement;
}

/** The toolbar's 全部執行 and 全部研究 buttons, and what a press of 全部研究 opens or starts. */
export class ResearchBar {
  constructor(private readonly host: ResearchBarHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  /** The toolbar's ghost 「▶ 全部執行」: disabled without an AI card; while it runs a progress ring and "n / N", a press stops it. */
  renderRunAllButton(parent: HTMLElement): void {
    if (aiCardsHidden()) return;
    const state = this.host.livingRun().shownPromptBatch();
    const button = parent.createEl("button", { cls: "vam-run-all", attr: { type: "button" } });
    if (state) {
      // Cards of a round run side by side, so n is the cards already finished, not "the one working now".
      const done = Math.min(state.finished, state.total);
      const known = !!state.planned && state.total > 0;
      const ring = createSvg("svg");
      ring.setAttribute("viewBox", "0 0 20 20");
      ring.addClass("vam-run-all-ring");
      const track = createSvg("circle");
      track.setAttribute("cx", "10");
      track.setAttribute("cy", "10");
      track.setAttribute("r", "8");
      track.addClass("vam-run-all-track");
      const arc = createSvg("circle");
      arc.setAttribute("cx", "10");
      arc.setAttribute("cy", "10");
      arc.setAttribute("r", "8");
      arc.setAttribute("pathLength", "100");
      arc.setAttribute("stroke-dasharray", `${known ? Math.round((state.finished / state.total) * 100) : 0} 100`);
      arc.addClass("vam-run-all-arc");
      ring.appendChild(track);
      ring.appendChild(arc);
      button.appendChild(ring);
      // "n / N" only once the round is planned and has cards to process.
      if (known) button.createSpan({ cls: "vam-run-all-count", text: `${done} / ${state.total}` });
      button.addClass("is-running");
      button.setAttr("aria-label", t("ui.ai_run_all_stop"));
      button.setAttr("title", t("ui.ai_run_all_stop"));
      button.addEventListener("click", () => this.host.livingRun().stopPromptBatch());
      return;
    }
    setIcon(button.createSpan("vam-run-all-icon"), "play");
    button.createSpan({ text: t("ui.ai_run_all") });
    const hasCard =
      !!this.map &&
      !this.host.notesLoading() &&
      hasAiCard(this.map.nodes, id => this.host.livingRun().promptNoteOf(id));
    if (!this.host.livingRun().canRunPrompts()) {
      button.disabled = true;
      button.setAttr("aria-disabled", "true");
      if (!hasCard && !this.host.notesLoading()) {
        button.setAttr("title", t("ui.ai_run_all_empty"));
        button.setAttr("aria-label", t("ui.ai_run_all_empty"));
      }
      return;
    }
    button.setAttr("aria-label", t("ui.ai_run_all"));
    button.addEventListener("click", () => this.host.whenEditing(() => this.host.livingRun().startPromptRun()));
  }
  /**
   * The toolbar's 「⚗ 全部研究」 beside 全部執行 (owner 2026-12-03, moved out of ⋯): it starts the run at once (no web choice: the AI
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
      : t(running ? "ui.research_all_stop" : "ui.research_all");
    setIcon(button.createSpan("vam-run-all-icon"), running ? "square" : "flask-conical");
    // The word hides in a pane under 900px (only the icon stays, the toolbar keeps one row); the name stays for the tooltip.
    button.createSpan({ cls: "vam-research-all-label", text: label });
    button.setAttr("aria-label", label);
    button.setAttr("title", label);
    if (running) button.addClass("is-running");
    {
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
      this.pressResearchAll(button);
    });
  }
  /**
   * 全部研究 pressed: one tree (or none to choose from) starts at once; two or more open the picker under `anchor`. `proof`: the same
   * steps for 全部校對 (it is not offered where the trees get no areas); `again`: for 全部重新研究, which takes `chosen`
   * trees without asking. A press that finds every card researched opens the arrow menu, with 全部重新研究 for those trees.
   */
  pressResearchAll(anchor: HTMLElement, proof = false, again = false, chosen?: readonly string[]): void {
    if (!this.map || (proof && (!this.host.researchAll().zonesAllowed() || this.host.treeProof().treeProofBlocked())))
      return;
    const menu = this.host.treeProofMenu();
    menu.treePicker?.pop.close();
    const trees = pickableTrees(
      this.host.cardContext().subtreePlanNodes(),
      id => this.host.researchAll().isQuestionRootId(id),
      id => this.host.cardContext().isFinalQuestionId(id)
    );
    const start = (roots?: readonly string[]): void =>
      void (proof
        ? menu.startTreeProof(roots)
        : this.host
            .researchAll()
            .startResearchAll(roots, again)
            .then(nothingLeft => {
              if (!nothingLeft) return;
              // The toolbar was drawn again: the menu hangs under the button that is there now.
              const under = this.researchAllButtons().find(el => el.getBoundingClientRect?.().width) ?? anchor;
              menu.openTreeProofMenu(undefined, under, roots);
            }));
    if (chosen) return start(chosen);
    if (trees.length < 2) {
      start();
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
        proof ? "ui.tree_proof_pick_title" : again ? "ui.research_all_again_pick_title" : "ui.research_all_pick_title"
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
  switchItems(): ResearchSwitchItem[] {
    return researchSwitchItems(this.host.plugin());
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

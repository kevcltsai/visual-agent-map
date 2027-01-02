import { RunClock } from "./cards-progress";
import { showRunTime } from "./run-line";
import { App, Modal } from "obsidian";
import { t, type TranslationKey } from "../../i18n";
import { draftPreorder } from "../../core/analysis-draft";
import type { AnalysisDraftResult } from "../../core/analysis-draft-service";
import { moreOptions, type MoreOptions } from "../../ui/modals/more-options";
import { actionStatus, modalActions } from "../../ui/modals/action-bar";
import { AnalysisDraftReview, type AnalysisReviewHost } from "./analysis-draft-review";
import { errorMessage } from "../../core/error-message";

/** One topic the user may pick as the scope root; `depth` indents it in the list. */
export interface AnalysisScopeChoice {
  id: string;
  title: string;
  depth: number;
}

/** What the user entered. The scope root is a topic id of the open map; the view resolves it to a bounded snapshot. */
export interface AnalysisBuildInput {
  /** The scope root (material mode); null in goal-only mode: no scope, no snapshot, no read set. */
  rootId: string | null;
  goal: string;
  /** Framework dimensions, one per non-blank line, in order. */
  framework: string[];
}

/** Where the finished tree goes: a new tree on the open map, or a new map of its own. */
export type AnalysisPlacement = "here" | "new";

/** What the window remembers when it is closed without creating (kept in the view's memory only; the outline is not part of it). */
export interface AnalysisBuildMemo {
  goal: string;
  /** The framework box as typed. */
  framework: string;
  mode: "material" | "goal";
  placement: AnalysisPlacement;
  rootId: string | null;
}

/** What the open view gives the Build window (the window owns no map, vault or AI access). */
export interface AnalysisBuildHost {
  choices(): AnalysisScopeChoice[];
  /** The default scope root (selected topic, else the only root); null when the user must choose. */
  initialRootId: string | null;
  describe(rootId: string): { title: string; nodes: number } | null;
  /** True when "this map, a new tree" can be used on the open map. Absent: it cannot. */
  hereAvailable?(): boolean;
  /** The inputs of a window that was closed without creating, to fill in again. */
  remembered?: AnalysisBuildMemo | null;
  /** Called when the window closes: the inputs to keep, or null (the tree was created: start empty next time). */
  remember?(memo: AnalysisBuildMemo | null): void;
  /**
   * Asks about AI usage, then generates the draft; nothing is written. Resolves null when AI did not start (usage declined);
   * rejects with an Error whose message is plain words for the user.
   */
  generate(input: AnalysisBuildInput, signal: AbortSignal): Promise<AnalysisDraftResult | null>;
  /** The review step's commit and navigation. Without it (and without onDraft) the window only reports that the draft is ready. */
  review?: AnalysisReviewHost;
  /** A finished draft handed to a custom step. */
  onDraft?(result: AnalysisDraftResult, input: AnalysisBuildInput, modal: AnalysisDraftModal): void;
}

/** The framework box: one dimension per line, or separated by 、 ， or a comma; blanks dropped. */
export const frameworkLines = (text: string): string[] =>
  text
    .split(/\r?\n|[、，,]/)
    .map(line => line.trim())
    .filter(Boolean);

/**
 * Build Analysis Tree, step 1: scope, goal, optional framework, Generate (with Stop). Copies the outline window's pattern
 * (one Modal, fixed action bar, status line) and writes nothing: Cancel or Escape closes with zero writes, and a reply that
 * arrives after the window closed or the run stopped is dropped.
 */
export class AnalysisDraftModal extends Modal {
  private rootId: string | null;
  /** "material": the open map's topics are the material; "goal": the goal alone (no scope, works on an empty map). */
  private mode: "material" | "goal";
  private placement: AnalysisPlacement;
  private page: 1 | 2 = 1;
  private busy = false;
  private steps!: HTMLElement;
  private form!: HTMLElement;
  private placementRadios!: Record<AnalysisPlacement, HTMLInputElement>;
  private placementOff!: HTMLElement;
  private intro!: HTMLElement;
  private modeButtons!: Record<"material" | "goal", HTMLButtonElement>;
  private scopeRow!: HTMLElement;
  private scopeLabel!: HTMLElement;
  private scopePicker!: HTMLSelectElement;
  private changeButton!: HTMLButtonElement;
  private goal!: HTMLTextAreaElement;
  private framework!: HTMLTextAreaElement;
  private more!: MoreOptions;
  private generateButton!: HTMLButtonElement;
  private stopButton!: HTMLButtonElement;
  private cancelButton!: HTMLButtonElement;
  private cancelLabel = "";
  private actionBar!: HTMLElement;
  private discardTimer = 0;
  private status!: HTMLElement;
  private result: HTMLElement | null = null;
  private controller: AbortController | null = null;
  private closedByUser = false;
  private review: AnalysisDraftReview | null = null;
  /** A commit or a recovery owns the window: the inputs stay as they were. */
  private held = false;
  /** The draft of the last finished run (T9b reads it for the review step). */
  draft: { result: AnalysisDraftResult; input: AnalysisBuildInput } | null = null;

  constructor(
    app: App,
    private readonly host: AnalysisBuildHost
  ) {
    super(app);
    const memo = host.remembered ?? null;
    const hasMaterial = host.choices().length > 0;
    this.mode = memo
      ? memo.mode === "material" && hasMaterial
        ? "material"
        : "goal"
      : hasMaterial
        ? "material"
        : "goal";
    this.rootId = memo?.rootId && host.describe(memo.rootId) ? memo.rootId : host.initialRootId;
    this.placement = memo?.placement ?? "here";
    if (!this.hereAvailable()) this.placement = "new";
  }

  private hereAvailable(): boolean {
    return this.host.hereAvailable?.() === true;
  }

  onOpen(): void {
    this.closedByUser = false;
    this.titleEl.setText(t("ui.analysis_build_title"));
    const memo = this.host.remembered ?? null;
    this.page = 1;
    this.busy = false;
    this.steps = this.contentEl.createDiv({
      cls: "vam-analysis-steps",
      attr: { "aria-label": t("ui.analysis_build_title") }
    });
    const stepOne = this.steps.createSpan({ cls: "vam-analysis-step", text: t("ui.analysis_step_write") });
    const stepTwo = this.steps.createSpan({ cls: "vam-analysis-step", text: t("ui.analysis_step_confirm") });
    stepOne.dataset.step = "1";
    stepTwo.dataset.step = "2";
    const body = (this.form = this.contentEl.createDiv("vam-analysis-form"));
    this.intro = body.createEl("p", { cls: "vam-hint vam-outline-intro" });
    body.createDiv({ cls: "vam-outline-label", text: t("ui.analysis_build_goal_label") });
    this.goal = body.createEl("textarea", {
      cls: "vam-outline-text",
      attr: { "aria-label": t("ui.analysis_build_goal_label"), placeholder: t("ui.analysis_build_goal_placeholder") }
    });
    // One question to answer; what it is built from, the framework and the place are ready, and the folded line says how.
    this.more = moreOptions(body);
    const options = this.more.body;
    const group = options.createDiv({
      cls: "vam-analysis-mode",
      attr: { role: "radiogroup", "aria-label": t("ui.analysis_build_mode_group") }
    });
    const modeButton = (mode: "material" | "goal", key: TranslationKey): HTMLButtonElement => {
      const button = group.createEl("button", { text: t(key), attr: { type: "button", role: "radio" } });
      button.addEventListener("click", () => this.setMode(mode));
      return button;
    };
    this.modeButtons = {
      material: modeButton("material", "ui.analysis_build_mode_material"),
      goal: modeButton("goal", "ui.analysis_build_mode_goal")
    };
    this.modeButtons.material.disabled = this.host.choices().length === 0;
    const scopeRow = options.createDiv("vam-analysis-scope");
    this.scopeRow = scopeRow;
    this.scopeLabel = scopeRow.createSpan({ cls: "vam-outline-label", attr: { role: "status" } });
    this.changeButton = scopeRow.createEl("button", {
      text: t("ui.analysis_build_change_scope"),
      attr: { type: "button" }
    });
    this.scopePicker = scopeRow.createEl("select", {
      cls: "vam-analysis-scope-select",
      attr: { "aria-label": t("ui.analysis_build_scope_select") }
    });
    const none = this.scopePicker.createEl("option", { text: t("ui.analysis_build_scope_choose") });
    none.value = "";
    for (const choice of this.host.choices()) {
      const option = this.scopePicker.createEl("option", {
        text: `${"– ".repeat(choice.depth)}${choice.title}`
      });
      option.value = choice.id;
    }
    this.scopePicker.value = this.rootId ?? "";
    this.scopePicker.hidden = this.rootId !== null;
    this.changeButton.addEventListener("click", () => {
      this.scopePicker.hidden = !this.scopePicker.hidden;
      if (!this.scopePicker.hidden) this.scopePicker.focus();
    });
    this.scopePicker.addEventListener("change", () => {
      this.rootId = this.scopePicker.value || null;
      this.syncScope();
    });

    options.createDiv({ cls: "vam-outline-label", text: t("ui.analysis_build_framework_label") });
    this.framework = options.createEl("textarea", {
      cls: "vam-outline-text",
      attr: {
        "aria-label": t("ui.analysis_build_framework_label"),
        placeholder: t("ui.analysis_build_framework_placeholder")
      }
    });

    this.framework.addEventListener("input", () => this.describeOptions());

    this.buildPlacement(options);
    if (memo) {
      this.goal.value = memo.goal;
      this.framework.value = memo.framework;
    }
    this.goal.addEventListener("input", () => {
      // Typing again clears the last complaint (an empty goal, no scope) but never a running run's or a discard warning's line.
      if (!this.controller && !this.discardTimer) this.show("");
    });

    const actions = (this.actionBar = modalActions(this));
    // Cancel first, the main button last, as in the other windows.
    const cancel = actions.createEl("button", { text: t("ui.cancel"), attr: { type: "button" } });
    this.cancelButton = cancel;
    this.cancelLabel = t("ui.cancel");
    this.stopButton = actions.createEl("button", { text: t("ui.analysis_build_stop"), attr: { type: "button" } });
    this.stopButton.hidden = true;
    this.generateButton = actions.createEl("button", {
      text: t("ui.analysis_build_generate"),
      cls: "mod-cta",
      attr: { type: "button" }
    });
    this.status = actionStatus(actions);
    this.generateButton.addEventListener("click", () => void this.generate());
    this.stopButton.addEventListener("click", () => this.stop());
    cancel.addEventListener("click", () => this.close());
    this.syncMode();
    this.syncScope();
    this.syncPage();
    // Several trees and no card picked: VAM cannot tell which cards are meant.
    if (this.mode === "material" && this.rootId === null) this.more.open();
    const focusStart = (): void =>
      (this.mode === "material" && this.rootId === null ? this.scopePicker : this.goal).focus();
    focusStart();
    // Obsidian moves the focus once more after onOpen; the goal box takes it back on the next turn.
    window.setTimeout(() => {
      if (!this.closedByUser && this.page === 1 && !this.busy && !this.held) focusStart();
    }, 0);
  }

  /** "Where to put it": two radios; "this map" is off (with the reason) where the open map cannot take a tree. */
  private buildPlacement(body: HTMLElement): void {
    body.createDiv({ cls: "vam-outline-label", text: t("ui.analysis_placement_label") });
    const group = body.createDiv({
      cls: "vam-analysis-placement",
      attr: { role: "radiogroup", "aria-label": t("ui.analysis_placement_label") }
    });
    const radio = (value: AnalysisPlacement, key: TranslationKey): HTMLInputElement => {
      const label = group.createEl("label", { cls: "vam-analysis-placement-option" });
      const input = label.createEl("input", {
        attr: { type: "radio", name: "vam-analysis-placement", value, "aria-label": t(key) }
      });
      label.createSpan({ text: t(key) });
      input.addEventListener("change", () => {
        if (input.checked && !this.held && !this.controller) this.placement = value;
        this.describeOptions();
      });
      return input;
    };
    this.placementRadios = {
      here: radio("here", "ui.analysis_placement_here"),
      new: radio("new", "ui.analysis_placement_new")
    };
    const here = this.hereAvailable();
    this.placementRadios.here.disabled = !here;
    this.placementRadios.here.checked = this.placement === "here";
    this.placementRadios.new.checked = this.placement === "new";
    this.placementOff = body.createDiv({ cls: "vam-hint", text: t("ui.analysis_placement_here_off") });
    this.placementOff.hidden = here;
  }

  /** The step bar and the first page follow the page; the second page is the review (it hides the form and takes the button row). */
  private syncPage(): void {
    for (const step of Array.from(this.steps.children) as HTMLElement[]) {
      const on = step.dataset.step === String(this.page);
      step.toggleClass("on", on);
      if (on) step.setAttr("aria-current", "step");
      else step.removeAttribute("aria-current");
    }
    this.form.hidden = this.page === 2;
    this.generateButton.hidden = this.page === 2 || this.busy;
  }

  /**
   * Closing with a draft that was not created warns first (button, Escape and click outside all come here); the same
   * request again within five seconds discards the draft. Nothing is kept across closing.
   */
  close(): void {
    if (this.review?.hasUnappliedDraft() && !this.discardTimer) {
      this.discardTimer = window.setTimeout(() => this.disarmDiscard(), 5000);
      this.cancelButton.setText(t("ui.discard_confirm"));
      this.show(t("ui.discard_confirm_hint"));
      return;
    }
    this.disarmDiscard();
    super.close();
  }

  private disarmDiscard(): void {
    if (this.discardTimer) {
      window.clearTimeout(this.discardTimer);
      this.discardTimer = 0;
      this.cancelButton.setText(this.cancelLabel);
      this.show("");
    }
  }

  onClose(): void {
    // The inputs survive closing without a tree (the outline does not); a created tree starts the next window empty.
    const created = this.review?.isCreated() === true;
    if (!created && (this.goal.value.trim() || this.framework.value.trim()))
      this.host.remember?.({
        goal: this.goal.value,
        framework: this.framework.value,
        mode: this.mode,
        placement: this.placement,
        rootId: this.rootId
      });
    else if (created || this.host.remembered) this.host.remember?.(null);
    // Closing stops a run in flight; its late reply is dropped by generate().
    this.closedByUser = true;
    this.controller?.abort();
    this.review = null;
    this.contentEl.empty();
  }

  private setMode(mode: "material" | "goal"): void {
    if (this.held || this.controller || mode === this.mode || this.modeButtons[mode].disabled) return;
    this.mode = mode;
    this.syncMode();
  }

  /** The choice, the intro line and the material row follow the mode; the goal-only mode has no scope row at all. */
  private syncMode(): void {
    for (const [mode, button] of Object.entries(this.modeButtons) as ["material" | "goal", HTMLButtonElement][]) {
      button.setAttr("aria-checked", String(mode === this.mode));
      button.toggleClass("is-active", mode === this.mode);
    }
    this.intro.setText(t(this.mode === "material" ? "ui.analysis_build_intro" : "ui.analysis_build_goal_intro"));
    this.scopeRow.hidden = this.mode !== "material";
    this.describeOptions();
  }

  private syncScope(): void {
    const described = this.rootId ? this.host.describe(this.rootId) : null;
    this.scopeLabel.setText(
      !described
        ? t("ui.analysis_build_scope_none")
        : described.nodes === 1
          ? t("ui.analysis_build_scope_one_0", described.title)
          : t("ui.analysis_build_scope_0_1", described.title, described.nodes)
    );
    this.describeOptions();
  }

  /** The folded line: what the tree is built from, how many framework lines there are, and where it goes. */
  private describeOptions(): void {
    const lines = frameworkLines(this.framework.value).length;
    this.more.describe([
      this.mode === "material" ? (this.scopeLabel.textContent ?? "") : t("ui.analysis_build_mode_goal"),
      lines ? t("ui.more_options_framework_0", lines) : "",
      t(
        "ui.more_options_place_0",
        t(this.placement === "here" ? "ui.analysis_placement_here" : "ui.analysis_placement_new")
      )
    ]);
  }

  private show(message: string): void {
    this.status.setText(message);
  }

  private async generate(): Promise<void> {
    if (this.controller || this.held) return;
    const goal = this.goal.value.trim();
    if (this.mode === "material" && (!this.rootId || !this.host.describe(this.rootId))) {
      this.syncScope();
      this.more.open();
      this.show(t("ui.analysis_build_choose_scope"));
      (this.scopePicker.hidden ? this.changeButton : this.scopePicker).focus();
      return;
    }
    if (!goal) {
      this.show(t("error.analysis_draft_empty_goal"));
      this.goal.focus();
      return;
    }
    const input: AnalysisBuildInput = {
      rootId: this.mode === "material" ? this.rootId : null,
      goal,
      framework: frameworkLines(this.framework.value)
    };
    const controller = new AbortController();
    this.controller = controller;
    this.result?.remove();
    this.result = null;
    // A new build drops the old review with its approval.
    this.review?.dispose();
    this.review = null;
    this.draft = null;
    this.page = 1;
    this.setBusy(true);
    this.show(t("ui.analysis_build_generating"));
    showRunTime(this.status, new RunClock("one"));
    try {
      const result = await this.host.generate(input, controller.signal);
      // Closed, stopped or replaced meanwhile: a late reply is dropped.
      if (this.closedByUser || controller.signal.aborted || this.controller !== controller) return;
      if (!result) {
        this.show(t("ui.analysis_build_not_started"));
        return;
      }
      this.draft = { result, input };
      this.show("");
      if (this.host.onDraft) this.host.onDraft(result, input, this);
      else if (this.host.review) this.startReview(result);
      else this.showReady(result);
    } catch (error) {
      if (this.closedByUser || this.controller !== controller) return;
      this.show(errorMessage(error));
    } finally {
      // A stopped or closed run already released the window; only the run that still owns it does so here.
      if (this.controller === controller) {
        this.controller = null;
        this.setBusy(false);
        const review = this.review as AnalysisDraftReview | null;
        if (review) review.focusTree();
        else (this.draft === null ? this.goal : this.generateButton).focus();
      }
    }
  }

  private startReview(result: AnalysisDraftResult): void {
    const review = new AnalysisDraftReview(this.host.review!, result, {
      hold: on => this.hold(on),
      rebuild: () => {
        review.dispose();
        this.review = null;
        this.page = 1;
        this.syncPage();
        void this.generate();
      },
      close: () => this.close(),
      isClosed: () => this.closedByUser,
      lateCreated: () => this.host.remember?.(null),
      placement: () => this.placement,
      status: message => this.show(message)
    });
    this.review = review;
    this.page = 2;
    this.syncPage();
    review.mount(this.contentEl, this.actionBar);
  }

  private hold(on: boolean): void {
    this.held = on;
    this.goal.disabled = on;
    this.framework.disabled = on;
    this.changeButton.disabled = on;
    this.scopePicker.disabled = on;
    this.modeButtons.goal.disabled = on;
    this.modeButtons.material.disabled = on || this.host.choices().length === 0;
    this.placementRadios.new.disabled = on;
    this.placementRadios.here.disabled = on || !this.hereAvailable();
    this.generateButton.disabled = on;
  }

  /** Stop: the window is free again at once; whatever the run still returns is dropped (it no longer owns the window). */
  private stop(): void {
    const controller = this.controller;
    if (!controller) return;
    this.controller = null;
    controller.abort();
    this.setBusy(false);
    this.show(t("error.analysis_draft_stopped"));
    this.goal.focus();
  }

  /** Part 1's own result line: how many topics the draft has and that no note was written. T9b replaces it with the review. */
  private showReady(result: AnalysisDraftResult): void {
    const count = draftPreorder(result.draft.nodes).length || result.draft.nodes.length;
    this.result = this.contentEl.createDiv({
      cls: "vam-hint",
      text: count === 1 ? t("ui.analysis_build_ready_one") : t("ui.analysis_build_ready_0", count),
      attr: { role: "status" }
    });
  }

  /** While a run is going the inputs are read-only and Stop takes Generate's place (and the focus). */
  private setBusy(busy: boolean): void {
    this.goal.disabled = busy;
    this.framework.disabled = busy;
    this.changeButton.disabled = busy;
    this.scopePicker.disabled = busy;
    this.modeButtons.goal.disabled = busy;
    this.modeButtons.material.disabled = busy || this.host.choices().length === 0;
    this.placementRadios.new.disabled = busy;
    this.placementRadios.here.disabled = busy || !this.hereAvailable();
    this.busy = busy;
    this.generateButton.hidden = busy || this.page === 2;
    this.stopButton.hidden = !busy;
    if (busy) this.stopButton.focus();
  }
}

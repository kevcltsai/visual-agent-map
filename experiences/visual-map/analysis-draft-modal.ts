import { App, Modal } from "obsidian";
import { t, type TranslationKey } from "../../i18n";
import { draftPreorder } from "../../core/analysis-draft";
import type { AnalysisDraftResult } from "../../core/analysis-draft-service";
import { actionStatus, modalActions } from "../../ui/modals/action-bar";
import { AnalysisDraftReview, type AnalysisReviewHost } from "./analysis-draft-review";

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

/** What the open view gives the Build window (the window owns no map, vault or AI access). */
export interface AnalysisBuildHost {
  choices(): AnalysisScopeChoice[];
  /** The default scope root (selected topic, else the only root); null when the user must choose. */
  initialRootId: string | null;
  describe(rootId: string): { title: string; nodes: number } | null;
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

const messageOf = (error: unknown): string => {
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === "string" ? message : String(error);
};

/** The framework box: one dimension per line, blanks dropped. */
export const frameworkLines = (text: string): string[] =>
  text
    .split(/\r?\n/)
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
  private intro!: HTMLElement;
  private modeButtons!: Record<"material" | "goal", HTMLButtonElement>;
  private scopeRow!: HTMLElement;
  private scopeLabel!: HTMLElement;
  private scopePicker!: HTMLSelectElement;
  private changeButton!: HTMLButtonElement;
  private goal!: HTMLTextAreaElement;
  private framework!: HTMLTextAreaElement;
  private generateButton!: HTMLButtonElement;
  private stopButton!: HTMLButtonElement;
  private cancelButton!: HTMLButtonElement;
  private cancelLabel = "";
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
    this.rootId = host.initialRootId;
    this.mode = host.choices().length ? "material" : "goal";
  }

  onOpen(): void {
    this.closedByUser = false;
    this.titleEl.setText(t("ui.analysis_build_title"));
    const body = this.contentEl;
    const group = body.createDiv({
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
    this.intro = body.createEl("p", { cls: "vam-hint vam-outline-intro" });

    const scopeRow = body.createDiv("vam-analysis-scope");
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

    body.createDiv({ cls: "vam-outline-label", text: t("ui.analysis_build_goal_label") });
    this.goal = body.createEl("textarea", {
      cls: "vam-outline-text",
      attr: { "aria-label": t("ui.analysis_build_goal_label"), placeholder: t("ui.analysis_build_goal_placeholder") }
    });
    body.createDiv({ cls: "vam-outline-label", text: t("ui.analysis_build_framework_label") });
    this.framework = body.createEl("textarea", {
      cls: "vam-outline-text",
      attr: {
        "aria-label": t("ui.analysis_build_framework_label"),
        placeholder: t("ui.analysis_build_framework_placeholder")
      }
    });

    const actions = modalActions(this);
    this.generateButton = actions.createEl("button", {
      text: t("ui.analysis_build_generate"),
      cls: "mod-cta",
      attr: { type: "button" }
    });
    this.stopButton = actions.createEl("button", { text: t("ui.analysis_build_stop"), attr: { type: "button" } });
    this.stopButton.hidden = true;
    const cancel = actions.createEl("button", { text: t("ui.cancel"), attr: { type: "button" } });
    this.cancelButton = cancel;
    this.cancelLabel = t("ui.cancel");
    this.status = actionStatus(actions);
    this.generateButton.addEventListener("click", () => void this.generate());
    this.stopButton.addEventListener("click", () => this.stop());
    cancel.addEventListener("click", () => this.close());
    this.syncMode();
    this.syncScope();
    (this.mode === "material" && this.rootId === null ? this.scopePicker : this.goal).focus();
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
  }

  private syncScope(): void {
    const described = this.rootId ? this.host.describe(this.rootId) : null;
    this.scopeLabel.setText(
      described ? t("ui.analysis_build_scope_0_1", described.title, described.nodes) : t("ui.analysis_build_scope_none")
    );
  }

  private show(message: string): void {
    this.status.setText(message);
  }

  private async generate(): Promise<void> {
    if (this.controller || this.held) return;
    const goal = this.goal.value.trim();
    if (this.mode === "material" && (!this.rootId || !this.host.describe(this.rootId))) {
      this.syncScope();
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
    this.setBusy(true);
    this.show(t("ui.analysis_build_generating"));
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
      this.show(messageOf(error));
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
        void this.generate();
      },
      close: () => this.close(),
      isClosed: () => this.closedByUser
    });
    this.review = review;
    review.mount(this.contentEl);
  }

  private hold(on: boolean): void {
    this.held = on;
    this.goal.disabled = on;
    this.framework.disabled = on;
    this.changeButton.disabled = on;
    this.scopePicker.disabled = on;
    this.modeButtons.goal.disabled = on;
    this.modeButtons.material.disabled = on || this.host.choices().length === 0;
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
      text: t("ui.analysis_build_ready_0", count),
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
    this.generateButton.hidden = busy;
    this.stopButton.hidden = !busy;
    if (busy) this.stopButton.focus();
  }
}

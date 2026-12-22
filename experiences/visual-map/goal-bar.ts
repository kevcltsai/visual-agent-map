import { Modal, setIcon, type App } from "obsidian";
import { t } from "../../i18n";
import { liveGoalBranches, type MapGoal } from "../../core/map-goal";
import type { MapDocument } from "../../map-model";

/** The explanation behind the goal bar's ⓘ: what the goal changed, what it did not, and the next step. */
class GoalInfoModal extends Modal {
  constructor(
    app: App,
    private readonly goal: MapGoal,
    /** False when the marked branch is gone (deleted, moved, tree rebuilt): nothing is lit, so the window says how to mark again. */
    private readonly marked: boolean,
    private readonly onClear: () => void
  ) {
    super(app);
  }
  onOpen(): void {
    this.setTitle(t("ui.goal_info_title"));
    this.contentEl.createEl("p", { text: this.goal.text, cls: "vam-map-goal-info-text" });
    this.contentEl.createEl("p", { text: this.marked ? t("ui.goal_info_what") : t("ui.goal_info_gone") });
    this.contentEl.createEl("p", { text: t("ui.goal_info_next") });
    const clear = this.contentEl.createEl("button", { text: t("ui.goal_clear") });
    clear.addEventListener("click", () => {
      this.close();
      this.onClear();
    });
  }
  onClose(): void {
    this.contentEl.empty();
  }
}

/**
 * The goal bar, top-left of the map: the goal in a few words, an ⓘ with the explanation and the next step, and a button
 * that clears it. It is drawn only while the map has a goal.
 */
export function renderGoalBar(overlay: HTMLElement, app: App, map: MapDocument, onClear: () => void): void {
  const goal = map.goal;
  if (!goal) return;
  const marked = !!liveGoalBranches(map.nodes, goal).focus;
  const bar = overlay.createDiv({ cls: "vam-map-goal" });
  // The selection tool owns the corner while it is open; the bar sits beside it, on the same row, so it covers nothing more.
  if (overlay.parentElement?.querySelector(".vam-map-tools")) bar.addClass("is-beside-tools");
  bar.createSpan({ cls: "vam-map-goal-text", text: goal.text, attr: { title: goal.text } });
  const info = bar.createEl("button", { cls: "vam-map-goal-button", attr: { "aria-label": t("ui.goal_info_title") } });
  setIcon(info, "info");
  info.addEventListener("click", () => new GoalInfoModal(app, goal, marked, onClear).open());
  const clear = bar.createEl("button", { cls: "vam-map-goal-button", attr: { "aria-label": t("ui.goal_clear") } });
  setIcon(clear, "x");
  clear.addEventListener("click", onClear);
}

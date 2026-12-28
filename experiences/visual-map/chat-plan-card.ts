import { t } from "../../i18n";
import { errorMessage } from "../../core/error-message";
import { buildComparisonTable, comparisonColumnHeader, type MapChatComparison } from "../../core/map-chat-comparison";
import {
  PLAN_DIFF_OPEN,
  PLAN_DIFF_SHORT,
  type MapChatPlanCard,
  type MapChatSuggestionRow,
  type MapChatPlanDiffCard,
  type MapChatMessage,
  type MapChatHost,
  type MapChatLine,
  clip
} from "./map-chat-types";

/** What the plan and comparison cards of a reply need from the panel. */
export interface ChatPlanCardHost {
  topicTitle(id: string): string | null;
  comparisonSaveBlock(comparison: MapChatComparison, anchor: { path: string; id: string | undefined }): string | null;
  /** The host's save, or undefined when this host cannot save a comparison. */
  comparisonSaver(): MapChatHost["saveComparison"];
  buildResultLine(list: HTMLElement, line: MapChatLine): void;
  makeInert(control: HTMLElement): void;
  focusInput(): void;
  renderLog(): void;
  /** Says this once to a screen reader. */
  announce(text: string): void;
  /** The drawn row of a message. */
  rowOf(message: MapChatMessage): HTMLElement | undefined;
  hintEl(): HTMLElement | undefined;
  working(): boolean;
  pendingPlan(): MapChatPlanCard | null;
}

/** The plan card of a reply, its comparison table and the folded technical details. */
export class ChatPlanCard {
  constructor(private readonly host: ChatPlanCardHost) {}

  /** What goes under the words of a failed turn: its technical details and "Report this problem". */
  buildFailure(row: HTMLElement, message: MapChatMessage, reportProblem?: (message: MapChatMessage) => void): void {
    if (message.technical) this.buildTechnical(row, message.technical);
    if (!reportProblem) return;
    const report = row.createDiv({ cls: "vam-map-chat-actions is-report" }).createEl("button", {
      cls: "vam-map-chat-report",
      text: t("ui.feedback_report_this"),
      attr: { type: "button" }
    });
    report.addEventListener("click", () => reportProblem(message));
  }
  /** The raw error of a failed turn: folded away, selectable and copyable. */
  private buildTechnical(row: HTMLElement, raw: string): void {
    const more = row.createEl("details", { cls: "vam-map-chat-error-details" });
    more.createEl("summary", { text: t("ui.technical_details") });
    more.createEl("pre", { text: raw });
    const copy = more.createEl("button", { text: t("ui.copy_technical_details"), attr: { type: "button" } });
    copy.addEventListener("click", () => void navigator.clipboard?.writeText(raw));
  }
  /** The toggle of "View details": one per reply, for the plan card and the results alike. Focus follows the rebuilt button. */
  private buildDetailToggle(parent: HTMLElement, message: MapChatMessage, open: boolean): void {
    const toggle = parent.createEl("button", {
      cls: "vam-map-chat-lines-toggle",
      text: open ? t("ui.map_chat_lines_hide") : t("ui.map_chat_details_show"),
      attr: { type: "button", "aria-expanded": String(open) }
    });
    toggle.addEventListener("click", () => {
      message.linesOpen = !open;
      this.host.renderLog();
      // The row was rebuilt, and the button with it: the keyboard goes to its successor.
      this.host.rowOf(message)?.querySelector<HTMLElement>(".vam-map-chat-lines-toggle")?.focus();
    });
  }

  /**
   * The plan card. Waiting: one summary line, the undo warning when the plan starts AI work, and Apply / Cancel / View details;
   * the title, sentence, lists, estimate and intro sit behind "View details". Cancelled (and a restored one): the whole card as
   * before. An applied card is built here too, but only inside the "View details" of its reply. All plain elements (buttons,
   * details), so Tab, Enter and Space work without any script.
   */
  buildPlan(parent: HTMLElement, plan: MapChatPlanCard, message: MapChatMessage): void {
    const card = parent.createDiv({ cls: `vam-map-chat-plan is-${plan.state}` });
    // The title follows what became of the plan, so a card read again later does not look as if it still waits.
    const title = t(
      plan.state === "applied"
        ? "ui.map_chat_plan_title_applied"
        : plan.state === "cancelled"
          ? "ui.map_chat_plan_title_cancelled"
          : "ui.map_chat_plan_title"
    );
    card.setAttr("role", "group");
    card.setAttr("aria-label", title);
    if (plan.stale) {
      card.addClass("is-stale");
      card.createDiv({ cls: "vam-map-chat-plan-title", text: title });
      card.createDiv({ cls: "vam-map-chat-stale-note", text: t("ui.map_chat_record_stale") });
      // A card that was applied or cancelled has nothing left to press: no buttons, only what became of it.
      if (plan.state !== "pending") {
        card.createDiv({
          cls: "vam-map-chat-plan-state",
          text: t(plan.state === "applied" ? "ui.map_chat_plan_applied" : "ui.map_chat_plan_cancelled")
        });
        return;
      }
      const dead = card.createDiv({ cls: "vam-map-chat-plan-buttons" });
      for (const text of [t("ui.map_chat_plan_apply"), t("ui.map_chat_plan_cancel")])
        this.host.makeInert(dead.createEl("button", { text, attr: { type: "button" } }));
      return;
    }
    if (plan.state !== "pending") {
      this.buildPlanBody(card, plan, title);
      card.createDiv({
        cls: "vam-map-chat-plan-state",
        text: t(plan.state === "applied" ? "ui.map_chat_plan_applied" : "ui.map_chat_plan_cancelled")
      });
      return;
    }
    const diff = plan.diff?.length ? plan.diff : undefined;
    // A diff alone is the whole card; one next to other actions still says them (summary, danger mark, details) like any plan.
    const diffOnly = !!diff && !plan.groups?.length;
    if (!diffOnly) this.buildPlanSummary(card.createDiv("vam-map-chat-plan-summary"), plan);
    // Why the plan waits is said on the folded card too, not only behind "View details".
    const why = this.reasonsLine(plan);
    if (why && !diffOnly) card.createDiv({ cls: "vam-map-chat-plan-why", text: why });
    // Said before the button is pressed, not after: undo takes the plan's changes back, but not the AI work it starts. Always
    // shown (never behind "View details") and only for a plan that does start AI work.
    if (plan.aiWork) card.createDiv({ cls: "vam-map-chat-plan-warning", text: t("ui.map_chat_plan_irreversible") });
    // A plan about a picture keeps its lists open: the user checks the anchors before they apply them, so nothing folds.
    const folds = !plan.openGroups && !diffOnly;
    const open = !folds || message.linesOpen === true;
    const addDetail = (): void => {
      if (!open || diffOnly) return;
      const detail = card.createDiv("vam-map-chat-plan-detail");
      this.buildPlanBody(detail, plan, title);
      detail.createDiv({ cls: "vam-map-chat-plan-note", text: t("ui.map_chat_plan_intro") });
    };
    // A picture plan lists what it will do first, then asks; other plans put the buttons first and fold the detail after them.
    if (diff) this.buildPlanDiff(card, diff);
    if (plan.suggestions?.length) this.buildSuggestions(card, plan.suggestions);
    if (!folds) addDetail();
    // One gate for every plan: when the plan's map is not the open one or is read-only here, Apply is greyed and says why.
    const blocked = plan.noApply ? null : (plan.blocked?.() ?? null);
    if (blocked !== null) card.createDiv({ cls: "vam-map-chat-plan-blocked", text: blocked });
    else if (plan.previewNote) card.createDiv({ cls: "vam-map-chat-plan-note", text: plan.previewNote });
    // The line that says what a new message does to the plan lives inside the box that asks the question.
    const hint = this.host.hintEl();
    if (hint && !this.host.working() && plan === this.host.pendingPlan()) card.appendChild(hint);
    const buttons = card.createDiv({ cls: "vam-map-chat-plan-buttons" });
    const apply = plan.noApply
      ? undefined
      : buttons.createEl("button", {
          cls: "mod-cta vam-map-chat-plan-apply",
          text: plan.applyLabel ?? t("ui.map_chat_plan_apply"),
          attr: { type: "button" }
        });
    if (apply && blocked !== null) apply.disabled = true;
    const cancel = buttons.createEl("button", {
      cls: "vam-map-chat-plan-cancel",
      text: plan.cancelLabel ?? t("ui.map_chat_plan_cancel"),
      attr: { type: "button" }
    });
    const other = plan.otherResearch;
    if (other) {
      const swap = buttons.createEl("button", {
        cls: "vam-map-chat-plan-swap",
        text: other.label,
        attr: { type: "button" }
      });
      swap.addEventListener("click", () => {
        if (plan.state !== "pending") return;
        other.pick();
        this.host.renderLog();
        // The row was rebuilt: the keyboard goes to the same button of the new one.
        this.host.rowOf(message)?.querySelector<HTMLElement>(".vam-map-chat-plan-swap")?.focus();
      });
    }
    if (folds) this.buildDetailToggle(buttons, message, open);
    if (folds) addDetail();
    // A second press does nothing: the buttons stop working as soon as one is used. They disappear with the repaint, so the
    // keyboard goes back to the message field instead of falling to the page.
    apply?.addEventListener("click", () => {
      if (plan.state !== "pending") return;
      apply.disabled = cancel.disabled = true;
      plan.apply();
      this.host.focusInput();
    });
    cancel.addEventListener("click", () => {
      if (plan.state !== "pending") return;
      if (apply) apply.disabled = true;
      cancel.disabled = true;
      plan.cancel();
      this.host.focusInput();
    });
  }
  /**
   * The suggested relations of a waiting plan (P4.4): a heading, then per row the link, "Reason: … Source: …" and its own Adopt,
   * greyed with the reason while it cannot be adopted. Every text from the model goes in as text.
   */
  private buildSuggestions(parent: HTMLElement, rows: MapChatSuggestionRow[]): void {
    const box = parent.createDiv("vam-map-chat-suggestions");
    box.createDiv({ cls: "vam-map-chat-plan-title", text: t("ui.map_chat_relation_suggest_heading") });
    const list = box.createEl("ol", { cls: "vam-map-chat-plan-items" });
    for (const row of rows) {
      const item = list.createEl("li", { cls: `vam-map-chat-suggestion is-${row.state}` });
      item.createDiv({ text: row.text });
      item.createDiv({
        cls: "vam-map-chat-plan-note",
        text: t("ui.map_chat_relation_suggest_reason_0_1", row.reason, row.source)
      });
      if (row.state === "adopted" || row.state === "failed") {
        item.createDiv({
          cls: "vam-map-chat-plan-state",
          text:
            row.state === "adopted"
              ? t("ui.map_chat_relation_suggest_adopted")
              : (row.note ?? t("ui.map_chat_relation_suggest_failed"))
        });
        continue;
      }
      const blocked = row.blocked();
      if (blocked !== null) item.createDiv({ cls: "vam-map-chat-plan-blocked", text: blocked });
      const adopt = item.createEl("button", {
        cls: "vam-map-chat-suggestion-adopt",
        text: t("ui.map_chat_relation_suggest_adopt"),
        attr: { type: "button" }
      });
      adopt.disabled = blocked !== null || row.state === "adopting";
      adopt.addEventListener("click", () => {
        if (row.state !== "pending") return;
        adopt.disabled = true;
        row.adopt();
      });
    }
  }
  /**
   * The cards of a plan diff: the first {@link PLAN_DIFF_OPEN} open, the rest folded under "N more cards". Before is struck through and
   * after is marked as an insertion, and a screen reader hears the two words too; every text goes in as text.
   */
  private buildPlanDiff(parent: HTMLElement, diff: MapChatPlanDiffCard[]): void {
    const list = parent.createDiv("vam-map-chat-diff");
    const one = (into: HTMLElement, card: MapChatPlanDiffCard): void => {
      const box = into.createDiv("vam-map-chat-diff-card");
      box.createEl("strong", { cls: "vam-map-chat-diff-title", text: card.title });
      // One line first: which named fields change, and in how many places when only part of a field changes.
      const named = card.fields.filter(field => field.label);
      if (named.length)
        box.createDiv({
          cls: "vam-map-chat-diff-sum",
          text: t(
            "ui.map_chat_diff_changed_0",
            named
              .map(field => {
                const places = field.parts?.filter(
                  (part, i, all) => part.kind !== "same" && (i === 0 || all[i - 1].kind === "same")
                ).length;
                return places ? t("ui.map_chat_diff_places_0_1", field.label, places) : field.label;
              })
              .join(t("ui.map_chat_count_separator"))
          )
        });
      for (const line of card.lines ?? [])
        box.createDiv({ cls: line.small ? "vam-map-chat-diff-note" : "vam-map-chat-diff-line", text: line.text });
      const whole = (row: HTMLElement, field: MapChatPlanDiffCard["fields"][number]): void => {
        if (field.before) {
          row.createSpan({ cls: "vam-sr-only", text: t("ui.map_chat_diff_before") });
          row.createEl("del", { cls: "vam-map-chat-diff-old", text: field.before });
        }
        row.createSpan({ cls: "vam-sr-only", text: t("ui.map_chat_diff_after") });
        row.createEl("ins", { cls: "vam-map-chat-diff-new", text: field.after });
      };
      for (const field of card.fields) {
        const row = box.createDiv("vam-map-chat-diff-field");
        if (field.label) row.createSpan({ cls: "vam-map-chat-diff-label", text: field.label });
        // A long field that keeps most of its text shows only what changes; the whole before and after fold under it.
        if (!field.parts || field.before.length + field.after.length <= PLAN_DIFF_SHORT) {
          whole(row, field);
          continue;
        }
        const changed = row.createDiv("vam-map-chat-diff-parts");
        for (const part of field.parts) {
          if (part.kind === "same") changed.createSpan({ cls: "vam-map-chat-diff-same", text: "…" });
          else {
            changed.createSpan({
              cls: "vam-sr-only",
              text: t(part.kind === "del" ? "ui.map_chat_diff_before" : "ui.map_chat_diff_after")
            });
            changed.createEl(part.kind, {
              cls: part.kind === "del" ? "vam-map-chat-diff-old" : "vam-map-chat-diff-new",
              text: part.text
            });
          }
        }
        changed.createSpan({ cls: "vam-map-chat-diff-same", text: t("ui.map_chat_diff_rest_same") });
        const full = row.createEl("details", { cls: "vam-map-chat-diff-full" });
        full.createEl("summary", { text: t("ui.map_chat_diff_full") });
        whole(full.createDiv("vam-map-chat-diff-field"), field);
      }
      if (card.note) box.createDiv({ cls: "vam-map-chat-diff-note", text: card.note });
    };
    // The thread and the structure card are never folded; the plan cards between them are.
    for (const card of diff.filter(card => card.place === "first")) one(list, card);
    const plans = diff.filter(card => !card.place);
    for (const card of plans.slice(0, PLAN_DIFF_OPEN)) one(list, card);
    const rest = plans.slice(PLAN_DIFF_OPEN);
    if (rest.length) this.buildPlanDiffMore(list, rest, one);
    for (const card of diff.filter(card => card.place === "last")) one(list, card);
  }
  private buildPlanDiffMore(
    list: HTMLElement,
    rest: MapChatPlanDiffCard[],
    one: (into: HTMLElement, card: MapChatPlanDiffCard) => void
  ): void {
    const more = list.createEl("details", { cls: "vam-map-chat-diff-more" });
    more.createEl("summary", {
      text: t(
        "ui.map_chat_diff_more_0_1",
        rest.length,
        rest.map(card => clip(card.title, 24)).join(t("ui.map_chat_count_separator"))
      )
    });
    for (const card of rest) one(more, card);
  }
  /** The plan's one sentence: its own summary, or the reasons (a waiting plan says it needs the user's yes). */
  private planSentence(plan: MapChatPlanCard): string {
    const reasons = plan.reasons.join(t("ui.map_chat_count_separator"));
    return plan.summary ?? (plan.state === "pending" ? t("ui.map_chat_plan_summary_0", reasons) : reasons);
  }
  /**
   * Why a waiting plan waits, when its summary row (group labels) would not say it: that row's card shows it itself, so the detail
   * does not repeat it. Empty when the summary already carries the reasons or the plan has its own summary.
   */
  private reasonsLine(plan: MapChatPlanCard): string {
    const labelled = (plan.groups ?? []).some(group => group.label);
    return plan.state === "pending" && !plan.summary && labelled && plan.reasons.length ? this.planSentence(plan) : "";
  }
  /** One line for a plan: its group labels (the group that removes cards says so in words); the sentence when none has a label. */
  buildPlanSummary(parent: HTMLElement, plan: MapChatPlanCard): void {
    const labelled = (plan.groups ?? []).filter(group => group.label);
    if (!labelled.length) {
      parent.setText(this.planSentence(plan));
      return;
    }
    labelled.forEach((group, index) => {
      if (index) parent.createSpan({ text: t("ui.map_chat_count_separator") });
      const part = parent.createSpan({
        cls: `vam-map-chat-plan-summary-part${group.danger ? " is-danger" : ""}`,
        text: group.label
      });
      // Text as well as colour: a group that removes cards says so in words.
      if (group.danger) part.createSpan({ cls: "vam-map-chat-plan-mark", text: group.danger.mark });
    });
  }
  /** Title, sentence, the actions folded by kind of work, and the estimate. */
  private buildPlanBody(card: HTMLElement, plan: MapChatPlanCard, title: string): void {
    card.createDiv({ cls: "vam-map-chat-plan-title", text: title });
    // Only a plan still waiting says it needs confirmation; an applied or cancelled one just names what it was.
    const sentence = this.reasonsLine(plan) ? "" : this.planSentence(plan);
    if (sentence) card.createDiv({ cls: "vam-map-chat-plan-sentence", text: sentence });
    const groups = plan.groups ?? (plan.items.length ? [{ label: "", items: plan.items }] : []);
    for (const group of groups) {
      const danger = "danger" in group ? group.danger : undefined;
      const list = group.label
        ? card.createEl("details", { cls: `vam-map-chat-plan-group${danger ? " is-danger" : ""}` })
        : card.createDiv("vam-map-chat-plan-group");
      if (plan.openGroups && group.label) (list as HTMLDetailsElement).open = true;
      if (group.label) {
        const summary = list.createEl("summary", { cls: "vam-map-chat-plan-group-title", text: group.label });
        // Text as well as colour: a group that removes cards says so in words.
        if (danger) summary.createSpan({ cls: "vam-map-chat-plan-mark", text: danger.mark });
      }
      const items = list.createEl("ol", { cls: "vam-map-chat-plan-items" });
      for (const item of group.items) items.createEl("li", { text: item });
    }
    card.createDiv({ cls: "vam-map-chat-plan-estimate", text: plan.estimate });
  }
  /**
   * The pictures one reply put into its cards, as one result block: a summary, then a row per card (thumbnail, card, picture
   * title, the page it came from; or the card and why it got none). While searching it also says which card is being searched,
   * how many have ended, and offers Stop for the ones that have not. Nothing here is run or fetched except the thumbnails,
   * which are https images shown without a referrer. All text goes in as text.
   */
  /** The titles the comparison's cards have now (part of the row's signature: a renamed or deleted card repaints the table). */
  comparisonTitles(comparison: MapChatComparison): string {
    return comparison.rows.map(entry => this.host.topicTitle(entry.nodeId) ?? "").join("\u0001");
  }
  /**
   * The comparison table of a reply (P4.5), read only, in the same block look as the resume and impact blocks: one row per card
   * (its title as it is on the map now), one column per attribute, split per unit when the values carry different units; a value
   * the cards do not give reads "Unknown". It has no button: saving it is a separate step. All text goes in as text.
   */
  buildComparison(row: HTMLElement, comparison: MapChatComparison, message: MapChatMessage): void {
    const unknown = t("ui.map_chat_comparison_unknown");
    const table = buildComparisonTable(comparison, { titleOf: id => this.host.topicTitle(id), unknown });
    const box = row.createDiv({
      cls: "vam-map-chat-comparison",
      attr: { role: "group", "aria-label": t("ui.map_chat_comparison_title") }
    });
    box.createDiv({
      cls: "vam-map-chat-resume-head vam-map-chat-comparison-title",
      text: t("ui.map_chat_comparison_title")
    });
    const scroll = box.createDiv("vam-map-chat-comparison-scroll");
    const many = table.columns.length > 4 ? " is-many" : table.columns.length > 2 ? " is-some" : "";
    const grid = scroll.createEl("table", { cls: `vam-map-chat-comparison-table${many}` });
    const head = grid.createEl("tr", { cls: "vam-map-chat-comparison-head" });
    head.createEl("th", { text: "", attr: { scope: "col" } });
    const names = table.columns.map(column =>
      comparisonColumnHeader(column, {
        withUnit: (name, unit) => t("ui.map_chat_comparison_header_0_1", name, unit),
        noUnit: name => t("ui.map_chat_comparison_no_unit_0", name)
      })
    );
    for (const text of names) head.createEl("th", { text, attr: { scope: "col" } });
    for (const line of table.rows) {
      const tr = grid.createEl("tr");
      tr.createEl("th", { text: line.title ?? t("ui.map_chat_comparison_gone"), attr: { scope: "row" } });
      line.cells.forEach((cell, at) =>
        tr.createEl("td", {
          text: cell,
          cls: cell === unknown ? "vam-map-chat-comparison-unknown" : "",
          attr: { "data-label": names[at] }
        })
      );
    }
    if (comparison.truncated?.rows)
      box.createDiv({
        cls: "vam-map-chat-resume-note",
        text: t("ui.map_chat_comparison_cut_rows_0", String(comparison.truncated.rows))
      });
    if (comparison.truncated?.attributes)
      box.createDiv({
        cls: "vam-map-chat-resume-note",
        text: t("ui.map_chat_comparison_cut_attributes_0", String(comparison.truncated.attributes))
      });
    if (message.comparisonSave) this.buildComparisonSave(box, comparison, message, message.comparisonSave);
  }
  /** How far saving a comparison is. Its card gone again (undone, removed) is not "saved": it can be saved once more. */
  comparisonState(save: NonNullable<MapChatMessage["comparisonSave"]>): "idle" | "saving" | "saved" | "failed" {
    const gone = save.state === "saved" && (!save.nodeId || this.host.topicTitle(save.nodeId) === null);
    return gone ? "idle" : save.state;
  }
  /** Why this message's comparison cannot be saved as a card now, or null (the host decides; no host method = no gate). */
  comparisonBlock(message: MapChatMessage): string | null {
    const save = message.comparisonSave;
    return save && message.comparison ? this.host.comparisonSaveBlock(message.comparison, save.anchor) : null;
  }
  /**
   * The button under a comparison: "Save as a new card". Only a press writes (one card per success); while it saves the button is
   * off and says so. Once saved, a result line with "Locate ›" stands in its place, so a second press cannot make a second card.
   * Greyed with the reason when the map cannot take a card now. A failure says why and the button stays usable.
   */
  private buildComparisonSave(
    box: HTMLElement,
    comparison: MapChatComparison,
    message: MapChatMessage,
    save: NonNullable<MapChatMessage["comparisonSave"]>
  ): void {
    const line = box.createDiv("vam-map-chat-comparison-save");
    const { nodeId } = save;
    if (nodeId && this.comparisonState(save) === "saved") {
      this.host.buildResultLine(line, { status: "done", text: t("ui.map_chat_comparison_saved"), nodeId });
      return;
    }
    const blocked = this.comparisonBlock(message);
    const button = line.createEl("button", {
      cls: "vam-map-chat-comparison-save-button mod-cta",
      text: t(save.state === "saving" ? "ui.map_chat_comparison_saving" : "ui.map_chat_comparison_save"),
      attr: { type: "button" }
    });
    button.disabled = save.state === "saving" || blocked !== null;
    const note = save.state === "failed" ? t("ui.saved_card_failed_0", save.reason ?? "") : blocked;
    if (note) line.createDiv({ cls: "vam-map-chat-plan-blocked", text: note });
    button.addEventListener("click", event => {
      // Taken before anything is awaited: a second press while it saves (or after it saved) does nothing.
      const state = this.comparisonState(save);
      if ((state !== "idle" && state !== "failed") || this.comparisonBlock(message) !== null) return;
      const saveComparison = this.host.comparisonSaver();
      if (!saveComparison) return;
      // Pressed with a key: the row is rebuilt, so the keyboard goes on with what stands in the button's place, unless it is typing.
      const goOn = (): void => {
        const row = this.host.rowOf(message);
        if (event.detail !== 0 || row?.ownerDocument?.activeElement?.closest("input, textarea")) return;
        row?.querySelector<HTMLElement>(".vam-map-chat-comparison-save button")?.focus();
      };
      save.state = "saving";
      this.host.renderLog();
      const settled = (result: { ok: true; nodeId: string } | { ok: false; reason: string }): void => {
        save.state = result.ok ? "saved" : "failed";
        save.reason = result.ok ? undefined : result.reason;
        save.nodeId = result.ok ? result.nodeId : undefined;
        this.host.renderLog();
        this.host.announce(
          result.ok
            ? t("ui.saved_card_0", this.host.topicTitle(result.nodeId) ?? "")
            : t("ui.saved_card_failed_0", result.reason)
        );
        goOn();
      };
      void saveComparison(comparison, save.anchor).then(settled, error =>
        settled({ ok: false, reason: errorMessage(error) })
      );
    });
  }
}

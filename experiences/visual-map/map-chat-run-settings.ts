/**
 * The rows of the chat's ⚙ popover that follow the view's state: the "apply automatically" switch (and its warning outside the
 * popover), the picture mode, the whole-flow block and the "find images" status. Owns their elements and their open/closed state;
 * the panel owns the popover itself.
 */
import { t } from "../../i18n";
import { mapChatAutoMaxCalls } from "../../core/map-chat-chain";
import type { MapChatFlow, MapChatHost } from "./map-chat";

export interface MapChatRunSettingsPorts {
  host: Pick<
    MapChatHost,
    | "autoApply"
    | "setAutoApply"
    | "researchSwitches"
    | "recordsEnabled"
    | "setRecords"
    | "image"
    | "imageMode"
    | "setImageMode"
  >;
  /** The prefix of the panel's element ids. */
  idBase: string;
  /** The panel's elements exist. */
  built(): boolean;
  /** The panel stands as the opening screen. */
  hero(): boolean;
}

/** The separator of an automatic round: an auto-apply chain counts AI calls (its limit is calls), the plain one counts rounds of 8. */
export function autoRoundLabel(info: { round: number; maxRounds: number; calls?: number }): string {
  return info.calls === undefined
    ? t("ui.map_chat_auto_round_0_1", info.round, info.maxRounds)
    : t("ui.map_chat_auto_round_calls_0_1_2", info.round, info.calls, mapChatAutoMaxCalls());
}

export class MapChatRunSettings {
  private imageModeEl!: HTMLElement;
  private imageModeButtons: Record<"preview" | "direct", HTMLButtonElement> | null = null;
  /** "Apply this conversation automatically": the row, its Off/On buttons (built on first use) and the warning shown while it is on. */
  private autoApplyEl!: HTMLElement;
  private autoApplyButtons: { off: HTMLButtonElement; on: HTMLButtonElement } | null = null;
  private autoWarnEl!: HTMLElement;
  /** The one-line warning beside the switch ("Edits notes directly" and Details) and whether its full text is open. */
  private autoNoteEl: HTMLElement | null = null;
  private autoMoreEl: HTMLButtonElement | null = null;
  private autoWarnOpen = false;
  /** What Off and On do, always under the switch (owner 2026-12-03). */
  private autoExplainEl: HTMLElement | null = null;
  /** The compact "Auto" word beside the ⚙ key (the panel places and relabels it). */
  private autoLabelEl!: HTMLElement;
  /** "Find images while researching" [Off | On]: its row (after a separator from the switch above), built on first use. */
  private switchesEl!: HTMLElement;
  /** What a quick research does besides: a group of its own under a line that says so. */
  private quickEl!: HTMLElement;
  private quickHeadEl!: HTMLElement;
  private switchesSepEl!: HTMLElement;
  private switchButtons: HTMLButtonElement[] = [];
  /** 「保存對話」: its key, and under it where the conversation is kept. */
  private recordsEl!: HTMLElement;
  /** Keeps 「保存對話」 apart from the research rows above it. */
  private recordsSepEl!: HTMLElement;
  private recordsButton: HTMLButtonElement | null = null;
  private recordsExplainEl: HTMLElement | null = null;
  /** Whether the whole-flow block shows its step list (closed by default, closed again by a new conversation). */
  private flowOpen = false;
  /** The whole-flow block: the steps of the instruction and where it stands (in memory only). */
  private flowEl!: HTMLElement;
  private flowHeadEl: HTMLButtonElement | null = null;
  private current: MapChatFlow | null = null;

  constructor(private readonly ports: MapChatRunSettingsPorts) {}

  /** The whole instruction as the view last told it. */
  get flow(): MapChatFlow | null {
    return this.current;
  }

  /** The warning of the switch: it stays in view outside the popover. */
  buildWarning(parent: HTMLElement): void {
    this.autoWarnEl = parent.createDiv({ cls: "vam-map-chat-auto-apply-warning" });
    this.autoWarnEl.hidden = true;
  }

  /** The rows of the popover `menu`, hidden until painted; `label` is the "Auto" word beside its key. */
  build(menu: HTMLElement, label: HTMLElement): void {
    this.autoLabelEl = label;
    this.autoApplyEl = menu.createDiv({ cls: "vam-map-chat-auto-apply" });
    this.autoApplyEl.hidden = true;
    this.imageModeEl = menu.createDiv({ cls: "vam-map-chat-image-mode" });
    this.imageModeEl.hidden = true;
    this.flowEl = menu.createDiv({
      cls: "vam-map-chat-flow",
      attr: { role: "group", "aria-label": t("ui.map_chat_flow_aria") }
    });
    this.flowEl.hidden = true;
    this.switchesSepEl = menu.createEl("hr", { attr: { role: "separator" } });
    this.switchesSepEl.hidden = true;
    this.switchesEl = menu.createDiv({
      cls: "vam-map-chat-switches",
      attr: { role: "group", "aria-label": t("ui.research_switches_scope") }
    });
    this.switchesEl.hidden = true;
    this.quickEl = menu.createDiv({
      cls: "vam-map-chat-switches",
      attr: { role: "group", "aria-labelledby": `${this.ports.idBase}-quick` }
    });
    this.quickEl.hidden = true;
    this.quickHeadEl = this.quickEl.createDiv({
      cls: "vam-map-chat-settings-explain",
      attr: { id: `${this.ports.idBase}-quick` }
    });
    this.recordsSepEl = menu.createEl("hr", { attr: { role: "separator" } });
    this.recordsEl = menu.createDiv({ cls: "vam-map-chat-switches" });
    this.recordsEl.hidden = true;
  }

  /** The keys of these rows that can be reached now, in reading order. */
  keys(): HTMLElement[] {
    const keys: HTMLElement[] = [];
    if (!this.autoApplyEl.hidden && this.autoApplyButtons) {
      keys.push(this.autoApplyButtons.off, this.autoApplyButtons.on);
      if (this.autoMoreEl && !this.autoMoreEl.hidden) keys.push(this.autoMoreEl);
    }
    if (!this.imageModeEl.hidden && this.imageModeButtons)
      keys.push(this.imageModeButtons.preview, this.imageModeButtons.direct);
    if (!this.flowEl.hidden && this.flowHeadEl) keys.push(this.flowHeadEl);
    if (!this.switchesEl.hidden || !this.quickEl.hidden)
      keys.push(...this.switchButtons.filter(button => !button.disabled));
    if (!this.recordsEl.hidden && this.recordsButton) keys.push(this.recordsButton);
    return keys;
  }

  /** The view tells how far the whole instruction is (an auto-apply chain with two steps or more shows it). */
  setFlow(flow: MapChatFlow | null): void {
    this.current = flow;
    this.renderFlow();
  }

  /** Back to off when the conversation is replaced (reset, restore): the host is told only when it was on. */
  switchOff(): void {
    this.current = null;
    this.flowOpen = false;
    this.autoWarnOpen = false;
    if (this.ports.host.autoApply?.()) this.ports.host.setAutoApply?.(false);
    this.render();
  }

  /**
   * "Apply this conversation automatically" [Off | On]: in the ⚙ popover, what Off and On do under it, and the warning while it is
   * on. Not on the opening screen (owner 2026-12-03: there is no conversation to apply yet).
   */
  render(): void {
    if (!this.ports.built()) return;
    const shown = !!this.ports.host.autoApply && !!this.ports.host.setAutoApply && !this.ports.hero();
    this.autoApplyEl.hidden = !shown;
    this.autoLabelEl.hidden = !shown || !this.ports.host.autoApply?.();
    if (!shown) {
      this.autoWarnEl.hidden = true;
      this.renderFlow();
      this.renderSwitches();
      return;
    }
    if (!this.autoApplyButtons) {
      this.autoApplyEl.createSpan({ cls: "vam-map-chat-auto-apply-label", text: t("ui.map_chat_auto_apply_label") });
      const group = this.autoApplyEl.createSpan({
        cls: "vam-map-chat-auto-apply-group",
        attr: { role: "group", "aria-label": t("ui.map_chat_auto_apply_label") }
      });
      const make = (wantOn: boolean): HTMLButtonElement => {
        const button = group.createEl("button", {
          cls: "vam-map-chat-image-mode-button",
          text: t(wantOn ? "ui.map_chat_auto_apply_on" : "ui.map_chat_auto_apply_off"),
          attr: { type: "button", "aria-pressed": "false" }
        });
        button.addEventListener("click", () => {
          if (!!this.ports.host.autoApply?.() === wantOn) return;
          this.ports.host.setAutoApply?.(wantOn);
          this.render();
        });
        return button;
      };
      this.autoApplyButtons = { off: make(false), on: make(true) };
      this.autoNoteEl = this.autoApplyEl.createSpan({ cls: "vam-map-chat-auto-apply-note" });
      this.autoNoteEl.createSpan({ text: `⚠ ${t("ui.map_chat_auto_apply_note")}` });
      this.autoMoreEl = this.autoNoteEl.createEl("button", {
        cls: "vam-map-chat-auto-apply-more",
        attr: { type: "button", "aria-expanded": "false", "aria-controls": `${this.ports.idBase}-auto-warning` }
      });
      this.autoMoreEl.addEventListener("click", () => {
        this.autoWarnOpen = !this.autoWarnOpen;
        this.render();
      });
      this.autoWarnEl.id = `${this.ports.idBase}-auto-warning`;
      this.autoWarnEl.setText(t("ui.map_chat_auto_apply_warning"));
      this.autoExplainEl = this.autoApplyEl.createDiv({ cls: "vam-map-chat-settings-explain" });
    }
    this.autoExplainEl?.empty();
    for (const [lead, text] of [
      ["ui.map_chat_auto_apply_off_lead", "ui.map_chat_auto_apply_off_explain"],
      ["ui.map_chat_auto_apply_on_lead", "ui.map_chat_auto_apply_on_explain"]
    ] as const) {
      const line = this.autoExplainEl?.createDiv();
      line?.createEl("b", { text: t(lead) });
      line?.createSpan({ text: t(text) });
    }
    const on = !!this.ports.host.autoApply?.();
    for (const [button, pressed] of [
      [this.autoApplyButtons.off, !on],
      [this.autoApplyButtons.on, on]
    ] as const) {
      button.setAttr("aria-pressed", String(pressed));
      button.toggleClass("is-active", pressed);
    }
    if (!on) this.autoWarnOpen = false;
    if (this.autoNoteEl) this.autoNoteEl.hidden = !on;
    if (this.autoMoreEl) {
      this.autoMoreEl.hidden = !on;
      this.autoMoreEl.setText(t(this.autoWarnOpen ? "ui.map_chat_auto_apply_less" : "ui.map_chat_auto_apply_more"));
      this.autoMoreEl.setAttr("aria-expanded", String(this.autoWarnOpen));
    }
    this.autoWarnEl.hidden = !on || !this.autoWarnOpen;
    this.renderFlow();
    this.renderSwitches();
  }

  /** The research switches (上網研究, and what a quick research does besides), each a key that says its name and On or Off (on the opening screen and in a conversation). */
  renderSwitches(): void {
    if (!this.ports.built()) return;
    const items = this.ports.host.researchSwitches?.() ?? [];
    this.switchesEl.hidden = !items.some(item => !item.quick);
    this.quickEl.hidden = !items.some(item => item.quick);
    const offline = items.some(item => item.quick && item.disabled);
    this.quickHeadEl.setText(t(offline ? "ui.quick_switches_head_offline" : "ui.quick_switches_head"));
    this.switchesSepEl.hidden = !items.length || this.autoApplyEl.hidden;
    this.renderRecords();
    for (const [index, item] of items.entries()) {
      let button = this.switchButtons[index];
      if (!button) {
        button = (item.quick ? this.quickEl : this.switchesEl).createEl("button", {
          cls: "vam-map-chat-switch",
          attr: { type: "button" }
        });
        button.addEventListener("click", () => {
          this.ports.host.researchSwitches?.()[index]?.toggle();
          this.renderSwitches();
        });
        this.switchButtons[index] = button;
      }
      button.setText(t(item.checked ? "ui.research_switch_on_0" : "ui.research_switch_off_0", item.title));
      button.setAttr("aria-pressed", String(item.checked));
      button.toggleClass("is-active", item.checked && !item.disabled);
      button.disabled = item.disabled;
    }
  }

  /** 「保存對話」, the same setting as on the settings page, and what it means for this conversation. */
  renderRecords(): void {
    if (!this.ports.built()) return;
    const { host } = this.ports;
    this.recordsEl.hidden = !host.setRecords;
    this.recordsSepEl.hidden = !host.setRecords || (this.switchesEl.hidden && this.quickEl.hidden);
    if (!host.setRecords) return;
    const on = host.recordsEnabled?.() === true;
    if (!this.recordsButton) {
      this.recordsButton = this.recordsEl.createEl("button", { cls: "vam-map-chat-switch", attr: { type: "button" } });
      this.recordsButton.addEventListener("click", () => {
        void host.setRecords?.(host.recordsEnabled?.() !== true);
        this.renderRecords();
      });
      this.recordsExplainEl = this.recordsEl.createDiv({ cls: "vam-map-chat-settings-explain" });
    }
    this.recordsButton.setText(t(on ? "ui.research_switch_on_0" : "ui.research_switch_off_0", t("ui.map_chat_keep")));
    this.recordsButton.setAttr("aria-pressed", String(on));
    this.recordsButton.toggleClass("is-active", on);
    this.recordsExplainEl?.setText(on ? t("ui.map_chat_keep_on") : "");
  }

  /** "Before AI edits the picture" [Show me first | Apply directly]: only while a picture is chosen. */
  renderImageMode(): void {
    if (!this.ports.built()) return;
    const shown = !!this.ports.host.image?.() && !!this.ports.host.setImageMode;
    this.imageModeEl.hidden = !shown;
    if (!shown) return;
    if (!this.imageModeButtons) {
      this.imageModeEl.createSpan({ cls: "vam-map-chat-image-mode-label", text: t("ui.map_chat_image_mode_label") });
      const group = this.imageModeEl.createSpan({
        cls: "vam-map-chat-image-mode-group",
        attr: { role: "group", "aria-label": t("ui.map_chat_image_mode_label") }
      });
      const make = (mode: "preview" | "direct"): HTMLButtonElement => {
        const button = group.createEl("button", {
          cls: "vam-map-chat-image-mode-button",
          text: t(`ui.map_chat_image_mode_${mode}`),
          attr: { type: "button", "aria-pressed": "false" }
        });
        button.addEventListener("click", () => {
          if ((this.ports.host.imageMode?.() ?? "preview") === mode) return;
          this.ports.host.setImageMode?.(mode);
          this.renderImageMode();
        });
        return button;
      };
      this.imageModeButtons = { preview: make("preview"), direct: make("direct") };
    }
    const current = this.ports.host.imageMode?.() ?? "preview";
    for (const mode of ["preview", "direct"] as const) {
      const button = this.imageModeButtons[mode];
      button.setAttr("aria-pressed", String(mode === current));
      button.toggleClass("is-active", mode === current);
    }
  }

  /**
   * The whole-flow block: one line (steps done or the step in work with its name, the round, a thin bar like the research bar)
   * that opens the AI calls and one line per step. Names are plain text. Shown only while the switch is on and the instruction has two steps or more.
   */
  private renderFlow(): void {
    if (!this.ports.built()) return;
    const flow = this.current;
    const shown = !!flow && flow.steps.length >= 2 && !!this.ports.host.autoApply?.();
    this.flowEl.hidden = !shown;
    this.flowEl.empty();
    this.flowHeadEl = null;
    if (!flow || !shown) return;
    const total = flow.steps.length;
    const done = flow.steps.filter(step => step.status === "done").length;
    const currentIndex = Math.max(
      0,
      flow.steps.findIndex(step => step.status !== "done")
    );
    // One line by default: a button with the step in work (or done), the round and the bar; it opens the AI calls and the steps.
    const head = this.flowEl.createEl("button", {
      cls: "vam-map-chat-flow-head",
      attr: {
        type: "button",
        "aria-expanded": String(this.flowOpen),
        "aria-controls": `${this.ports.idBase}-flow-steps`
      }
    });
    this.flowHeadEl = head;
    head.addEventListener("click", () => {
      this.flowOpen = !this.flowOpen;
      this.renderFlow();
    });
    head.createSpan({
      cls: "vam-map-chat-flow-caret",
      text: this.flowOpen ? "▾" : "▸",
      attr: { "aria-hidden": "true" }
    });
    head.createEl("b", { text: t("ui.map_chat_flow_label") });
    head.createSpan({
      cls: "vam-map-chat-flow-now",
      text:
        done === total
          ? t("ui.map_chat_flow_done_0_1_2", done, total, flow.round)
          : t("ui.map_chat_flow_step_0_1_2_3", currentIndex + 1, total, flow.round, flow.steps[currentIndex].name)
    });
    const track = head.createSpan({
      cls: "vam-research-progress-track",
      attr: {
        role: "progressbar",
        "aria-valuemin": "0",
        "aria-valuemax": String(total),
        "aria-valuenow": String(done),
        "aria-valuetext": t("ui.map_chat_flow_value_0_1", done, total)
      }
    });
    track.createSpan({ cls: "vam-research-progress-fill" }).style.width = `${(done / total) * 100}%`;
    const calls = this.flowEl.createDiv({ text: t("ui.map_chat_flow_calls_0_1", flow.calls, flow.maxCalls) });
    calls.hidden = !this.flowOpen;
    const list = this.flowEl.createEl("ul", {
      cls: "vam-map-chat-flow-steps",
      attr: { id: `${this.ports.idBase}-flow-steps` }
    });
    list.hidden = !this.flowOpen;
    flow.steps.forEach((step, index) => {
      const item = list.createEl("li", { cls: `vam-map-chat-flow-step is-${step.status}` });
      item.createSpan({
        cls: "vam-map-chat-flow-icon",
        text: step.status === "done" ? "✓" : step.status === "current" ? "●" : "○",
        attr: { role: "img", "aria-label": t(`ui.map_chat_flow_status_${step.status}`) }
      });
      item.createSpan({ text: `${index + 1}. ${step.name}` });
    });
  }
}

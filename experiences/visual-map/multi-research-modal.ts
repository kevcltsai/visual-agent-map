import { App, Modal } from "obsidian";
import { t } from "../../i18n";
import type { ReasoningLevel, ResearchDepth, ResearchMode } from "../../ai/types";
import type { AiModeOptions } from "./ai-mode";
import { modelField, styleChoiceField, type FieldLinks, type ModelChoices } from "./research-fields";
import { modalActions } from "../../ui/modals/action-bar";
import { MAX_BATCH_CONCURRENCY } from "./expansion-batch";

export interface MultiResearchRequest {
  /**
   * Overrides for every started topic. Only the map AI chat sets them (its reply carries the user's "this time" words); the
   * dialog, 全部研究 and "retry with another provider" leave them out, so every topic runs on the quality settings
   * (depth, images, videos, charts) with the web available.
   */
  /** 全部研究 only: the switches as the whole run started with them, so a change while it runs waits for the next one. */
  settled?: AiModeOptions;
  researchMode?: ResearchMode;
  researchDepth?: ResearchDepth;
  /** Search for image references (an override; only meaningful with web search). */
  imageSearch?: boolean;
  /** Map chat only: the user asked for images in words, so every topic must search and place them (visual mode "on", not "auto"). */
  imagesRequired?: boolean;
  /** Map chat only: the user said "not this time" for images, so this batch finds none whatever the setting says (never saved). */
  imagesOff?: boolean;
  /** Map chat only: the user asked for videos in words, so every Standard topic asks for them whatever the setting says (never saved). */
  videosRequired?: boolean;
  /** Map chat only: the user said "not this time" for videos: this batch adds none whatever the setting says (never saved). */
  videosOff?: boolean;
  requirements: string;
  /** Model for every started topic, for this batch only (never saved on a topic); undefined keeps each topic's model. */
  model?: string;
  /**
   * The model for every topic without its own, as it was when a chat batch first started: a rerun keeps it. Undefined
   * takes the current model when the batch starts.
   */
  batchModel?: string;
  /** The reasoning level that goes with `batchModel`, kept the same way. */
  batchReasoning?: ReasoningLevel;
  /**
   * A note style (`builtin:<id>` or `file:<name>`) for every started topic, for this batch only (never written to a
   * topic); undefined keeps each topic's own style.
   */
  noteStyle?: string;
  /** Map chat only: the user asked for a whole rewrite, so every started topic is written back "fresh" (backup, then replace) this batch only. */
  rewrite?: boolean;
}

export class MultiResearchModal extends Modal {
  private submitted = false;
  private unwatch?: () => void;

  constructor(
    app: App,
    private names: string[],
    /** The most AI calls the batch makes (`researchCardCalls` per topic, on the settings as they are). */
    private maxCalls: number,
    private models: ModelChoices,
    private submit: (request: MultiResearchRequest) => void,
    private links: FieldLinks = {},
    /** The run replaces the text the topics already have: the dialog says so. */
    private replaces = false
  ) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.setText(t("ui.multi_research_title"));
    this.contentEl.createEl("p", {
      text: t("ui.multi_research_intro", this.names.length, MAX_BATCH_CONCURRENCY, this.maxCalls),
      cls: "vam-modal-intro"
    });
    if (this.replaces) this.contentEl.createEl("p", { text: t("ui.multi_research_replaces"), cls: "vam-modal-intro" });
    const topics = this.contentEl.createDiv("vam-integration-sources");
    topics.createEl("strong", { text: t("ui.multi_research_topics") });
    for (const name of this.names) topics.createDiv({ cls: "vam-multi-research-topic" }).createSpan({ text: name });
    const model = modelField(this.contentEl, this.models, t("ui.multi_research_current_model"), this.links.repair);
    this.unwatch = model.dispose;
    const style = styleChoiceField(this.contentEl, {
      styles: this.links.styles,
      current: t("ui.note_style_each_topic")
    });
    void style.reload();
    const requirementsLabel = this.contentEl.createEl("label", { cls: "vam-field" });
    requirementsLabel.createSpan({ text: t("ui.additional_requirements") });
    const requirements = requirementsLabel.createEl("textarea");
    requirements.rows = 3;
    requirements.setAttr("aria-label", t("ui.additional_requirements"));
    const actions = modalActions(this);
    const cancel = actions.createEl("button", { text: t("ui.cancel") });
    cancel.addEventListener("click", () => this.close());
    const start = actions.createEl("button", {
      text: t("ui.multi_research_start_0", this.names.length),
      cls: "mod-cta"
    });
    start.addEventListener("click", () => {
      if (this.submitted) return;
      this.submitted = true;
      const request: MultiResearchRequest = {
        requirements: requirements.value.trim(),
        ...(model.value() ? { model: model.value() } : {}),
        ...(style.style() ? { noteStyle: style.style() } : {})
      };
      this.close();
      this.submit(request);
    });
  }

  onClose(): void {
    this.unwatch?.();
    this.unwatch = undefined;
  }
}

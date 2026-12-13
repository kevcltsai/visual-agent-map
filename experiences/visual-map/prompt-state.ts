import { t } from "../../i18n";
import { setIcon } from "obsidian";
import { livingShownValidity } from "./living-node-freshness";
import { livingReasonKey } from "./living-node-state";
import { type MapNode } from "../../map-model";
import { type Note } from "../../repository";
import { aiCardsHidden, isAiCard, splitPrompt, type AiCardStatus } from "./prompt-run";
import { type CardActionContext } from "./card-actions";
import type VisualAgentMapPlugin from "../../main";
import { type CardMarks } from "./card-marks";
import { cardToolbars, type CardToolbar } from "./card-toolbar";
import { type LivingRunControl } from "./living-run";
import { type ResearchStageClock } from "./research-stage-clock";

/** The Prompt chips painted into each card header, so a repaint can remove exactly them. */
const promptChips = new WeakMap<HTMLElement, HTMLElement[]>();

/** What an AI card's state marks need from the map view. */
export interface PromptStateHost {
  plugin(): VisualAgentMapPlugin;
  livingRun(): LivingRunControl;
  researchStageClock(): ResearchStageClock;
  cardMarks(): CardMarks;
  cardToolbar(): CardToolbar;
  whenEditing(action: () => void): void;
  openAiCardPopover(node: MapNode): void;
}

/** What an AI card shows of its state: the star, the question line, the reason, the chips and the header mark. */
export class PromptState {
  constructor(private readonly host: PromptStateHost) {}
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get livingRun(): LivingRunControl {
    return this.host.livingRun();
  }
  private get researchStageClock(): ResearchStageClock {
    return this.host.researchStageClock();
  }
  private get cardMarks(): CardMarks {
    return this.host.cardMarks();
  }
  private get cardToolbar(): CardToolbar {
    return this.host.cardToolbar();
  }
  aiStatusTip(node: MapNode, note: Note, status: AiCardStatus): string {
    if (status === "running") {
      const progress = this.plugin.researchProgress?.get(node.path);
      return progress ? this.researchStageClock.researchStageText(progress) : t("ui.ai_running");
    }
    const lines = [t(`ui.ai_card_status_${status}`)];
    if (note.livingNode?.lastSuccessfulCheck)
      lines.push(t("ui.living_node_last_success") + ": " + note.livingNode.lastSuccessfulCheck);
    if (note.livingNode?.lastAttempt) lines.push(t("ui.living_node_last_attempt") + ": " + note.livingNode.lastAttempt);
    if ((status === "failed" || status === "blocked") && this.livingRun.promptEntryOf(node.id)?.reason)
      lines.push(this.livingRun.promptEntryOf(node.id)!.reason!);
    return lines.join("\n");
  }
  /**
   * What an AI card shows: a grey star before its name, its question (first line) under the name, and one state glyph after the
   * name (none when it is up to date; the lock button takes the place when locked). Safe to call again on the same card.
   */
  paintPromptState(
    card: HTMLElement,
    header: HTMLElement,
    node: MapNode,
    note: Note | undefined,
    toolbarContext?: CardActionContext
  ): void {
    promptChips.get(header)?.forEach(chip => chip.remove());
    promptChips.delete(header);
    delete card.dataset.aiCard;
    if (aiCardsHidden() || !note || !isAiCard(note)) return;
    card.dataset.aiCard = "true";
    const title = card.querySelector<HTMLElement>(".vam-card-title");
    const parts: HTMLElement[] = [];
    const status = this.livingRun.aiStatusOf(node.id) ?? "pending";
    // Failed, blocked or stopped knowledge may also be out of date: both are said.
    const shown: AiCardStatus[] = [status];
    if (
      (status === "failed" || status === "blocked" || status === "stopped") &&
      livingShownValidity(this.livingRun.livingValidity.get(node.id), note.livingNode?.damaged) === "stale"
    )
      shown.push("stale");
    const names: string[] = [t("ui.ai_card"), ...shown.map(each => t(`ui.ai_card_status_${each}`))];
    if (title) {
      const star = createSpan({ cls: "vam-ai-star", attr: { role: "img", "aria-label": t("ui.ai_card") } });
      setIcon(star, "sparkles");
      title.prepend(star);
      parts.push(star);
      if (status === "pending" && note.aiLocked !== true) {
        const glyph = createSpan({ cls: `vam-ai-glyph vam-ai-glyph-${status}` });
        glyph.setAttr("title", this.aiStatusTip(node, note, status));
        title.appendChild(glyph);
        parts.push(glyph);
      }
      let questionLine: HTMLElement | undefined;
      const question =
        splitPrompt(note.prompt)
          .question.split(/\r?\n/)
          .find(line => line.trim()) ?? "";
      if (question) {
        const line = createEl("p", { cls: "vam-ai-question is-clickable", text: question.trim() });
        line.setAttr("title", question.trim());
        line.setAttr("dir", "auto");
        line.addEventListener("pointerdown", event => event.stopPropagation());
        line.addEventListener("dblclick", event => event.stopPropagation());
        line.addEventListener("click", event => {
          event.stopPropagation();
          this.host.whenEditing(() => this.host.openAiCardPopover(node));
        });
        title.after(line);
        parts.push(line);
        questionLine = line;
      }
      const reasonKey = status === "running" ? undefined : livingReasonKey(note.livingNode);
      // A card under trial is skipped by the batch without being stamped, so its skip line lives only in the batch.
      const entry = this.livingRun.promptEntryOf(node.id);
      const reason = reasonKey
        ? t(reasonKey)
        : status !== "running" && entry?.status === "idle" && entry.reason === t("ui.living_node_trial_skipped")
          ? entry.reason
          : undefined;
      if (reason) {
        const line = createEl("p", { cls: "vam-ai-reason", text: reason });
        const code = reasonKey ? note.livingNode?.reasonCode : undefined;
        line.setAttr("title", code ? reason + "\n" + t("ui.living_node_trial_reason_code_0", code) : reason);
        line.setAttr("dir", "auto");
        (questionLine ?? title).after(line);
        parts.push(line);
      }
    }
    // Progress and trouble say so in the header with a mark and words, never by colour alone; done and suggested say nothing
    // here (the lock label takes the place when locked).
    if (status !== "done" && status !== "pending" && (note.aiLocked !== true || status === "skipped")) {
      let anchor = header.querySelector<HTMLElement>(":scope > input");
      for (const each of shown) {
        const chip = createSpan({ cls: `vam-status vam-status-${each}`, text: t(`ui.ai_card_status_${each}`) });
        chip.setAttr("title", this.aiStatusTip(node, note, each));
        if (anchor) anchor.after(chip);
        else header.prepend(chip);
        anchor = chip;
        parts.push(chip);
      }
    }
    // The toolbar's first button follows the state (B08): Run, or Stop while the AI works on the card (the header keeps its
    // own Stop, decision #39).
    const tools = cardToolbars.get(card);
    if (tools) this.cardToolbar.repaintRunTool(tools, node, toolbarContext);
    promptChips.set(header, parts);
    const named = this.cardMarks.cardName(card);
    const state = names.join(", ");
    if (named && !named.endsWith(state)) this.cardMarks.labelCard(card, t("ui.topic_card_label_0_1", named, state));
  }
}

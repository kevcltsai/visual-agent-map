import { type CardMarks } from "./card-marks";
import { runChipClass, runChipParts, type RunButton, type RunChip } from "./card-run-chip";
import { type CardRunState, type CardRunStates } from "./card-run-state";
import { type ResearchStageClock } from "./research-stage-clock";
import { type ResearchStatus } from "./research-status";
import { showsToResearch } from "./topic-kind-shape";
import { type UiParts } from "./ui-parts";
import { type Note } from "../../repository";
import { type MapNode } from "../../map-model";
import { t } from "../../i18n";

export interface CardRunFaceHost {
  states(): Pick<CardRunStates, "noteStatus" | "of">;
  researchStageClock(): Pick<ResearchStageClock, "trackResearchElapsed">;
  researchStatus(): Pick<ResearchStatus, "renderRetryFailedButton" | "renderOtherProviderButton">;
  uiParts(): Pick<UiParts, "button">;
  cardMarks(): Pick<CardMarks, "labelCard">;
  kindOf(id: string): Parameters<typeof showsToResearch>[0];
  retrySynthesis(node: MapNode): void;
  discardSynthesis(node: MapNode): void;
}

/** Draws on the map's card what card-run-state.ts says of the AI work on it: the statuses, and the stop, resend and retry buttons. */
export class CardRunFace {
  constructor(private readonly host: CardRunFaceHost) {}

  /** The status that stands first in the header. */
  paintStatus(header: HTMLElement, { first, slow }: CardRunState): void {
    if (first) this.paintChip(header, first);
    if (slow) header.createSpan({ cls: "vam-status vam-research-slow", text: slow });
  }
  /** The card's name for a screen reader; its status is part of it only where the card shows what there is to research. */
  nameCard(card: HTMLElement, node: MapNode, note: Note, status: string): void {
    const named = showsToResearch(this.host.kindOf(node.id), note.status);
    this.host.cardMarks().labelCard(card, named ? t("ui.topic_card_label_0_1", note.title, status) : note.title);
  }
  private paintChip(header: HTMLElement, mark: RunChip): HTMLElement {
    const { research, title } = mark;
    const chip = header.createSpan({ cls: runChipClass(mark), ...(research ? {} : { text: mark.text }) });
    if (title !== undefined) chip.setAttr("title", title);
    if (mark.live) chip.setAttr("role", "status");
    if (!research) return chip;
    // Not a live region: this card is rebuilt on every render. Stage changes go through the view's announcer.
    for (const { cls, text } of runChipParts(mark)) {
      const part = chip.createSpan({ cls, text });
      if (cls === "vam-research-stage") part.setAttr("title", text);
      if (cls !== "vam-research-elapsed") continue;
      part.setAttr("aria-hidden", "true");
      this.host.researchStageClock().trackResearchElapsed(part, research.startedAt);
    }
    return chip;
  }
  /** What follows in the header, and what starts a run that ended once more, in the card's toolbar. */
  paintRuns(node: MapNode, header: HTMLElement, tools: HTMLElement, { marks, again }: CardRunState): void {
    for (const mark of marks) {
      if (mark.kind === "chip") this.paintChip(header, mark);
      else this.paintButton(header, mark);
    }
    const { batch, otherProvider, synthesis } = again;
    if (batch?.failures.length) this.host.researchStatus().renderRetryFailedButton(tools, node.path, batch);
    if (otherProvider) this.host.researchStatus().renderOtherProviderButton(tools, [node]);
    if (synthesis) {
      this.host.uiParts().button(tools, t("ui.try_again"), () => this.host.retrySynthesis(node));
      this.host.uiParts().button(tools, t("ui.discard_synthesis"), () => this.host.discardSynthesis(node));
    }
    // The overview title makes room under a Stop button: the card says whether it shows one.
    header.parentElement?.toggleClass(
      "has-run-stop",
      marks.some(({ kind }) => kind === "stop")
    );
  }
  private paintButton(header: HTMLElement, { kind, text, press }: RunButton): void {
    this.host
      .uiParts()
      .button(header, text, press)
      .addClass(kind === "stop" ? "vam-node-stop" : "vam-node-resend");
  }
  /** The note of a card that stays as it is drawn was written: its status alone is drawn anew. */
  refreshStatus(card: HTMLElement, node: MapNode, note: Note): void {
    const { first, said } = this.host.states().noteStatus(note);
    const header = card.querySelector<HTMLElement>(".vam-node-header");
    const drawn = card.querySelector<HTMLElement>(".vam-node-header > .vam-status:not(.vam-aim-question-status)");
    card.dataset.status = note.status;
    this.nameCard(card, node, note, said);
    // The charts come after the note is written: their stage and its time stay.
    if (drawn && this.host.states().of(node).research) return;
    if (!first) drawn?.remove();
    else if (drawn) {
      drawn.className = runChipClass(first);
      drawn.setText(first.text);
    } else if (header) {
      const chip = this.paintChip(header, first);
      if (header.firstChild && header.firstChild !== chip) header.insertBefore(chip, header.firstChild);
    }
  }
}

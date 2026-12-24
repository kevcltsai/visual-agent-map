import { Notice } from "obsidian";
import type VisualAgentMapPlugin from "../../main";
import { mapChatLanguageSources, outputLanguageForMap } from "../../core/content-language";
import { errorMessage } from "../../core/error-message";
import { renderBackgroundStatus } from "../../ui/background-run";
import type { MapNode } from "../../map-model";
import { t } from "../../i18n";
import type { CardRuns } from "./card-runs";
import type { CardTaskContext } from "./card-task-context";
import { drawnOnce, type HeldRepaints } from "./chat-write-batch";
import type { MapChatPanel } from "./map-chat";
import type { ChatChainRun } from "./map-chat-chain-run";
import type { MapSession } from "./session/map-session";
import type { MapWrite } from "./map-write";
import type { ChatReplyStep } from "./merge-drafts";
import type { MapChatTurnRecord } from "./map-chat-turn-record";
import { CONCLUDE_MIN_NEW, ParentConclusions } from "./parent-conclusions";
import type { RunAvailability } from "./run-availability";

/** What writing the upper cards' sentences needs of the map view. */
export interface ConcludeMapHost {
  plugin(): VisualAgentMapPlugin;
  session(): MapSession;
  closed(): boolean;
  /** Still this open map in this view (see MapQueue.captureBackgroundSession). */
  captureSession(): () => boolean;
  chat(): MapChatPanel | null;
  /** The chat works on the map (a reply, its actions, a continuation). */
  chatBusy(): boolean;
  replyStep(): ChatReplyStep | undefined;
  runAvailability(): RunAvailability;
  cardContext(): CardTaskContext;
  cardRuns(): CardRuns;
  mapWrite(): MapWrite;
  /** The record of the chat's last turn. */
  lastRecord(): MapChatTurnRecord | null;
  onTab(node: MapNode): boolean;
  repaints(): HeldRepaints;
  updateHistoryButtons(): void;
}

/** When the sentences of the cards with cards under them are written (parent-conclusions.ts says how), and what the user is told. */
export class ConcludeMap {
  readonly sentences: ParentConclusions;
  constructor(private readonly host: ConcludeMapHost) {
    const runs = () => host.runAvailability();
    this.sentences = new ParentConclusions({
      session: () => host.session(),
      aiCalls: () => host.plugin().aiCalls,
      captureSession: () => host.captureSession(),
      chatBusy: () => host.chatBusy(),
      mutate: work => host.plugin().mutate(work),
      freshNotesOf: ids => runs().freshNotesOf(ids),
      noteChange: (node, patch, sink) => host.mapWrite().noteChange(node, patch, sink, true),
      held: node =>
        host.cardRuns().holds(node, "write") || runs().isMerging(node.id) || runs().treeRunActive() || host.onTab(node),
      locked: (id, fresh) => !!runs().aiLockReason("write", [id], fresh),
      isFinalQuestion: id => host.cardContext().isFinalQuestionId(id),
      language: asked => {
        const { map } = host.session();
        return outputLanguageForMap(map, host.plugin().settings.language, ...mapChatLanguageSources(asked), map?.title);
      },
      usageMapField: () => host.cardContext().usageMapField(),
      updateHistoryButtons: () => host.updateHistoryButtons(),
      drawnOnce: work => drawnOnce(host.repaints(), work),
      runningChanged: () => host.repaints().render()
    });
  }
  /** The chat built a map: its upper cards say what the cards below show. The map is on the screen already and nobody waits for this. */
  newMap(run: ChatChainRun): void {
    if (!this.host.plugin().settings.parentConclusions || run.createdIds.size < CONCLUDE_MIN_NEW) return;
    const answer = run.turn?.assistant;
    const record = this.host.lastRecord();
    void this.sentences
      .run({
        only: new Set(run.createdIds),
        asked: run.message,
        model: run.choice ?? this.host.runAvailability().runChoice(),
        replyStep: this.host.replyStep(),
        label: t("ui.command_parent_conclusions")
      })
      .then(({ written, error }) => {
        // The other sentences are the ones the map came with, and nothing the user asked for is missing: only the log is told.
        if (error) this.failed(error);
        if (!written || !answer || this.host.closed()) return;
        const line = { status: "done" as const, text: t("ui.map_chat_line_parent_conclusions_0", written) };
        this.host.chat()?.appendLines([line], answer);
        record?.relines();
      })
      .catch(error => this.failed(error));
  }
  /** It runs behind the map, so the map says so and has its Stop. */
  renderBar(parent: HTMLElement): void {
    if (!this.sentences.busy) return;
    renderBackgroundStatus(parent, {
      title: t("ui.parent_conclusions_bar"),
      value: "",
      running: true,
      onStop: () => this.sentences.stop(),
      stopLabel: t("ui.map_chat_stop")
    });
  }
  private failed(error: unknown): void {
    this.host.plugin().logs.appendLog("error", `Upper card sentences: ${errorMessage(error)}`);
  }
  private wholeRunning = false;
  /** The same for a map that was there before, when the user asks for it. */
  async wholeMap(): Promise<void> {
    const count = await this.sentences.count();
    if (!count) return void new Notice(t("ui.parent_conclusions_none"));
    // Pressed again while it runs. The step after a new map only reads the new cards, so that one is waited for instead.
    if (this.wholeRunning) return void new Notice(t("ui.parent_conclusions_started_0", count));
    const model = this.host.runAvailability().runChoice();
    await this.host.plugin().confirmAiUsage(model.model, async () => {
      new Notice(t("ui.parent_conclusions_started_0", count));
      const same = this.host.captureSession();
      this.wholeRunning = true;
      try {
        const { written, error, stopped } = await this.sentences.run({
          model,
          label: t("ui.command_parent_conclusions")
        });
        if (!same()) return;
        if (written || !(error || stopped))
          new Notice(written ? t("ui.parent_conclusions_done_0", written) : t("ui.parent_conclusions_none"));
        if (error) throw error;
      } finally {
        this.wholeRunning = false;
      }
    });
  }
}

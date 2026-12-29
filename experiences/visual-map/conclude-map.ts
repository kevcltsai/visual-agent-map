import { Notice } from "obsidian";
import type VisualAgentMapPlugin from "../../main";
import { mapChatLanguageSources, outputLanguageForMap } from "../../core/content-language";
import { errorMessage } from "../../core/error-message";
import { logErrorNotice } from "../../ui/error-notice-log";
import { renderBackgroundStatus } from "../../ui/background-run";
import type { MapNode } from "../../map-model";
import type { NotePatch } from "../../repository";
import { plainNotice, providerReason, rawErrorText } from "../../ai/plain-error";
import { readBookPipeline } from "../../core/book-pipeline/model";
import { takeBooksOf } from "../../core/book-pipeline/books";
import { t, type TranslationKey } from "../../i18n";
import { ChoiceModal } from "../../ui/modals/choice-modal";
import type { AiWriteAnswer } from "./ai-note-write";
import { bookTokensAtLeastOne } from "./book-tokens-text";
import type { CardRuns } from "./card-runs";
import type { CardTaskContext } from "./card-task-context";
import { drawnOnce, type HeldRepaints } from "./chat-write-batch";
import type { MapChatPanel } from "./map-chat";
import type { MapChatLine } from "./map-chat-types";
import type { MadeMap } from "./chat-turns";
import { errorNotice } from "./note-style-picker";
import type { MapSession } from "./session/map-session";
import type { MapWrite } from "./map-write";
import type { NoteWriteRecord } from "./note-write-record";
import {
  BackgroundCardWrites,
  type BackgroundCardWritesHost,
  type BackgroundRunResult,
  type GuardedCardWrite
} from "./background-card-writes";
import { CONCLUDE_MIN_NEW, ParentConclusions, type MadeCardsHost } from "./parent-conclusions";
import { QuickPoints, type PointsPlan, type PointsScope } from "./quick-points";
import type { RunAvailability } from "./run-availability";

/** What a step behind the map did not finish, why, that no card lost anything, and how to run it again. */
const unfinished = (label: TranslationKey, error: unknown): string =>
  t("ui.conclude_unfinished_0_1", t(label), providerReason(rawErrorText(error)) || plainNotice(error));

/** That line of the chat, whatever the reason in it: the reason is its last word in every language. */
const isUnfinished =
  (label: TranslationKey) =>
  (line: MapChatLine): boolean =>
    line.status === "failed" && line.text.startsWith(t("ui.conclude_unfinished_0_1", t(label), "").trimEnd());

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
  runAvailability(): RunAvailability;
  cardContext(): CardTaskContext;
  cardRuns(): CardRuns;
  mapWrite(): MapWrite;
  noteRecord(): Pick<NoteWriteRecord, "writer">;
  onTab(node: MapNode): boolean;
  repaints(): HeldRepaints;
  updateHistoryButtons(): void;
}

/**
 * What is written into the cards behind a finished map, and what the user is told: the points beside the sentence of every new card
 * (quick-points.ts), and the sentences of the cards with cards under them (parent-conclusions.ts).
 */
export class ConcludeMap {
  readonly sentences: BackgroundCardWrites<PointsScope>;
  readonly points: BackgroundCardWrites<PointsScope>;
  private readonly upperCards: ParentConclusions;
  private readonly quickPoints: QuickPoints;
  constructor(private readonly host: ConcludeMapHost) {
    const runs = () => host.runAvailability();
    const map = () => host.session().map;
    const freshNotesOf = (ids: readonly string[]) => runs().freshNotesOf(ids);
    const cards: MadeCardsHost = {
      map,
      aiCalls: () => host.plugin().aiCalls,
      freshNotesOf,
      held: node =>
        host.cardRuns().holds(node, "write") || runs().isMerging(node.id) || runs().treeRunActive() || host.onTab(node),
      locked: (id, fresh) => !!runs().aiLockReason("write", [id], fresh),
      bookAtWork: id => {
        const { path } = host.session();
        return host.plugin().bookPipelineRuns.isRunning(path) || runs().bookLock([id]).ai;
      },
      isFinalQuestion: id => host.cardContext().isFinalQuestionId(id),
      language: asked => {
        const { map } = host.session();
        return outputLanguageForMap(map, host.plugin().settings.language, ...mapChatLanguageSources(asked), map?.title);
      },
      usageMapField: () => host.cardContext().usageMapField()
    };
    const writes: BackgroundCardWritesHost = {
      map,
      history: () => host.session().history,
      captureSession: () => host.captureSession(),
      chatBusy: () => host.chatBusy(),
      mutate: work => host.plugin().mutate(work),
      freshNotesOf,
      write: change => this.write(change),
      updateHistoryButtons: () => host.updateHistoryButtons(),
      drawnOnce: work => drawnOnce(host.repaints(), work),
      runningChanged: () => host.repaints().render()
    };
    this.upperCards = new ParentConclusions(cards);
    this.quickPoints = new QuickPoints(cards);
    this.sentences = new BackgroundCardWrites(writes, this.upperCards);
    this.points = new BackgroundCardWrites(writes, this.quickPoints);
  }
  /** One card, through the one way an AI result goes into a note, with the undo a change of a card on the map has. */
  private async write({ node, read, patch, stopped, sink }: GuardedCardWrite): Promise<AiWriteAnswer> {
    const session = this.host.session();
    session.assertWritable(node.path);
    let made: NotePatch | null = null;
    return this.host.noteRecord().writer.write({
      path: node.path,
      map: session.map ?? undefined,
      read,
      // `patch` looks at the note as it is now and says itself whether it still is the card the AI was asked about.
      version: () => "",
      stopped,
      inQueue: true,
      // As every change of the map in this window: the other windows keep theirs, and an undo there refuses on the text.
      keepsOtherHistories: true,
      content: now => {
        made = patch(now);
        return made ? { patch: made } : undefined;
      },
      written: ({ before, after }) => this.host.mapWrite().noteChanged(node, made!, before, after, sink)
    });
  }
  /** The chat made cards. They are on the screen already and nobody waits for what is written here; each group shows as it comes. */
  newMap(made: MadeMap): void {
    void (async () => {
      const { settings } = this.host.plugin();
      // The points stand beside the sentence, so a sentence that is written anew comes first.
      if (settings.parentConclusions && made.run.createdIds.size >= CONCLUDE_MIN_NEW)
        await this.behind(
          made,
          this.sentences,
          "ui.command_parent_conclusions",
          "ui.map_chat_line_parent_conclusions_0"
        );
      if (settings.quickPoints)
        await this.behind(made, this.points, "ui.command_quick_points", "ui.map_chat_line_quick_points_0");
    })().catch(error => this.failed(error));
  }
  /**
   * A run of the picture book on this map, begun at `since`, is over. A book it finished gets its points, as the cards of a new map do. In
   * a book that was finished before, only a chapter that had such points and whose text is another now: the others would spend tokens nobody
   * was asked about.
   */
  bookWritten(path: string, since: number): void {
    const label = "ui.command_quick_points";
    const same = this.host.captureSession();
    void (async () => {
      const plugin = this.host.plugin();
      if (!plugin.settings.quickPoints || this.host.session().path !== path) return;
      const saved = await plugin.repo.readMap(path);
      const { map } = this.host.session();
      if (!same() || saved.id !== map?.id) return;
      // The view may hold the book as it was before the last write of the run.
      takeBooksOf(map, saved);
      const read = readBookPipeline(map);
      if (read.kind !== "usable" || read.data.phase !== "done" || read.data.status === "stopped") return;
      const { cleared, error } = await this.points.run(
        { only: new Set(read.data.order), model: this.host.runAvailability().runChoice(), label: t(label) },
        Date.parse(read.data.phaseStartedAt) >= since ? "texts" : "again"
      );
      // Nobody pressed for it, and a card lost something: it is said here too.
      if (cleared && same()) new Notice(t("ui.quick_points_cleared_0", cleared));
      if (!error) return;
      this.failed(error);
      if (same()) new Notice(unfinished(label, error), 12000);
    })().catch(error => this.failed(error));
  }
  private async behind(
    { run, record, replyStep }: MadeMap,
    writer: BackgroundCardWrites<PointsScope>,
    label: TranslationKey,
    line: TranslationKey
  ): Promise<void> {
    const answer = run.turn?.assistant;
    const { written, error } = await writer.run({
      only: new Set(run.createdIds),
      asked: run.message,
      model: run.choice ?? this.host.runAvailability().runChoice(),
      replyStep,
      label: t(label)
    });
    if (error) this.failed(error);
    if (!answer || this.host.closed()) return;
    const lines: MapChatLine[] = [];
    if (written) lines.push({ status: "done", text: t(line, written) });
    if (error) lines.push({ status: "failed", text: unfinished(label, error) });
    if (!lines.length) return;
    if (error) answer.relines = () => record?.relines();
    this.host.chat()?.appendLines(lines, answer);
    record?.relines();
  }
  /** Run again without a failure: the chat no longer says that it is still to be done. */
  private finished(label: TranslationKey): void {
    this.host.chat()?.dropLines(isUnfinished(label));
  }
  /** It runs behind the map, so the map says so and has its Stop. */
  renderBar(parent: HTMLElement): void {
    const bar = (writer: BackgroundCardWrites<PointsScope>, title: string): void => {
      if (!writer.busy) return;
      renderBackgroundStatus(parent, {
        title,
        value: "",
        running: true,
        onStop: () => writer.stop(),
        stopLabel: t("ui.map_chat_stop")
      });
    };
    bar(this.sentences, t("ui.parent_conclusions_bar"));
    bar(this.points, t("ui.quick_points_bar"));
  }
  private failed(error: unknown): void {
    this.host.plugin().logs.appendLog("error", `Cards of a new map: ${errorMessage(error)}`);
  }
  private readonly wholeRunning = new Set<object>();
  /** The user asked for one of the two on a map that was there before. */
  asked(points: boolean): void {
    void (points ? this.wholeMapPoints() : this.wholeMap()).catch(errorNotice);
  }
  async wholeMap(): Promise<void> {
    const count = await this.upperCards.count();
    return this.whole(this.sentences, count, "ui.command_parent_conclusions", {
      none: t("ui.parent_conclusions_none"),
      started: count => t("ui.parent_conclusions_started_0", count),
      done: count => t("ui.parent_conclusions_done_0", count)
    });
  }
  async wholeMapPoints(): Promise<void> {
    const plan = await this.quickPoints.plan();
    const say = {
      none: t("ui.quick_points_none"),
      started: (count: number) => t("ui.quick_points_started_0", count),
      done: (count: number) => t("ui.quick_points_done_0", count),
      nothing: t("ui.quick_points_nothing")
    };
    const run = (count: number, scope: PointsScope) =>
      this.whole(this.points, count, "ui.command_quick_points", say, scope);
    // "new" reads no text, also when one could be read by the time it runs: nobody was told about it.
    if (!plan.texts || this.wholeRunning.has(this.points)) return run(plan.cards, "new");
    const same = this.host.captureSession();
    this.ask(plan, () => {
      if (same()) void run(plan.cards, "all").catch(errorNotice);
    });
  }
  /** Reading whole texts costs far more than the points of a new card: the user is told how much, and presses. */
  ask({ cards, texts, calls, tokens }: PointsPlan, go: () => void): void {
    const cost = t("ui.quick_points_ask_0_1_2_3", cards, texts, calls, bookTokensAtLeastOne(tokens));
    new ChoiceModal(this.host.plugin().app, t("ui.command_quick_points"), cost, [
      { label: t("ui.quick_points_ask_go"), action: go }
    ]).open();
  }
  private async whole(
    writer: BackgroundCardWrites<PointsScope>,
    count: number,
    label: TranslationKey,
    say: { none: string; started: (count: number) => string; done: (count: number) => string; nothing?: string },
    scope: PointsScope = "new"
  ): Promise<void> {
    if (!count) {
      this.finished(label);
      return void new Notice(say.none);
    }
    // Pressed again while it runs. The step after a new map only reads the new cards, so that one is waited for instead.
    if (this.wholeRunning.has(writer)) return void new Notice(say.started(count));
    const model = this.host.runAvailability().runChoice();
    await this.host.plugin().confirmAiUsage(model.model, async () => {
      new Notice(say.started(count));
      const same = this.host.captureSession();
      this.wholeRunning.add(writer);
      try {
        const { written, cleared, error, stopped }: BackgroundRunResult = await writer.run(
          { model, label: t(label) },
          scope
        );
        if (!same()) return;
        if (!error && !stopped) this.finished(label);
        if (cleared) new Notice(t("ui.quick_points_cleared_0", cleared));
        if (written || !(error || stopped || cleared))
          new Notice(written ? say.done(written) : (say.nothing ?? say.none));
        if (error) {
          logErrorNotice(error);
          new Notice(unfinished(label, error), 12000);
        }
      } finally {
        this.wholeRunning.delete(writer);
      }
    });
  }
}

import { movedPaths } from "../../core/moved-paths";
import { Notice } from "obsidian";
import type VisualAgentMapPlugin from "../../main";
import { mapChatLanguageSources, outputLanguageForMap } from "../../core/content-language";
import { errorMessage } from "../../core/error-message";
import { logErrorNotice } from "../../ui/error-notice-log";
import { renderBackgroundStatus } from "../../ui/background-run";
import { runBox } from "./run-box";
import type { MapNode } from "../../map-model";
import { plainNotice, providerReason, rawErrorText } from "../../ai/plain-error";
import { readBookPipeline } from "../../core/book-pipeline/model";
import { takeBooksOf } from "../../core/book-pipeline/books";
import { t, type TranslationKey } from "../../i18n";
import { ChoiceModal } from "../../ui/modals/choice-modal";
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
import type { TreeAlignment } from "./tree-alignment";
import {
  CONCLUDE_MIN_NEW,
  ParentConclusions,
  type ConcludeResult,
  type ParentConclusionsHost
} from "./parent-conclusions";
import { QuickPoints, type PointsPlan, type PointsScope } from "./quick-points";
import type { ResearchStageClock } from "./research-stage-clock";
import type { RunAvailability } from "./run-availability";
import type { TopicSelection } from "./topic-selection";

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
  treeAlignment(): Pick<TreeAlignment, "followSummaries" | "followInUndo">;
  onTab(node: MapNode): boolean;
  repaints(): HeldRepaints;
  selection(): Pick<TopicSelection, "state">;
  updateHistoryButtons(): void;
}

type BarClock = Pick<ResearchStageClock, "trackText" | "tickTexts">;

/** One way to run the points that the user may choose. */
export interface PointsOffer {
  label: string;
  plan: PointsPlan;
  go: () => void;
}

/**
 * What is written into the cards behind a finished map, and what the user is told: the points beside the sentence of every new card
 * (quick-points.ts), and the sentences of the cards with cards under them (parent-conclusions.ts).
 */
export class ConcludeMap {
  readonly sentences: ParentConclusions;
  readonly points: QuickPoints;
  /** What keeps the seconds of the bar going; there once the bar was drawn. */
  private clock?: BarClock;
  constructor(private readonly host: ConcludeMapHost) {
    const runs = () => host.runAvailability();
    const writes: ParentConclusionsHost = {
      session: () => host.session(),
      aiCalls: () => host.plugin().aiCalls,
      captureSession: () => host.captureSession(),
      chatBusy: () => host.chatBusy(),
      mutate: work => host.plugin().mutate(work),
      freshNotesOf: ids => runs().freshNotesOf(ids),
      noteChange: (node, patch, sink, read) =>
        host.mapWrite().noteChange(node, patch, sink, true, undefined, undefined, read),
      pointsChanged: async (step, changes) => {
        const { map } = host.session();
        if (!map) return step;
        await host.treeAlignment().followSummaries(map, changes);
        return host.treeAlignment().followInUndo(step, map, changes);
      },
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
      usageMapField: () => host.cardContext().usageMapField(),
      updateHistoryButtons: () => host.updateHistoryButtons(),
      drawnOnce: work => drawnOnce(host.repaints(), work),
      runningChanged: () => host.repaints().render(),
      progressed: () => this.clock?.tickTexts()
    };
    this.sentences = new ParentConclusions(writes);
    this.points = new QuickPoints(writes);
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
      if (!plugin.settings.quickPoints || !movedPaths.same(this.host.session().path, path)) return;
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
    writer: ParentConclusions | QuickPoints,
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
  renderBar(parent: HTMLElement, clock: BarClock): void {
    this.clock = clock;
    const bar = (writer: ParentConclusions | QuickPoints, title: string): void => {
      if (!writer.busy) return;
      renderBackgroundStatus(runBox(parent, writer === this.points ? "points" : "parents", "runs"), {
        title,
        value: "",
        running: true,
        detail: el => this.renderProgress(el, writer),
        onStop: () => writer.stop(),
        stopLabel: t("ui.map_chat_stop")
      });
    };
    bar(this.sentences, t("ui.parent_conclusions_bar"));
    bar(this.points, t("ui.quick_points_bar"));
  }
  private renderProgress(bar: HTMLElement, writer: ParentConclusions | QuickPoints): void {
    const words = (): string => writer.progress?.words() ?? "";
    bar.addClass("has-run-progress");
    // Hidden from screen readers: the bar is a live region, and these words change every second.
    const line = bar.createSpan({ cls: "vam-run-progress", text: words(), attr: { "aria-hidden": "true" } });
    this.clock?.trackText(line, words);
  }
  private failed(error: unknown): void {
    this.host.plugin().logs.appendLog("error", `Cards of a new map: ${errorMessage(error)}`);
  }
  /** What runs for the whole map, with the number of cards its start named. */
  private readonly wholeRunning = new Map<object, number>();
  /** The user asked for one of the two on a map that was there before. */
  asked(points: boolean): void {
    void (points ? this.wholeMapPoints() : this.wholeMap()).catch(errorNotice);
  }
  async wholeMap(): Promise<void> {
    const count = await this.sentences.count();
    return this.whole(this.sentences, count, "ui.command_parent_conclusions", {
      none: t("ui.parent_conclusions_none"),
      started: count => t("ui.parent_conclusions_started_0", count),
      done: count => t("ui.parent_conclusions_done_0", count)
    });
  }
  async wholeMapPoints(): Promise<void> {
    const plan = await this.points.plan();
    const say = {
      none: t("ui.quick_points_none"),
      started: (count: number) => t("ui.quick_points_started_0", count),
      done: (count: number) => t("ui.quick_points_done_0", count),
      nothing: t("ui.quick_points_nothing")
    };
    const run = (count: number, scope: PointsScope, only?: ReadonlySet<string>) =>
      this.whole(this.points, count, "ui.command_quick_points", say, scope, only);
    // "new" reads no text, also when one could be read by the time it runs: nobody was told about it.
    if (this.wholeRunning.has(this.points)) return run(plan.cards, "new");
    const same = this.host.captureSession();
    const go = (cards: number, scope: PointsScope, only?: ReadonlySet<string>) => (): void => {
      if (same()) void run(cards, scope, only).catch(errorNotice);
    };
    const every = await this.points.plan("rewrite");
    const { selected, multiSelected } = this.host.selection().state;
    const picked = new Set([...multiSelected, ...(selected ? [selected] : [])]);
    const some = picked.size ? await this.points.plan("rewrite", picked) : null;
    if (!every.old) return plan.texts ? this.ask(plan, go(plan.cards, "all")) : run(plan.cards, "new");
    this.askWhich(
      [
        ...(some?.cards && some.cards < every.cards
          ? [{ label: t("ui.quick_points_picked_0", some.cards), plan: some, go: go(some.cards, "rewrite", picked) }]
          : []),
        ...(plan.cards ? [{ label: t("ui.quick_points_missing_0", plan.cards), plan, go: go(plan.cards, "all") }] : []),
        { label: t("ui.quick_points_every_0", every.cards), plan: every, go: go(every.cards, "rewrite") }
      ],
      every.theirs
    );
  }
  /** Some cards show sentences that were not written as points: which of them give way is the user's to say, with what each choice uses. */
  askWhich(offers: readonly PointsOffer[], theirs: number): void {
    new ChoiceModal(
      this.host.plugin().app,
      t("ui.command_quick_points"),
      [t("ui.quick_points_which"), ...(theirs ? [t("ui.quick_points_theirs_0", theirs)] : [])].join(" "),
      offers.map(({ label, plan, go }) => ({
        label,
        description: t("ui.quick_points_offer_0_1_2", plan.old, plan.calls, bookTokensAtLeastOne(plan.tokens)),
        buttonLabel: t("ui.quick_points_ask_go"),
        action: go
      }))
    ).open();
  }
  /** Reading whole texts costs far more than the points of a new card: the user is told how much, and presses. */
  ask({ cards, texts, calls, tokens }: PointsPlan, go: () => void): void {
    const cost = t("ui.quick_points_ask_0_1_2_3", cards, texts, calls, bookTokensAtLeastOne(tokens));
    new ChoiceModal(this.host.plugin().app, t("ui.command_quick_points"), cost, [
      { label: t("ui.quick_points_ask_go"), action: go }
    ]).open();
  }
  private async whole(
    writer: ParentConclusions | QuickPoints,
    count: number,
    label: TranslationKey,
    say: { none: string; started: (count: number) => string; done: (count: number) => string; nothing?: string },
    scope: PointsScope = "new",
    only?: ReadonlySet<string>
  ): Promise<void> {
    // Pressed again while it runs: the number on its line, also once few or none are left to ask. The step after a new map only reads
    // the new cards, so that one is waited for instead.
    const asked = this.wholeRunning.get(writer);
    if (asked !== undefined) return void new Notice(say.started(writer.progress?.total || asked));
    if (!count) {
      this.finished(label);
      return void new Notice(say.none);
    }
    const model = this.host.runAvailability().runChoice();
    await this.host.plugin().confirmAiUsage(model.model, async () => {
      new Notice(say.started(count));
      const same = this.host.captureSession();
      this.wholeRunning.set(writer, count);
      try {
        const { written, cleared, error, stopped }: ConcludeResult = await writer.run(
          { model, label: t(label), ...(only ? { only } : {}) },
          scope
        );
        if (!same()) return;
        // Only some of the cards were asked for: the others may still have none.
        if (!error && !stopped && !only) this.finished(label);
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

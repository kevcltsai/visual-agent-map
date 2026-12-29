// What AI work on a card says of itself, answered in one place: what runs, its step, stage and time, that it is slow, why it failed,
// which of it stands first, and what its stop, resend and report buttons do. card-runs.ts knows which work holds a card; the map's
// card (card-run-face.ts), 「閱讀」 (levels/) and the chat window draw what this says. No DOM. tests/steps-card-run-state.cjs pins it.
import { t, topicStatusLabel } from "../../i18n";
import type { MapNode } from "../../map-model";
import { isPlaceholder, type Note } from "../../repository";
import { cardFailure } from "../../ai/plain-error";
import type { CardRunShown, RunButton, RunChip } from "./card-run-chip";
import type { CardRuns } from "./card-runs";
import type { CardStage } from "./chat-live-stage";
import type { ExpansionBatchState } from "./expansion-batch";
import type { ResearchProgress } from "./research-progress";
import type { ResearchStageClock } from "./research-stage-clock";
import type { MapSession } from "./session/map-session";
import type VisualAgentMapPlugin from "../../main";

export interface CardRunStateHost {
  session(): Pick<MapSession, "map" | "notes" | "path">;
  plugin(): Pick<
    VisualAgentMapPlugin,
    "topicRuns" | "expansionBatches" | "expansionCoordinator" | "settings" | "abortChartJobs"
  > & {
    researchProgress?: { get(path: string): ResearchProgress | undefined };
    feedback?: { available: boolean; report(raw: string): void };
  };
  cardRuns(): Pick<CardRuns, "has" | "holds" | "headerStop">;
  /** The words of a research. */
  words(): Pick<ResearchStageClock, "researchStageText" | "researchStepText" | "withStep" | "researchElapsedText">;
  batchWords(counts: string, batch: ExpansionBatchState, current?: string): string;
  nodeById(id: string): MapNode | undefined;
  /** Its note is not read yet. */
  loading(node: MapNode): boolean;
  /** Topic selection is on: a card offers nothing of its synthesis then. */
  picking(): boolean;
  /** Who the synthesis state is kept for. */
  runOwner(): object;
}

export interface CardFailure {
  reasons: readonly string[];
  technical: readonly string[];
}

/** What a research shows where the summary stands: the summary being written, which nothing has saved yet, or where it looks. */
export type InsteadOfSummary = { kind: "preview"; text: string } | { kind: "sources"; progress: ResearchProgress };

export interface CardRunState {
  /** What the card's frame says: work runs on it, or it waits for its turn. */
  frame: "running" | "queued" | null;
  /** The research that runs on it. */
  research: ResearchProgress | undefined;
  instead: InsteadOfSummary | null;
  /** The status that stands before everything else; null when there is nothing to say. */
  first: RunChip | null;
  /** The status in words, also where no chip says it: for the card's name. */
  said: string;
  slow: string;
  /** What follows in the header, in this order. */
  marks: ReadonlyArray<RunChip | RunButton>;
  failure: CardFailure;
  /** A run that has ended and can be started again from here. */
  again: { batch?: ExpansionBatchState; otherProvider: boolean; synthesis: boolean };
}

/**
 * Whether a card lists the searches and pages of its running research: only before the answer preview arrives, and only on a card
 * with no summary of its own to show (a stored summary stays as it is).
 */
function showsSources(
  progress: ResearchProgress | undefined,
  note: Pick<Note, "summary"> | undefined
): progress is ResearchProgress {
  return (
    !!progress &&
    progress.stage !== "charts" &&
    !progress.preview?.summary &&
    !!(progress.sources?.length || (progress.stage === "searching" && progress.query)) &&
    (!note || !note.summary.trim() || isPlaceholder(note.summary))
  );
}

const chip = (state: string, text: string, more?: Partial<RunChip>): RunChip => ({
  kind: "chip",
  state,
  text,
  ...more
});

export class CardRunStates {
  constructor(private readonly host: CardRunStateHost) {}

  of(node: MapNode): CardRunState {
    const { host } = this;
    const plugin = host.plugin(),
      runs = host.cardRuns();
    const loading = host.loading(node);
    const note = this.noteOf(node);
    const research = plugin.researchProgress?.get(node.path);
    const active = runs.holds(node, "paint"),
      queued = runs.has(node, "queued"),
      merging = runs.has(node, "merge");
    const batch = plugin.expansionBatches.get(node.path);
    const synthesis = this.synthesisOf(node);
    const { first, said } = research
      ? this.researching(node, research)
      : this.standing(note, { active, queued, merging });
    return {
      frame: active ? "running" : queued ? "queued" : null,
      research,
      instead: this.instead(node),
      first: loading ? null : first,
      said,
      slow: research?.slow && !loading ? t("ui.research_slow_waiting") : "",
      marks: [
        ...(batch ? this.batchMarks(node, batch) : []),
        ...this.runButtons(node, research),
        ...(synthesis ? this.synthesisMarks(node, synthesis) : [])
      ],
      failure: this.failureOf(node.path, note, batch),
      again: {
        ...(batch ? { batch } : {}),
        // A provider error (quota, login, unavailable model) offers one retry on the other provider.
        otherProvider: note?.status === "error" && !host.picking() && !active && !queued && !research && !merging,
        synthesis: !!synthesis && synthesis.state !== "running"
      }
    };
  }

  /** The one status and the buttons a card shows where it has no room for all of them. */
  shown(id: string): CardRunShown | null {
    const node = this.host.nodeById(id);
    if (!node) return null;
    const { first, slow, marks, failure } = this.of(node);
    const chips = [first, ...marks].filter((mark): mark is RunChip => mark?.kind === "chip");
    const button = (kind: RunButton["kind"]) => marks.find((mark): mark is RunButton => mark.kind === kind);
    const failed = failure.reasons.join("\n");
    const has = (...states: string[]) => chips.some(({ state }) => states.includes(state));
    return {
      chip: chips[0] ?? null,
      slow,
      stop: button("stop"),
      resend: button("resend"),
      failed,
      report: this.reportOf(failure),
      urgent: failed || has("error") ? "failed" : has("running", "queued") ? "running" : null
    };
  }

  /** What the card says of its research, for the chat window, whose line is short: no search words and no note style. Null while none runs. */
  stage(id: string): CardStage | null {
    const card = this.host.nodeById(id);
    if (!card) return null;
    const progress = this.host.plugin().researchProgress?.get(card.path);
    if (!progress)
      return this.host.cardRuns().has(card, "queued")
        ? { text: t("ui.research_queued"), pages: 0, startedAt: Date.now() }
        : null;
    const { pages = 0, startedAt, slow, resend } = progress;
    const text = this.host.words().researchStageText({ ...progress, style: undefined }, false);
    return { text, pages, startedAt, slow, resend };
  }

  /** The status of a note on which nothing runs. A topic to research and a researched one have nothing to say, so they earn no chip. */
  noteStatus(note: Pick<Note, "status">): { first: RunChip | null; said: string } {
    const { status } = note;
    const said =
      status === "completed" ? t("ui.researched") : topicStatusLabel(status, this.host.plugin().settings.language);
    return { first: status === "idea" || status === "completed" ? null : chip(status, said), said };
  }

  /** What the report button of a failed card does. */
  reportOf({ reasons, technical }: CardFailure): (() => void) | undefined {
    const { feedback } = this.host.plugin();
    if (!reasons.length || !feedback?.available) return undefined;
    return () => feedback.report(technical.join("\n\n") || reasons[0]);
  }

  /** What a research shows where the summary of the card stands; null: its own summary. */
  instead(node: MapNode): InsteadOfSummary | null {
    const progress = this.host.plugin().researchProgress?.get(node.path);
    if (progress?.preview?.summary) return { kind: "preview", text: progress.preview.summary };
    return showsSources(progress, this.noteOf(node)) ? { kind: "sources", progress } : null;
  }
  /** The stage of the research on it, for a chip that stays as it is drawn. */
  stageText(node: MapNode, progress: ResearchProgress): string {
    // A card that lists its searches shows the query there, not in the chip.
    return this.host.words().researchStageText(progress, !showsSources(progress, this.noteOf(node)));
  }
  private noteOf(node: MapNode): Note | undefined {
    return this.host.loading(node) ? undefined : this.host.session().notes.get(node.id);
  }

  private standing(
    note: Note | undefined,
    { active, queued, merging }: { active: boolean; queued: boolean; merging: boolean }
  ): { first: RunChip | null; said: string } {
    if (active) {
      const said = t(merging ? "ui.merging" : "ui.ai_running");
      return { first: chip("running", said, { live: true }), said };
    }
    if (queued) return { first: chip("queued", t("ui.research_queued")), said: t("ui.research_queued") };
    if (note) return this.noteStatus(note);
    return { first: chip("error", t("ui.note_missing")), said: t("ui.note_missing") };
  }

  private researching(node: MapNode, research: ResearchProgress): { first: RunChip; said: string } {
    const words = this.host.words();
    const stage = this.stageText(node, research);
    const step = words.researchStepText(research);
    const elapsed = words.researchElapsedText(research.startedAt);
    const parts = { step, stage, elapsed, startedAt: research.startedAt };
    return {
      first: chip("running", `${step}${stage}${elapsed}`, { research: parts }),
      said: words.withStep(research, stage)
    };
  }

  private batchMarks(node: MapNode, batch: ExpansionBatchState): Array<RunChip | RunButton> {
    const { host } = this;
    const { map, notes } = host.session();
    const running = batch.status === "running";
    const currentNode = batch.currentPath ? map?.nodes.find(item => item.path === batch.currentPath) : undefined;
    const current = currentNode ? notes.get(currentNode.id)?.title : undefined;
    const label = host.batchWords(
      t("ui.shallow_research_counts", batch.succeeded, batch.total),
      batch,
      current ? t("ui.shallow_research_current", current) : undefined
    );
    const marks: Array<RunChip | RunButton> = [];
    // A batch that finished without a failure says nothing: the card face carries no success label.
    if (running || batch.failures.length) marks.push(chip(running ? "running" : "error", label));
    if (running)
      marks.push({
        kind: "stop",
        text: t("ui.stop_research"),
        press: () => host.plugin().expansionCoordinator.stop(node.path)
      });
    if (batch.failures.length)
      marks.push(chip("error", `${batch.failures.length} ${t("ui.failed")}`, { title: batch.failures.join("\n") }));
    return marks;
  }

  private runButtons(node: MapNode, research: ResearchProgress | undefined): RunButton[] {
    const plugin = this.host.plugin();
    const parent = node.parentId ? this.host.nodeById(node.parentId) : undefined;
    const batchChild = !!parent && !!plugin.expansionCoordinator?.isRunning(parent.path);
    const stop = this.host.cardRuns().headerStop(node, batchChild);
    return [
      ...(stop ? [{ kind: "stop" as const, text: t(stop.label), press: stop.abort }] : []),
      ...(research?.slow && research.resend
        ? [
            {
              kind: "resend" as const,
              text: t("ui.research_resend"),
              press: () => plugin.researchProgress?.get(node.path)?.resend?.()
            }
          ]
        : []),
      ...(research?.stage === "charts"
        ? [
            {
              kind: "stop" as const,
              text: t("ui.stop_adding_charts"),
              press: () => plugin.abortChartJobs(node.path)
            }
          ]
        : [])
    ];
  }

  private synthesisOf(node: MapNode) {
    if (this.host.picking()) return undefined;
    const run = this.host.plugin().topicRuns.synthesis.syntheses(this.host.runOwner()).topics.get(node.path);
    return run?.mapPath === this.host.session().path ? run : undefined;
  }

  private synthesisMarks(node: MapNode, run: { state: string; progress: string }): Array<RunChip | RunButton> {
    if (run.state !== "running")
      return [
        chip("error", t(run.state === "cancelled" ? "ui.ai_task_cancelled" : "ui.failed"), { title: run.progress })
      ];
    const { synthesis } = this.host.plugin().topicRuns;
    return [
      ...(run.progress ? [chip("running", run.progress)] : []),
      {
        kind: "stop",
        text: t("ui.stop_research"),
        press: () => synthesis.stopSynthesis(this.host.runOwner(), node.path)
      }
    ];
  }

  /** Why the last run failed: from the note, or from the run itself where the note could not be written; then what failed in its batch. */
  private failureOf(path: string, note: Note | undefined, batch: ExpansionBatchState | undefined): CardFailure {
    const own = this.host.plugin().topicRuns.failures?.of(path) ?? (note?.status === "error" ? note.lastError : "");
    const failures = [...(own ? [own] : []), ...(batch?.failures ?? [])].map(raw => cardFailure(raw));
    return {
      reasons: failures.map(({ text }) => text),
      technical: failures.flatMap(({ technical }) => technical || [])
    };
  }
}

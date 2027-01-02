import { formatPipelineLog } from "../../core/book-pipeline/log";
import { type StepToken } from "../../core/book-pipeline/machine";
import { attemptsOf, effectiveOrder, type BookRole, type PipelineStep } from "../../core/book-pipeline/model";
import {
  composeCardPrompt,
  parseBookPlanBody,
  parseBookPlanDecisions,
  parseCardPrompt
} from "../../core/book-pipeline/plan-text";
import { summaryAsText } from "../../ai/markdown-neutralize";
import { effectiveSettings } from "../../core/book-pipeline/settings";
import { escapeMarkdownText } from "../../core/book-pipeline/text";
import type { NotePatch } from "../../repository";
import {
  cardPlanFits,
  cardPlanStepFor,
  type CardNeighbour,
  type CardPlanRequest,
  type CardPlanResult
} from "../../core/steps/book-pipeline/card-plan";
import { untilAborted } from "../../core/abort";
import { mergeEndOf } from "../../core/book-pipeline/structure-edit";
import { readerSummaryRaw } from "../../core/book-pipeline/body-integrity";
import { bookStepBase } from "./book-picture-search";
import { type Outcome, type Drive, type GuardOptions } from "./book-run-types";
import { structuralKindOf, ruleKindOf, structureOf, placeOf, planPlaceOf, summaryText } from "./run-place";
import { RunWrites } from "./run-writes";
import type { BookPipelinePorts } from "./book-pipeline-run";
import type { ReadingUnit } from "../../core/book-pipeline/length-plan";

/** Whether the Summary of a card is still what an earlier plan wrote into it (the reader did not change it since). */
export const planSummaryKept = (card: { summary: string; prompt: string }, wrote: string | undefined): boolean => {
  // Both sides in the Prompt's own spelling: it writes `<`, `>` and `%` full-width, which reading it back does not undo.
  const flat = (text: string): string => escapeMarkdownText(text, Infinity);
  const now = flat(card.summary);
  return now === flat(wrote ?? "") || (!!now && now === flat(summaryText(parseCardPrompt(card.prompt).covers ?? "")));
};

/** What planning one card needs from the runner. `authorize` is asked inside the write queue: nothing here caches it. */
export interface RunPlanHost {
  aiLockedStep(drive: Drive, nodeId: string, step: PipelineStep): Outcome;
  mayOverwriteCard(drive: Drive, nodeId: string, raw: string): boolean;
  writeRole(drive: Drive, nodeId: string, role: BookRole): Promise<boolean>;
  childCardsOf(drive: Drive, nodeId: string): { title: string; summary: string }[];
  ceilingsOf(
    drive: Drive,
    order: readonly string[],
    ownerLength?: string
  ): { ceilings: Record<string, number>; unit: ReadingUnit } | undefined;
  stillOnMap(drive: Drive, nodeId: string): Promise<string | undefined>;
  authorize(drive: Drive, token: StepToken, nodeId?: string): () => boolean;
  setStage: RunWrites["setStage"];
  ensureBackup: RunWrites["ensureBackup"];
  log(drive: Drive, event: string, card: string, step: PipelineStep, result: string): void;
  trace: BookPipelinePorts["log"];
  readCard: BookPipelinePorts["readCard"];
  runPlan: BookPipelinePorts["runPlan"];
  /** The AI writer's guarded write; the caller says it rejects an AI-locked card (`rejectAiCard: true`) in its own call. */
  updateNoteGuarded(path: string, patch: NotePatch, options: GuardOptions & { rejectAiCard: true }): Promise<unknown>;
}

/** The plan step of one card, and the record of what it writes into the note. */
export class RunPlan {
  constructor(private readonly host: RunPlanHost) {}

  /**
   * Records, before the card plan is written into the note, what the Summary was and what the plan puts there (see {@link BookPipelineData.planWrote}).
   * Runs with a length plan only. The first `before` wins across rounds while the Summary is still what an earlier plan wrote; a Summary the reader
   * changed since is the new `before`.
   */
  private async notePlanWrite(
    drive: Drive,
    nodeId: string,
    prompt: string,
    summary: { before: string; wrote: string } | undefined
  ): Promise<void> {
    if (!drive.store.state.lengthPlan) return;
    await drive.store.commit(state => {
      const old = state.planWrote?.[nodeId];
      const keep =
        summary && old?.before !== undefined && planSummaryKept({ summary: summary.before, prompt }, old.wrote);
      const ownPrompt = old ? old.prompt : prompt.trim() ? prompt : undefined;
      const entry = {
        ...(summary
          ? { before: keep ? (old?.before as string) : summary.before, wrote: summary.wrote }
          : old?.before !== undefined
            ? { before: old.before, wrote: old.wrote }
            : {}),
        ...(ownPrompt !== undefined ? { prompt: ownPrompt } : {})
      };
      return {
        state: { ...state, planWrote: { ...state.planWrote, [nodeId]: entry }, revision: state.revision + 1 },
        accepted: true
      };
    });
  }

  async execPlan(drive: Drive, token: StepToken, nodeId: string): Promise<Outcome> {
    const signal = drive.controller.signal;
    const info = drive.cards.get(nodeId);
    const rootInfo = drive.cards.get(drive.rootId);
    if (!info || !rootInfo) return { kind: "failed", reason: "missing" };
    let card = await this.host.readCard(info.path);
    if (card.aiLocked) return this.host.aiLockedStep(drive, nodeId, "plan");
    // The reader's own Summary (a kept chapter, or a card the pipeline never wrote that has text): the plan and the write keep it.
    if (readerSummaryRaw(card.raw)) drive.ownSummary.add(nodeId);
    // A chapter the program may not rewrite (hand-edited, unknown or kept, and no permission) gets no plan: the write step would refuse it anyway.
    if (!this.host.mayOverwriteCard(drive, nodeId, card.raw)) {
      this.host.log(drive, "plan_skipped", nodeId, "plan", "hand_edited");
      drive.planSkipped.add(nodeId);
      return { kind: "ok", after: () => this.host.setStage(drive, nodeId, "planned", null) };
    }
    drive.planSkipped.delete(nodeId);
    // A card put back into the book has no role in its note yet (it went when the card left): without one its plan would show as an ordinary box.
    if (drive.store.state.lengthPlan && !card.fields.bookRole && (await this.host.writeRole(drive, nodeId, info.role)))
      card = await this.host.readCard(info.path);
    const root = await this.host.readCard(rootInfo.path);
    const book = parseBookPlanBody(root.raw);
    const settings = effectiveSettings(root.settings, parseBookPlanDecisions(root.raw));
    const order = effectiveOrder(drive.store.state);
    const structure = structureOf(drive, order);
    const around = structure.neighboursOf(nodeId);
    const kind = structure.placeOf(nodeId)?.kind ?? "chapter";
    // A section's neighbours are named by title (sections are never numbered, and the previous/next section is a section); the next
    // chapter it leads to is a chapter and keeps its number.
    const side = (id: string | undefined, numbered = kind !== "section"): CardNeighbour | undefined => {
      const other = id === undefined ? undefined : drive.cards.get(id);
      if (!other || id === undefined) return undefined;
      const place = structure.placeOf(id);
      const position = !numbered ? undefined : place?.kind === "preface" ? "preface" : place?.chapter;
      return {
        ...(position === undefined ? {} : { position }),
        title: other.title,
        summary: summaryText(other.summary)
      };
    };
    const previous = side(around.previous);
    const next = side(around.next);
    const nextChapter = side(around.nextChapter, true);
    // The previous card's opening and ending as planned in this run (absent while it is not planned yet): this card must not use the same ones.
    const previousBrief = around.previous === undefined ? undefined : drive.plans.get(around.previous);
    const parentCard = around.parent === undefined ? undefined : drive.cards.get(around.parent);
    const parentChapter = around.parent === undefined ? undefined : structure.placeOf(around.parent)?.chapter;
    const children = this.host.childCardsOf(drive, nodeId);
    const ceilings = this.host.ceilingsOf(drive, order, settings.length);
    const ceiling =
      ceilings && ceilings.ceilings[nodeId] !== undefined
        ? { n: ceilings.ceilings[nodeId], unit: ceilings.unit }
        : undefined;
    // Cards the editor folded into this one in this run: the plan covers what they said (original title and summary).
    const edit = drive.store.state.structureEdit;
    const endOf = mergeEndOf(edit?.applied ?? [], edit?.undone);
    const merged =
      edit && edit.runId === drive.store.state.runId
        ? edit.applied.flatMap(a =>
            // A card folded into one that was folded into this one (a chain) reaches this plan too.
            a.op.kind === "merge" && endOf(a.op.into) === nodeId && !edit.undone?.includes(a.id)
              ? [
                  { title: a.before.title, summary: a.before.summary ?? "" },
                  // The cards below it were left out with it; their titles say what they covered.
                  ...(a.before.subtree ?? []).map(n => ({ title: n.title, summary: "" }))
                ]
              : []
          )
        : [];
    const request: CardPlanRequest = {
      ...bookStepBase(drive, drive.config.planModel),
      thread: book.thread,
      settings,
      materials: book.materials,
      chapters: order.flatMap(id => {
        const own = id === nodeId ? card.title : drive.cards.get(id)?.title;
        if (own === undefined) return [];
        const at = structure.placeOf(id)?.kind;
        const summary = summaryText(id === nodeId ? card.summary : (drive.cards.get(id)?.summary ?? "")).trim();
        return [
          {
            place: placeOf(drive, structure, id),
            title: own,
            ...(summary && (at === "preface" || at === "chapter") ? { summary } : {})
          }
        ];
      }),
      ...(children.length ? { children } : {}),
      card: {
        id: nodeId,
        ...planPlaceOf(drive, structure, nodeId),
        role: info.role,
        title: card.title,
        summary: card.summary
      },
      ...(previous ? { previous } : {}),
      ...(previousBrief && (previousBrief.entry || previousBrief.handoff)
        ? { previousStyle: { entry: previousBrief.entry, handoff: previousBrief.handoff } }
        : {}),
      ...(next ? { next } : {}),
      ...(merged.length ? { mergedFrom: merged } : {}),
      ...(parentCard && parentChapter ? { parent: { position: parentChapter, title: parentCard.title } } : {}),
      ...(nextChapter ? { nextChapter } : {}),
      ...(drive.extra.has(nodeId) ? { instruction: drive.extra.get(nodeId) } : {}),
      ...(ceiling ? { ceiling } : {}),
      ...(ruleKindOf(drive, nodeId, structuralKindOf(drive, nodeId)) ?? {})
    };
    // The chapter list is the authority and is never shortened: when it alone does not fit, the step is refused here (no call is made).
    if (!cardPlanFits(request)) {
      this.host.log(drive, "plan_refused", nodeId, "plan", "chapters_too_long");
      return { kind: "failed", reason: "chapters_too_long", forceReview: true };
    }
    const result: CardPlanResult = await untilAborted(
      signal,
      this.host.runPlan(cardPlanStepFor(request), request, { signal, admission: drive.admission })
    );
    const path = await this.host.stillOnMap(drive, nodeId);
    if (!path) return { kind: "failed", reason: "card_removed" };
    if (!(await this.host.ensureBackup(drive, nodeId, path, card.raw)))
      return { kind: "failed", reason: "backup_failed", forceReview: true };
    // Always one line per accepted plan (also when nothing was dropped), so a run's log shows the filters did run: counts only.
    this.host.trace(
      formatPipelineLog({
        event: "checklist_dropped",
        runId: token.runId,
        card: nodeId,
        step: "plan",
        attempt: attemptsOf(drive.store.state, nodeId).plan,
        result: "ok",
        ms: 0,
        counts: {
          subjective: result.droppedSubjective ?? 0,
          picture: result.droppedPicture ?? 0,
          kept: result.checklist.length,
          // Only when a chapter page lost points or items for retelling a section (every other plan's line stays as it was).
          ...(result.droppedChild ? { child: result.droppedChild } : {})
        }
      })
    );
    const prompt = composeCardPrompt(
      {
        role: info.role,
        kind,
        covers: result.covers,
        ...(result.points ? { points: result.points } : {}),
        ...(result.owns ? { owns: result.owns, leaves: result.leaves ?? [] } : {}),
        entry: result.entry,
        handoff: result.handoff,
        ...(request.parent ? { parent: request.parent } : {}),
        ...(previous ? { previous: { ...previous, summary: result.previous } } : {}),
        ...(next ? { next: { ...next, summary: result.next } } : {}),
        checklist: result.checklist,
        images: result.images,
        ...(result.cover ? { cover: result.cover } : {})
      },
      drive.config.language
    );
    await this.notePlanWrite(
      drive,
      nodeId,
      card.prompt,
      drive.ownSummary.has(nodeId) ? undefined : { before: card.summary, wrote: summaryAsText(result.covers) }
    );
    const written = await this.host.updateNoteGuarded(
      path,
      drive.ownSummary.has(nodeId) ? { prompt } : { prompt, summary: result.covers },
      { rejectAiCard: true, expectedContent: card.raw, authorize: this.host.authorize(drive, token, nodeId) }
    );
    if (written === "discarded") return { kind: "failed", reason: "discarded" };
    drive.plans.set(nodeId, result);
    return { kind: "ok", after: () => this.host.setStage(drive, nodeId, "planned", null) };
  }
}

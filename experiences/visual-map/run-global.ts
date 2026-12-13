import { type StepToken } from "../../core/book-pipeline/machine";
import { effectiveOrder, type BookRole, type PipelineStep } from "../../core/book-pipeline/model";
import { replaceBookPlanSection } from "../../core/book-pipeline/note-sections";
import { composeBookPlan } from "../../core/book-pipeline/plan-text";
import {
  globalPlanLengthStep,
  globalPlanStep,
  type GlobalPlanRequest,
  type GlobalPlanResult
} from "../../core/steps/book-pipeline/global-plan";
import { untilAborted } from "../../core/abort";
import { bookParentOf, type StructureNode } from "../../core/book-pipeline/structure-edit";
import { bookStepBase } from "./book-picture-search";
import { type Outcome, type CardInfo, type Drive, type GuardOptions } from "./book-run-types";
import { structureOf, placeOf, summaryText } from "./run-place";
import { StructureWrite } from "./structure-write";
import { RunWrites } from "./run-writes";
import type { BookPipelinePorts } from "./book-pipeline-run";

/** What the whole-book plan step needs from the runner. `authorize` is asked inside the write queue: nothing here caches it. */
export interface RunGlobalHost {
  childCardsOf(drive: Drive, nodeId: string): { title: string; summary: string }[];
  stillOnMap(drive: Drive, nodeId: string): Promise<string | undefined>;
  authorize(drive: Drive, token: StepToken): () => boolean;
  writeRole(drive: Drive, nodeId: string, role: BookRole): Promise<boolean>;
  ensureBackup: RunWrites["ensureBackup"];
  log(drive: Drive, event: string, card: string, step: PipelineStep, result: string): void;
  readCard: BookPipelinePorts["readCard"];
  runPlan: BookPipelinePorts["runPlan"];
  readonly structure: Pick<
    StructureWrite,
    "lockedCards" | "storeLengthDecision" | "proposeStructure" | "titleAfter" | "applyStructure" | "storeLeftOutRoles"
  >;
  /** The AI writer's guarded raw write; the caller says it rejects an AI-locked card (`rejectAiCard: true`) in its own call. */
  updateNoteRawGuarded(
    path: string,
    transform: (content: string) => string,
    options: GuardOptions & { rejectAiCard: true }
  ): Promise<"written" | "discarded">;
}

/** The whole-book plan step: the editor's plan written into the book card and its structure changes. */
export class RunGlobal {
  constructor(private readonly host: RunGlobalHost) {}

  async execGlobal(drive: Drive, token: StepToken): Promise<Outcome> {
    const signal = drive.controller.signal;
    const root = drive.cards.get(drive.rootId);
    const order = effectiveOrder(drive.store.state);
    if (!root || order.some(id => !drive.cards.has(id))) return { kind: "failed", reason: "missing" };
    const before = await this.host.readCard(root.path);
    if (before.aiLocked) {
      this.host.log(drive, "ai_locked_skipped", drive.rootId, "plan", "ai_locked");
      return { kind: "failed", reason: "ai_locked", final: true };
    }
    const structure = structureOf(drive, order);
    const locked = await this.host.structure.lockedCards(drive, order);
    const lengthPlan = drive.store.state.lengthPlan;
    const request: GlobalPlanRequest = {
      ...bookStepBase(drive, drive.config.planModel),
      bookTitle: before.title,
      settings: before.settings,
      cards: order.map(id => {
        const info = drive.cards.get(id) as CardInfo;
        const children = this.host.childCardsOf(drive, id).map(child => child.title);
        return {
          id,
          place: placeOf(drive, structure, id),
          title: info.title,
          summary: summaryText(info.summary),
          ...(children.length ? { children } : {}),
          ...(locked.has(id) ? { locked: true as const } : {})
        };
      }),
      ...(lengthPlan
        ? { lengthPlan: { minutes: lengthPlan.minutes, unit: lengthPlan.unit, total: lengthPlan.total } }
        : {})
    };
    const result: GlobalPlanResult = await untilAborted(
      signal,
      this.host.runPlan(lengthPlan ? globalPlanLengthStep : globalPlanStep, request, {
        signal,
        admission: drive.admission
      })
    );
    const path = await this.host.stillOnMap(drive, drive.rootId);
    if (!path) return { kind: "failed", reason: "card_removed" };
    if (!(await this.host.ensureBackup(drive, drive.rootId, path, before.raw)))
      return { kind: "failed", reason: "backup_failed" };
    // The editor's structure changes are checked on a plain tree first (once per run: a second reply of the same run changes nothing).
    const bookParent = bookParentOf(order, id => drive.parents.get(id), drive.rootId);
    const baseNodes: StructureNode[] = order.map(id => ({
      id,
      parentId: id === drive.rootId ? null : bookParent(id),
      title: (drive.cards.get(id) as CardInfo).title
    }));
    // The time the editor says the material carries (never above the request) and the cards' weights are the plan's from here on: the
    // fit below and every ceiling use them. Only when this is still the round that asked (a change of the time at the gate makes a new one).
    if (lengthPlan) await this.host.structure.storeLengthDecision(drive, lengthPlan.round, result);
    const sim = this.host.structure.proposeStructure(drive, result, baseNodes, locked);
    const titleAfter = this.host.structure.titleAfter(drive, sim);
    // The section's own heading is added by replaceBookPlanSection; its body (the ### parts) is the composed text after it.
    const sectionWith = (titleOf: (id: string) => string | undefined): string =>
      composeBookPlan(
        {
          thread: result.thread,
          decisions: result.decisions,
          // The owner reads the owning card by its title; the plan view and later card plans work from that title.
          materials: result.materials.map(({ home, ...material }) => {
            const title = home ? titleOf(home) : undefined;
            return title ? { ...material, home: title } : material;
          })
        },
        drive.config.language
      ).replace(/^## .*\n\n?/, "");
    const section = sectionWith(titleAfter);
    const written = await this.host.updateNoteRawGuarded(path, content => replaceBookPlanSection(content, section), {
      rejectAiCard: true,
      expectedContent: before.raw,
      authorize: this.host.authorize(drive, token)
    });
    if (written === "discarded") return { kind: "failed", reason: "discarded" };
    if (
      sim &&
      (await this.host.structure.applyStructure(
        drive,
        token,
        sim,
        baseNodes,
        result.materials,
        path,
        sectionWith(this.host.structure.titleAfter(drive, undefined))
      )) === "fatal"
    )
      return { kind: "cancelled" };
    return {
      kind: "ok",
      after: async () => {
        // A card the plan left out keeps its note as it is: its role is kept in the run, for the day it is put back.
        if (lengthPlan) await this.host.structure.storeLeftOutRoles(drive, result);
        for (const { id, role } of result.cards) {
          const info = drive.cards.get(id);
          if (!info || drive.ownerRoles.has(id)) continue;
          // The owner may have changed the role while the plan was awaited: the write decides again at commit.
          if (await this.host.writeRole(drive, id, role)) {
            info.role = role;
            continue;
          }
          const now = await this.host.readCard(info.path).catch(() => undefined);
          const f = now?.fields;
          if (f?.bookRoleBy === "owner" || (f?.bookRole && f.pipelineRole && f.bookRole !== f.pipelineRole)) {
            drive.ownerRoles.add(id);
            info.role = f?.bookRole ?? role;
          } else info.role = role; // a failed write: the in-memory role still leads the run
        }
      }
    };
  }
}

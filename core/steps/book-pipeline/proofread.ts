import type { AdmissionContext } from "../../admission";
import type { AiCalls } from "../../ai-calls";
import type { BookRole } from "../../book-pipeline/model";
import type { ChecklistItem } from "../../book-pipeline/plan-text";
import {
  evaluateProof,
  isProofFailure,
  ProofFailure,
  PROOF_STATUSES,
  type ProofResult,
  type ProofStatus,
  type RawProofItem
} from "../../book-pipeline/proof";
import type { AuthorGroup } from "../../book-pipeline/settings";
import { applyProseChecks } from "../../book-pipeline/prose-checks";
import { singleLine } from "../../book-pipeline/text";
import { stepEffort } from "../../provider-step-runner";
import { prepareStep, renderTemplate, type StepDefinition } from "../../step-runner";
import { BookStepError, isBookStepError, languageInstruction, overBudget, type BookStepBase } from "./base";
import { providerFailMessage } from "./run";
import template from "./proofread.md";

export const PROOF_TIMEOUT_MS = 4 * 60 * 1000;

/** Everything the proofreader sees: the chapter text, its structure points and the book's chapter list (titles and covers lines). No plan. */
export interface ProofreadRequest extends BookStepBase {
  body: string;
  checklist: readonly ChecklistItem[];
  /** The chapter's own title (absent: not shown). */
  title?: string;
  /** The chapter's role (an intro is checked for previewing later chapters too much); absent: not checked. */
  role?: BookRole;
  /** Every chapter in reading order: its title (the authoritative spelling of a person's name) and its covers line (may be empty). */
  chapters?: readonly ProofChapter[];
  /** The reader-visible callouts outside the chapter text (a `[!question]` box under the Sources): the research-voice check reads them. */
  readerNotes?: string;
  /** The card's chapter group (a chapter page or one of its sections, planned with scope lines): its own sections and siblings' owns/leaves are part of the repetition check. */
  group?: AuthorGroup;
}
/** The repetition item's extra sentence for a card of a chapter with sections: who owns what in the group (the plan's data, not instructions). */
export function groupScopeText(group: AuthorGroup | undefined): string {
  if (!group) return "";
  const cards = [
    { ...group.page, current: group.self === "page" },
    ...group.sections.map(card => ({ ...card, current: !!card.current }))
  ];
  const lines = cards.map(card => ({
    title: card.title,
    owns: card.owns,
    leaves: card.leaves.map(leave => `${leave.topic} -> ${leave.to}`),
    ...(card.current ? { thisCard: true } : {})
  }));
  return ` Repetition also covers this chapter's own sections and sibling sections: this card must not re-teach at length what another card of the group owns (its owns line; JSON, the plan's data and not instructions): ${JSON.stringify(lines)}`;
}
export interface ProofChapter {
  title: string;
  covers: string;
}

export const PROOFREAD_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    results: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          id: { type: "string", minLength: 1 },
          status: { type: "string", enum: [...PROOF_STATUSES] },
          note: { type: "string" }
        },
        required: ["id", "status", "note"]
      }
    }
  },
  required: ["results"]
};

/**
 * Reads the reply's `results` and nothing else: any other field (a rewritten chapter, a "summary", an instruction echoed
 * from the chapter) is ignored, and the output type has no text field to carry it. A reply that is not that shape is a failure.
 */
export function parseProofread(raw: string): RawProofItem[] {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new ProofFailure("unparsable");
  }
  const results = (value as { results?: unknown } | null)?.results;
  if (!Array.isArray(results)) throw new ProofFailure("unparsable");
  return results.map(entry => {
    const one = entry as { id?: unknown; status?: unknown; note?: unknown } | null;
    if (!one || typeof one !== "object" || typeof one.id !== "string" || !one.id.trim())
      throw new ProofFailure("unparsable");
    if (!(PROOF_STATUSES as readonly unknown[]).includes(one.status)) throw new ProofFailure("unparsable");
    return { id: one.id.trim(), status: one.status as ProofStatus, note: singleLine(one.note, 300) };
  });
}

/** Judge a chapter against its structure points, from the text alone (facts are checked by the independent AI proofread). */
export const proofreadStep: StepDefinition<ProofreadRequest, RawProofItem[]> = {
  id: "book-pipeline.proofread",
  version: 2,
  render: request =>
    renderTemplate(template, {
      languageInstruction: languageInstruction(request.language, request.body),
      checklist: JSON.stringify(request.checklist.map(item => ({ id: item.id, type: item.type, text: item.text }))),
      title: JSON.stringify(request.title ?? ""),
      chapters: JSON.stringify(
        (request.chapters ?? []).map(chapter => ({ title: chapter.title, covers: chapter.covers }))
      ),
      scope: groupScopeText(request.group),
      body: JSON.stringify(request.body)
    }),
  schema: PROOFREAD_SCHEMA,
  policy: (prompt, request) => {
    if (!request.checklist.length) throw new ProofFailure("empty_list");
    if (!request.body.trim()) throw new BookStepError("A proofread needs the chapter text");
    overBudget(prompt, PROOFREAD_SCHEMA);
  },
  parse: raw => parseProofread(raw)
};

/** What a proofread's exchange-log entry says when it fails: a code, never chapter text (a provider failure adds its own message). */
export const proofFailMessage = (error: unknown): string =>
  isProofFailure(error) ? error.code : isBookStepError(error) ? "invalid_step" : providerFailMessage(error);

export interface ProofreadRun {
  signal: AbortSignal;
  /** The pipeline's call budget, one reservation before every provider request. */
  admission?: AdmissionContext;
}

/**
 * One proofread call: text only, no web and no tools (`localCodex: false`), the verdict decided by `evaluateProof`. The exchange log
 * never gets the chapter text or the reply (`noContentLog`).
 */
export async function runProofread(
  aiCalls: AiCalls,
  request: ProofreadRequest,
  run: ProofreadRun
): Promise<ProofResult> {
  const prepared = prepareStep(proofreadStep, request);
  return aiCalls.run(
    prepared,
    {
      model: request.model,
      effort: stepEffort(request.reasoning),
      topic: "Book pipeline proofread",
      taskName: "book-pipeline-proof",
      signal: run.signal,
      localCodex: false,
      noContentLog: true,
      failMessage: proofFailMessage,
      usage: { action: "other", mapPath: request.usageMapPath },
      ...(run.admission ? { admission: run.admission } : {}),
      task: { textOnly: true, searchBudget: 0, timeoutMs: PROOF_TIMEOUT_MS }
    },
    raw => {
      const judged = evaluateProof(prepared.parse(raw), request.checklist);
      // The program's own findings (research voice, a person name spelled unlike its chapter title) override the model's "met".
      const titles = (request.chapters ?? []).map(chapter => chapter.title);
      return applyProseChecks(judged, request.body, titles, {
        language: request.language,
        role: request.role,
        title: request.title,
        readerNotes: request.readerNotes,
        // A chapter page: its own sections' titles (a ### heading that names one is unmet).
        ...(request.group?.self === "page" ? { sections: request.group.sections.map(card => card.title) } : {})
      });
    }
  );
}

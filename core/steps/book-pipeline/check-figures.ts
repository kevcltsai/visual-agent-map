import type { AdmissionContext } from "../../admission";
import type { AiCalls } from "../../ai-calls";
import { stepEffort } from "../../provider-step-runner";
import { prepareStep, renderTemplate, type StepDefinition } from "../../step-runner";
import { arrayOf, languageInstruction, parseJson, recordOf, type BookStepBase } from "./base";
import template from "./check-figures.md";

/** One block that passed the program's checks, with the draft section it was made from. `id` is its number in this ask. */
export interface CheckBlock {
  id: number;
  /** The draft section as the compose step saw it. */
  draft: string;
  title: string;
  /** The chart's Mermaid code, or with `fence` the figure's canonical JSON. */
  body: string;
  fence?: "vam-figure";
  text: string;
}

export interface CheckFiguresRequest extends BookStepBase {
  chapter: string;
  blocks: readonly CheckBlock[];
}

/** The checker's verdict on one block. `reason` is untrusted model text, already cut short (see {@link REASON_MAX}). */
export interface FigureVerdict {
  id: number;
  supported: boolean;
  retells: boolean;
  dangling: boolean;
  reason: string;
}

export type FigureCheckCode = "not_supported" | "retells_figure" | "dangling_reference";
export type BlockDecision = { ok: true } | { ok: false; code: FigureCheckCode | "unchecked"; reason: string };

/** The longest reason kept: it only goes into the one re-ask, as data, never into a note. */
export const REASON_MAX = 120;
const DRAFT_SHOWN_MAX = 6000;
const MAX_CHECKS = 24;

/** A reason as one plain line: no line breaks, control characters, slot brackets or markup characters, cut short. */
export function cleanReason(value: unknown): string {
  return typeof value === "string"
    ? value
        // eslint-disable-next-line no-control-regex -- the reason is untrusted model text: control characters are removed on purpose
        .replace(/[\u0000-\u001f\u007f〔〕`<>{}[\]]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, REASON_MAX)
    : "";
}

export function checkSchema(): unknown {
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      checks: {
        type: "array",
        maxItems: MAX_CHECKS,
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            id: { type: "integer", minimum: 1 },
            supported: { type: "boolean" },
            retells: { type: "boolean" },
            dangling: { type: "boolean" },
            reason: { type: "string", maxLength: 300 }
          },
          required: ["id", "supported", "retells", "dangling", "reason"]
        }
      }
    },
    required: ["checks"]
  };
}

/** Reads `checks` only; an item without an integer id and the three booleans is dropped alone (its block then counts as unchecked). A reply that is not JSON, or has no `checks` list, throws. */
export function parseCheckFigures(raw: string): FigureVerdict[] {
  const value = parseJson(raw);
  const out: FigureVerdict[] = [];
  for (const entry of arrayOf(value.checks, "checks").slice(0, MAX_CHECKS)) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const item = recordOf(entry, "check");
    if (
      typeof item.id !== "number" ||
      !Number.isInteger(item.id) ||
      typeof item.supported !== "boolean" ||
      typeof item.retells !== "boolean" ||
      typeof item.dangling !== "boolean"
    )
      continue;
    out.push({
      id: item.id,
      supported: item.supported,
      retells: item.retells,
      dangling: item.dangling,
      reason: cleanReason(item.reason)
    });
  }
  return out;
}

/**
 * The decision for each asked block. A block is ok only when exactly one verdict names it and that verdict is supported, not retelling
 * and not dangling. A block no verdict names, or that two verdicts name, is "unchecked" (never accepted); a verdict naming an id that
 * was not asked is ignored. The reason is kept only for a refused block.
 */
export function decideBlocks(verdicts: readonly FigureVerdict[], ids: readonly number[]): Map<number, BlockDecision> {
  const out = new Map<number, BlockDecision>();
  for (const id of ids) {
    const named = verdicts.filter(verdict => verdict.id === id);
    if (named.length !== 1) {
      out.set(id, { ok: false, code: "unchecked", reason: "" });
      continue;
    }
    const [verdict] = named;
    const code: FigureCheckCode | undefined = !verdict.supported
      ? "not_supported"
      : verdict.retells
        ? "retells_figure"
        : verdict.dangling
          ? "dangling_reference"
          : undefined;
    out.set(id, code ? { ok: false, code, reason: cleanReason(verdict.reason) } : { ok: true });
  }
  return out;
}

export const checkFiguresStep: StepDefinition<CheckFiguresRequest, FigureVerdict[]> = {
  id: "book-pipeline.check-figures",
  version: 1,
  schema: checkSchema(),
  render: ({ chapter, blocks, language }) =>
    renderTemplate(template, {
      chapter: JSON.stringify(chapter),
      blocks: JSON.stringify(
        blocks.map(block => ({
          id: block.id,
          draft: block.draft.slice(0, DRAFT_SHOWN_MAX),
          figure: { title: block.title, kind: block.fence ? "figure (JSON)" : "chart (Mermaid)", body: block.body },
          text: block.text
        }))
      ),
      languageInstruction: languageInstruction(language, chapter)
    }),
  parse: raw => parseCheckFigures(raw)
};

/** One tool-free call by the book's proof model (not the author model): the budget reserved before the provider is asked, no content in the exchange log. */
export function runCheckFigures(
  aiCalls: AiCalls,
  request: CheckFiguresRequest,
  run: { signal: AbortSignal; admission?: AdmissionContext }
): Promise<FigureVerdict[]> {
  const prepared = prepareStep(checkFiguresStep, request);
  return aiCalls.run(
    prepared,
    {
      model: request.model,
      effort: stepEffort(request.reasoning),
      topic: "Book pipeline figure check",
      taskName: "book-pipeline-check-figures",
      signal: run.signal,
      localCodex: true,
      noContentLog: true,
      failMessage: () => "failed",
      usage: { action: "other", mapPath: request.usageMapPath },
      ...(run.admission ? { admission: run.admission } : {}),
      task: { textOnly: true, searchBudget: 0, timeoutMs: 3 * 60 * 1000 }
    },
    raw => prepared.parse(raw)
  );
}

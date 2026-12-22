import { claudeModelChoice } from "../../../ai/providers/provider";
import { instructionLanguageOf } from "../../../i18n";
import type { AiCalls } from "../../ai-calls";
import { prepareStep, renderTemplate, type StepDefinition } from "../../step-runner";
import { CLAUDE_STRUCTURED_OUTPUT, inLanguage } from "../_shared/fragments";
import { fail, languageInstruction, overBudget, parseJson, type BookStepBase } from "../book-pipeline/base";
import { textOnlyCall } from "../book-pipeline/run";
import type { NoteRun } from "./step";
import recheckEn from "./recheck.en.md";
import recheckZh from "./recheck.zh.md";

/** A sentence the fix rewrote, with the passages the proofread copied for it (found on their pages by the program). */
export interface RecheckItem {
  id: string;
  text: string;
  passages: string[];
}
export interface RecheckRequest extends BookStepBase {
  items: readonly RecheckItem[];
}

export const RECHECK_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    facts: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          id: { type: "string" },
          verdict: { type: "string", enum: ["same", "different", "absent"] }
        },
        required: ["id", "verdict"]
      }
    }
  },
  required: ["facts"]
};
const SHAPE = '{"facts":[{"id":"F1","verdict":"same"}]}';

/** The rewritten sentences only, against the passages already copied: no page and no note is sent again. Gives the ids that say the same. */
export const recheckStep: StepDefinition<RecheckRequest, Set<string>> = {
  id: "research-proof.recheck",
  version: 1,
  render: ({ items, language, model }) => {
    const zh = instructionLanguageOf(language) === "zh";
    return renderTemplate(zh ? recheckZh : recheckEn, {
      languageInstruction: languageInstruction(language, items.map(item => item.text).join("\n")),
      output: claudeModelChoice(model)
        ? inLanguage(CLAUDE_STRUCTURED_OUTPUT, language)
        : `${zh ? "只回傳 JSON：" : "Return only JSON: "}${SHAPE}`,
      sentences: JSON.stringify(items.map(({ id, text, passages }) => ({ id, text, passages })))
    });
  },
  schema: RECHECK_SCHEMA,
  policy: (prompt, request) => {
    if (!request.items.length) fail("No rewritten sentence to compare");
    overBudget(prompt, RECHECK_SCHEMA);
  },
  parse: raw => {
    const { facts } = parseJson(raw);
    const verdicts = new Map<string, boolean>();
    for (const entry of Array.isArray(facts) ? (facts as unknown[]) : []) {
      const { id, verdict } = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
      // Two answers for one sentence count only when both say the same.
      if (typeof id === "string") verdicts.set(id, verdict === "same" && verdicts.get(id) !== false);
    }
    return new Set([...verdicts].flatMap(([id, same]) => (same ? [id] : [])));
  }
};

export async function runRecheck(aiCalls: AiCalls, request: RecheckRequest, run: NoteRun): Promise<Set<string>> {
  const prepared = prepareStep(recheckStep, request);
  return aiCalls.run(
    prepared,
    textOnlyCall(request, run, {
      topic: "Card research proofread recheck",
      taskName: "research-proof",
      task: { ...(run.timeoutMs ? { timeoutMs: run.timeoutMs } : {}) }
    }),
    raw => prepared.parse(raw)
  );
}

import { isLightResearch } from "../../../ai/task-policy";
import { cardPoints, pointsIn, withCardPoints } from "../../card-points-reply";
import { summaryLead } from "../../deep-summary";
import {
  cardPointsWanted,
  checkAnswerWanted,
  deepSummaryWanted,
  previewCoversExistingNote,
  summaryBase
} from "./prompt-policy";
import type { AiResult, TaskContext } from "../../../ai/types";
import type { ContentLanguage } from "../../../i18n";
import type { AiProviderId } from "../../../ai/providers/provider";
import type { StepDefinition } from "../../step-runner";
import { extractJsonObject, parseAiResult } from "./parse";
import { uncheckedResult } from "../../checked-claims";
import { taskPrompt } from "./render";

/** Everything the task prompt and its parser need; fixed when the step is prepared. */
export interface TaskStepInput {
  context: TaskContext;
  /** Output language of the prompt. */
  language: ContentLanguage;
  /** Provider label used in parse error messages, for example `Claude Code`. */
  providerLabel: string;
  /** Research editor: the figure names the reply may report; every other name in `figures` is dropped. Absent for every other request. */
  planFigureNames?: readonly string[];
  /** Card research with the map tree: the reply may carry `treeProposals`. */
  treeProposals?: boolean;
  /** A research that asked where its pictures belong: the reply may carry `pictureSlots`. */
  pictureSlots?: boolean;
  /** How many pictures of the source pages were listed: the reply may carry `pagePictures`. */
  pagePictures?: number;
  /** Selects provider-specific output instructions; Codex prompts stay as they were. Absent: Codex. */
  provider?: AiProviderId;
}

/**
 * The step id of a task request: the two reference rounds are their own steps; everything else is `task.run`.
 */
export type TaskStepRole = "reference-extract" | "reference-reduce";
export function taskStepId(role?: TaskStepRole): string {
  if (role) return `task.${role}`;
  return "task.run";
}

/**
 * One model task over a TaskContext. `render` is the regular task prompt. The schema depends on the context, so the caller chooses it with `taskResponseShape` and builds the step for that request.
 */
export function createTaskStep(id: string, schema: unknown): StepDefinition<TaskStepInput, AiResult> {
  return {
    id,
    version: 1,
    schema,
    render: ({ context, language, provider }) => taskPrompt(context, language, provider),
    parse: (raw, input) => {
      const result = parseAiResult(
        raw,
        input.providerLabel,
        input.language,
        input.treeProposals,
        input.planFigureNames,
        input.pictureSlots,
        deepSummaryWanted(input.context) ? input.context.summary : undefined,
        isLightResearch(input.context) ? input.context.detail : undefined,
        summaryBase(input.context),
        input.pagePictures,
        checkAnswerWanted(input.context),
        input.context.uncheckedPoints
      );
      const said = cardPointsWanted(input.context) ? withPoints(result, raw, input.context) : result;
      return input.context.researchMode === "local" ? said : uncheckedResult(said, input.context);
    }
  };
}

/** The reply with its points under the summary. A reply without any keeps its summary. */
function withPoints(result: AiResult, raw: string, context: TaskContext): AiResult {
  const { points } = JSON.parse(extractJsonObject(raw)) as { points?: unknown };
  const good = cardPoints(pointsIn(points), {
    title: context.title,
    lead: summaryLead(result.summary),
    // Only new findings came back: the note they join is read too.
    text: previewCoversExistingNote(context) ? `${context.detail}\n${result.detail}` : result.detail
  });
  const summary = withCardPoints(result.summary, good);
  return summary === result.summary ? result : { ...result, summary, cardPoints: true };
}

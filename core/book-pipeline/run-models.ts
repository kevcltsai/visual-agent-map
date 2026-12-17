/** The models and reasoning level a picture-book run starts with and keeps until it is done (Map.md `bookPipeline.models`). Pure. */
import type { ReasoningLevel } from "../../ai/types";

export interface BookRunModels {
  planModel: string;
  authorModel: string;
  imageModel: string;
  proofModel: string;
  reasoning: ReasoningLevel;
}

const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,199}$/;
const LEVELS: readonly unknown[] = ["auto", "low", "medium", "high"];

/** Only the five known fields, or undefined: the map file can be edited by hand or come from someone else. */
export function bookRunModels(raw: unknown): BookRunModels | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const { planModel, authorModel, imageModel, proofModel, reasoning } = raw as BookRunModels;
  const ids: unknown[] = [planModel, authorModel, imageModel, proofModel];
  if (!ids.every(id => typeof id === "string" && MODEL_ID.test(id)) || !LEVELS.includes(reasoning)) return undefined;
  return { planModel, authorModel, imageModel, proofModel, reasoning };
}

/**
 * The settings a stopped run goes on with: the models it started with, whatever is chosen now. An older run without them keeps
 * today's from here on (saved with its next commit). A finished book's reruns are new work: today's, and nothing is saved.
 */
export function keepRunModels<S extends { phase: string; models?: BookRunModels }, C extends BookRunModels>(
  state: S,
  config: C
): { state: S; config: C } {
  if (state.phase === "done") return { state, config };
  if (state.models) return { state, config: { ...config, ...state.models } };
  const models = bookRunModels(config);
  return { state: models ? { ...state, models } : state, config };
}

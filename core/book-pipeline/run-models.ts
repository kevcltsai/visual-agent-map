/** The models and reasoning level a picture-book run starts with and keeps until it is done (Map.md `bookPipeline.models`). Pure. */
import { resolveMediaModel } from "../../ai/model-resolution";
import { providerForModel } from "../../ai/providers/provider";
import { normalizeReasoningLevel } from "../../ai/task-policy";
import type { ReasoningLevel } from "../../ai/types";
import type { ContentLanguage } from "../../i18n";
import type { MapDocument } from "../../map-model";
import { rememberedOutputLanguage } from "../content-language";

export interface BookRunModels {
  planModel: string;
  authorModel: string;
  imageModel: string;
  proofModel: string;
  reasoning: ReasoningLevel;
}

/** The models of a new book: the shared one plans and writes; pictures and the proofread get a fast, cheaper one of the same provider. */
export function bookModels(model: string): Omit<BookRunModels, "reasoning"> {
  const provider = providerForModel(model);
  const auto = (task: "research" | "image"): string => resolveMediaModel({ task, model, chosen: false, provider });
  return {
    planModel: model,
    authorModel: model,
    imageModel: provider === "claude" ? "claude:haiku" : auto("image"),
    proofModel: auto("research")
  };
}

const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,199}$/;
/** "auto" is what a run before the one shared level could start with; it goes on at "low". */
const LEVELS: readonly unknown[] = ["auto", "low", "medium", "high"];

/** Only the five known fields, or undefined: the map file can be edited by hand or come from someone else. */
export function bookRunModels(raw: unknown): BookRunModels | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const { planModel, authorModel, imageModel, proofModel, reasoning } = raw as BookRunModels;
  const ids: unknown[] = [planModel, authorModel, imageModel, proofModel];
  if (!ids.every(id => typeof id === "string" && MODEL_ID.test(id)) || !LEVELS.includes(reasoning)) return undefined;
  return { planModel, authorModel, imageModel, proofModel, reasoning: normalizeReasoningLevel(reasoning) };
}

/** The settings a new book starts with: written in the language the map remembers, else the interface's. It keeps it whatever is chosen later. */
export const newBookConfig = <C extends { language: ContentLanguage }>(map: MapDocument, config: C): C => ({
  ...config,
  language: rememberedOutputLanguage(map) ?? config.language
});

/**
 * The settings a saved run goes on with. The language is always the one the book started with (an older run has none: the interface's).
 * The models of a stopped run are the ones it started with, whatever is chosen now. An older run without them keeps
 * the ones the book settings had then (`config.before`), or today's when there are none, from here on (saved with its next commit), and so does one whose file names a model `config.trusts` refuses: a map file can
 * come from someone else, and must not send the notes to a provider the user never agreed to. A finished book's reruns are new work: today's, and nothing is saved.
 */
export function keepRunModels<
  S extends { phase: string; models?: BookRunModels; language?: ContentLanguage },
  C extends BookRunModels & {
    language?: ContentLanguage;
    before?: Omit<BookRunModels, "reasoning">;
    trusts?(model: string): boolean;
  }
>(state: S, settings: C): { state: S; config: C } {
  const config = state.language ? { ...settings, language: state.language } : settings;
  if (state.phase === "done") return { state, config };
  const own = state.models ?? (config.before && bookRunModels({ ...config.before, reasoning: config.reasoning }));
  if (own && [own.planModel, own.authorModel, own.imageModel, own.proofModel].every(id => config.trusts?.(id) ?? true))
    return { state: state.models ? state : { ...state, models: own }, config: { ...config, ...own } };
  const models = bookRunModels(config);
  return { state: models ? { ...state, models } : state, config };
}

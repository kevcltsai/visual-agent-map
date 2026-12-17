import { FALLBACK_MODEL } from "../ai/model-resolution";
import { bookModels } from "./book-pipeline/run-models";
import { normalizeReasoningLevel } from "../ai/task-policy";
import type { ReasoningLevel } from "../ai/types";

/** The settings that were separate until the app had one model and one reasoning level. */
const OLD_KEYS = ["treeModel", "treeReasoning", "researchModel", "imageSearchModel"] as const;
/** The models of the four steps of a picture book, until books followed the shared model. */
const BOOK_KEYS = ["bookPlanModel", "bookWriteModel", "bookImageModel", "bookProofModel"] as const;
const BACKUP_KEYS = [...OLD_KEYS, "cliModel", "cliReasoning", "mapChatModel", ...BOOK_KEYS] as const;
export type ModelSettingsBackup = Partial<Record<(typeof BACKUP_KEYS)[number], string>>;

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** Saved data of a version with separate model settings, or with the level "automatic": it is written back in the new form once. */
export function hasSplitModelSettings(saved: unknown): boolean {
  if (!saved || typeof saved !== "object") return false;
  return [...OLD_KEYS, ...BOOK_KEYS].some(key => key in saved) || hasAutoLevel(saved);
}
function hasAutoLevel(saved: object): boolean {
  return (saved as { cliReasoning?: unknown }).cliReasoning === "auto";
}

/** The backup kept in the settings: the one already there, with the old values it does not have yet of data that is migrated now. */
export function modelSettingsBackup(saved: unknown): ModelSettingsBackup | undefined {
  const source = (saved ?? {}) as Record<string, unknown>;
  const kept = source.modelSettingsBackup;
  const before = kept && typeof kept === "object" ? (kept as Record<string, unknown>) : null;
  if (!before && !hasSplitModelSettings(saved)) return undefined;
  // With a backup there, the shared model and level in `source` are today's: only the old-only keys can still be added.
  const added: readonly string[] = before ? [...OLD_KEYS, ...BOOK_KEYS] : BACKUP_KEYS;
  return Object.fromEntries(
    BACKUP_KEYS.flatMap(key => {
      const value = before?.[key] ?? (added.includes(key) ? source[key] : undefined);
      return typeof value === "string" ? [[key, value]] : [];
    })
  );
}

/** A model and level of the old settings; an empty model was "fast (automatic)", an empty level "automatic". */
export interface OldModelPair {
  model: string;
  reasoning: ReasoningLevel | "";
}
/** What the one-time notice says: the old pairs when the choice really changes for some work, and whether own web or picture models were dropped. */
export interface ModelMigrationNotice {
  before?: { chat: OldModelPair; content: OldModelPair };
  mediaReset: boolean;
  /** New picture books run on other models than before. */
  booksChanged: boolean;
}

/**
 * What to tell the user once about the move to one model, or null: nothing to move, or told before (a backup is there). The
 * content model and level win, so notes never get a weaker model; an automatic level becomes low.
 */
export function modelMigrationNotice(saved: unknown): ModelMigrationNotice | null {
  if (!hasSplitModelSettings(saved)) return null;
  const old = saved as Record<string, unknown>;
  const booksChanged = bookModelsChange(old);
  // Told about the one model before (the version that moved only the chat and note settings): only the books are new.
  if (old.modelSettingsBackup || !(OLD_KEYS.some(key => key in old) || hasAutoLevel(old)))
    return booksChanged ? { mediaReset: false, booksChanged } : null;
  const pair = (model: unknown, level: unknown): OldModelPair => ({
    model: text(model),
    reasoning: level === "auto" ? "" : normalizeReasoningLevel(level)
  });
  const content = pair(text(old.cliModel) || FALLBACK_MODEL, old.cliReasoning);
  // Data from before the tree had its own setting: everything already ran on the content pair.
  const chat = "treeModel" in old || "treeReasoning" in old ? pair(old.treeModel, old.treeReasoning) : content;
  const now = normalizeReasoningLevel(old.cliReasoning);
  // Fast (automatic) was this very model on Codex.
  const chatModel = chat.model || (content.model === FALLBACK_MODEL ? FALLBACK_MODEL : "");
  const same = chatModel === content.model && chat.reasoning === now && content.reasoning === now;
  return {
    ...(same ? {} : { before: { chat, content } }),
    mediaReset: !!text(old.researchModel) || !!text(old.imageSearchModel),
    booksChanged
  };
}

/** True when a new book now runs on other models than the saved book settings gave it. */
function bookModelsChange(old: Record<string, unknown>): boolean {
  const kept = old.modelSettingsBackup;
  if (kept && typeof kept === "object" && BOOK_KEYS.some(key => key in kept)) return false;
  const { planModel, authorModel, imageModel, proofModel } = bookModels(
    text(old.mapChatModel) || text(old.cliModel) || FALLBACK_MODEL
  );
  const now = [planModel, authorModel, imageModel, proofModel];
  return BOOK_KEYS.some((key, at) => !!text(old[key]) && text(old[key]) !== now[at]);
}

import { FALLBACK_MODEL } from "../ai/model-resolution";
import { normalizeReasoningLevel } from "../ai/task-policy";
import type { ReasoningLevel } from "../ai/types";

/** The settings that were separate until the app had one model and one reasoning level. */
const OLD_KEYS = ["treeModel", "treeReasoning", "researchModel", "imageSearchModel"] as const;
/** The four picture-book models: live settings again, kept in the backup because a version that dropped them saved them only there. */
const BOOK_KEYS = ["bookPlanModel", "bookWriteModel", "bookImageModel", "bookProofModel"] as const;
const BACKUP_KEYS = [...OLD_KEYS, "cliModel", "cliReasoning", "mapChatModel", ...BOOK_KEYS] as const;
export type ModelSettingsBackup = Partial<Record<(typeof BACKUP_KEYS)[number], string>>;

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** Saved data of a version with separate model settings, or with the level "automatic": it is written back in the new form once. */
export function hasSplitModelSettings(saved: unknown): boolean {
  if (!saved || typeof saved !== "object") return false;
  return OLD_KEYS.some(key => key in saved) || (saved as { cliReasoning?: unknown }).cliReasoning === "auto";
}

/** The backup kept in the settings: the one already there, or the old values of data that is migrated now. */
export function modelSettingsBackup(saved: unknown): ModelSettingsBackup | undefined {
  const source = (saved ?? {}) as Record<string, unknown>;
  const kept = source.modelSettingsBackup;
  const from = kept && typeof kept === "object" ? (kept as Record<string, unknown>) : source;
  if (from === source && !hasSplitModelSettings(saved)) return undefined;
  return Object.fromEntries(BACKUP_KEYS.flatMap(key => (typeof from[key] === "string" ? [[key, from[key]]] : [])));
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
}

/**
 * What to tell the user once about the move to one model, or null: nothing to move, no work changes its model or level, or
 * told before (a backup is there). The content model and level win, so notes never get a weaker model; an automatic level
 * becomes low.
 */
export function modelMigrationNotice(saved: unknown): ModelMigrationNotice | null {
  if (!hasSplitModelSettings(saved)) return null;
  const old = saved as Record<string, unknown>;
  if (old.modelSettingsBackup) return null;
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
  const mediaReset = !!text(old.researchModel) || !!text(old.imageSearchModel);
  if (same && !mediaReset) return null;
  return { ...(same ? {} : { before: { chat, content } }), mediaReset };
}

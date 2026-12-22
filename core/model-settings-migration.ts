/** The settings that were separate until the app had one model and one reasoning level. */
const OLD_KEYS = ["treeModel", "treeReasoning", "researchModel", "imageSearchModel"] as const;
/** The four picture-book models: live settings again, kept in the backup because a version that dropped them saved them only there. */
const BOOK_KEYS = ["bookPlanModel", "bookWriteModel", "bookImageModel", "bookProofModel"] as const;
const BACKUP_KEYS = [...OLD_KEYS, "cliModel", "cliReasoning", "mapChatModel", ...BOOK_KEYS] as const;
export type ModelSettingsBackup = Partial<Record<(typeof BACKUP_KEYS)[number], string>>;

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

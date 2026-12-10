/** Message of any thrown value, without relying on instanceof Error (errors may cross realms). */
export function errorMessage(error: unknown): string {
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === "string" ? message : String(error);
}

/** Longest `last-error` stored in a note. */
export const LAST_ERROR_LIMIT = 300;
/** The failure reason kept on a note: the raw error message, whitespace collapsed, cut to {@link LAST_ERROR_LIMIT}. */
export function failureReason(error: unknown): string {
  const message = errorMessage(error).replace(/\s+/g, " ").trim();
  const characters = [...message];
  return characters.length > LAST_ERROR_LIMIT ? `${characters.slice(0, LAST_ERROR_LIMIT - 1).join("")}…` : message;
}

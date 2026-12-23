/** Last 閱讀 / 編輯 choice, kept per map on this device. */
const memory = new Map<string, "levels" | "all">();

interface ModeStore {
  loadLocalStorage?(key: string): unknown;
  saveLocalStorage?(key: string, data: unknown): void;
}

const slot = (path: string): string => `vam-map-mode:${path}`;

export function rememberedMode(app: ModeStore, path: string): "levels" | "all" | null {
  const held = memory.get(path);
  if (held) return held;
  const raw = app.loadLocalStorage?.(slot(path));
  return raw === "levels" || raw === "all" ? raw : null;
}

export function rememberMode(app: ModeStore, path: string, mode: "levels" | "all"): void {
  memory.set(path, mode);
  app.saveLocalStorage?.(slot(path), mode);
}

/** First open: a map with cards under its topic starts in 閱讀; an empty map, or one still being built, starts in 編輯. */
export function defaultMode(hasContent: boolean, building: boolean): "levels" | "all" {
  return hasContent && !building ? "levels" : "all";
}

import { getLanguage } from "obsidian";

/** Obsidian's interface language code ("en" when it cannot be read). */
export function obsidianAppLanguage(): string {
  try {
    return typeof getLanguage === "function" ? getLanguage() : "en";
  } catch {
    return "en";
  }
}

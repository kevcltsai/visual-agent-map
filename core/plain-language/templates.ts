import { translate, type UiLanguage } from "../../i18n";
import { isRecord } from "../is-record";
import { PLAIN_INSTRUCTION_MAX, PLAIN_NAME_MAX } from "./tabs";

/**
 * A 語氣範本 of the tab dialog: a name and a tone it fills in, nothing more. The list is the user's own (the plugin settings),
 * seeded with the built-ins in the interface language; the settings page adds, edits and deletes them.
 */
export interface PlainTemplate {
  name: string;
  tone: string;
}

/** The built-in templates, in the order they are offered. */
export const BUILTIN_PLAIN_TEMPLATES = ["plain", "kid", "friend", "conclusion", "expert"] as const;

export function builtinPlainTemplates(language: UiLanguage): PlainTemplate[] {
  return BUILTIN_PLAIN_TEMPLATES.map(id => ({
    name: translate(language, `ui.plain_template_${id}`),
    tone: translate(language, `ui.plain_template_${id}_tone`)
  }));
}

/** One template as the dialog would save it (spaces folded, cut to the tab limits), or undefined when a field is empty. */
export function plainTemplateOf(name: unknown, tone: unknown): PlainTemplate | undefined {
  const cleanName = typeof name === "string" ? name.replace(/\s+/g, " ").trim().slice(0, PLAIN_NAME_MAX) : "";
  const cleanTone = typeof tone === "string" ? tone.trim().slice(0, PLAIN_INSTRUCTION_MAX) : "";
  return cleanName && cleanTone ? { name: cleanName, tone: cleanTone } : undefined;
}

/** The saved list (the usable entries, in order); undefined when nothing was saved, so the built-ins are seeded. */
export function normalizePlainTemplates(value: unknown): PlainTemplate[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.flatMap(item => (isRecord(item) ? (plainTemplateOf(item.name, item.tone) ?? []) : []));
}

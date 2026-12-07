import { compact, settingLines, settingValue } from "./research-plan-block";
import { lineText, nameKey, type PlanAssumption } from "./steps/research-plan/step";

/**
 * The settings a card was written with, as the card's `research-settings` frontmatter list holds them: one `name: value`
 * string per setting. Pure text functions; the stored plan is the only source of the values, never the note text.
 */
export interface UsedSetting {
  name: string;
  value: string;
}

/** One stored string: the name has no colon (as the plan block writes it), so the first colon splits name from value. */
export function formatResearchSetting(name: string, value: string): string {
  const key = lineText(name.replace(/[:：]/g, " "));
  const text = settingValue(value);
  return key && text ? `${key}: ${text}` : "";
}

/** The stored list read back; anything that is not a `name: value` string is skipped (hand-edited or older frontmatter). */
export function parseResearchSettings(stored: unknown): UsedSetting[] {
  if (!Array.isArray(stored)) return [];
  const used: UsedSetting[] = [];
  for (const entry of stored) {
    if (typeof entry !== "string") continue;
    const at = entry.search(/[:：]/);
    if (at < 0) continue;
    const name = lineText(entry.slice(0, at));
    const value = settingValue(entry.slice(at + 1));
    if (name && value) used.push({ name, value });
  }
  return used;
}

/** One setting whose value in the root card is no longer the one the card was written with. */
export interface ChangedSetting {
  name: string;
  /** The value the card was written with. */
  was: string;
  /** The value the root card holds now. */
  now: string;
}

/**
 * The settings of `used` whose current value differs from the one used. A name is found by {@link nameKey}, a value compared
 * by {@link compact}; the "assumption" mark is not part of a value. A setting the root no longer has, or has more than once,
 * is never marked (a guess would mark the wrong card).
 */
export function changedSettings(
  used: readonly UsedSetting[],
  rootAssumptions: readonly PlanAssumption[]
): ChangedSetting[] {
  const changed: ChangedSetting[] = [];
  for (const setting of used) {
    const found = settingLines(rootAssumptions, setting.name);
    const duplicated = rootAssumptions.filter(item => nameKey(item.name) === nameKey(setting.name)).length > 1;
    if (found.length !== 1 || duplicated) continue;
    const now = settingValue(found[0].value) || found[0].value;
    const was = settingValue(setting.value) || setting.value;
    if (compact(now) !== compact(was)) changed.push({ name: found[0].name, was, now });
  }
  return changed;
}

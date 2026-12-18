import { PLAIN_INSTRUCTION_MAX } from "./tabs";

/**
 * The choices a 白話 tab is made of (reader, tone, examples, length, technical terms, comparisons) and the 語氣說明 the AI is told,
 * composed from them. A tab stores the choices (`PlainTab.options`) and the composed text; the text is data for the AI, never rules.
 */
export const PLAIN_GROUPS = {
  aud: ["general", "kid", "teen", "senior", "junior"],
  tone: ["neutral", "friend", "gentle", "direct"],
  ex: ["few", "some", "many"],
  len: ["shorter", "same", "longer"],
  jar: ["keep", "plain"],
  met: ["none", "some", "many"]
} as const;
export type PlainGroup = keyof typeof PLAIN_GROUPS;
export const PLAIN_GROUP_KEYS = Object.keys(PLAIN_GROUPS) as PlainGroup[];
export type PlainChoices = Record<PlainGroup, string>;

/** The longest one-sentence addition, so the composed instruction stays inside {@link PLAIN_INSTRUCTION_MAX}. */
export const PLAIN_EXTRA_MAX = 100;

export const PLAIN_PRESETS = {
  plain: { aud: "general", tone: "neutral", ex: "some", len: "same", jar: "keep", met: "some" },
  kid: { aud: "kid", tone: "gentle", ex: "many", len: "longer", jar: "plain", met: "many" },
  friend: { aud: "general", tone: "friend", ex: "some", len: "same", jar: "plain", met: "some" },
  conclusion: { aud: "general", tone: "direct", ex: "few", len: "shorter", jar: "keep", met: "none" },
  custom: { aud: "general", tone: "neutral", ex: "some", len: "same", jar: "keep", met: "some" }
} as const satisfies Record<string, PlainChoices>;
export type PlainPreset = keyof typeof PLAIN_PRESETS;
export const PLAIN_PRESET_IDS = Object.keys(PLAIN_PRESETS) as PlainPreset[];

/** The words of the composed text; the caller gives them in the user's language. */
export interface PlainWords {
  group(group: PlainGroup): string;
  value(group: PlainGroup, value: string): string;
  line(group: string, value: string): string;
  extra(text: string): string;
  facts: string;
}

const valid = (group: PlainGroup, value: unknown): value is string =>
  typeof value === "string" && (PLAIN_GROUPS[group] as readonly string[]).includes(value);

/** The choices a tab stored (anything unknown falls back to the "plain" preset) and its extra sentence. */
export function readChoices(options: Record<string, string> | undefined): { choices: PlainChoices; extra: string } {
  const choices: PlainChoices = { ...PLAIN_PRESETS.plain };
  for (const group of PLAIN_GROUP_KEYS) {
    const value = options?.[group];
    if (valid(group, value)) choices[group] = value;
  }
  return { choices, extra: (options?.extra ?? "").slice(0, PLAIN_EXTRA_MAX) };
}

/** The options a tab stores for these choices. */
export const choiceOptions = (choices: PlainChoices, extra: string): Record<string, string> => ({
  ...choices,
  ...(extra.trim() ? { extra: extra.trim().slice(0, PLAIN_EXTRA_MAX) } : {})
});

/** The 語氣說明 for the choices: one line per choice, the extra sentence, then the rule that facts and numbers stay. */
export function composeInstruction(choices: PlainChoices, extra: string, words: PlainWords): string {
  const lines = PLAIN_GROUP_KEYS.map(group => words.line(words.group(group), words.value(group, choices[group])));
  const more = extra.trim().replace(/\s+/g, " ").slice(0, PLAIN_EXTRA_MAX);
  return [...lines, ...(more ? [words.extra(more)] : []), words.facts].join(" ").slice(0, PLAIN_INSTRUCTION_MAX);
}

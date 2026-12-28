import { parseYaml } from "obsidian";

export function marker(value: unknown): boolean {
  return value === true || value === "true";
}
export function frontmatter(content: string): Record<string, unknown> {
  const yaml = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
  return yaml ? ((parseYaml(yaml) ?? {}) as Record<string, unknown>) : {};
}

/** A frontmatter value a writer sets: a string, a list of strings, true, or null to remove the key. */
type FrontmatterValue = string | string[] | boolean | number | null;
/**
 * Sets or removes top-level frontmatter keys and leaves every other line, and the body, exactly as it was. A key that
 * is already there keeps its place; new keys go at the end. Strings are written as JSON strings, which are valid YAML
 * double-quoted scalars.
 */
export function setFrontmatterKeys(content: string, values: Record<string, FrontmatterValue>): string {
  const render = (key: string, value: string | string[] | boolean | number): string[] =>
    typeof value === "boolean" || typeof value === "number"
      ? [`${key}: ${value}`]
      : Array.isArray(value)
        ? value.length
          ? [`${key}:`, ...value.map(item => `  - ${JSON.stringify(item)}`)]
          : [`${key}: []`]
        : [`${key}: ${JSON.stringify(value)}`];
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?=\r?\n|$)/.exec(content);
  // The lines of the block keep their own ending, whatever the text below it uses.
  const eol = (match?.[0] ?? content).includes("\r\n") ? "\r\n" : "\n";
  if (!match) {
    const lines = Object.entries(values).flatMap(([key, value]) => (value === null ? [] : render(key, value)));
    return lines.length ? `---${eol}${lines.join(eol)}${eol}---${eol}${content}` : content;
  }
  const kept: string[] = [];
  const written = new Set<string>();
  let skipping = false;
  for (const line of match[1].split(/\r?\n/)) {
    const match = /^(?:([A-Za-z][\w-]*)|"([A-Za-z][\w-]*)"|'([A-Za-z][\w-]*)')\s*:/.exec(line);
    const key = match?.[1] ?? match?.[2] ?? match?.[3];
    if (key) {
      skipping = Object.keys(values).includes(key);
      if (skipping && !written.has(key)) {
        written.add(key);
        const value = values[key];
        if (value !== null) kept.push(...render(key, value));
      }
    } else if (skipping && !/^\s+|^-(\s|$)/.test(line) && line !== "") skipping = false;
    if (!skipping) kept.push(line);
  }
  for (const [key, value] of Object.entries(values))
    if (!written.has(key) && value !== null) kept.push(...render(key, value));
  return `---${eol}${kept.join(eol)}${eol}---${content.slice(match[0].length)}`;
}
/** The note's pending title suggestion from its frontmatter; nothing unless all three keys are non-empty text. */
export function readTitleSuggestion(fm: Record<string, unknown>): {
  titleSuggestion?: { title: string; reason: string; for: string };
} {
  const { "title-suggestion": title, "title-suggestion-reason": reason, "title-suggestion-for": forTitle } = fm;
  return typeof title === "string" &&
    title &&
    typeof reason === "string" &&
    reason &&
    typeof forTitle === "string" &&
    forTitle
    ? { titleSuggestion: { title, reason, for: forTitle } }
    : {};
}

import { inertCode } from "./inert-code";

/** Why a card or map title cannot be saved: it would break the note's H1 or a `[[link|alias]]`. */
export type TitleProblem = "fence" | "brackets";

/** The reason a user-typed title is refused, or undefined when it is safe. `#` is allowed. */
export function titleProblem(text: string): TitleProblem | undefined {
  if (text.includes("```")) return "fence";
  if (text.includes("[[") || text.includes("]]")) return "brackets";
  return undefined;
}

/** Cleans an AI-generated title: removes ``` and turns `[[` into `[` and `]]` into `]`. Also used for names a person types (the map and card names). */
export function sanitizeGeneratedTitle(text: string): string {
  let out = text.replace(/`{3,}/g, "");
  while (out.includes("[[") || out.includes("]]")) out = out.replace(/\[\[/g, "[").replace(/\]\]/g, "]");
  return out;
}

/**
 * The math commands that make Obsidian's MathJax load an address (measured, 1.15.1): `\style` and `\mmlToken` carry a style or
 * attribute, and `\U` writes any character back into the parse stream (`\U{5C}style{…}`). A name is followed by no letter, so
 * `\Upsilon`, `\Uparrow` and `\styleX` are other commands. Every other command (`\bbox`, `\class`, `\cssId`, `\data`, `\href`,
 * `\color`, `\unicode`) was measured to load nothing by itself. This is a partial measure: it finds only names written
 * directly, and other commands can build these names.
 */
export const ACTIVE_MATH_COMMAND = /\\(?:style|mmlToken|U)(?![A-Za-z])/g;

/** AI text with each of those commands written as text: a zero-width space after its backslash, the rest unchanged. Idempotent. */
export function neutralizeMathCommands(text: string): string {
  return text.replace(ACTIVE_MATH_COMMAND, match => `\\\u200b${match.slice(1)}`);
}

/**
 * A title a model wrote. It is the note's H1, so no picture or tag in it may load an address either: on top of
 * {@link sanitizeGeneratedTitle}, `![` becomes `[`, a `<` that opens a tag becomes `＜` and a directly written math command that loads an address is
 * written as text ({@link neutralizeMathCommands}), and so is code a plugin would run ({@link inertCode}; a Templater tag gets the same wide `＜`).
 * Never for a name the user typed.
 */
export function sanitizeModelTitle(text: string): string {
  return inertCode(
    neutralizeMathCommands(
      sanitizeGeneratedTitle(text)
        .replace(/(?<!!)!+(?=\[)/g, "")
        .replace(/<(?=[A-Za-z/!?%])/g, "＜")
    )
  );
}

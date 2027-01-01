import { fencedLines } from "../ai/markdown-blocks";

/** `[~]`, with the space before it: the writer's mark for a sentence that states nothing to check. Not a number: `x[0]` is a real thing in a formula. */
const NOTHING_TO_CHECK = /(?:(?<![ \t])[ \t]+|(?<![!\\]))\[~\](?![(:])/g;
const INLINE_CODE = /`+[^`\n]*`+/g;

/**
 * `text` without the `[~]` a 淺研究 puts after its own examples and connecting sentences (steps/task/shallow-search). Code and the lines
 * the note already had (`own`) stay: there it is the user's.
 */
export function withoutMarks(text: string, own = ""): string {
  if (!text.includes("[~]")) return text;
  const lines = text.split("\n");
  const code = fencedLines(lines);
  const mine = new Set(own.split("\n").map(line => line.trim()));
  return lines
    .map((line, at) => {
      if (code[at] || !line.includes("[~]") || mine.has(line.trim())) return line;
      const kept: string[] = [];
      return line
        .replace(INLINE_CODE, held => `\uE000${kept.push(held) - 1}\uE001`)
        .replace(NOTHING_TO_CHECK, "")
        .replace(/\uE000(\d+)\uE001/g, (_, index) => kept[Number(index)]);
    })
    .join("\n");
}

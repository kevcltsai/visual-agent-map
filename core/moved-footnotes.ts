import { decodeCalloutSections } from "./repository-note-body";
import { upgradeLegacyAimText } from "./legacy-names";
import { readTags } from "./note-tags";
import { withoutPlanRegions } from "./research-plan-region";
import { detailBlockOf, replaceDetailBlock } from "./book-pipeline/note-sections";

const DEFINITION = /^\[\^([^\]\s]+)\]:/;
const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const uses = (text: string, id: string): boolean =>
  text.split(`[^${id}]`).some((after, at) => at > 0 && !after.startsWith(":"));

/**
 * A formatter such as Linter moves all footnotes of a note to its end, out of the Detail they belong to. The next research then took the
 * Detail for changed by the user and added its own `[^1]` beside the old one. Here a definition after the Detail that only the Detail
 * uses, and does not define itself, stands at the Detail's end again; every other line stays where it is.
 */
export function withOwnFootnotes(note: string): string {
  const detail = detailBlockOf(note);
  if (detail === undefined || !detail.includes("[^")) return note;
  const at = note.indexOf(detail) + detail.length;
  const rest = note.slice(at);
  if (!/^\[\^/m.test(rest)) return note;
  const own = new Set(detail.split("\n").flatMap(line => DEFINITION.exec(line)?.[1] ?? []));
  const lines = rest.split("\n");
  const outside = note.slice(0, note.indexOf(detail)) + rest;
  const moved: string[] = [];
  const left: string[] = [];
  let fence = "";
  for (let i = 0; i < lines.length; i++) {
    const mark = FENCE.exec(lines[i])?.[1][0];
    if (mark && (!fence || fence === mark)) fence = fence ? "" : mark;
    const id = fence ? undefined : DEFINITION.exec(lines[i])?.[1];
    if (id === undefined || own.has(id) || !uses(detail, id) || uses(outside, id)) {
      left.push(lines[i]);
      continue;
    }
    own.add(id);
    moved.push(lines[i]);
    // The further lines of a long one are set in.
    while (/^(?: {2,}|\t)\S/.test(lines[i + 1] ?? "")) moved.push(lines[++i]);
  }
  if (!moved.length) return note;
  const whole = note.slice(0, at) + left.join("\n").replace(/(?<!\n)\n{3,}$/, "\n");
  const gap = /\n\[\^[^\]\s]+\]:[^\n]*(?:\n\s*)?$/.test(detail) ? "\n" : "\n\n";
  return replaceDetailBlock(whole, `${detail.trimEnd()}${gap}${moved.join("\n").trimEnd()}\n`);
}

/** The text of a note file as its sections are read: the stored research plan is not part of any section, so it goes first. */
export const readableNote = (raw: string): string =>
  decodeCalloutSections(upgradeLegacyAimText(readTags(withOwnFootnotes(withoutPlanRegions(raw)))));

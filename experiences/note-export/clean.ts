/**
 * The text of a card as a plain note can hold it: no marks, records or boxes of the program, and every link and file it names cut out
 * as a part of its own, because where it points depends on the vault the note goes to. Pure.
 */
import { updateLogKeys } from "../../ai/section-aliases";
import { figNum, parseFigure, type FigureSpec } from "../../core/book-pipeline/figure-spec";
import { fencedLines, withoutHiddenCallouts } from "../../core/book-pipeline/note-sections";
import { decodeCalloutSections, detailLead, withoutReference } from "../../core/repository-note-body";
import { splitReferences } from "../../core/repository-note-references";
import { withoutPlanRegions } from "../../core/research-plan-region";
import { NOTE_HEADING_SETS } from "../../i18n";
import { dropWritebackBackupLines } from "../sharing/share-clean";
import { classifyShareTarget, markdownCodeRanges } from "../sharing/share-code";

/** A link to a note. `cell`: it stands in a table, where a bar has to be escaped. */
export interface LinkPart {
  kind: "link";
  target: string;
  label: string;
  cell: boolean;
}
/** A picture or another file of the vault, shown in place (`embed`) or linked. */
export interface FilePart {
  kind: "file";
  ref: string;
  /** The text of a link, or what stands behind the bar of an embed: its width or its description. */
  label: string;
  embed: boolean;
  cell: boolean;
}
export type BodyPart = string | LinkPart | FilePart;

const START = "<!-- visual-agent-map:detail:start -->";
const END = "<!-- visual-agent-map:detail:end -->";
const PROGRAM_COMMENT = /<!--\s*(?:visual-agent-map|vam-|book-|aim-|agent-map)[\s\S]*?-->/g;
const PROGRAM_MARK = /(?<![ \t])[ \t]*(?:%%|％％)vam-[^%％\n]*(?:%%|％％)/g;
/** The sections the program reads or writes; every other `## ` section of a card's note is the user's. */
const PROGRAM_SECTIONS = new Set([
  ...NOTE_HEADING_SETS.flatMap(set => [...Object.keys(set), ...Object.values(set)]),
  "Preview",
  "預覽",
  "Visual References",
  "New Findings"
]);

/** What the user wrote in a card's note outside the parts the program has: before the Detail, after it, in sections of their own. */
export function ownWords(raw: string): string {
  const { note, after } = splitReferences(raw);
  const content = decodeCalloutSections(withoutReference(withoutPlanRegions(note))).replace(
    /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/,
    ""
  );
  const lines = content.split("\n");
  const code = fencedLines(lines);
  const own: string[] = [];
  let inDetail = false;
  // The title and what stands right under it, up to the first section.
  let mine = true;
  for (const [at, line] of lines.entries()) {
    const text = line.trim();
    if (text === START) inDetail = true;
    else if (text === END) {
      inDetail = false;
      mine = true;
    } else if (!inDetail) {
      const heading = code[at] ? undefined : /^## (.*\S|.)\s*$/.exec(line)?.[1];
      if (heading !== undefined) mine = !PROGRAM_SECTIONS.has(heading);
      if (mine && !/^# /.test(line) && heading !== "User Notes") own.push(line);
    }
  }
  const lead = detailLead(content);
  return [lead, own.join("\n"), after]
    .map(text => tidy(text))
    .filter(Boolean)
    .join("\n\n");
}

/** Without the program's marks and records; the code the text shows stays as it is. */
function tidy(text: string): string {
  const lines = withoutHiddenCallouts(text.replace(/\r\n?/g, "\n").split("\n")).join("\n");
  return withoutEmptyLog(outsideCode(lines, prose => cleanProse(prose), figureTable))
    .replace(/(?<![ \t])[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
const cleanProse = (text: string): string =>
  dropWritebackBackupLines(text)
    .replace(PROGRAM_COMMENT, "")
    .replace(PROGRAM_MARK, "")
    .replace(/(>[ \t]*\[!)vam-[\w-]+(?:\|[^\]\n]*)?\]/g, "$1note]");

function outsideCode(text: string, prose: (part: string) => string, code: (part: string) => string): string {
  let out = "";
  let from = 0;
  for (const { start, end } of markdownCodeRanges(text)) {
    out += prose(text.slice(from, start)) + code(text.slice(start, end));
    from = end;
  }
  return out + prose(text.slice(from));
}

/** The program's update log goes with its last line: a heading over nothing says nothing. */
function withoutEmptyLog(text: string): string {
  const names = updateLogKeys();
  const lines = text.split("\n");
  const code = fencedLines(lines);
  const heading = (at: number): string | undefined =>
    code[at] ? undefined : /^#{1,6}\s+(\S(?:.*\S)?|.(?=[\n\r\u2028\u2029]*$))\s*$/.exec(lines[at] ?? "")?.[1];
  const gone = new Set<number>();
  lines.forEach((_, at) => {
    if (!names.has(heading(at)?.toLowerCase() ?? "")) return;
    let end = at + 1;
    while (end < lines.length && !lines[end].trim()) end++;
    if (end === lines.length || heading(end) !== undefined) gone.add(at);
  });
  return gone.size ? lines.filter((_, at) => !gone.has(at)).join("\n") : text;
}

/** A chart only VAM can draw, as a table (or list) with the same words and numbers. */
function figureTable(block: string): string {
  const body = /^ {0,3}(`{3,}|~{3,})vam-figure[^\n]*\n([\s\S]*?)\n[^\n]*$/.exec(block)?.[2];
  if (body === undefined) return block;
  try {
    const parsed = parseFigure(JSON.parse(body));
    return parsed.ok ? `\n${tableOf(parsed.spec)}\n` : "";
  } catch {
    return "";
  }
}
const cellText = (text: string): string => text.replace(/\|/g, "\\|");
const table = (head: string[], rows: string[][]): string =>
  [head, head.map(() => "---"), ...rows].map(row => `| ${row.map(cellText).join(" | ")} |`).join("\n");
function tableOf(spec: FigureSpec): string {
  if (spec.type === "bar") {
    const series = [...new Set(spec.groups.flatMap(group => group.values.map(value => value.series ?? "")))];
    return table(
      ["", ...series.map(name => [name, spec.unit].filter(Boolean).join(" "))],
      spec.groups.map(group => [
        group.label,
        ...series.map(name => group.values.find(value => (value.series ?? "") === name)?.value ?? "")
      ])
    );
  }
  if (spec.type === "scale")
    return table(
      ["", spec.unit ?? `${spec.min}–${spec.max}`],
      [...spec.marks]
        .sort((a, b) => figNum("at" in a ? a.at : a.from) - figNum("at" in b ? b.at : b.from))
        .map(mark => [mark.label, "at" in mark ? mark.at : `${mark.from}–${mark.to}`])
    );
  if (spec.type === "graph") {
    const name = new Map(spec.nodes.map(node => [node.id, node.label]));
    const linked = new Set(spec.edges.flatMap(edge => [edge.from, edge.to]));
    return [
      ...spec.edges.map(
        edge =>
          `- ${name.get(edge.from) ?? edge.from} ${spec.directed ? "→" : "–"} ${name.get(edge.to) ?? edge.to}${edge.label ? `: ${edge.label}` : ""}`
      ),
      ...spec.nodes.filter(node => !linked.has(node.id)).map(node => `- ${node.label}`)
    ].join("\n");
  }
  const cells = new Map(spec.cells.map(cell => [`${cell.row},${cell.col}`, cell.cut ? "✕" : (cell.label ?? "●")]));
  const cols = Array.from({ length: figNum(spec.cols) }, (_, at) => at + 1);
  const rows = Array.from({ length: figNum(spec.rows) }, (_, at) => at + 1);
  const board = table(
    ["", ...cols.map(String)],
    rows.map(row => [String(row), ...cols.map(col => cells.get(`${row},${col}`) ?? "")])
  );
  const pairs = spec.pairs.map(
    ({ a, b, label }) => `- (${a.join(", ")}) – (${b.join(", ")})${label ? `: ${label}` : ""}`
  );
  return pairs.length ? `${board}\n\n${pairs.join("\n")}` : board;
}

const decoded = (ref: string): string => {
  try {
    return decodeURIComponent(ref);
  } catch {
    return ref;
  }
};
const nameOf = (target: string): string => (target.split("#")[0].split("/").pop() ?? target).replace(/\.md$/i, "");
const REFERENCE = /((?<!\[\[)!|(?<![![]))\[\[([^\]\n]+)\]\]|((?<!\[)!?)\[([^\]\n]*)\]\((<[^>\n]*>|[^)\n]+)\)/g;

/** The cleaned text, with its links to notes and its files as parts. */
export function bodyParts(text: string): BodyPart[] {
  const clean = tidy(text);
  const parts: BodyPart[] = [];
  const push = (part: BodyPart): void => {
    const last = parts.at(-1);
    if (typeof part === "string" && typeof last === "string") parts[parts.length - 1] = last + part;
    else if (part) parts.push(part);
  };
  const prose = (part: string, offset: number): void => {
    let from = 0;
    for (const match of part.matchAll(REFERENCE)) {
      push(part.slice(from, match.index));
      from = match.index + match[0].length;
      push(reference(match, inTable(clean, offset + match.index)));
    }
    push(part.slice(from));
  };
  let from = 0;
  for (const { start, end } of markdownCodeRanges(clean)) {
    prose(clean.slice(from, start), from);
    push(clean.slice(start, end));
    from = end;
  }
  prose(clean.slice(from), from);
  return parts;
}
/** Whether the line at `index` is a table row: a bar in a link there would end the cell. */
function inTable(text: string, index: number): boolean {
  const line = text.slice(text.lastIndexOf("\n", index - 1) + 1, index).replace(/^[ \t>]*/, "");
  return line.startsWith("|");
}
function reference(match: RegExpMatchArray, cell: boolean): BodyPart {
  const [all, wikiEmbed, inner, embed, text, address] = match;
  if (inner !== undefined) {
    const [target, ...rest] = inner.split(/\\?\|/);
    const label = rest.join("|").trim();
    if (!target.split("#")[0].trim()) return all; // a place in this same note
    return part(target.trim(), label, !!wikiEmbed, cell || /\\\|/.test(inner));
  }
  const raw = address
    .trim()
    .replace(/^<([^>]*)>.*$/, "$1")
    .replace(/(?<!\s)\s+["'][^"']*["']$/, "");
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(raw)) return /^(?:file|obsidian|app):/i.test(raw) ? (text ?? "") : all;
  return part(decoded(raw), text ?? "", !!embed, cell);
}
function part(target: string, label: string, embed: boolean, cell: boolean): BodyPart {
  const path = target.split("#")[0].trim();
  if (classifyShareTarget(path) === "note")
    return { kind: "link", target: path, label: label && !embed ? label : nameOf(path), cell };
  return { kind: "file", ref: path, label, embed, cell };
}

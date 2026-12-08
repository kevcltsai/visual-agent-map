import type { AdmissionContext } from "../../admission";
import type { AiCalls } from "../../ai-calls";
import { chapterLength, type LengthUnit } from "../../book-pipeline/settings";
import { noteNumbers, numberTokens, linksOf } from "../../evidence-tokens";
import { neutralizeAiMarkdown } from "../../../ai/markdown-neutralize";
import { stepEffort } from "../../provider-step-runner";
import { prepareStep, renderTemplate, type StepDefinition } from "../../step-runner";
import type { FigureCode } from "../../book-pipeline/figure-spec";
import { parseFigure } from "../../book-pipeline/figure-spec";
import {
  checkFigurePhoneLimits,
  checkMermaidPhoneLimits,
  phoneLimitsPrompt,
  type PhoneCheck
} from "../../book-pipeline/figure-limits";
import { cleanReason, type FigureCheckCode } from "./check-figures";
import { checkDiagram, checkFigureDraft, figureSchema, type DiagramRejectCode } from "./draw-diagrams";
import { arrayOf, languageInstruction, parseJson, recordOf, type BookStepBase } from "./base";
import type { FindImagesSlot } from "./find-images";
import template from "./compose-figures.md";
import againTemplate from "./compose-figures-again.md";
import firstTemplate from "./compose-figures-first.md";

/** One part of the researched draft: its heading ("" = no heading), the section as the draft has it (`raw`, heading line included) and its text without the heading and without picture markers (`text`, what the model sees). */
export interface DraftSection {
  heading: string;
  raw: string;
  text: string;
}

export interface ComposeFiguresRequest extends BookStepBase {
  /** The chapter's title and summary. */
  chapter: string;
  /** The sections to compose; `length` is how long the block's text should be (see {@link sectionTargets}). */
  sections: readonly (DraftSection & { length?: number })[];
  /** The planned points, as the plan words them (a hint). */
  points: readonly string[];
  /** The chapter's acceptance checklist: what a section states of it must be in that section's block. */
  mustKeep: readonly string[];
  slots: readonly FindImagesSlot[];
  /** The composed text's length ceiling (the kind's share of the card's ceiling) and its unit. */
  ceiling: number;
  unit: LengthUnit;
  /** A second ask: only these sections, with why each last answer was refused. */
  again?: {
    from: readonly string[];
    /** `reason` is the checker's words: untrusted model text, shown to the author as data only. */
    problems: readonly { from: string; code: string; reason?: string }[];
  };
}

/** One block the model offers (untrusted until {@link checkComposedBlocks} passes it): a figure or a chart, and the short text beside it. */
export interface ComposedBlock {
  from: string;
  text: string;
  slot?: number;
  title: string;
  mermaid?: string;
  figure?: unknown;
}

const POINT_MAX = 120;
const POINTS_MAX = 12;
const SLOT_TEXT_MAX = 160;
const SECTION_SHOWN_MAX = 6000;
/** As long as the longest section shown: the length asked for is a share of the section (see {@link sectionTargets}) and the program checks it; a smaller limit here could fail the whole call. */
const TEXT_MAX = SECTION_SHOWN_MAX;
const MAX_BLOCKS = 24;

const MARKER = /〔圖位\s*(\d+)[^〕]*〕/g;
// A closing sequence of #s counts only after a space (`### Title ##`); `### C#` ends in the name.
const HEADING = /^###(?!#)\s+(.+?)(?:\s+#+)?\s*$/;
const FENCE = /^\s*(`{3,}|~{3,})/;

/**
 * The draft cut into sections. A draft with no `###` heading is one section (heading ""), so a draft with no structure gets one
 * block. Otherwise the part before the first heading (when it has text) is a section with heading "" and each `###` heading starts
 * one (deeper headings stay inside), also with exactly one heading. `text` has no picture markers.
 */
export function splitDraft(draft: string): DraftSection[] {
  const lines = draft.replace(/\r\n?/g, "\n").split("\n");
  const starts: { at: number; heading: string }[] = [];
  let fence = "";
  lines.forEach((line, at) => {
    const open = FENCE.exec(line);
    if (open) {
      if (!fence) fence = open[1][0];
      else if (open[1][0] === fence) fence = "";
      return;
    }
    if (fence) return;
    const match = HEADING.exec(line);
    if (match) starts.push({ at, heading: match[1].trim() });
  });
  const clean = (text: string): string =>
    text
      .replace(/^[ \t]*〔圖位[^〕]*〕[ \t]*$/gm, "")
      .replace(MARKER, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  if (!starts.length) return [{ heading: "", raw: draft.trim(), text: clean(draft) }];
  const out: DraftSection[] = [];
  const lead = lines.slice(0, starts[0].at).join("\n");
  if (lead.trim()) out.push({ heading: "", raw: lead.trim(), text: clean(lead) });
  starts.forEach((start, i) => {
    const body = lines.slice(start.at, i + 1 < starts.length ? starts[i + 1].at : lines.length);
    out.push({ heading: start.heading, raw: body.join("\n").trim(), text: clean(body.slice(1).join("\n")) });
  });
  return out;
}

const HEADING_LINE = /^ {0,3}#{1,3}(?!#)\s+\S/;
/** A link reference definition (`[label]: address`, its title maybe on the next line); a footnote definition (`[^n]:`) is another thing. */
const LINK_DEFINITION = /^ {0,3}\[(?!\^)[^\]\n]+\]:/;
const CALLOUT_LINE = /^\s*>\s*\[!/m;

/**
 * The sections that may be composed: the model sees the whole section and a block replaces all of it, so a section is left out
 * (its draft stays as it is) when something in it would be lost or the model could not see it all: its text is longer than the model
 * is shown, its heading is also another section's (a block could not tell them apart), it holds a reader note, a hidden comment or a
 * callout, it holds a link reference definition (another section may use it, and its title may stand on the next line), or it holds a
 * heading of level 1 to 3 other than the one that starts it.
 */
export function composableSections(sections: readonly DraftSection[]): Set<number> {
  const out = new Set<number>();
  sections.forEach((section, at) => {
    if (section.text.length > SECTION_SHOWN_MAX) return;
    if (section.heading && sections.some((other, i) => i !== at && other.heading === section.heading)) return;
    if (/%%|<!--/.test(section.raw) || CALLOUT_LINE.test(section.raw)) return;
    let fence = "";
    const lines = section.raw.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const open = FENCE.exec(lines[i]);
      if (open) {
        if (!fence) fence = open[1][0];
        else if (open[1][0] === fence) fence = "";
        continue;
      }
      if (fence || (i === 0 && section.heading)) continue;
      if (HEADING_LINE.test(lines[i]) || LINK_DEFINITION.test(lines[i])) return;
    }
    out.add(at);
  });
  return out;
}

const objectOf = (properties: Record<string, unknown>, required: string[]): unknown => ({
  type: "object",
  additionalProperties: false,
  properties,
  required
});

export function composeSchema(): unknown {
  return objectOf(
    {
      blocks: {
        type: "array",
        maxItems: MAX_BLOCKS,
        items: objectOf(
          {
            from: { type: "string", maxLength: 200 },
            slot: { type: "integer", minimum: 1 },
            title: { type: "string", minLength: 1, maxLength: 80 },
            text: { type: "string", minLength: 1, maxLength: TEXT_MAX },
            mermaid: { type: "string", minLength: 1, maxLength: 1500 },
            figure: figureSchema()
          },
          ["from", "slot", "title", "text"]
        )
      }
    },
    ["blocks"]
  );
}

/** Reads `blocks` only. A malformed item (not an object, no string text or title) is dropped alone; every other field is left to the checks. */
export function parseComposeFigures(raw: string): ComposedBlock[] {
  const value = parseJson(raw);
  const out: ComposedBlock[] = [];
  for (const entry of arrayOf(value.blocks, "blocks").slice(0, MAX_BLOCKS)) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const item = recordOf(entry, "block");
    if (typeof item.text !== "string" || !item.text.trim() || typeof item.title !== "string") continue;
    const block: ComposedBlock = {
      from: typeof item.from === "string" ? item.from.trim() : "",
      text: item.text,
      title: item.title
    };
    if (typeof item.slot === "number") block.slot = item.slot;
    if (typeof item.mermaid === "string" && item.mermaid.trim()) block.mermaid = item.mermaid;
    if (item.figure && typeof item.figure === "object" && !Array.isArray(item.figure)) block.figure = item.figure;
    out.push(block);
  }
  return out;
}

// ---- the program's check of the blocks (a failing block is dropped alone) ------------------------------------------------------

export type ComposeRejectCode =
  | "unknown_heading"
  | "no_figure"
  | "both_figures"
  | "no_slot"
  | "slot_used"
  | "unsafe_text"
  | "number_not_in_draft"
  | "link_not_in_draft"
  | "too_long"
  | "figure_retold"
  | "phone_limit"
  | "syntax"
  | "unsafe"
  | "no_block"
  | "call_failed"
  | "unchecked"
  | FigureCheckCode
  | DiagramRejectCode
  | FigureCode;

export interface AcceptedBlock {
  /** Index into the sections. */
  section: number;
  text: string;
  slot: number;
  title: string;
  /** The chart body, or with `fence` the canonical JSON of the figure. */
  body: string;
  fence?: "vam-figure";
}
export interface RejectedBlock {
  from: string;
  code: ComposeRejectCode;
  /** What to change: the checker's reason (untrusted, short) or the program's own. It goes only into the re-ask, never into a note. */
  reason?: string;
}
export interface ComposeCheckContext {
  sections: readonly DraftSection[];
  /** The whole draft (without picture markers): the one source of numbers, links and figure content. */
  draft: string;
  /** The planned slot numbers. */
  slots: readonly number[];
  /** Each section's text ceiling. */
  caps: readonly number[];
  unit: LengthUnit;
  /** The sections the answer may fill (a second ask names only some); absent: all. */
  open?: ReadonlySet<number>;
  /** Slots already taken by blocks accepted earlier. */
  taken?: ReadonlySet<number>;
}

/** The most of a figure's own numbers its block's text may repeat (starting value, no evidence). */
export const FIGURE_RETOLD_MAX = 0.5;

const BLOCK_SYNTAX = /^(?:\s{4,}|\t|[#>|]|[-*+]\s|\d+[.)]\s|(?:`{3,}|~{3,}))/;
/** A text that must not reach the note: block syntax, a fence, an image, HTML, a hidden comment or marker, or a callout line. */
function unsafeText(text: string): boolean {
  // The shared guard (inline queries, Templater tags, active HTML, address-loading math commands): anything it would change is refused.
  const plain = text.replace(/\r\n?/g, "\n");
  if (neutralizeAiMarkdown(plain) !== plain) return true;
  if (/[〔〕]|%%|<!--|!\[|<\s*[A-Za-z/!]|```|~~~/.test(text)) return true;
  return text.split(/\r?\n/).some(line => BLOCK_SYNTAX.test(line));
}

/** The phone limits of a figure the checks passed (parsed again; a figure that does not parse never gets here). */
function figureFitsPhone(figure: unknown): PhoneCheck {
  const parsed = parseFigure(figure);
  return parsed.ok ? checkFigurePhoneLimits(parsed.spec) : { ok: true };
}

const footnotes = (text: string): string[] => [...text.matchAll(/\[\^[^\]\s]+\]/g)].map(match => match[0]);

/** What to say when the text repeats more than {@link FIGURE_RETOLD_MAX} of the figure's own numbers, else undefined. */
function retoldNumbers(figureNumbers: readonly string[], text: string): string | undefined {
  const own = [...new Set(figureNumbers)];
  const said = noteNumbers(text);
  const same = own.filter(n => said.has(n));
  return same.length > own.length * FIGURE_RETOLD_MAX
    ? `the text repeats ${same.length} of the ${own.length} numbers of the figure (${same.join(", ")}), at most half are allowed`
    : undefined;
}

/**
 * Pure check of the model's blocks against the draft. A block is accepted only when: its `from` is a real section (a draft with one
 * section takes any), the section is still open, it has exactly one figure or chart that passes `checkDiagram` / `checkFigureDraft`
 * against the draft, its slot is a planned one not taken, the text is plain and within its section's cap, every number and link in
 * the text is in the draft, and the values of a bar, scale, board or pie are not mostly repeated in the text (the year in a step is no
 * such value: whether a text retells steps is the checker's to say). The chart parser and the exit check are
 * the caller's. The first block for a section decides; a later one for the same section is ignored.
 */
export function checkComposedBlocks(
  blocks: readonly ComposedBlock[],
  ctx: ComposeCheckContext
): { accepted: AcceptedBlock[]; rejected: RejectedBlock[] } {
  const accepted: AcceptedBlock[] = [];
  const rejected: RejectedBlock[] = [];
  const taken = new Set(ctx.taken ?? []);
  const done = new Set<number>();
  const known = noteNumbers(ctx.draft);
  const draftLinks = new Set(linksOf([ctx.draft]).keys());
  const draftNotes = new Set(footnotes(ctx.draft));
  for (const block of blocks) {
    const reject = (code: ComposeRejectCode, reason?: string): void => {
      rejected.push({ from: block.from, code, ...(reason ? { reason } : {}) });
    };
    const section = ctx.sections.length === 1 ? 0 : ctx.sections.findIndex(item => item.heading === block.from.trim());
    if (section < 0) {
      reject("unknown_heading");
      continue;
    }
    if (done.has(section) || (ctx.open && !ctx.open.has(section))) continue;
    const hasChart = block.mermaid !== undefined,
      hasFigure = block.figure !== undefined;
    if (!hasChart && !hasFigure) {
      reject("no_figure");
      continue;
    }
    if (hasChart && hasFigure) {
      reject("both_figures");
      continue;
    }
    if (typeof block.slot !== "number" || !ctx.slots.includes(block.slot)) {
      reject("no_slot");
      continue;
    }
    if (taken.has(block.slot)) {
      reject("slot_used");
      continue;
    }
    const text = block.text.replace(/\r\n?/g, "\n").trim();
    if (!text || unsafeText(text) || unsafeText(block.title)) {
      reject("unsafe_text");
      continue;
    }
    if (noteNumbers(text).size && [...noteNumbers(text)].some(n => !known.has(n))) {
      reject("number_not_in_draft");
      continue;
    }
    if (
      [...linksOf([text]).keys()].some(key => !draftLinks.has(key)) ||
      footnotes(text).some(note => !draftNotes.has(note))
    ) {
      reject("link_not_in_draft");
      continue;
    }
    const length = chapterLength(text, ctx.unit);
    if (length > ctx.caps[section]) {
      reject("too_long", `the text has ${length} ${ctx.unit}, at most ${ctx.caps[section]} are allowed`);
      continue;
    }
    let body: string;
    let fence: "vam-figure" | undefined;
    let figureNumbers: string[];
    if (hasChart) {
      const checked = checkDiagram({ title: block.title, mermaid: block.mermaid as string }, ctx.draft);
      if (!checked.ok) {
        reject(checked.code);
        continue;
      }
      const phone = checkMermaidPhoneLimits(checked.mermaid);
      if (!phone.ok) {
        reject("phone_limit", phone.reason);
        continue;
      }
      body = checked.mermaid;
      figureNumbers = /^\s*pie\b/.test(body) ? numberTokens(body.replace(/^\s*\S+/, "")) : [];
    } else {
      const checked = checkFigureDraft({ title: block.title, figure: block.figure }, ctx.draft);
      if (!checked.ok) {
        reject(checked.code);
        continue;
      }
      const phone = figureFitsPhone(block.figure);
      if (!phone.ok) {
        reject("phone_limit", phone.reason);
        continue;
      }
      body = checked.body;
      fence = "vam-figure";
      figureNumbers = (block.figure as { type?: unknown }).type === "graph" ? [] : numberTokens(body);
    }
    const retold = retoldNumbers(figureNumbers, text);
    if (retold) {
      reject("figure_retold", retold);
      continue;
    }
    done.add(section);
    taken.add(block.slot);
    accepted.push({ section, text, slot: block.slot, title: block.title, body, ...(fence ? { fence } : {}) });
  }
  return { accepted, rejected };
}

/** The sections' text caps: the whole ceiling (times 1.2) shared by the sections' draft length. */
export function sectionCaps(sections: readonly DraftSection[], ceiling: number, unit: LengthUnit): number[] {
  const lengths = sections.map(section => Math.max(1, chapterLength(section.text, unit)));
  const total = lengths.reduce((sum, n) => sum + n, 0);
  return lengths.map(n => Math.max(1, Math.ceil((1.2 * ceiling * n) / total)));
}

/** The most of a section's draft its block's text is asked to be: the figure carries the rest (starting value, no evidence). */
const TARGET_SHARE = 0.75;
/** The length each section's text is asked to have: its share of the ceiling by its draft length, so the room is used, but never near the whole draft. */
export function sectionTargets(sections: readonly DraftSection[], ceiling: number, unit: LengthUnit): number[] {
  const lengths = sections.map(section => Math.max(1, chapterLength(section.text, unit)));
  const total = lengths.reduce((sum, n) => sum + n, 0);
  return lengths.map(n => Math.max(1, Math.round(n * Math.min(ceiling / total, TARGET_SHARE))));
}

/** A plain sentence's length, to give the model its room in sentences too: it counts them better than characters (starting values). */
const SENTENCE_LENGTH: Readonly<Record<LengthUnit, number>> = { 字: 28, words: 18 };

const FOOTNOTE_DEFINITION = /^ {0,3}\[\^[^\]\s]+\]:/;

const NEW_BLOCK = /^ {0,3}(?:\[\^?[^\]\n]*\]:|#{1,6}(?:\s|$)|>|[-*+]\s|\d+[.)]\s|`{3}|~{3}|<)/;

/** The footnote definitions of a text, each as written: the `[^n]:` line, the indented lines that go on after it, and the lines that go on with no indent right after it (not inside a code fence). */
export function footnoteDefinitions(text: string): string[] {
  const lines = text.split("\n");
  const out: string[] = [];
  let fence = "";
  for (let i = 0; i < lines.length; i++) {
    const open = FENCE.exec(lines[i]);
    if (open) {
      if (!fence) fence = open[1][0];
      else if (open[1][0] === fence) fence = "";
      continue;
    }
    if (fence || !FOOTNOTE_DEFINITION.test(lines[i])) continue;
    let end = i + 1;
    for (let j = i + 1; j < lines.length; j++) {
      if (/^(?: {2,}|\t)\S/.test(lines[j])) end = j + 1;
      else if (lines[j].trim()) {
        // The paragraph goes on without an indent while no blank line has come and no other block starts.
        if (j === end && !NEW_BLOCK.test(lines[j])) end = j + 1;
        else break;
      }
    }
    out.push(lines.slice(i, end).join("\n"));
    i = end - 1;
  }
  return out;
}

/** A source mark in running text: a footnote (`[^n]`) or a number of the source list (`[4]`), not a link's words. */
const SOURCE_MARK = /\[\^[^\]\s]+\]|(?<!\[)\[[1-9]\d?\](?![(:\]]|\[(?!\^|\d{1,2}\]))/g;
const sourceMarks = (text: string): string[] => text.match(SOURCE_MARK) ?? [];

/**
 * The block's text with the source marks of its draft section: shortening drops them, so a claim would stand without its source (and a
 * footnote definition no mark points to is not shown in the ebook). The marks the text does not have go after its last word, in the draft's order.
 */
function withSourceMarks(text: string, raw: string): string {
  let open = "";
  const cited = raw
    .split("\n")
    .filter(line => {
      const fence = FENCE.exec(line)?.[1][0];
      if (!fence) return !open;
      if (!open) open = fence;
      else if (open === fence) open = "";
      return false;
    })
    .map(line => line.replace(FOOTNOTE_DEFINITION, "").replace(/(`+)(?!`).+?(?<!`)\1(?!`)/g, ""))
    .join("\n");
  const kept = new Set(sourceMarks(text));
  const lost = [...new Set(sourceMarks(cited))].filter(mark => !kept.has(mark)).join("");
  if (!lost) return text;
  // After a table or a code block a mark on the last line would break it.
  return /(?:\||`{3,}|~{3,})\s*$/.test(text) ? `${text}\n\n${lost}` : `${text}${text.endsWith("!") ? " " : ""}${lost}`;
}

/** The assembled chapter: the draft's own heading (when it has one), the figure's marker and the text, section by section in the draft's order; a section with no block keeps its draft text, keeping only the markers of slots no block took; a section with a block keeps, after its text, the markers of the slots in `photos` that no block took. The footnote definitions of a section a block replaced are not lost: they follow at the end (one the chapter already has stays once). */
export function assembleComposed(
  sections: readonly DraftSection[],
  accepted: readonly AcceptedBlock[],
  photos?: ReadonlySet<number>
): string {
  const taken = new Set(accepted.map(block => block.slot));
  const parts = sections.map((section, at) => {
    const block = accepted.find(item => item.section === at);
    if (!block) {
      return section.raw.replace(MARKER, (marker, n: string) => (taken.has(Number(n)) ? "" : marker));
    }
    // A photo slot (the caller says which) that stood in this section keeps its marker after the text for the normal search; a slot some block took does not.
    const kept = [...section.raw.matchAll(MARKER)]
      .filter(found => photos?.has(Number(found[1])) && !taken.has(Number(found[1])))
      .map(found => found[0]);
    // The heading line goes back as the draft had it (`### 為什麼選 C#`, `### Title ##`).
    return [
      section.heading ? section.raw.split("\n", 1)[0].trimEnd() : "",
      `〔圖位 ${block.slot}〕`,
      withSourceMarks(block.text, section.raw),
      ...kept
    ]
      .filter(Boolean)
      .join("\n\n");
  });
  const text = parts.join("\n\n");
  const replaced = new Set(accepted.map(block => block.section));
  const moved = sections
    .flatMap((section, at) => (replaced.has(at) ? footnoteDefinitions(section.raw) : []))
    .filter((definition, i, all) => all.indexOf(definition) === i && !text.includes(definition));
  return (moved.length ? `${text}\n\n${moved.join("\n")}` : text).replace(/\n{3,}/g, "\n\n");
}

// ---- the step ------------------------------------------------------------------------------------------------------------------

export const composeFiguresStep: StepDefinition<ComposeFiguresRequest, ComposedBlock[]> = {
  id: "book-pipeline.compose-figures",
  version: 2,
  schema: composeSchema(),
  render: ({ chapter, sections, points, mustKeep, slots, ceiling, unit, again, language }) =>
    renderTemplate(template, {
      chapter: JSON.stringify(chapter),
      sections: JSON.stringify(
        sections
          .filter(section => !again || again.from.includes(section.heading))
          .map(section => ({
            from: section.heading,
            length: section.length,
            ...(section.length === undefined
              ? {}
              : { sentences: Math.max(1, Math.round(section.length / SENTENCE_LENGTH[unit])) }),
            text: section.text.slice(0, SECTION_SHOWN_MAX)
          }))
      ),
      points: JSON.stringify(points.slice(0, POINTS_MAX).map(point => point.slice(0, POINT_MAX))),
      mustKeep: JSON.stringify(mustKeep),
      slots: JSON.stringify(
        slots.map(slot => ({
          slot: slot.index,
          kind: slot.kind.slice(0, SLOT_TEXT_MAX),
          shows: slot.explains.slice(0, SLOT_TEXT_MAX)
        }))
      ),
      task: again
        ? renderTemplate(againTemplate, {
            problems: JSON.stringify(
              again.problems.map(problem => ({
                from: problem.from,
                code: problem.code,
                ...(problem.reason
                  ? { reason: problem.code === "phone_limit" ? problem.reason : cleanReason(problem.reason) }
                  : {})
              }))
            )
          })
        : firstTemplate,
      ceiling: String(ceiling),
      unit,
      phoneLimits: phoneLimitsPrompt(),
      languageInstruction: languageInstruction(language, chapter)
    }),
  parse: raw => parseComposeFigures(raw)
};

/** One tool-free call by the book author model: the budget reserved before the provider is asked, no content in the exchange log. */
export function runComposeFigures(
  aiCalls: AiCalls,
  request: ComposeFiguresRequest,
  run: { signal: AbortSignal; admission?: AdmissionContext }
): Promise<ComposedBlock[]> {
  const prepared = prepareStep(composeFiguresStep, request);
  return aiCalls.run(
    prepared,
    {
      model: request.model,
      effort: stepEffort("low"),
      topic: "Book pipeline figure composition",
      taskName: "book-pipeline-compose-figures",
      signal: run.signal,
      localCodex: true,
      noContentLog: true,
      failMessage: () => "failed",
      usage: { action: "other", mapPath: request.usageMapPath },
      ...(run.admission ? { admission: run.admission } : {}),
      task: { textOnly: true, searchBudget: 0, timeoutMs: 3 * 60 * 1000 }
    },
    raw => prepared.parse(raw)
  );
}

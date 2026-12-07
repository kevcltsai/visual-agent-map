import { neutralizeAiMarkdown } from "../ai/markdown-neutralize";
import type { ReasoningLevel } from "../ai/types";
import type { ContentLanguage } from "../i18n";
import {
  RESEARCH_PROOF_MAX_CHANGED_CARDS,
  RESEARCH_PROOF_MAX_CHARS,
  RESEARCH_PROOF_MAX_EDITS,
  ResearchProofError,
  researchProofStep,
  type ProofCard,
  type ProofEdit,
  type ProofField,
  type ProofIssue,
  type ProofReported,
  type ResearchProofReply,
  type ResearchProofRequest
} from "./steps/research-proof/step";

const MAX_EDIT_CHARS = 6000;

// ---------------------------------------------------------------------------------------------------------------------
// Reading a note's text: which parts a replacement may never touch.
// ---------------------------------------------------------------------------------------------------------------------

const FENCE_PREFIX = "(?:[ \\t]*(?:>|[-*+]|\\d{1,9}[.)]))*[ \\t]*";
const FENCE_OPEN = new RegExp(`^${FENCE_PREFIX}(\`{3,}|~{3,})`);
const FENCE_CLOSE = new RegExp(`^${FENCE_PREFIX}(\`{3,}|~{3,})[ \\t]*$`);
const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*)$/;
const FOOTNOTE_DEFINITION = /^[ \t]{0,3}\[\^[^\]\s]+\]:/;
/** A line that holds `[^x]:` anywhere, or `$$`, is protected whole: a definition in a list item or after other text, a math block mark. */
const FOOTNOTE_DEFINITION_ANYWHERE = /\[\^[^\]\s]+\]:/;
const SETEXT_UNDERLINE = /^ {0,3}(?:=+|-{2,})[ \t]*$/;
const RULE_LINE = /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const PLAIN_TEXT_LINE = /^(?![ \t]*(?:>|\||[-*+][ \t]|\d{1,9}[.)][ \t]|$))/;
const FOOTNOTE_DEFINITION_HEAD = new RegExp(FOOTNOTE_DEFINITION_ANYWHERE.source, "g");
const LINKED_PARAGRAPH = /\]\(|\]:|<[A-Za-z/]|\/\/|www\.|(?<![A-Za-z0-9+.-])[A-Za-z][A-Za-z0-9+.-]*:(?=\S)/i;
const INLINE_CODE = /(`+)(?!`)(?:(?!\1)[^\n])+?(?<!`)\1(?!`)/g;
/** The headings the product writes for the Sources, the update log and the research notes (lower-cased, whole heading). */
const BUILT_IN_SECTIONS = new Set(
  (
    "來源,来源,出處,出处,參考資料,参考资料,sources,source,references,reference,更新紀錄,更新记录,update log," +
    "研究備註,研究备注,research notes"
  ).split(",")
);
/** A heading that holds the log's name anywhere (as the merge check reads it). */
const LOG_HEADING = /更新紀錄|更新记录|update log/;
const EMBED = /!\[\[[^\]\n]*\]\]/g;
/** The same normalisation as the note styles and the merge check: trimmed and lower-cased. */
const headingKey = (value: string): string => value.trim().toLocaleLowerCase();

interface FieldScan {
  /** Character ranges [start, end) a replacement may not touch (headings, code, footnote definitions, sources, log, inline code, embeds). */
  guarded: Array<[number, number]>;
  /** The text of every line that is part of the note's structure (and every line with `%%`), in order: a change that alters this list is refused. */
  structure: string[];
  /** The text of every guarded paragraph (one that holds a link, an address or a tag), in order: a change to this list is refused. */
  linked: string[];
  /** The ranges of the Sources and update log sections. */
  system: Array<[number, number]>;
  /** The end of the conclusion: the first section (up to the next heading of its level or higher). */
  coreEnd: number;
}

/** A line that leaves a `$$` block open: after list and quote marks it starts with `$$` and holds no further `$`. A price level such as `NT $$` opens nothing. */
const MATH_OPEN = /^[ \t]*(?:(?:>|[-*+]|\d{1,9}[.)])[ \t]*)*\$\$[^$]*$/;

/** Walks the text line by line (code fences, headings, footnote definitions, setext headings, system sections). */
export function scanProofText(source: string, sectionNames: readonly string[] = []): FieldScan {
  const names = new Set(sectionNames.map(headingKey).filter(Boolean));
  const isSystem = (title: string): boolean => {
    const key = headingKey(title.replace(/[ \t#]+$/, ""));
    return BUILT_IN_SECTIONS.has(key) || names.has(key) || LOG_HEADING.test(key);
  };
  const guarded: Array<[number, number]> = [];
  const structure: string[] = [];
  const system: Array<[number, number]> = [];
  const linked: string[] = [];
  const lines: Array<{ start: number; end: number; line: string }> = [];
  let position = 0;
  for (const raw of source.split("\n")) {
    lines.push({ start: position, end: position + raw.length, line: raw.replace(/\r$/, "") });
    position += raw.length + 1;
  }
  const marked = new Set<number>();
  let fence: { char: string; length: number } | null = null;
  /** Inside a `$$` block (a line left `$$` open): every line up to the closing mark is structure, like a code fence. */
  let math = false;
  let sectionLevel: number | null = null;
  let sectionStart = 0;
  let footnote = false;
  let firstHeading: { index: number; level: number } | null = null;
  let coreEnd = source.length;
  let coreOpen = false;
  const closeSection = (at: number): void => {
    if (sectionLevel !== null) system.push([sectionStart, Math.min(source.length, at)]);
    sectionLevel = null;
  };
  lines.forEach(({ start, line }, index) => {
    let structural = false;
    let heading: RegExpExecArray | null = null;
    if (math) {
      structural = true;
      footnote = false;
      if (line.split("$$").length % 2 === 0) math = false;
    } else if (fence) {
      structural = true;
      const close = FENCE_CLOSE.exec(line)?.[1];
      if (close && close[0] === fence.char && close.length >= fence.length) fence = null;
    } else {
      const open = FENCE_OPEN.exec(line)?.[1];
      heading = HEADING.exec(line);
      if (open && !(open.startsWith("`") && line.slice(line.indexOf(open) + open.length).includes("`"))) {
        fence = { char: open[0], length: open.length };
        structural = true;
        footnote = false;
      } else if (heading) {
        structural = true;
        footnote = false;
        const level = heading[1].length;
        if (sectionLevel !== null && level <= sectionLevel) closeSection(start);
        if (sectionLevel === null && isSystem(heading[2])) {
          sectionLevel = level;
          sectionStart = start;
        }
        if (coreOpen && level <= (firstHeading as { level: number }).level) {
          coreEnd = start;
          coreOpen = false;
        }
        if (!firstHeading) {
          firstHeading = { index, level };
          if (sectionLevel !== null) coreEnd = start;
          else coreOpen = true;
        }
      } else if (FOOTNOTE_DEFINITION.test(line)) {
        structural = true;
        footnote = true;
      } else if (FOOTNOTE_DEFINITION_ANYWHERE.test(line) || line.includes("$$")) {
        structural = true;
        footnote = false;
      } else if (footnote && /^(?:[ \t]{2,}|\t)\S/.test(line)) {
        structural = true;
      } else {
        footnote = false;
        if (RULE_LINE.test(line)) structural = true;
        const next = lines[index + 1]?.line;
        if (next !== undefined && SETEXT_UNDERLINE.test(next) && PLAIN_TEXT_LINE.test(line) && line.trim()) {
          structural = true;
          marked.add(index + 1);
        }
      }
      if (!fence && MATH_OPEN.test(line)) math = true;
    }
    if (marked.has(index)) structural = true;
    if (sectionLevel !== null) structural = true;
    if (structural) {
      guarded.push([start, lines[index].end]);
      structure.push(line);
    } else {
      // A line with a comment mark is not guarded (its text may be read) but no change to it is accepted.
      if (line.includes("%%")) structure.push(line);
      for (const match of [...line.matchAll(INLINE_CODE), ...line.matchAll(EMBED)])
        guarded.push([start + (match.index ?? 0), start + (match.index ?? 0) + match[0].length]);
    }
  });
  closeSection(source.length);
  // A paragraph (text between blank lines) that holds a link, an address or a tag is guarded whole: no edit touches any part of it.
  let paragraph: { start: number; end: number; text: string[] } | null = null;
  const closeParagraph = (): void => {
    if (paragraph && LINKED_PARAGRAPH.test(paragraph.text.join("\n").replace(FOOTNOTE_DEFINITION_HEAD, ""))) {
      guarded.push([paragraph.start, paragraph.end]);
      linked.push(paragraph.text.join("\n"));
    }
    paragraph = null;
  };
  for (const { start, end, line } of lines) {
    if (!line.trim()) closeParagraph();
    else if (paragraph) {
      paragraph.end = end;
      paragraph.text.push(line);
    } else paragraph = { start, end, text: [line] };
  }
  closeParagraph();
  return { guarded, structure, linked, system, coreEnd };
}

/** The Detail the model is shown: Sources and the update log cut out; with `core`, only the conclusion. */
export function proofShownDetail(detail: string, core = false, sectionNames: readonly string[] = []): string {
  const scan = scanProofText(detail, sectionNames);
  if (core) return detail.slice(0, scan.coreEnd).trimEnd();
  let shown = "";
  let at = 0;
  for (const [start, end] of scan.system) {
    shown += detail.slice(at, start);
    at = end;
  }
  return (shown + detail.slice(at)).trimEnd();
}

// ---------------------------------------------------------------------------------------------------------------------
// Building the request for one tree.
// ---------------------------------------------------------------------------------------------------------------------

/** What the view hands over for one note of the run (P2 reads these from the notes it just wrote). */
export interface ProofInputCard {
  id: string;
  title: string;
  /** The link target the product writes to link to this card, without an alias (`[[link]]`, `[[link|alias]]`). The only link target a replacement may add. */
  link: string;
  summary: string;
  detail: string;
  reported: ProofReported[];
  /** The names (and aliases) of this note's Sources section, as the note style has them: `sourcesHeadingKeys(template)`. */
  sourcesHeadings: string[];
  /** The names (and aliases) of this note's log section, as the merge check gets them (`logHeadings`). */
  logHeadings: string[];
  /** A card with no card below it. */
  leaf: boolean;
  /** Written this run, its Detail still what the AI wrote, not written with `top`. False: only read. */
  editable: boolean;
}
export interface ProofInput {
  usageMapPath?: string;
  rootQuestion: string;
  language: ContentLanguage;
  contentLanguage?: ContentLanguage;
  model: string;
  reasoning: ReasoningLevel;
  assumptions: Array<{ name: string; value: string }>;
  figures: Array<{ name: string; owner: string | null }>;
  cards: ProofInputCard[];
}

/** True when the neutralising pass would change the text: such a note is never edited (the pass runs last and may cut nothing else). */
const unsafeToEdit = (text: string): boolean => neutralizeAiMarkdown(text, { topicCard: true }) !== text;

/**
 * The request for one tree. Editable notes go in as full Detail without Sources and the update log; notes that are only read
 * go in as summary and reported values. Over {@link RESEARCH_PROOF_MAX_CHARS} the reduction runs in this order: leaf notes
 * with no reported value, then every editable note, shrink to summary and conclusion; still too long throws `over_budget`.
 * Fewer than two notes throws `empty`. A note that the neutralising pass would change is read-only.
 */
export function buildProofRequest(input: ProofInput): ResearchProofRequest {
  if (input.cards.length < 2) throw new ResearchProofError("empty", "There is nothing to proofread.");
  const make = (level: 0 | 1 | 2): ResearchProofRequest => {
    const cards: ProofCard[] = input.cards.map(card => {
      const editable = card.editable && !unsafeToEdit(card.summary) && !unsafeToEdit(card.detail);
      const sectionNames = [...card.sourcesHeadings, ...card.logHeadings];
      const full = editable ? proofShownDetail(card.detail, false, sectionNames) : "";
      const core = editable && (level === 2 || (level === 1 && card.leaf && card.reported.length === 0));
      const shortened = core ? proofShownDetail(card.detail, true, sectionNames) : full;
      return {
        id: card.id,
        title: card.title,
        link: card.link,
        summary: card.summary,
        editable,
        reported: card.reported,
        sectionNames,
        shownDetail: shortened,
        reduced: core && shortened.length < full.length
      };
    });
    return {
      usageMapPath: input.usageMapPath,
      rootQuestion: input.rootQuestion,
      language: input.language,
      contentLanguage: input.contentLanguage,
      model: input.model,
      reasoning: input.reasoning === "auto" || input.reasoning === "low" ? "medium" : input.reasoning,
      assumptions: input.assumptions,
      figures: input.figures,
      cards,
      reducedCount: cards.filter(card => card.reduced).length
    };
  };
  for (const level of [0, 1, 2] as const) {
    const request = make(level);
    if (researchProofStep.render(request).length <= RESEARCH_PROOF_MAX_CHARS) return request;
  }
  throw new ResearchProofError("over_budget", "The notes are too long to proofread in one call.");
}

// ---------------------------------------------------------------------------------------------------------------------
// The check: every replacement is verified before it is used.
// ---------------------------------------------------------------------------------------------------------------------

export type ProofListReason =
  | "unresolved"
  | "no-edits"
  | "card"
  | "read-only"
  | "shape"
  | "marker"
  | "not-found"
  | "ambiguous"
  | "protected"
  | "not-shown"
  | "new-number"
  | "new-url"
  | "new-footnote"
  | "new-link"
  | "lost-reported"
  | "overlap"
  | "limit"
  | "too-many-edits"
  | "self-link"
  | "cited"
  | "empty-result";

export interface ProofCardChange {
  id: string;
  /** The new text of the field; absent when the field did not change. Already through the neutralising pass. */
  summary?: string;
  detail?: string;
}
/**
 * What one applied edit did, taken from the real text before and after (never from the model's `message`): the wiring stage
 * shows it to the user. `before` and `after` are the whole sentence or table row around the edit, untrimmed; edits whose
 * sentences meet are one entry. `footnote`: the old passage had no footnote mark (`none`), had one that the new passage
 * dropped (`dropped`), or kept it while the claim changed (`kept`).
 */
export interface ProofAppliedEdit {
  /** The indexes of the issues in the reply that this entry shows (more than one when their edits share a sentence), ascending. */
  issueIndexes: number[];
  card: string;
  field: ProofField;
  before: string;
  after: string;
  footnote: "none" | "dropped" | "kept";
}
export interface ProofCheckResult {
  /** Changed notes: the owners of a figure first, then the notes that cite them. */
  cards: ProofCardChange[];
  /** Every applied edit with its old and new passage, in the order of `cards`, then summary before detail, then text order. */
  edits: ProofAppliedEdit[];
  applied: ProofIssue[];
  listed: Array<{ issue: ProofIssue; reason: ProofListReason }>;
  /** The ids of the cards that applied duplicates point to, with `earlier.pointedAt`: the wiring passes it to the next call. */
  pointedAt: string[];
}
/** What an earlier call of the same run left behind (issues are applied one at a time). */
export interface ProofEarlier {
  pointedAt?: readonly string[];
}
export type ProofCurrentTexts = ReadonlyMap<string, { summary: string; detail: string }>;

const SENTENCE_END = /[。！？!?；;]/;
const FOOTNOTE_MARK_AT = /\[\^[^\]\s]+\]/y;
/** The window [from, to) of the whole sentence (or table row, or line) around `start`–`end`; marks right after a sentence end go with that sentence. */
function windowAround(text: string, start: number, end: number): [number, number] {
  const isEnd = (at: number): boolean =>
    SENTENCE_END.test(text[at]) || (text[at] === "." && (at + 1 >= text.length || /\s/.test(text[at + 1])));
  const lineStartOf = (at: number): number => (at <= 0 ? 0 : text.lastIndexOf("\n", at - 1) + 1);
  const lineEndOf = (at: number): number => (text.indexOf("\n", at) < 0 ? text.length : text.indexOf("\n", at));
  const isRow = (at: number): boolean => /^[ \t]*\|/.test(text.slice(lineStartOf(at), lineEndOf(at)));
  const afterMarks = (from: number, limit: number): number => {
    let at = from;
    for (;;) {
      FOOTNOTE_MARK_AT.lastIndex = at;
      const mark = FOOTNOTE_MARK_AT.exec(text);
      if (!mark || at + mark[0].length > limit) return at;
      at += mark[0].length;
    }
  };
  let from = lineStartOf(start);
  if (!isRow(start))
    for (let at = start - 1; at >= from; at--)
      if (isEnd(at)) {
        from = afterMarks(at + 1, start);
        break;
      }
  let to = lineEndOf(end);
  if (!isRow(end)) {
    if (end > start && end - 1 >= from && isEnd(end - 1)) to = afterMarks(end, to);
    else
      for (let at = end; at < to; at++)
        if (isEnd(at)) {
          to = afterMarks(at + 1, to);
          break;
        }
  }
  if (to > end && text[to - 1] === "\r") to--;
  return [from, to];
}
/** Maps a position of the text a replacement was applied to onto the neutralised text (they differ only around a fix-up). */
function positionMapper(applied: string, final: string): (position: number) => number {
  let prefix = 0;
  while (prefix < applied.length && prefix < final.length && applied[prefix] === final[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < applied.length - prefix &&
    suffix < final.length - prefix &&
    applied[applied.length - 1 - suffix] === final[final.length - 1 - suffix]
  )
    suffix++;
  return position =>
    position <= prefix
      ? position
      : position >= applied.length - suffix
        ? position + final.length - applied.length
        : Math.min(position, final.length - suffix);
}
const applyEdits = (source: string, edits: readonly Located[]): string => {
  let result = source;
  for (const edit of [...edits].sort((a, b) => b.start - a.start))
    result = result.slice(0, edit.start) + edit.replace + result.slice(edit.end);
  return result;
};
/**
 * The list the user sees for one field: one window of the old text per group of edits (windows that meet are one group),
 * `before` the old text of the window, `after` what stands in the written text for it. Nothing is trimmed, so replacing each
 * `before` by its `after` gives the written field exactly. Null when that does not hold or a group did not change.
 */
function describeEdits(
  source: string,
  edits: readonly Located[],
  final: string
): Array<{ issues: number[]; before: string; after: string }> | null {
  const sorted = [...edits].sort((a, b) => a.start - b.start);
  const map = positionMapper(applyEdits(source, sorted), final);
  const groups: Array<{ from: number; to: number; lead: number; delta: number; issues: Set<number> }> = [];
  let shift = 0;
  for (const edit of sorted) {
    const [from, to] = windowAround(source, edit.start, edit.end);
    const last = groups[groups.length - 1];
    if (last && from <= last.to) {
      last.to = Math.max(last.to, to);
      last.issues.add(edit.issue);
    } else groups.push({ from, to, lead: shift, delta: 0, issues: new Set([edit.issue]) });
    groups[groups.length - 1].delta += edit.replace.length - (edit.end - edit.start);
    shift += edit.replace.length - (edit.end - edit.start);
  }
  let rebuilt = "";
  let at = 0;
  const rows = [];
  for (const group of groups) {
    const before = source.slice(group.from, group.to);
    const after = final.slice(map(group.from + group.lead), map(group.to + group.lead + group.delta));
    if (before === after) return null;
    rows.push({ issues: [...group.issues].sort((a, b) => a - b), before, after });
    rebuilt += source.slice(at, group.from) + after;
    at = group.to;
  }
  return rebuilt + source.slice(at) === final ? rows : null;
}
const footnoteChange = (before: string, after: string): ProofAppliedEdit["footnote"] => {
  const marks = before.match(FOOTNOTE_MARK) ?? [];
  if (!marks.length) return "none";
  const kept = after.match(FOOTNOTE_MARK) ?? [];
  return marks.some(mark => kept.filter(item => item === mark).length < marks.filter(item => item === mark).length)
    ? "dropped"
    : "kept";
};

const KIND_RANK = { number: 0, duplicate: 1, unresolved: 2 } as const;
const FIELDS = ["summary", "detail"] as const;
type Texts = Record<ProofField, string>;
const MARKER = /<!--|-->|%%|visual-agent-map/i;
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
const LINE_END = /[\r\n\v\f\u0085\u2028\u2029]/;
const FOOTNOTE_MARK = /\[\^[^\]\s]+\]/g;
const WIKI_LINK = /!?\[\[([^\]\n]*)\]\]/g;
/** The target of every wiki link that is not an embed, as written. */
const targetsOf = (value: string): string[] => [...value.matchAll(/(?<!!)\[\[([^\]\n|]*)/g)].map(match => match[1]);

/** Arabic digits as numbers, full-width ones included; a thousands comma is ignored. */
const numberTokens = (value: string): Set<string> =>
  new Set(
    value
      .normalize("NFKC")
      .replace(/\{,\}/g, ",")
      .replace(/(?<=\d),(?=\d{3}(?!\d))/g, "")
      .match(/\d+(?:\.\d+)?/g) ?? []
  );
/** How often each comment or VAM marker stands in the text. */
const markerCounts = (value: string): string => {
  const counts: Record<string, number> = {};
  for (const [marker] of value.matchAll(new RegExp(MARKER.source, "gi")))
    counts[marker.toLowerCase()] = (counts[marker.toLowerCase()] ?? 0) + 1;
  return JSON.stringify(Object.entries(counts).sort());
};
const footnoteSet = (value: string): Set<string> => new Set(value.match(FOOTNOTE_MARK) ?? []);
/** The whole target of every wiki link and embed, as written (never cut to its last path segment). */
const linkSet = (value: string): Set<string> =>
  new Set([...value.matchAll(WIKI_LINK)].map(match => match[1].split("|")[0].trim()).filter(Boolean));
const isSubset = <T>(inner: ReadonlySet<T>, outer: ReadonlySet<T>): boolean =>
  [...inner].every(item => outer.has(item));
const sameList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((item, index) => item === b[index]);
/**
 * Accident check on the final note: true when a reported value stood in the shown text (`from`) and is gone from it (`to`),
 * as one of its numbers, or as its own text when it has no digits. It does not detect a changed unit, a Chinese numeral, or a
 * number that still stands elsewhere in the note; those are accepted limits, not a guarantee.
 */
const loses = (values: readonly string[], from: string, to: string): boolean => {
  const had = numberTokens(from);
  const has = numberTokens(to);
  return values.some(value => {
    const numbers = [...numberTokens(value)];
    if (!numbers.length && from.includes(value) && !to.includes(value)) return true;
    return numbers.some(number => had.has(number) && !has.has(number));
  });
};

const OWN_CONSTRUCTS = [/!?\[\[[^\]\n]*\]\]/g, /\[\^[^\]\s]+\]/g];
const FORBIDDEN_IN_PROSE = /[[\]<>\\`]|\/\/|www\./i;
const ENTITY = /&(?:[A-Za-z][A-Za-z0-9]*|#\d+|#[xX][0-9a-fA-F]+);/;
const SCHEME = /(?<![A-Za-z0-9+.-])[A-Za-z][A-Za-z0-9+.-]*:(?=\S)/;
/** Characters whose count in a text may not grow: each one can open an image, a reference or a tag. */
const COUNTED = ["![", "][", "]:", "<", "<!", "<?"];
const occurrences = (text: string, token: string): number => text.split(token).length - 1;
/** The quote marks and the callout type at the start of a line. */
const QUOTE_HEAD = /^(?:[ \t]*>)+(?:[ \t]*\[![^\]\n]*\][+-]?)?/;

/**
 * A replacement changes prose only. Each wiki link and footnote mark of `find` may stand once in `replace` for each time
 * `find` has it; a wiki link whose whole target is the link of a card of this run may be new. A line may keep the quote
 * marks and callout type that the same line of `find` has, and no line may add them. What is left may hold no bracket,
 * angle bracket (no `<` or `>` at all), backslash, backtick, `//`, `www.`, entity
 * or `scheme:` followed by text, so no replacement carries a link or an address. A plain colon (`10:30`) stays fine.
 */
function newSyntax(find: string, replace: string, links: ReadonlySet<string>): ProofListReason | null {
  const found = find.split("\n");
  let rest = replace
    .split("\n")
    .map((line, index) => {
      const head = QUOTE_HEAD.exec(found[index] ?? "")?.[0];
      return head && line.startsWith(head) ? line.slice(head.length) : line;
    })
    .join("\n");
  const take = (piece: string): void => {
    let at = rest.indexOf(piece);
    while (at >= 0 && !piece.startsWith("!") && rest[at - 1] === "!") at = rest.indexOf(piece, at + 1);
    if (at >= 0) rest = rest.slice(0, at) + rest.slice(at + piece.length);
  };
  for (const pattern of OWN_CONSTRUCTS) for (const match of find.matchAll(pattern)) take(match[0]);
  rest = rest.replace(/(?<!!)\[\[([^\]\n|]*)(?:\|([^\]\n]*))?\]\]/g, (whole, target: string, alias?: string) =>
    links.has(target) ? (alias ?? "") : whole
  );
  if (rest.includes("[^")) return "new-footnote";
  if (rest.includes("[[")) return "new-link";
  if (FORBIDDEN_IN_PROSE.test(rest) || ENTITY.test(rest)) return "new-url";
  if (SCHEME.test(rest)) return "new-url";
  return null;
}

interface Located {
  start: number;
  end: number;
  replace: string;
  /** The index of the issue in the reply. */
  issue: number;
}
type Locations = Map<string, Record<ProofField, Located[]>>;

/**
 * Checks a reply against the texts the notes hold now and returns the new text of every note it may change. An issue is
 * used whole or only listed with the reason of its first failing edit: its notes are all in the request, editable, and
 * unchanged by the neutralising pass; each `find` occurs once in its field outside code, headings, footnote definitions,
 * embeds, Sources and the update log; a replacement adds no number, web address, footnote or link that the sent texts and
 * the card links did not already have, drops no reported value of its note, and overlaps no other replacement of the field.
 * The final text of a field is computed once, as the neutralising pass makes it, and everything about the result is checked
 * on that: note structure, guarded paragraphs, markers, links, footnotes, numbers, token counts, the summary on one line.
 * A duplicate issue may not link a card to itself nor remove text from a card that an accepted duplicate points to.
 * Unresolved issues are always listed. Number issues come first and at most {@link RESEARCH_PROOF_MAX_CHANGED_CARDS} notes change.
 */
export function checkProofReply(
  request: ResearchProofRequest,
  reply: ResearchProofReply,
  current: ProofCurrentTexts,
  earlier: ProofEarlier = {}
): ProofCheckResult {
  const cards = new Map(request.cards.map(card => [card.id, card]));
  const links = new Set(request.cards.map(card => card.link));
  const idOfLink = new Map(request.cards.map(card => [card.link, card.id]));
  const sentText = [
    request.rootQuestion,
    ...request.assumptions.flatMap(item => [item.name, item.value]),
    ...request.figures.map(figure => figure.name),
    ...request.cards.flatMap(card => [
      card.title,
      card.summary,
      card.shownDetail,
      ...card.reported.flatMap(entry => [entry.name, entry.value, entry.note ?? ""])
    ])
  ].join("\n");
  const sentNumbers = numberTokens(sentText);
  const scans = new Map<string, FieldScan>();
  const scanOf = (id: string, field: ProofField, source: string): FieldScan => {
    const key = `${id}\u0000${field}`;
    let scan = scans.get(key);
    if (!scan) scans.set(key, (scan = scanProofText(source, cards.get(id)?.sectionNames)));
    return scan;
  };
  const unsafe = new Map<string, boolean>();
  const readOnly = (id: string): boolean => {
    const card = cards.get(id);
    const text = current.get(id);
    if (!card || !text || !card.editable) return true;
    let flag = unsafe.get(id);
    if (flag === undefined) unsafe.set(id, (flag = unsafeToEdit(text.summary) || unsafeToEdit(text.detail)));
    return flag;
  };

  const accepted = new Map<string, Record<ProofField, Located[]>>();
  /** The final text of every changed note: the neutralised text, computed once when its issue is accepted. */
  const finals = new Map<string, Texts>();
  const pointedAt = new Set<string>(earlier.pointedAt ?? []);
  const editsOf = (id: string): Record<ProofField, Located[]> => accepted.get(id) ?? { summary: [], detail: [] };

  const evaluate = (
    issue: ProofIssue,
    index: number
  ): { reason: ProofListReason } | { located: Locations; texts: Map<string, Texts> } => {
    if (issue.kind === "unresolved") return { reason: "unresolved" };
    if (!issue.edits.length) return { reason: "no-edits" };
    if (issue.edits.length > RESEARCH_PROOF_MAX_EDITS) return { reason: "too-many-edits" };
    const located: Locations = new Map();
    for (const edit of issue.edits) {
      const reason = locate(edit, located, index);
      if (reason) return { reason };
    }
    const changed = new Set([...accepted.keys(), ...located.keys()]);
    if (changed.size > RESEARCH_PROOF_MAX_CHANGED_CARDS) return { reason: "limit" };
    if (issue.kind === "duplicate") {
      const targets = pointedBy(issue);
      for (const edit of issue.edits) {
        if (targetsOf(edit.replace).some(link => idOfLink.get(link) === edit.card)) return { reason: "self-link" };
        if ((pointedAt.has(edit.card) || targets.has(edit.card)) && edit.replace.length < edit.find.length)
          return { reason: "cited" };
      }
    }
    const texts = new Map<string, Texts>();
    for (const id of located.keys()) {
      const result = verifyCard(id, located.get(id) as Record<ProofField, Located[]>);
      if (typeof result === "string") return { reason: result };
      texts.set(id, result);
    }
    return { located, texts };
  };
  /** The cards a duplicate issue sends the reader to. */
  const pointedBy = (issue: ProofIssue): Set<string> =>
    new Set(issue.edits.flatMap(edit => targetsOf(edit.replace).flatMap(link => idOfLink.get(link) ?? [])));

  const locate = (edit: ProofEdit, located: Locations, index: number): ProofListReason | null => {
    const card = cards.get(edit.card);
    const texts = current.get(edit.card);
    if (!card || !texts) return "card";
    if (readOnly(edit.card)) return "read-only";
    if (
      edit.find === edit.replace ||
      LONE_SURROGATE.test(edit.find) ||
      LONE_SURROGATE.test(edit.replace) ||
      edit.find.length > MAX_EDIT_CHARS ||
      edit.replace.length > MAX_EDIT_CHARS ||
      (edit.field === "summary" && LINE_END.test(edit.replace))
    )
      return "shape";
    if (MARKER.test(edit.find) || MARKER.test(edit.replace)) return "marker";
    const source = texts[edit.field];
    // A text with Windows line ends is edited with Windows line ends: a reply that wrote "\n" means the line end of the text.
    const crlf = source.includes("\r\n");
    const lineEnds = (value: string): string => (crlf && !value.includes("\r") ? value.replace(/\n/g, "\r\n") : value);
    const find = lineEnds(edit.find);
    const replace = lineEnds(edit.replace);
    const start = source.indexOf(find);
    if (start < 0) return "not-found";
    if (source.indexOf(find, start + 1) >= 0) return "ambiguous";
    const end = start + find.length;
    const scan = scanOf(edit.card, edit.field, source);
    if (scan.guarded.some(([from, to]) => start <= to && end >= from)) return "protected";
    if (edit.field === "detail" && card.reduced && end > scan.coreEnd) return "not-shown";
    if (!isSubset(numberTokens(replace), sentNumbers)) return "new-number";
    const syntax = newSyntax(find, replace, links);
    if (syntax) return syntax;
    const mine = located.get(edit.card) ?? { summary: [], detail: [] };
    const others = [...mine[edit.field], ...editsOf(edit.card)[edit.field]];
    // Edits that touch (no character between them) are refused too: together they could build what neither holds alone.
    if (others.some(other => start <= other.end && end >= other.start)) return "overlap";
    mine[edit.field].push({ start, end, replace, issue: index });
    located.set(edit.card, mine);
    return null;
  };

  /** The final texts of a card with its new edits, or the reason they are refused. Everything is checked on the final text. */
  const verifyCard = (id: string, added: Record<ProofField, Located[]>): ProofListReason | Texts => {
    const texts = current.get(id) as Texts;
    const card = cards.get(id) as ProofCard;
    const before = editsOf(id);
    const final = Object.fromEntries(
      FIELDS.map(field => [
        field,
        neutralizeAiMarkdown(applyEdits(texts[field], [...before[field], ...added[field]]), { topicCard: true })
      ])
    ) as Texts;
    if (!final.summary.trim() || !final.detail.trim()) return "empty-result";
    if (LINE_END.test(final.summary)) return "shape";
    for (const field of FIELDS) if (markerCounts(final[field]) !== markerCounts(texts[field])) return "marker";
    for (const field of FIELDS) {
      const was = scanOf(id, field, texts[field]);
      const now = scanProofText(final[field], card.sectionNames);
      if (!sameList(now.structure, was.structure) || !sameList(now.linked, was.linked)) return "protected";
    }
    for (const field of FIELDS) {
      if (COUNTED.some(token => occurrences(final[field], token) > occurrences(texts[field], token))) return "new-url";
    }
    const was = `${texts.summary}\n${texts.detail}`;
    const now = `${final.summary}\n${final.detail}`;
    if (!isSubset(footnoteSet(now), footnoteSet(was))) return "new-footnote";
    if (!isSubset(linkSet(now), new Set([...links, ...linkSet(was)]))) return "new-link";
    if (!isSubset(numberTokens(now), new Set([...numberTokens(was), ...sentNumbers]))) return "new-number";
    // What the reader sees of a note: the summary and the Detail without its Sources and update log.
    const shown = (value: Texts): string =>
      `${value.summary}\n${proofShownDetail(value.detail, false, card.sectionNames)}`;
    if (loses(card.reported.map(entry => entry.value.trim()).filter(Boolean), shown(texts), shown(final)))
      return "lost-reported";
    // The list the user sees must be true: an edit group that changes nothing, or that the list cannot reproduce, is listed.
    for (const field of FIELDS) {
      const all = [...before[field], ...added[field]];
      if (added[field].length && final[field] === texts[field]) return "shape";
      if (final[field] !== texts[field] && !describeEdits(texts[field], all, final[field])) return "shape";
    }
    return final;
  };

  const order = reply.issues
    .map((issue, index) => ({ issue, index }))
    .sort((a, b) => KIND_RANK[a.issue.kind] - KIND_RANK[b.issue.kind] || a.index - b.index);
  const verdicts = new Map<number, ProofListReason | null>();
  for (const { issue, index } of order) {
    const result = evaluate(issue, index);
    if ("reason" in result) {
      verdicts.set(index, result.reason);
      continue;
    }
    for (const [id, edits] of result.located) {
      const now = editsOf(id);
      accepted.set(id, { summary: [...now.summary, ...edits.summary], detail: [...now.detail, ...edits.detail] });
      finals.set(id, result.texts.get(id) as Texts);
    }
    if (issue.kind === "duplicate") for (const id of pointedBy(issue)) pointedAt.add(id);
    verdicts.set(index, null);
  }

  const owners = new Set(request.figures.map(figure => figure.owner).filter((id): id is string => id !== null));
  const changedIds = request.cards
    .map(card => card.id)
    .filter(id => accepted.has(id))
    .sort((a, b) => Number(owners.has(b)) - Number(owners.has(a)));
  const changes: ProofCardChange[] = [];
  const appliedEdits: ProofAppliedEdit[] = [];
  for (const id of changedIds) {
    const texts = current.get(id) as Texts;
    const change: ProofCardChange = { id };
    for (const field of FIELDS)
      if ((finals.get(id) as Texts)[field] !== texts[field]) change[field] = (finals.get(id) as Texts)[field];
    if (change.summary !== undefined || change.detail !== undefined) changes.push(change);
    for (const field of FIELDS) {
      const text = (finals.get(id) as Texts)[field];
      for (const row of describeEdits(texts[field], accepted.get(id)![field], text) ?? [])
        appliedEdits.push({
          issueIndexes: row.issues,
          card: id,
          field,
          before: row.before,
          after: row.after,
          footnote: footnoteChange(row.before, row.after)
        });
    }
  }

  const applied: ProofIssue[] = [];
  const listed: Array<{ issue: ProofIssue; reason: ProofListReason }> = [];
  reply.issues.forEach((issue, index) => {
    const reason = verdicts.get(index);
    if (reason === null) applied.push(issue);
    else listed.push({ issue, reason: reason ?? "no-edits" });
  });
  return { cards: changes, edits: appliedEdits, applied, listed, pointedAt: [...pointedAt] };
}

import { neutralizeAiMarkdown } from "../ai/markdown-neutralize";
import type { ReasoningLevel } from "../ai/types";
import type { ContentLanguage } from "../i18n";
import { findUrls } from "./find-urls";
import {
  RESEARCH_PROOF_MAX_CHARS,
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

/** The most notes one proofreading may change. */
export const RESEARCH_PROOF_MAX_CHANGED_CARDS = 5;
const MAX_EDIT_CHARS = 6000;

// ---------------------------------------------------------------------------------------------------------------------
// Reading a note's text: which parts a replacement may never touch.
// ---------------------------------------------------------------------------------------------------------------------

const FENCE_PREFIX = "(?:[ \\t]*(?:>|[-*+]|\\d{1,9}[.)]))*[ \\t]*";
const FENCE_OPEN = new RegExp(`^${FENCE_PREFIX}(\`{3,}|~{3,})`);
const FENCE_CLOSE = new RegExp(`^${FENCE_PREFIX}(\`{3,}|~{3,})[ \\t]*$`);
const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*)$/;
const FOOTNOTE_DEFINITION = /^[ \t]{0,3}\[\^[^\]\s]+\]:/;
const SETEXT_UNDERLINE = /^ {0,3}(?:=+|-{2,})[ \t]*$/;
const RULE_LINE = /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const PLAIN_TEXT_LINE = /^(?![ \t]*(?:>|\||[-*+][ \t]|\d{1,9}[.)][ \t]|$))/;
const FOOTNOTE_DEFINITION_HEAD = /\[\^[^\]\s]+\]:/g;
const LINKED_PARAGRAPH = /\]\(|\]:|<[A-Za-z/]|\/\/|www\.|(?<![A-Za-z0-9+.-])[A-Za-z][A-Za-z0-9+.-]*:(?=\S)/i;
const INLINE_CODE = /(`+)(?!`)(?:(?!\1)[^\n])+?(?<!`)\1(?!`)/g;
/** Sections the system writes or keeps: Sources and the update log (also Research notes). Their text is never shown or changed. */
const SYSTEM_SECTION =
  /^(?:來源|来源|出處|出处|參考資料|参考资料|Sources?|References?|更新紀錄|更新记录|Update log|研究備註|研究备注|Research notes)(?:[\s（(:：].*)?$|更新紀錄|更新记录|Update log/i;

interface FieldScan {
  /** Character ranges [start, end) a replacement may not touch (headings, code, footnote definitions, sources, log, inline code). */
  guarded: Array<[number, number]>;
  /** The text of every line that is part of the note's structure, in order: a change that alters this list is refused. */
  structure: string[];
  /** The text of every guarded paragraph (one that holds a link, an address or a tag), in order: a change to this list is refused. */
  linked: string[];
  /** The ranges of the Sources and update log sections. */
  system: Array<[number, number]>;
  /** The end of the conclusion: the first section (up to the next heading of its level or higher). */
  coreEnd: number;
}

/** Walks the text line by line (code fences, headings, footnote definitions, setext headings, system sections). */
export function scanProofText(source: string): FieldScan {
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
    if (fence) {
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
        if (sectionLevel === null && SYSTEM_SECTION.test(heading[2].replace(/[ \t#]+$/, "").trim())) {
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
    }
    if (marked.has(index)) structural = true;
    if (sectionLevel !== null) structural = true;
    if (structural) {
      guarded.push([start, lines[index].end]);
      structure.push(line);
    } else {
      for (const match of line.matchAll(INLINE_CODE))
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
    else if (paragraph) Object.assign(paragraph, { end, text: [...paragraph.text, line] });
    else paragraph = { start, end, text: [line] };
  }
  closeParagraph();
  return { guarded, structure, linked, system, coreEnd };
}

/** The Detail the model is shown: Sources and the update log cut out; with `core`, only the conclusion. */
export function proofShownDetail(detail: string, core = false): string {
  const scan = scanProofText(detail);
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
  summary: string;
  detail: string;
  reported: ProofReported[];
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
      const full = editable ? proofShownDetail(card.detail) : "";
      const core = editable && (level === 2 || (level === 1 && card.leaf && card.reported.length === 0));
      const shortened = core ? proofShownDetail(card.detail, true) : full;
      return {
        id: card.id,
        title: card.title,
        summary: card.summary,
        editable,
        reported: card.reported,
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
      reasoning: input.reasoning,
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
  | "empty-result";

export interface ProofCardChange {
  id: string;
  /** The new text of the field; absent when the field did not change. Already through the neutralising pass. */
  summary?: string;
  detail?: string;
}
export interface ProofCheckResult {
  /** Changed notes: the owners of a figure first, then the notes that cite them. */
  cards: ProofCardChange[];
  applied: ProofIssue[];
  listed: Array<{ issue: ProofIssue; reason: ProofListReason }>;
}
export type ProofCurrentTexts = ReadonlyMap<string, { summary: string; detail: string }>;

const KIND_RANK = { number: 0, duplicate: 1, unresolved: 2 } as const;
const MARKER = /<!--|-->|%%|visual-agent-map/i;
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
const FOOTNOTE_MARK = /\[\^[^\]\s]+\]/g;
const WIKI_LINK = /!?\[\[([^\]\n]*)\]\]/g;

const numberTokens = (value: string): Set<string> =>
  new Set(
    value
      .replace(/\{,\}/g, ",")
      .replace(/(?<=\d),(?=\d{3}(?!\d))/g, "")
      .match(/\d+(?:\.\d+)?/g) ?? []
  );
const urlSet = (value: string): Set<string> => new Set(findUrls(value).map(match => match.readings[0]));
const markerCount = (value: string): number => value.match(new RegExp(MARKER.source, "gi"))?.length ?? 0;
const footnoteSet = (value: string): Set<string> => new Set(value.match(FOOTNOTE_MARK) ?? []);
/** The whole target of every wiki link and embed, as written (never cut to its last path segment). */
const linkSet = (value: string): Set<string> =>
  new Set([...value.matchAll(WIKI_LINK)].map(match => match[1].split("|")[0].trim()).filter(Boolean));
const isSubset = <T>(inner: ReadonlySet<T>, outer: ReadonlySet<T>): boolean =>
  [...inner].every(item => outer.has(item));
const sameList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((item, index) => item === b[index]);

const OWN_CONSTRUCTS = [/!?\[\[[^\]\n]*\]\]/g, /\[\^[^\]\s]+\]/g];
const FORBIDDEN_IN_PROSE = /[[\]<>\\`]|\/\/|www\./i;
const ENTITY = /&(?:[A-Za-z][A-Za-z0-9]*|#\d+|#[xX][0-9a-fA-F]+);/;
const SCHEME = /(?<![A-Za-z0-9+.-])[A-Za-z][A-Za-z0-9+.-]*:(?=\S)/;
/** Characters whose count in a text may not grow: each one can open a link, an image, a reference or a tag. */
const COUNTED = ["](", "]:", "![", "][", "<", "//"];
const occurrences = (text: string, token: string): number => text.split(token).length - 1;

/**
 * A replacement changes prose only. Each wiki link and footnote mark of `find` may stand once in `replace` for each time
 * `find` has it; a wiki link whose whole target is a title of this run may be new. What is left may hold no bracket, angle
 * bracket (except `<` or `>` before a digit or space, not at a line start), backslash, backtick, `//`, `www.`, entity or
 * `scheme:` followed by text, so no replacement carries a link or an address. A plain colon (`10:30`, `Note: x`) stays fine.
 */
function newSyntax(find: string, replace: string, titles: ReadonlySet<string>): ProofListReason | null {
  let rest = replace;
  const take = (piece: string): void => {
    let at = rest.indexOf(piece);
    while (at >= 0 && !piece.startsWith("!") && rest[at - 1] === "!") at = rest.indexOf(piece, at + 1);
    if (at >= 0) rest = rest.slice(0, at) + rest.slice(at + piece.length);
  };
  for (const pattern of OWN_CONSTRUCTS) for (const match of find.matchAll(pattern)) take(match[0]);
  rest = rest.replace(/(?<!!)\[\[([^\]\n|]*)(?:\|([^\]\n]*))?\]\]/g, (whole, target: string, alias?: string) =>
    titles.has(target) ? (alias ?? "") : whole
  );
  if (rest.includes("[^")) return "new-footnote";
  if (rest.includes("[[")) return "new-link";
  const prose = rest
    .split("\n")
    .map(line => line.replace(/(?<=.)[<>](?=[\d ])/g, ""))
    .join("\n");
  if (FORBIDDEN_IN_PROSE.test(prose) || ENTITY.test(prose)) return "new-url";
  if (SCHEME.test(prose)) return "new-url";
  return null;
}

/** The checks a changed text must pass against the text it came from, as written and again after the neutralising pass. */
function joinedReason(was: string, now: string, titles: ReadonlySet<string>): ProofListReason | null {
  if (COUNTED.some(token => occurrences(now, token) > occurrences(was, token))) return "new-url";
  if (!isSubset(urlSet(now), urlSet(was))) return "new-url";
  if (!isSubset(footnoteSet(now), footnoteSet(was))) return "new-footnote";
  if (markerCount(now) > markerCount(was)) return "marker";
  if (!isSubset(linkSet(now), new Set([...titles, ...linkSet(was)]))) return "new-link";
  return null;
}

interface Located {
  start: number;
  end: number;
  replace: string;
}

/**
 * Checks a reply against the texts the notes hold now and returns the new text of every note it may change. An issue is
 * used whole or only listed with the reason of its first failing edit: its notes are all in the request, editable, and
 * unchanged by the neutralising pass; each `find` occurs once in its field outside code, headings, footnote definitions,
 * Sources and the update log; a replacement adds no number, web address, footnote or link to an unsent note that the sent
 * texts did not already have, drops no reported value of its note, and overlaps no other replacement of the field. Unresolved
 * issues are always listed. Number issues come first, at most {@link RESEARCH_PROOF_MAX_CHANGED_CARDS} notes change, and
 * the neutralising pass runs over every changed field last, with nothing cut or joined after it.
 */
export function checkProofReply(
  request: ResearchProofRequest,
  reply: ResearchProofReply,
  current: ProofCurrentTexts
): ProofCheckResult {
  const cards = new Map(request.cards.map(card => [card.id, card]));
  const titles = new Set(request.cards.map(card => card.title.trim()));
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
    if (!scan) scans.set(key, (scan = scanProofText(source)));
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
  const apply = (source: string, edits: readonly Located[]): string => {
    let result = source;
    for (const edit of [...edits].sort((a, b) => b.start - a.start))
      result = result.slice(0, edit.start) + edit.replace + result.slice(edit.end);
    return result;
  };
  const editsOf = (id: string): Record<ProofField, Located[]> => accepted.get(id) ?? { summary: [], detail: [] };

  const evaluate = (
    issue: ProofIssue
  ): { reason: ProofListReason } | { located: Map<string, Record<ProofField, Located[]>> } => {
    if (issue.kind === "unresolved") return { reason: "unresolved" };
    if (!issue.edits.length) return { reason: "no-edits" };
    const located = new Map<string, Record<ProofField, Located[]>>();
    for (const edit of issue.edits) {
      const reason = locate(edit, located);
      if (reason) return { reason };
    }
    const changed = new Set([...accepted.keys(), ...located.keys()]);
    if (changed.size > RESEARCH_PROOF_MAX_CHANGED_CARDS) return { reason: "limit" };
    for (const id of located.keys()) {
      const reason = verifyCard(id, located.get(id) as Record<ProofField, Located[]>);
      if (reason) return { reason };
    }
    return { located };
  };

  const locate = (edit: ProofEdit, located: Map<string, Record<ProofField, Located[]>>): ProofListReason | null => {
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
      (edit.field === "summary" && /[\r\n]/.test(edit.replace))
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
    const syntax = newSyntax(find, replace, titles);
    if (syntax) return syntax;
    const mine = located.get(edit.card) ?? { summary: [], detail: [] };
    const others = [...mine[edit.field], ...editsOf(edit.card)[edit.field]];
    // Edits that touch (no character between them) are refused too: together they could build what neither holds alone.
    if (others.some(other => start <= other.end && end >= other.start)) return "overlap";
    mine[edit.field].push({ start, end, replace });
    located.set(edit.card, mine);
    return null;
  };

  const verifyCard = (id: string, added: Record<ProofField, Located[]>): ProofListReason | null => {
    const texts = current.get(id) as { summary: string; detail: string };
    const card = cards.get(id) as ProofCard;
    const before = editsOf(id);
    const after = {
      summary: apply(texts.summary, [...before.summary, ...added.summary]),
      detail: apply(texts.detail, [...before.detail, ...added.detail])
    };
    if (!after.summary.trim() || !after.detail.trim()) return "empty-result";
    for (const field of ["summary", "detail"] as const) {
      const scan = scanProofText(after[field]);
      const was = scanOf(id, field, texts[field]);
      if (!sameList(scan.structure, was.structure) || !sameList(scan.linked, was.linked)) return "protected";
      // The text that is written is the neutralised one: the guarded paragraphs must be the same there too.
      const written = scanProofText(neutralizeAiMarkdown(after[field], { topicCard: true }));
      const original = scanProofText(neutralizeAiMarkdown(texts[field], { topicCard: true }));
      if (!sameList(written.linked, original.linked)) return "protected";
    }
    const was = `${texts.summary}\n${texts.detail}`;
    const now = `${after.summary}\n${after.detail}`;
    if (!isSubset(numberTokens(now), new Set([...numberTokens(was), ...sentNumbers]))) return "new-number";
    for (const field of ["summary", "detail"] as const) {
      if (after[field] === texts[field]) continue;
      const reason = joinedReason(texts[field], after[field], titles);
      if (reason) return reason;
      // What is written is the neutralised text: compare it with the original through the same pass.
      const written = joinedReason(
        neutralizeAiMarkdown(texts[field], { topicCard: true }),
        neutralizeAiMarkdown(after[field], { topicCard: true }),
        titles
      );
      if (written) return written;
    }
    const reported = numberTokens(card.reported.map(entry => entry.value).join("\n"));
    const kept = [...numberTokens(was)].filter(token => reported.has(token));
    if (!isSubset(new Set(kept), numberTokens(now))) return "lost-reported";
    return null;
  };

  const order = reply.issues
    .map((issue, index) => ({ issue, index }))
    .sort((a, b) => KIND_RANK[a.issue.kind] - KIND_RANK[b.issue.kind] || a.index - b.index);
  const verdicts = new Map<number, ProofListReason | null>();
  for (const { issue, index } of order) {
    const result = evaluate(issue);
    if ("reason" in result) {
      verdicts.set(index, result.reason);
      continue;
    }
    for (const [id, edits] of result.located) {
      const now = editsOf(id);
      accepted.set(id, { summary: [...now.summary, ...edits.summary], detail: [...now.detail, ...edits.detail] });
    }
    verdicts.set(index, null);
  }

  const owners = new Set(request.figures.map(figure => figure.owner).filter((id): id is string => id !== null));
  const changedIds = request.cards
    .map(card => card.id)
    .filter(id => accepted.has(id))
    .sort((a, b) => Number(owners.has(b)) - Number(owners.has(a)));
  const changes: ProofCardChange[] = [];
  for (const id of changedIds) {
    const texts = current.get(id) as { summary: string; detail: string };
    const edits = editsOf(id);
    const change: ProofCardChange = { id };
    for (const field of ["summary", "detail"] as const) {
      if (!edits[field].length) continue;
      // The neutralising pass is the last step over the whole text: nothing is cut, joined or checked after it.
      const final = neutralizeAiMarkdown(apply(texts[field], edits[field]), { topicCard: true });
      if (final !== texts[field]) change[field] = final;
    }
    if (change.summary !== undefined || change.detail !== undefined) changes.push(change);
  }

  const applied: ProofIssue[] = [];
  const listed: Array<{ issue: ProofIssue; reason: ProofListReason }> = [];
  reply.issues.forEach((issue, index) => {
    const reason = verdicts.get(index);
    if (reason === null) applied.push(issue);
    else listed.push({ issue, reason: reason ?? "no-edits" });
  });
  return { cards: changes, applied, listed };
}

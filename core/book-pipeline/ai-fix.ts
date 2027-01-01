/**
 * Applying the author model's in-place fixes to a chapter. Pure. A fix only replaces one quoted sentence by another; every edit is
 * judged on its own and refused (the text stays exactly as it was) when
 *  - the quote is not in the text exactly once, or sits on a reader's note (`hand_edited`: the reader's own words are never touched),
 *  - the new sentence holds program syntax (callout, link, `%%`, `==`, heading, a line break),
 *  - a picture would go or change, or a link would go,
 *  - the chapter would end below the damage floor (see {@link damageGuard}: most of the text may not go), or shorter than it was while already below it.
 * The same picture and length rules the author's own length fix uses (`chapterLength`, `lengthBody`). The write itself (authorize, the
 * hand-edit fence, the body-integrity record) is the caller's single guarded write; this module only decides the new text.
 */
import { chapterSources, type AiFixTarget, type AiOpenReason } from "./ai-proof";
import { findNotes } from "./book-notes";
import { chapterLength, lengthBody, type LengthUnit } from "./settings";
import { forbiddenSyntax } from "./notes-apply";
import { withoutLeadingMark } from "./source-marks";
import { readTags, writeTags } from "../note-tags";

/** One edit as the step parser read it. */
export interface RawAiEdit {
  id: string;
  /** Whole-book fixes: the 1-based chapter; absent for a single chapter. */
  chapter?: number;
  quote: string;
  replacement: string;
  /** References the program itself put in the replacement (both-versions.ts): the only syntax an edit may add. */
  cites?: readonly string[];
}
export type AiFixRefusal = Extract<
  AiOpenReason,
  | "fix_refused_picture"
  | "fix_refused_length"
  | "fix_quote_missing"
  | "fix_forbidden_syntax"
  | "fix_source_name"
  | "hand_edited"
>;
export interface AiEditOutcome {
  id: string;
  applied: boolean;
  reason?: AiFixRefusal;
}
export interface AiFixApplied {
  text: string;
  outcomes: AiEditOutcome[];
  /** Edits applied; 0 means `text` is the original, byte for byte (the round is still used up). */
  applied: number;
}
export interface AiFixGuard {
  /** The damage guard (see {@link damageGuard}); absent: no length rule. */
  length?: { unit: LengthUnit; min: number };
  /** The text the model was shown: a quote that is not in it exactly once is refused, so no hidden callout, system section or picture line is ever edited. */
  shown?: string;
  /**
   * The read-through's cut-only edits: a replacement may be empty (a sentence deleted) but never longer than its quote, so the round
   * only removes or shortens text and adds none. Absent: every rule above as it was.
   */
  cutOnly?: boolean;
  /** A figure book's chapter: no edit may change or drop a fence or the caption line of a figure (see {@link figureTokens}). Absent: every rule above as it was. */
  figures?: boolean;
  /** An atlas chapter: no edit may take the text paragraph from a picture, or change the order of the pictures (see {@link atlasPicturesBroken}). Absent: every rule above as it was. */
  atlas?: boolean;
  /** A per cent sign after a number is text, also when the quote has none ("25%"; "%%" stays refused). Absent: every rule above as it was. */
  percent?: boolean;
  /** Round brackets are text, also when the quote has none ("(2021)"; one that would make a link stays refused). Absent: every rule above as it was. */
  brackets?: boolean;
  /** A book's chapter: no edit may write the name of one of the chapter's listed sources into the text. Absent: every rule above as it was. */
  noSourceNames?: boolean;
  /** Says which passages are, or reach into, what the user wrote: no edit may change those. */
  theirs?: (passage: string) => boolean;
}

/** The rules every fix of a book's chapter goes under; `kind` is the chapter's own (a figure book, an atlas), `theirs` its sentences of the user. */
export const bookFixGuard = (kind: string | undefined, theirs?: AiFixGuard["theirs"]): AiFixGuard => ({
  ...(theirs ? { theirs } : {}),
  noSourceNames: true,
  figures: kind === "figures",
  atlas: kind === "atlas"
});

const bare = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
/** Whether `text` says `name`: a Latin name only as whole words ("gardenersworld" is "Gardeners' World", "time" is not in "sometimes"). */
function says(text: string, name: string): boolean {
  if (!/^[a-z0-9]+$/.test(name)) return bare(text).includes(name);
  const words: string[] =
    text
      .toLowerCase()
      .replace(/['’]/g, "")
      .match(/[a-z0-9]+/g) ?? [];
  return words.some((_, from) => {
    let run = "";
    for (let at = from; at < words.length && run.length < name.length; at++) run += words[at];
    return run === name;
  });
}
/** The names a listed source goes by: its title, the site named at the end of the title, and the site's own word in the address. */
function sourceNames(text: string): string[] {
  return chapterSources(text).flatMap(({ title, url }) => {
    const site = /(?:\s[-–—|]\s|[|｜])([^-–—|｜]+)$|[(（]([^()（）]+)[)）]\s*$/.exec(title);
    const host = new URL(url).hostname.split(".").slice(0, -1);
    if (host.length > 1 && /^(com|co|org|net|gov|edu|ac)$/.test(host[host.length - 1])) host.pop();
    return [title, site?.[1] ?? site?.[2] ?? "", host[host.length - 1] ?? ""]
      .map(bare)
      .filter(name => name.length >= (/^[a-z0-9]+$/.test(name) ? 4 : 2));
  });
}

const ACTIVE_SYNTAX = "#[]()<>!%=|\\*_~$^`";
const PICTURE = /!\[\[[^\]\n]*\]\]|!\[[^\]\n]*\]\([^)\n]*\)/g;
const LINKS = /(?<!\[)(?:\[\[[^\]\n]*\]\]|\[[^\]\n]*\]\([^)\n]*\))|https?:\/\/[^\s<>)\]]+/g;
const tokens = (text: string, pattern: RegExp): string => JSON.stringify(text.match(pattern) ?? []);
/** What makes a drawn figure in a note: every fenced block and every figure caption line (`示意圖｜`, `示意图｜`, `Diagram | `). A figure book's fix and redo may not change it. */
export function figureTokens(text: string): string {
  const fences =
    text.match(
      /^[ \t]*(?=(?:`{3}|~{3})[^\n]*\n[\s\S]*?\n[ \t]*[`~]{3,}[ \t]*$)(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n[ \t]*\1[ \t]*$/gm
    ) ?? [];
  const captions = text.match(/^(?:示意圖｜|示意图｜|Diagram \| ).*$/gm) ?? [];
  return JSON.stringify([fences, captions]);
}
const PICTURE_LEAD = /^!\[[^\]\n]*\]\(([^)\n]*)\)/;
const CREDIT_ONLY = /^(?:圖片|图片|資料|资料|數據|数据)?(?:來源|来源|出處|出处|source|credit|photo)\s*[:：]/i;
/** The pictures of a chapter in order, each with whether a plain text paragraph follows its caption and credit lines. */
function atlasPictureTexts(text: string): { url: string; text: boolean }[] {
  const blocks = text.split(/\n[ \t]*\n/).map(block => block.trim());
  const out: { url: string; text: boolean }[] = [];
  blocks.forEach((block, at) => {
    const url = PICTURE_LEAD.exec(block)?.[1];
    if (url === undefined) return;
    let next = at + 1;
    while (
      next < blocks.length &&
      blocks[next] &&
      blocks[next].split("\n").every(line => CREDIT_ONLY.test(line.trim()))
    )
      next++;
    out.push({ url, text: !!blocks[next] && !/^(?:#|>|```|~~~|!\[|<!--|[-*+] |\|)/.test(blocks[next]) });
  });
  return out;
}
/**
 * For an atlas chapter: true when `after` took the text paragraph from a picture that had one right after its caption and credit lines,
 * or changed the order of the pictures. Rewording a paragraph, or adding text, is fine.
 */
export function atlasPicturesBroken(before: string, after: string): boolean {
  const was = atlasPictureTexts(before);
  const now = atlasPictureTexts(after);
  return was.length !== now.length || was.some((one, at) => one.url !== now[at].url || (one.text && !now[at].text));
}
const withoutPictures = (text: string): string => text.replace(PICTURE, "");

/** What a fix may not cut below: this share of the text's current length (60%); a shortening fix of a chapter over its ceiling, this share of the ceiling (80%). */
export const DAMAGE_KEEP = 0.6;
export const DAMAGE_KEEP_OVER = 0.8;
/**
 * The one guard that stops a fix (the author's redo, an AI proof fix, the read-through) from deleting most of a chapter. It replaces the
 * asked minimum length, which also asked for more text: the word count is only a ceiling now, but a fix still may not shrink a chapter
 * below {@link DAMAGE_KEEP} of what it has (or, shortening an `over` chapter, {@link DAMAGE_KEEP_OVER} of its ceiling). `text` is the
 * chapter as stored (or its Detail); the result is the `length` an {@link AiFixGuard} takes.
 */
export const damageGuard = (
  text: string,
  unit: LengthUnit,
  over?: { max: number }
): { unit: LengthUnit; min: number } => ({
  unit,
  min: over ? Math.floor(over.max * DAMAGE_KEEP_OVER) : Math.floor(chapterLength(lengthBody(text), unit) * DAMAGE_KEEP)
});

const measure = (text: string, guard: AiFixGuard): number | undefined =>
  guard.length ? chapterLength(lengthBody(text), guard.length.unit) : undefined;

/**
 * `text` without the sentence at `[at, end)` and the program's note after it. A line or list item that held nothing else goes too, a table
 * cell becomes a dash. Undefined when something would be left hanging: a heading, or bold and quotation marks around nothing.
 */
export function withoutSentence(text: string, at: number, end: number): string | undefined {
  const from = text.lastIndexOf("\n", at - 1) + 1;
  const lineEnd = text.indexOf("\n", end);
  const to = lineEnd < 0 ? text.length : lineEnd;
  const before = text.slice(from, at);
  const after = withoutLeadingMark(text.slice(end, to));
  if (/^\s*#{1,6}\s/.test(before) || /[*_=「『（(["“]$/.test(before)) return undefined;
  if (/^\s*\|/.test(before) && /\|\s*$/.test(before) && /^\s*\|/.test(after))
    return `${text.slice(0, at)}—${after}${text.slice(to)}`;
  if (after.trim() || !/^[\s>]*(?:(?:[-*+]|\d+[.)])\s*)?$/.test(before))
    return `${text.slice(0, at)}${before.trim() ? after : after.trimStart()}${text.slice(to)}`;
  return text.slice(0, from).replace(/(?<!\n)\n+$/, "\n") + text.slice(to).replace(/^\n/, "");
}

/** The refusal for putting `replacement` over `[at, at + quote.length)` of `text`, or the new text. */
function tryEdit(
  text: string,
  edit: RawAiEdit,
  guard: AiFixGuard,
  /** The claim stands on no page: the sentence may go, with the link that did not hold it. */
  absent = false
): { text: string } | { reason: AiFixRefusal } {
  const quote = edit.quote;
  if (!quote.trim()) return { reason: "fix_quote_missing" };
  if (guard.shown !== undefined) {
    const seen = guard.shown.indexOf(quote);
    if (seen < 0 || guard.shown.indexOf(quote, seen + 1) >= 0) return { reason: "fix_quote_missing" };
  }
  const at = text.indexOf(quote);
  if (at < 0 || text.indexOf(quote, at + 1) >= 0) return { reason: "fix_quote_missing" };
  const end = at + quote.length;
  if (findNotes(text).some(note => at < note.to && end > note.from)) return { reason: "hand_edited" };
  if (guard.cutOnly && edit.replacement && edit.replacement.length >= quote.length)
    return { reason: "fix_refused_length" };
  if ((!edit.replacement.trim() && !guard.cutOnly && !absent) || /[\r\n]/.test(edit.replacement))
    return { reason: "fix_forbidden_syntax" };
  // The references the program added stand aside: every rule below judges what the model wrote.
  const written = (edit.cites ?? []).reduce((text, ref) => text.replace(ref, ""), edit.replacement);
  if (forbiddenSyntax(written)) return { reason: "fix_forbidden_syntax" };
  // allow-list on top of the black-list: a character with Markdown or Obsidian meaning must already be in the quote
  const plain = guard.percent ? written.replace(/(?<=\d\s?)%/g, "") : written;
  for (const char of Array.from(guard.brackets ? plain.replace(/[()]/g, "") : plain))
    if (ACTIVE_SYNTAX.includes(char) && !quote.includes(char)) return { reason: "fix_forbidden_syntax" };
  const head = text.slice(0, at);
  // A deleted sentence that was a line of its own leaves no empty line behind.
  const tail =
    guard.cutOnly && !edit.replacement && /(^|\n)$/.test(head) ? text.slice(end).replace(/^\n+/, "") : text.slice(end);
  const next = absent && !edit.replacement.trim() ? withoutSentence(text, at, end) : head + edit.replacement + tail;
  if (next === undefined) return { reason: "fix_forbidden_syntax" };
  if (guard.percent && edit.replacement.endsWith("%") && tail.startsWith("%"))
    return { reason: "fix_forbidden_syntax" };
  if (tokens(next, PICTURE) !== tokens(text, PICTURE)) return { reason: "fix_refused_picture" };
  if (guard.figures && figureTokens(next) !== figureTokens(text)) return { reason: "fix_refused_picture" };
  if (guard.atlas && atlasPicturesBroken(text, next)) return { reason: "fix_refused_picture" };
  if (absent) {
    // A link may go with the claim it did not hold; none may come in, and those outside the sentence stay.
    const own = written.match(LINKS) ?? [];
    if (own.some(link => !quote.includes(link))) return { reason: "fix_forbidden_syntax" };
  } else if (tokens(withoutPictures(head + written + tail), LINKS) !== tokens(withoutPictures(text), LINKS))
    return { reason: "fix_forbidden_syntax" };
  if (guard.noSourceNames && sourceNames(text).some(name => says(written, name) && !says(quote, name)))
    return { reason: "fix_source_name" };
  const before = measure(text, guard);
  const after = measure(next, guard);
  if (before !== undefined && after !== undefined && guard.length && after < guard.length.min && after < before)
    return { reason: "fix_refused_length" };
  return { text: next };
}

/**
 * Applies `edits` one after the other to `text` (a chapter as stored, pictures and notes in). An edit for an id that is not in `targets`
 * is ignored, a second edit for one id is ignored; a target the model gave no edit for has no outcome (the next check reports it).
 */
export function applyAiEdits(
  text: string,
  targets: readonly Pick<AiFixTarget, "id" | "absent">[],
  edits: readonly RawAiEdit[],
  guard: AiFixGuard = {}
): AiFixApplied {
  const wanted = new Map(targets.map(target => [target.id, !!target.absent]));
  const done = new Set<string>();
  const outcomes: AiEditOutcome[] = [];
  let current = readTags(text); // the model quotes the text as it was shown
  let applied = 0;
  for (const edit of edits) {
    if (!wanted.has(edit.id) || done.has(edit.id)) continue;
    done.add(edit.id);
    const result = guard.theirs?.(edit.quote)
      ? { reason: "hand_edited" as const }
      : tryEdit(current, edit, guard, wanted.get(edit.id));
    if ("text" in result) {
      current = result.text;
      applied++;
      outcomes.push({ id: edit.id, applied: true });
    } else outcomes.push({ id: edit.id, applied: false, reason: result.reason });
  }
  return { text: applied ? writeTags(current, "ai", text) : text, outcomes, applied };
}

/** The reasons of the edits that were refused, by id. */
export const refusedReasons = (outcomes: readonly AiEditOutcome[]): Record<string, AiFixRefusal> => {
  const out: Record<string, AiFixRefusal> = {};
  for (const outcome of outcomes) if (!outcome.applied && outcome.reason) out[outcome.id] = outcome.reason;
  return out;
};

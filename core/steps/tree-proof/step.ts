import { instructionLanguageOf } from "../../../i18n";
import type { AiCalls } from "../../ai-calls";
import { roundsTo, verifyCalcs } from "../../calc-check";
import { amountsIn, noteAmounts } from "../../evidence-tokens";
import { singleLine } from "../../book-pipeline/text";
import { prepareStep, renderTemplate, type StepDefinition } from "../../step-runner";
import {
  arrayOf,
  fail,
  languageInstruction,
  overBudget,
  parseJson,
  recordOf,
  type BookStepBase
} from "../book-pipeline/base";
import { textOnlyCall } from "../book-pipeline/run";
import { applyCrossIssue, type CrossFigure } from "../research-proof/cross";
import type { LookupFact } from "../research-lookup/step";
import { proofBody, type NoteRun, type NoteText } from "../research-proof/step";
import { oncePerNote, withCardNotes } from "./guards";
import { cellsOf, totalNumbers } from "./totals";
import promptEn from "./prompt.en.md";
import promptZh from "./prompt.zh.md";

/** "question": the lower cards must lead to the answer above; "knowledge": either side may be completed. */
export type TreeKind = "question" | "knowledge";
export interface TreeProofCard extends NoteText {
  id: string;
  title: string;
  parentId: string | null;
  /** The user edited it since the cards above last saw it. */
  changed: boolean;
  locked: boolean;
  /** A source of a relation line (of the other tree, or not a child) or a card the family cites (summary only): only a basis, never written. */
  readonly: boolean;
  /** The numbers of its summary that its Detail does not have are the user's (see `ownNumbers`). */
  userSummary?: boolean;
  /** Its footnotes that are cards of the map, not outside sources (see `cardNotes`). */
  cardNotes?: Record<string, string>;
}
/** What a look-up found for a card (the second call). Web text: untrusted data. */
export interface TreeFound {
  card: string;
  question: string;
  facts: readonly LookupFact[];
  notFound: readonly string[];
}
export interface TreeProofRequest extends BookStepBase {
  kind: TreeKind;
  /** One family: the cards of its head, its lower cards and its relation sources. */
  cards: readonly TreeProofCard[];
  /** Present in the second call, which takes no look-up. */
  found?: readonly TreeFound[];
}
export interface TreeEdit {
  /** The card's id; a reply that names no card of the request is dropped. */
  id: string;
  old: string;
  new: string;
  why: string;
  /** Calculations such as "12萬+36萬=48萬"; checked by the program (see `verifyCalcs`). */
  calc: string[];
  /** The edit changes the answer at the top of a question tree. */
  answerChanged: boolean;
}
export interface TreeProofReply {
  edits: TreeEdit[];
  missing: Array<{ topic: string; why: string }>;
  lookup: Array<{ id: string; question: string }>;
}

const text = { type: "string" };
export const TREE_PROOF_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    edits: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          card: text,
          old: text,
          new: text,
          why: text,
          calc: { type: "array", items: text },
          answerChanged: { type: "boolean" }
        },
        required: ["card", "old", "new", "why", "calc", "answerChanged"]
      }
    },
    missing: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: { topic: text, why: text },
        required: ["topic", "why"]
      }
    },
    lookup: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: { card: text, question: text },
        required: ["card", "question"]
      }
    }
  },
  required: ["edits", "missing", "lookup"]
};

/** The code of a card in the prompt and the reply; titles may repeat. */
const codeOf = (cards: readonly TreeProofCard[], id: string | null): string => {
  const at = cards.findIndex(card => card.id === id);
  return at < 0 ? "" : `n${at + 1}`;
};

/** A link the new text adds to a card of the family becomes the card's name ("見 [[營收]]" → "見〈營收〉"): a fix adds no card link. */
function namedCards(edit: { old: string; new: string }, titles: readonly string[], chinese: boolean): string {
  const kept: string[] = edit.old.match(/(?<!\[)\[\[[^\]\n]*\]\]/g) ?? [];
  return edit.new.replace(
    / ?(?<!!|(?<!!)\[)(\[\[(?:[^\]|\n]*\|)?([^\]|\n]+)\]\])/g,
    (all, link: string, title: string) => {
      const at = kept.indexOf(link);
      if (at >= 0) kept.splice(at, 1);
      if (at >= 0 || !titles.includes(title)) return all;
      return chinese ? `〈${title}〉` : `${all.startsWith(" ") ? " " : ""}"${title}"`;
    }
  );
}

/** The proofread of one family: one text-only call, no web and no tools. The look-up, when asked for, is the caller's own call. */
export const treeProofStep: StepDefinition<TreeProofRequest, TreeProofReply> = {
  id: "tree-proof",
  version: 7,
  render: ({ kind, cards, found, language }) =>
    renderTemplate(instructionLanguageOf(language) === "zh" ? promptZh : promptEn, {
      kind,
      languageInstruction: languageInstruction(
        language,
        cards.map(card => `${card.summary}\n${card.detail}`).join("\n")
      ),
      found: JSON.stringify(
        (found ?? []).map(item => ({
          card: codeOf(cards, item.card),
          question: singleLine(item.question, 300),
          facts: item.facts,
          notFound: item.notFound
        }))
      ),
      cards: JSON.stringify(
        cards.map(card => ({
          card: codeOf(cards, card.id),
          title: singleLine(card.title, 120),
          parent: codeOf(cards, card.parentId),
          summary: proofBody(card.summary),
          detail: proofBody(card.detail),
          changed: card.changed,
          locked: card.locked,
          readonly: card.readonly,
          ...(card.userSummary ? { userSummary: true } : {}),
          ...(card.cardNotes ? { cardNotes: card.cardNotes } : {})
        }))
      )
    }),
  schema: TREE_PROOF_SCHEMA,
  policy: (prompt, request) => {
    if (request.cards.length < 2) fail("A tree proofread needs two notes");
    overBudget(prompt, TREE_PROOF_SCHEMA);
  },
  parse: (raw, { cards, found, language }) => {
    const value = parseJson(raw);
    const rows = (key: string): Array<ReturnType<typeof recordOf>> =>
      arrayOf(value[key], key).map(item => recordOf(item, key));
    const str = (row: Record<string, unknown>, key: string): string => (typeof row[key] === "string" ? row[key] : "");
    const idOf = (row: Record<string, unknown>): string | undefined =>
      cards.find(card => codeOf(cards, card.id) === str(row, "card").trim())?.id;
    return {
      edits: rows("edits").flatMap(row => {
        const id = idOf(row);
        return id === undefined
          ? []
          : [
              {
                id,
                old: str(row, "old"),
                new: namedCards(
                  { old: str(row, "old"), new: str(row, "new") },
                  cards.map(card => card.title),
                  instructionLanguageOf(language) === "zh"
                ),
                why: str(row, "why"),
                calc: Array.isArray(row.calc)
                  ? row.calc.filter((item): item is string => typeof item === "string")
                  : [],
                answerChanged: row.answerChanged === true
              }
            ];
      }),
      missing: rows("missing").map(row => ({ topic: str(row, "topic"), why: str(row, "why") })),
      // The second call (with the found data) takes no look-up.
      lookup: found
        ? []
        : rows("lookup").flatMap(row => {
            const id = idOf(row);
            return id === undefined ? [] : [{ id, question: str(row, "question") }];
          })
    };
  }
};

export async function runTreeProof(aiCalls: AiCalls, request: TreeProofRequest, run: NoteRun): Promise<TreeProofReply> {
  const prepared = prepareStep(treeProofStep, request);
  return aiCalls.run(
    prepared,
    textOnlyCall(request, run, {
      topic: "Tree proofread",
      taskName: "tree-proof",
      task: { ...(run.timeoutMs ? { timeoutMs: run.timeoutMs } : {}) }
    }),
    raw => prepared.parse(raw)
  );
}

/** Why an edit was not applied: the card may not be written, the calculation is wrong, the sentence has an outside source the new number is not from, or any other rule. */
export type TreeRefusal = "locked" | "calc" | "source" | "refused";
export type TreeEditResult = { note: NoteText; reason?: undefined } | { note?: undefined; reason: TreeRefusal };

const EXTERNAL = /https?:\/\/|\[\^[^\]\n]+\]/;
/** A passage that ends with a whole sentence, its footnotes after or before the full stop. */
const WHOLE = /[。！？!?.](?:\s*\[\^[^\]\n]+\])*\s*$/;
/** The source of the passage stands right after it: a footnote or a link, also behind its full stop or in brackets. */
const SOURCE_NEXT = /^[。！？!?.]?[^\S\n]*[（(]?(?:\[\^[^\]\n]+\](?!:)|\[[^\]\n]*\]\(|https?:\/\/)/;

/** What stands after a passage up to the next word: punctuation, brackets, footnotes, and "see" or "source". */
const MARKS = /^(?:\[\^[^\]\n]+\](?!:)|[見见]|[來来]源|出[處处]|\b(?:see|sources?)\b|[^\p{L}\p{N}\n|[])*/iu;
const MARK = /\[\^[^\]\n]+\](?!:)/;

/**
 * A table row whose column has a unit in its header ("中點（萬元）"): the new numbers of that column that are one of `known` in that unit
 * (5.3 for 53,000). Only a whole row with as many cells as the header, and a number that stands in no other cell of it.
 */
function columnNumbers(before: string, edit: Pick<TreeEdit, "old" | "new">, known: readonly number[]): number[] {
  if (![edit.old, edit.new].every(row => /^\|[^\n]*\|$/.test(row.trim()))) return [];
  const lines = before.split("\n").slice(0, -1);
  let first = lines.length;
  while (first && lines[first - 1].trim().startsWith("|")) first--;
  const header = cellsOf(lines[first] ?? "");
  const [was, is] = [edit.old, edit.new].map(cellsOf);
  if (header.length !== is.length || was.length !== is.length) return [];
  return is.flatMap((cell, at) => {
    const unit = /[（(]\s*([百千]?[萬万億亿]|千)[元位人次杯]?\s*[）)]/.exec(header[at])?.[1];
    const number = /^[\s*]*(\d+(?:\.\d+)?)[\s*]*$/.exec(cell)?.[1];
    if (!unit || !number || amountsIn(edit.new).filter(value => Number(value) === Number(number)).length > 1) return [];
    return amountsIn(`${number}${unit}`).some(value => known.some(item => roundsTo(Number(value), item)))
      ? [Number(number)]
      : [];
  });
}

/** Something is needed, so a part of one is a whole one more: enough to break even, at least so many. */
const NEEDED =
  /至少|最少|打平|[損损]益[兩两]平|需要|[還还]要|要[賣卖]|才[夠够能]|\bat least\b|\bbreak(?:ing)?[- ]?even\b|\bneed(?:s|ed)?\b/i;
/** What there is, not what is needed. */
const ACTUAL =
  /平均|只[賣卖有剩]|最多|目前|[現现]在|[現现]有|[實实]際|[實实]际|\b(?:average|currently|actual(?:ly)?|now)\b/i;
/** What is counted in whole ones. */
const COUNTED =
  /(?:[杯桌份件碗]|人(?![事力])|位(?!置)|[個个](?!月|百分)|(?:cups?|guests?|people|customers?|orders?|tables?|units?|pieces?)\b)/i;

/** How much one has, or a share: the title's "how many" does not ask for it. */
const RATIO =
  /每\s*(?:(?:一|\d+)\s*)?(?:[個个位名桌組组]\s*)?(?:客人|[顧顾]客|客[戶户]|[人位桌])|一(?:[桌人位]|[個个]人)|比例|比率|[占佔]比|倍|\bper\s+(?:person|guest|customer|table|order|head)\b|\b(?:each|every)\s+(?:\d+\s+)?(?:person|people|guest|customer|table|order)s?\b|\bratio\b/i;

/** The whole numbers of the new text that count things of which so many are needed; in a table the column's header may name them. */
function neededCounts(before: string, line: string, edit: Pick<TreeEdit, "old" | "new">, title: string): number[] {
  const numbers = (text: string): number[] => amountsIn(text).map(Number).filter(Number.isInteger);
  const pattern = new RegExp(String.raw`\d[\d,.]*(?:\s*[-–—~～至到]\s*\d[\d,.]*)?[\s*]*${COUNTED.source}`, "gi");
  /** The sentences of the line that the edit writes anew, each with the counts it says are needed. */
  const [sentencesWere, sentencesAre] = [line, line.replace(edit.old, () => edit.new)].map(text =>
    text.split(/(?<=[。！？!?；;])|\n/)
  );
  /** The title asks how many, not how much money. */
  const asksCount = NEEDED.test(title) && COUNTED.test(title);
  const needed = (sentence: string): boolean =>
    (NEEDED.test(sentence) || (asksCount && !RATIO.test(sentence))) && !ACTUAL.test(sentence);
  const counted = sentencesAre
    .filter(sentence => !sentencesWere.includes(sentence) && !sentence.trim().startsWith("|") && needed(sentence))
    .flatMap(sentence => [...sentence.matchAll(pattern)].flatMap(match => numbers(match[0])));
  let header = "";
  if (line.trim().startsWith("|")) {
    const lines = before.split("\n").slice(0, -1);
    let first = lines.length;
    while (first && lines[first - 1].trim().startsWith("|")) first--;
    header = lines[first] ?? "";
    const [names, was, is] = [header, line, line.replace(edit.old, () => edit.new)].map(cellsOf);
    if (names.length === is.length && was.length === is.length)
      is.forEach((cell, at) => {
        if (!needed(`${names.join(" ")} ${is.filter(text => !/\d/.test(text)).join(" ")}`) || ACTUAL.test(names[at]))
          return;
        counted.push(...[...cell.matchAll(pattern)].flatMap(match => numbers(match[0])));
        if (COUNTED.test(names[at]) && /^[\s*]*\d[\d,]*(?:\s*[-–—~～]\s*\d[\d,]*)?[\s*]*$/.test(cell))
          counted.push(...numbers(cell));
      });
  }
  return counted;
}

/** `new` is `old` as it is and then sentences of their own, where the note has no more of the old sentence (`after`: the text after `old`). */
function addsSentences(before: string, edit: Pick<TreeEdit, "old" | "new">, after: string): boolean {
  if (!edit.new.startsWith(edit.old) || !WHOLE.test(edit.old)) return false;
  const added = edit.new.slice(edit.old.length);
  const line = `${before.slice(before.lastIndexOf("\n") + 1)}${edit.old}`;
  return (
    /^\s*[\p{L}〈《「（(*]/u.test(added) &&
    (!edit.old.endsWith(".") || /^\s/.test(added)) &&
    /[。！？!?.]\s*$/.test(added) &&
    !/^\s*[\d，,、；;]/.test(after) &&
    !SOURCE_NEXT.test(after) &&
    !/^\s*\[\^[^\]]+\]:/.test(line)
  );
}

/** The edit without the whole sentences it leaves as they are at its start and end; `tail` are those of the end. */
function changedSentences(edit: Pick<TreeEdit, "old" | "new">): { old: string; new: string; tail: string } {
  const [was, now] = [edit.old, edit.new].map(text => text.split(/(?<=[。！？])/));
  const most = Math.min(was.length, now.length) - 1;
  let head = 0;
  while (head < most && was[head] === now[head]) head++;
  let end = 0;
  while (end < most - head && was[was.length - 1 - end] === now[now.length - 1 - end]) end++;
  return {
    old: was.slice(head, was.length - end).join(""),
    new: now.slice(head, now.length - end).join(""),
    tail: was.slice(was.length - end).join("")
  };
}

const bodyAmounts = oncePerNote((note): readonly string[] => [
  ...noteAmounts(`${proofBody(note.summary)}\n${proofBody(note.detail)}`)
]);

/**
 * One edit of a reply against the note as it is now, or the reason it is refused. Nothing is written here.
 * `others` are the texts of the other cards of the family (as the call read them), `found` what the look-up opened and found.
 * Beyond the rules of `applyCrossIssue`: the calculations are checked by `verifyCalcs` against the numbers of the old passage, the
 * family and the found data; a passage with an outside source (a link or a footnote that is no card) takes a new number only from the found data,
 * unless it stays as it is and the number is in a sentence of its own after it. Whole sentences the edit repeats unchanged do not count.
 */
export function applyTreeEdit(
  card: NoteText & Pick<TreeProofCard, "locked" | "readonly" | "cardNotes">,
  edit: Pick<TreeEdit, "old" | "new" | "calc">,
  context: {
    others: readonly NoteText[];
    found?: readonly LookupFact[];
    figures?: readonly CrossFigure[];
    /** The calculations of every edit of this card: the number a checked one rests on may also stand in a sentence without one. */
    calcs?: ReadonlyArray<readonly string[]>;
    /** The card's title: "how many cups to break even" says that a part of one is not enough. */
    title?: string;
  }
): TreeEditResult {
  if (card.locked || card.readonly) return { reason: "locked" };
  const found = context.found ?? [];
  const foundTexts = found.map(fact => `${fact.fact} ${fact.value} ${fact.date}`);
  const figures: CrossFigure[] = [
    ...(context.figures ?? []),
    ...foundTexts.map((value, index) => ({ card: "", name: "", value, note: found[index].title }))
  ];
  const familyAmounts = context.others.flatMap(bodyAmounts);
  const held = [
    ...amountsIn(edit.old),
    // The card's own numbers too: a total is worked out again from the rows beside it.
    ...noteAmounts(`${proofBody(card.summary)}\n${proofBody(card.detail)}`),
    ...familyAmounts,
    ...figures.flatMap(figure => amountsIn(`${figure.value} ${figure.note}`))
  ].map(Number);
  const shown = [card.summary, card.detail].map(proofBody).find(part => part.includes(edit.old)) ?? "";
  const at = shown.indexOf(edit.old);
  const after = shown.slice(at + edit.old.length);
  const line = `${shown.slice(0, Math.max(at, 0)).split("\n").pop()}${edit.old}${after.split("\n")[0]}`;
  const counts = neededCounts(shown.slice(0, Math.max(at, 0)), line, edit, context.title ?? "");
  const checked = [edit.calc, ...(context.calcs ?? [])].filter(calc => verifyCalcs(calc, held, counts));
  // A total that is the sum of its rows needs no calculation of the reply.
  const totals = totalNumbers(shown.slice(0, Math.max(at, 0)), edit, after);
  const verified = totals.length ? totals : verifyCalcs(edit.calc, held, counts);
  if (!verified) return { reason: "calc" };
  const own = addsSentences(shown.slice(0, Math.max(at, 0)), edit, after);
  const outside = (text: string): string => withCardNotes(text, card.cardNotes ?? {}, () => "");
  // A source in a sentence the edit leaves alone is not the source of the one it changes.
  const changed = changedSentences(edit);
  const next = `${changed.tail}${after}`;
  // Behind a card footnote an outside source still counts, whatever stands between them.
  const marks = MARKS.exec(next)?.[0] ?? "";
  const byCard = outside(marks) !== marks || (/\]\s*$/.test(changed.old) && outside(changed.old) !== changed.old);
  const sourced = byCard
    ? MARK.test(outside(marks)) || /^(?:\[[^\]\n]*\]\(|https?:\/\/)/.test(next.slice(marks.length))
    : SOURCE_NEXT.test(next);
  if ((EXTERNAL.test(outside(changed.old)) || sourced) && !own) {
    const fresh = amountsIn(foundTexts.join("\n")).map(Number);
    const before = [...noteAmounts(changed.old)].map(Number);
    if (
      [...noteAmounts(changed.new)]
        .map(Number)
        .some(value => !before.includes(value) && !fresh.some(item => roundsTo(value, item)))
    )
      return { reason: "source" };
  }
  const note = applyCrossIssue(card, edit, {
    figures,
    others: context.others,
    // Only a number some card shows as it is: never a constant (×12, ÷30) or a rounded operand.
    verified: [
      ...verified,
      ...columnNumbers(shown.slice(0, Math.max(at, 0)), edit, verified),
      ...amountsIn(checked.flat().join("\n"))
        .map(Number)
        .filter(value => held.includes(value))
    ],
    worked: verified,
    append: true,
    own,
    // A line with a source in it may not take in more than that source says.
    ...(/https?:\/\/|\[\^|\]\(/.test(line) ? {} : { grow: 2.5 }),
    links: found.filter(fact => fact.opened).map(fact => fact.url)
  });
  return note ? { note } : { reason: "refused" };
}

/**
 * What a look-up's text holds, as the tree proofread reads it: the facts whose page was opened (with the opened address), the
 * leads (not opened, no address) and the lines not found. The text is made by `lookupText` from the web events, so a fact is
 * `opened` only where an event shows it. The facts of one call are shared by its questions: they are on the first one.
 */
export function treeFoundFrom(text: string, about: ReadonlyArray<{ card: string; question: string }>): TreeFound[] {
  const facts: LookupFact[] = [];
  const notFound: string[] = [];
  const split = (line: string): [string, string, string] | null => {
    const match = /^(?=.*(?: \([^()]*\))?$)- (.*?): (.*?)(?: \(([^()]*)\))?$/.exec(line);
    return match ? [match[1], match[2], match[3] ?? ""] : null;
  };
  for (const section of text.split("\n\n")) {
    const [heading, ...lines] = section.split("\n");
    if (/事實|Facts from/.test(heading)) {
      for (const line of lines) {
        const link = /^(?=.*>\)$)(- .*) \[(.*)\]\(<(.+)>\)$/.exec(line);
        const parts = link && split(link[1]);
        if (link && parts)
          facts.push({ fact: parts[0], value: parts[1], date: parts[2], url: link[3], title: link[2], opened: true });
      }
    } else if (/線索|Leads/.test(heading)) {
      for (const line of lines) {
        const parts = split(line);
        if (parts) facts.push({ fact: parts[0], value: parts[1], date: parts[2], url: "", title: "", opened: false });
      }
    } else if (/沒查到|Not found/.test(heading)) {
      for (const line of lines) if (line.startsWith("- ")) notFound.push(line.slice(2));
    }
  }
  return about.map((item, index) => ({
    card: item.card,
    question: item.question,
    facts: index === 0 ? facts : [],
    notFound: index === 0 ? notFound : []
  }));
}

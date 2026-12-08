import { instructionLanguageOf } from "../../../i18n";
import type { AiCalls } from "../../ai-calls";
import { numbersIn } from "../../argument-map/source-proof";
import { applyAiEdits } from "../../book-pipeline/ai-fix";
import { singleLine } from "../../book-pipeline/text";
import { amountsIn, noteAmounts } from "../../evidence-tokens";
import { stepEffort } from "../../provider-step-runner";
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
import { planFailMessage } from "../book-pipeline/run";
import type { SettledFigure } from "../research-figures/step";
import { proofBody, type NoteRun, type NoteText } from "./step";
import crossEn from "./cross.en.md";
import crossZh from "./cross.zh.md";

export type CrossFigure = Pick<SettledFigure, "card" | "name" | "value" | "note">;
export interface CrossCard extends NoteText {
  id: string;
  title: string;
  parentId: string | null;
}
export interface CrossProofRequest extends BookStepBase {
  /** The saved notes of one tree as stored; the proofreader sees `proofBody` of each part. */
  cards: readonly CrossCard[];
  figures: readonly CrossFigure[];
}
/** One disagreement; `id` is undefined when the reply names no card of the request (it counts as found, never as fixed). */
export interface CrossIssue {
  id: string | undefined;
  old: string;
  new: string;
  why: string;
}

const text = { type: "string" };
export const CROSS_PROOF_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    issues: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: { card: text, old: text, new: text, why: text },
        required: ["card", "old", "new", "why"]
      }
    }
  },
  required: ["issues"]
};

/** The code of a card in the prompt and the reply; titles may repeat within a tree. */
const codeOf = (cards: readonly CrossCard[], id: string | null): string => {
  const at = cards.findIndex(card => card.id === id);
  return at < 0 ? "" : `n${at + 1}`;
};

/** The proofread between the notes of one tree: one text-only call, no web and no tools. */
export const crossProofStep: StepDefinition<CrossProofRequest, CrossIssue[]> = {
  id: "research-proof.cross",
  version: 1,
  render: ({ cards, figures, language }) =>
    renderTemplate(instructionLanguageOf(language) === "zh" ? crossZh : crossEn, {
      languageInstruction: languageInstruction(
        language,
        cards.map(card => `${card.summary}\n${card.detail}`).join("\n")
      ),
      figures: JSON.stringify(
        figures.map(({ card, name, value, note }) => ({ card: codeOf(cards, card), name, value, note }))
      ),
      cards: JSON.stringify(
        cards.map(card => ({
          card: codeOf(cards, card.id),
          title: singleLine(card.title, 120),
          parent: codeOf(cards, card.parentId),
          summary: proofBody(card.summary),
          detail: proofBody(card.detail)
        }))
      )
    }),
  schema: CROSS_PROOF_SCHEMA,
  policy: (prompt, request) => {
    if (request.cards.length < 2) fail("A cross proofread needs two notes");
    overBudget(prompt, CROSS_PROOF_SCHEMA);
  },
  parse: (raw, { cards }) =>
    arrayOf(parseJson(raw).issues, "issues").map(item => {
      const row = recordOf(item, "An issue");
      const str = (key: string): string => (typeof row[key] === "string" ? row[key] : "");
      return {
        id: cards.find(card => codeOf(cards, card.id) === str("card").trim())?.id,
        old: str("old"),
        new: str("new"),
        why: str("why")
      };
    })
};

export async function runCrossProof(aiCalls: AiCalls, request: CrossProofRequest, run: NoteRun): Promise<CrossIssue[]> {
  const prepared = prepareStep(crossProofStep, request);
  return aiCalls.run(
    prepared,
    {
      model: request.model,
      effort: stepEffort(request.reasoning),
      topic: "Card research cross proofread",
      taskName: "research-proof",
      signal: run.signal,
      localCodex: true,
      noContentLog: true,
      failMessage: planFailMessage,
      usage: { action: "other", mapPath: request.usageMapPath },
      ...(run.admission ? { admission: run.admission } : {}),
      task: { textOnly: true, searchBudget: 0, ...(run.timeoutMs ? { timeoutMs: run.timeoutMs } : {}) }
    },
    raw => prepared.parse(raw)
  );
}

// Links, pictures and footnote marks: a fix keeps every one of them.
const KEPT = /!?\[\[[^\]\n]*\]\]|!?\[[^\]\n]*\]\([^)\n]*\)|\[\^[^\]\n]+\]|https?:\/\/[^\s<>)\]]+/g;
const MASKS = /[-]/g;
const bare = (value: string): string => value.replace(/\]\([^)\n]*\)|https?:\/\/[^\s<>)\]]+|\[\^[^\]\n]+\]/g, "]");
/** Chinese numerals with the unit after them ("五成", "萬元"). */
const ZH_AMOUNT = /[〇零一二兩两三四五六七八九十百千萬万億亿半]+\p{Script=Han}?/gu;

/**
 * The note with one issue fixed, or null when the fix is refused: `old` is not in the note's prose exactly once, a link, picture or
 * footnote mark of it would change, it grows, or it brings in a number that is not in `old`, the settled figures or another card's
 * text. `applyAiEdits` refuses the rest (program syntax, a line break, the reader's own notes). Nothing is written here.
 */
export function applyCrossIssue(
  note: NoteText,
  issue: Pick<CrossIssue, "old" | "new">,
  known: { figures: readonly CrossFigure[]; others: readonly NoteText[] }
): NoteText | null {
  const parts = [note.summary, note.detail];
  const shown = parts.map(proofBody);
  const at = shown.findIndex(part => part.includes(issue.old));
  if (!issue.old.trim() || at < 0 || issue.old === issue.new || shown[1 - at].includes(issue.old)) return null;
  const kept = issue.old.match(KEPT) ?? [];
  if (JSON.stringify(kept) !== JSON.stringify(issue.new.match(KEPT) ?? [])) return null;
  // `applyAiEdits` takes no link in a replacement: the unchanged ones stand aside as one character each.
  if (kept.length && [parts[at], issue.new].some(value => value.search(MASKS) >= 0)) return null;
  const mask = (value: string): string => {
    let next = 0;
    return value.replace(KEPT, () => String.fromCharCode(0xe000 + next++));
  };
  const quote = mask(issue.old);
  const replacement = mask(issue.new);
  if (replacement.length > quote.length * 1.5 + 20) return null;
  const evidence = [
    quote,
    ...known.figures.flatMap(figure => [figure.value, figure.note]),
    ...known.others.flatMap(other => [bare(proofBody(other.summary)), bare(proofBody(other.detail))])
  ].join("\n");
  const numbers = new Set(numbersIn(evidence));
  if (numbersIn(replacement).some(number => !numbers.has(number))) return null;
  if ((replacement.match(ZH_AMOUNT) ?? []).some(amount => !evidence.includes(amount))) return null;
  // Every occurrence is masked, so a passage that is there twice is still refused.
  const aside = (value: string): string => value.split(issue.old).join(quote);
  const result = applyAiEdits(aside(parts[at]), [{ id: "X" }], [{ id: "X", quote, replacement }], {
    shown: aside(shown[at])
  });
  if (!result.applied) return null;
  parts[at] = kept.length ? result.text.replace(MASKS, char => kept[char.charCodeAt(0) - 0xe000]) : result.text;
  return { summary: parts[0], detail: parts[1] };
}

const amountsOf = (note: NoteText): Set<string> => noteAmounts(`${note.summary}\n${note.detail}`);

/**
 * The numbers of a settled value. A last sentence "條件：…" after the result is what it was worked out from, and a note may hold only
 * the result of that; a condition anywhere else is part of the value.
 */
const figureAmounts = (figure: Pick<CrossFigure, "value">): string[] => {
  const result = amountsIn(figure.value.split(/(?<=[。.]\s*)(?:條件|条件|conditions?)\s*[:：]/i)[0]);
  return result.length ? result : amountsIn(figure.value);
};

/** An amount and the same amount rounded to thousands ("202,469" and "20.2萬") are one number. */
const holds = (held: ReadonlySet<string>, amount: string): boolean => {
  if (held.has(amount)) return true;
  const value = Number(amount);
  return [...held].some(item => {
    const other = Number(item);
    return (
      Math.min(value, other) >= 10_000 && (value % 1000 === 0 || other % 1000 === 0) && Math.abs(value - other) <= 500
    );
  });
};

/** The figures with a number that the note does not hold; how the number is written does not matter. */
export function absentFigures<T extends Pick<CrossFigure, "value">>(figures: readonly T[], note: NoteText): T[] {
  const held = amountsOf(note);
  return figures.filter(figure => figureAmounts(figure).some(amount => !holds(held, amount)));
}

/**
 * The settled figures that a card's own proofread took out of its note, as `[card that lost it, figure]`: a number of the value was in
 * the note as first saved and is not in it now. A figure its owner lost is no longer settled; any new loss makes an earlier reply stale.
 */
export function lostFigures(
  figures: readonly CrossFigure[],
  notes: ReadonlyMap<string, { first: NoteText; now: NoteText }>
): Array<[string, CrossFigure]> {
  return [...notes].flatMap(([id, { first, now }]) => {
    const before = amountsOf(first);
    const after = amountsOf(now);
    return figures
      .filter(figure => figureAmounts(figure).some(amount => holds(before, amount) && !holds(after, amount)))
      .map((figure): [string, CrossFigure] => [id, figure]);
  });
}

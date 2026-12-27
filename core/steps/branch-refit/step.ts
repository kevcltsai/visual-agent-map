import { instructionLanguageOf } from "../../../i18n";
import type { AiCalls } from "../../ai-calls";
import { singleLine } from "../../book-pipeline/text";
import { amountsIn } from "../../evidence-tokens";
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
import { applyCrossIssue, zhAmounts } from "../research-proof/cross";
import { proofBody, type NoteRun, type NoteText } from "../research-proof/step";
import promptEn from "./prompt.en.md";
import promptZh from "./prompt.zh.md";

export interface RefitCard extends NoteText {
  id: string;
  title: string;
  /** The card above it; one outside the branch counts as none. */
  parentId: string | null;
  locked: boolean;
  /** Says which passages are the user's own sentences. */
  theirs?: (passage: string) => boolean;
}
/** Where the branch hangs: the cards above it from the top down, those above it before the move (none when not known), its neighbours. */
export interface RefitPlace {
  now: readonly { title: string; summary: string }[];
  before: readonly string[];
  beside: readonly string[];
}
export interface RefitRequest extends BookStepBase {
  place: RefitPlace;
  cards: readonly RefitCard[];
}
export interface RefitEdit {
  id: string;
  old: string;
  new: string;
  why: string;
}

const text = { type: "string" };
export const REFIT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    edits: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: { card: text, old: text, new: text, why: text },
        required: ["card", "old", "new", "why"]
      }
    }
  },
  required: ["edits"]
};

const codeOf = (cards: readonly RefitCard[], id: string | null): string => {
  const at = cards.findIndex(card => card.id === id);
  return at < 0 ? "" : `n${at + 1}`;
};

/** The sentences of a moved branch that no longer connect to what is above them: one text-only call, no web and no tools. */
export const refitStep: StepDefinition<RefitRequest, RefitEdit[]> = {
  id: "branch-refit",
  version: 1,
  render: ({ place, cards, language }) =>
    renderTemplate(instructionLanguageOf(language) === "zh" ? promptZh : promptEn, {
      languageInstruction: languageInstruction(
        language,
        cards.map(card => `${card.summary}\n${card.detail}`).join("\n")
      ),
      place: JSON.stringify({
        now: place.now.map(({ title, summary }) => ({
          title: singleLine(title, 120),
          summary: singleLine(proofBody(summary), 300)
        })),
        before: place.before.map(title => singleLine(title, 120)),
        beside: place.beside.map(title => singleLine(title, 120))
      }),
      cards: JSON.stringify(
        cards.map(card => ({
          card: codeOf(cards, card.id),
          title: singleLine(card.title, 120),
          parent: codeOf(cards, card.parentId),
          summary: proofBody(card.summary),
          detail: proofBody(card.detail),
          locked: card.locked
        }))
      )
    }),
  schema: REFIT_SCHEMA,
  policy: (prompt, { cards }) => {
    if (!cards.length) fail("Nothing to refit");
    overBudget(prompt, REFIT_SCHEMA);
  },
  parse: (raw, { cards }) =>
    arrayOf(parseJson(raw).edits, "edits").flatMap(item => {
      const row = recordOf(item, "edits");
      const str = (key: string): string => (typeof row[key] === "string" ? row[key] : "");
      const id = cards.find(card => codeOf(cards, card.id) === str("card").trim())?.id;
      return id === undefined ? [] : [{ id, old: str("old"), new: str("new"), why: str("why") }];
    })
};

export async function runRefit(aiCalls: AiCalls, request: RefitRequest, run: NoteRun): Promise<RefitEdit[]> {
  const prepared = prepareStep(refitStep, request);
  return aiCalls.run(
    prepared,
    textOnlyCall(request, run, {
      topic: "Branch refit",
      taskName: "branch-refit",
      task: { ...(run.timeoutMs ? { timeoutMs: run.timeoutMs } : {}) }
    }),
    raw => prepared.parse(raw)
  );
}

/** An address, a link or a footnote: the line states something a source holds. */
const SOURCED = /https?:\/\/|\]\(|\[\^[^\]\n]+\]/;
const amounts = (value: string): string => [...amountsIn(value), ...zhAmounts(value)].sort().join(" ");

/**
 * The note with one sentence changed, or null when the change is more than a change of wording: another number, a link or a mark that
 * goes or comes, a sentence with a source, a passage that is not there exactly once.
 */
export function applyRefit(
  note: NoteText,
  edit: Pick<RefitEdit, "old" | "new">,
  theirs?: (passage: string) => boolean
): NoteText | null {
  const next = edit.new.trim();
  if (!next || amounts(edit.old) !== amounts(next)) return null;
  const body = [note.summary, note.detail].map(proofBody).find(part => part.includes(edit.old));
  if (body === undefined) return null;
  const rest = body.slice(body.indexOf(edit.old) + edit.old.length).split("\n")[0];
  // The rest of the sentence, and the marks right behind it.
  const end = /[。！？!?.]\s*$/.test(edit.old) ? "" : (/^[^。！？!?]*[。！？!?]?/.exec(rest)?.[0] ?? "");
  const marks = /^(?:\s*\[\^[^\]\n]+\])*/.exec(rest.slice(end.length))?.[0] ?? "";
  if (SOURCED.test(edit.old + end + marks)) return null;
  return applyCrossIssue(
    note,
    { old: edit.old, new: next },
    { figures: [], others: [], grow: 2, ...(theirs ? { theirs } : {}) }
  );
}

import { instructionLanguageOf } from "../../../i18n";
import type { AiCalls } from "../../ai-calls";
import { numbersIn } from "../../argument-map/source-proof";
import { applyAiEdits } from "../../book-pipeline/ai-fix";
import { singleLine } from "../../book-pipeline/text";
import { roundsTo, roundsToHundred, withoutProvedCalcs } from "../../calc-check";
import { amountsIn, noteAmounts } from "../../evidence-tokens";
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
import { webUrlKey } from "../../web-sources";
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
    textOnlyCall(request, run, {
      topic: "Card research cross proofread",
      taskName: "research-proof",
      task: { ...(run.timeoutMs ? { timeoutMs: run.timeoutMs } : {}) }
    }),
    raw => prepared.parse(raw)
  );
}

// Links, pictures and footnote marks: a fix keeps every one of them.
const KEPT =
  /(?:(?<!\[\[)!|(?<![![]))\[\[[^\]\n]*\]\]|(?:(?<!\[)!|(?<![![]))\[[^\]\n]*\]\([^)\n]*\)|\[\^[^\]\n]+\]|https?:\/\/[^\s<>)\]]+/g;
/** A link a fix may add: plain words, then the address alone. Nothing in the words can be read as Markdown, HTML, code or a second address. */
const NEW_LINK =
  /^\[([\p{L}\p{N}\p{M} ,.:;?'’"&+\-–—，、。：；？・·「」『』《》〈〉（）]{1,120})\]\((https?:\/\/[^\s()<>]+)\)$/u;
/** The address of an opened page as a link may hold it: its Markdown characters encoded; null with a login in it, or with what Markdown reads as a character code. */
const linkAddress = (value: string): string | null => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || /&#?\w+;/.test(url.href)) return null;
  return url.href.replace(/[`'"()[\]\\${}|<>]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
};
const MASKS = /[-]/g;
const bare = (value: string): string => value.replace(/\]\([^)\n]*\)|https?:\/\/[^\s<>)\]]+|\[\^[^\]\n]+\]/g, "]");
/** Chinese numerals with the unit after them ("五成", "萬元"). */
const ZH_AMOUNT = /[〇零一二兩两三四五六七八九十百千萬万億亿半]+\p{Script=Han}?/gu;
/** Everyday words with a numeral in them that state no amount ("不一致", "零星", "這一區", "同一口徑"); never one that could ("一半", "一成", "這一萬人"). */
const ZH_WORDS =
  /(?<![〇零一二兩两三四五六七八九十百千萬万億亿半\d])(?:一(?:致|起(?=[去來来吃喝玩看走住做用搭算排聊討讨參参活])(?!走[火私])|同(?=[去來来前參参])|般|併|并|些|旦|直|定|律|向)|零(?:星|散|碎|售)|唯一|多半(?=[會会是在不要])|[進进]一步|[這这那哪每]一(?:[區区帶带類类]|方面|部分)|同一(?:口[徑径]|平[台臺]|[來来]源|[標标基][準准]|[時时]期))/gu;

/** The amounts of a text that are written in Chinese numerals. */
export const zhAmounts = (value: string): string[] => value.replace(ZH_WORDS, "·").match(ZH_AMOUNT) ?? [];

const percentsIn = (value: string): number[] =>
  [...value.matchAll(/(?<!\d,*)(\d[\d,]*(?:\.\d+)?)\s?[%％]/g)].map(match => Number(match[1].replace(/,/g, "")));

/** Amounts below ten thousand written with 萬 ("0.28萬"), each with half of its last digit: {@link roundsTo} knows only the larger ones. */
const smallScaled = (value: string): Map<number, number> =>
  new Map(
    [...value.matchAll(/(?:(?<![\d.,])(0\.\d+)\s*[-–—~～至到]\s*)?(?<![\d.,])(\d+\.\d+)\s*[萬万]/g)].flatMap(match =>
      [match[1], match[2]]
        .filter(text => text?.startsWith("0."))
        .map(text => [Math.round(Number(text) * 1e4), 0.5 * 10 ** (4 - (text.length - 2))] as const)
        .filter(([amount, off]) => off <= amount * 0.05)
    )
  );

/** What a whole-tree proofread adds to the rules of one fix; without it every rule is as it was. */
export interface CrossKnownMore {
  /** Plain amounts that a calculation the program checked proves (see `verifyCalcs`): a number of the new text may be one of them, to the digits it shows. */
  verified?: readonly number[];
  /** Those of them that are the result of a calculation: only these may be written as a round hundred. */
  worked?: readonly number[];
  /** Addresses of pages that were opened: the new text may add a link to one of them (after the old links, which all stay in their place). */
  links?: readonly string[];
  /** The new text may be the old text with sentences added after it (400 characters at most). */
  append?: boolean;
  /** The fix only adds whole sentences: it changes none of the note's numbers, so it may say one of them again. */
  own?: boolean;
  /** How many times as long as the old passage a rewritten one may be (and 20 characters more; never over 400 more); 1.5 when absent. */
  grow?: number;
  /** Says which passages are, or reach into, what the user wrote: those stay as they are. */
  theirs?: (passage: string) => boolean;
}

/**
 * The note with one issue fixed, or null when the fix is refused: `old` is not in the note's prose exactly once, a link, picture or
 * footnote mark of it would change, it grows, or it brings in a number that is not in `old`, the settled figures or another card's
 * text (an added sentence: or in the note itself). `applyAiEdits` refuses the rest (program syntax, a line break, the reader's own notes). Nothing is written here.
 */
export function applyCrossIssue(
  note: NoteText,
  issue: Pick<CrossIssue, "old" | "new">,
  known: { figures: readonly CrossFigure[]; others: readonly NoteText[] } & CrossKnownMore
): NoteText | null {
  const parts = [note.summary, note.detail];
  const shown = parts.map(proofBody);
  const at = shown.findIndex(part => part.includes(issue.old));
  if (known.theirs?.(issue.old)) return null;
  if (!issue.old.trim() || at < 0 || issue.old === issue.new || shown[1 - at].includes(issue.old)) return null;
  // Whole highlights ("==text==") are kept like links when the new text has as many; otherwise they may only go.
  const pieces = issue.new.split("==");
  const highlights =
    pieces.length > 1 &&
    pieces.length % 2 === 1 &&
    pieces.length === issue.old.split("==").length &&
    pieces.every((piece, index) => index % 2 === 0 || /^[^\s=](?:.*[^\s=])?$/.test(piece));
  const pattern = highlights ? new RegExp(`==|${KEPT.source}`, "g") : KEPT;
  const kept: string[] = issue.old.match(pattern) ?? [];
  // The links of the new text: the old ones in the same order, and (when allowed) links to opened pages between and after them.
  const wanted = issue.new.match(pattern) ?? [];
  const allowed = new Map((known.links ?? []).map(link => [webUrlKey(link), linkAddress(link)]));
  const opened = (link: string): boolean => {
    const match = NEW_LINK.exec(link);
    return !!match && !!allowed.get(webUrlKey(match[2]));
  };
  const added = new Set<number>();
  let next = 0;
  wanted.forEach((link, index) => {
    if (next < kept.length && link === kept[next]) next++;
    else if (opened(link)) added.add(index);
  });
  if (next !== kept.length || next + added.size !== wanted.length || added.size > 3) return null;
  // `applyAiEdits` takes no link in a replacement: the links stand aside as one character each (one link, one character).
  const links: string[] = [];
  const mask = (value: string): string =>
    value.replace(pattern, link => {
      let code = links.indexOf(link);
      if (code < 0) code = links.push(link) - 1;
      return String.fromCharCode(0xe000 + code);
    });
  if (wanted.length && [parts[at], issue.new].some(value => value.search(MASKS) >= 0)) return null;
  const quote = mask(issue.old);
  const replacement = mask(issue.new);
  const appended = known.append && replacement.startsWith(quote) && replacement.length > quote.length;
  if (
    appended
      ? replacement.length - quote.length > 400
      : replacement.length >
        Math.min(quote.length * (known.grow ?? 1.5) + 20, known.grow ? quote.length + 400 : Infinity)
  )
    return null;
  const evidence = [
    quote,
    ...(known.own ? shown.map(bare) : []),
    ...known.figures.flatMap(figure => [figure.value, figure.note]),
    ...known.others.flatMap(other => [bare(proofBody(other.summary)), bare(proofBody(other.detail))])
  ].join("\n");
  const numbers = new Set(numbersIn(evidence));
  // The words of an added link stand aside with it, so their numbers are checked here too.
  const written = [replacement, ...[...added].map(index => NEW_LINK.exec(wanted[index])?.[1] ?? "")].join("\n");
  if (numbersIn(written).some(number => !numbers.has(number))) {
    // Only a whole-tree proofread asks for more: a number is also fine when it is one the evidence or a checked calculation shows, to the digits it has.
    if (!known.verified) return null;
    const support = [...amountsIn(evidence).map(Number), ...known.verified];
    const scaled = smallScaled(written);
    const inTenThousands = (amount: number): boolean => {
      const off = scaled.get(amount);
      return off !== undefined && support.some(value => Math.abs(value - amount) <= off);
    };
    if (
      amountsIn(withoutProvedCalcs(written, support)).some(
        amount =>
          !support.some(value => roundsTo(Number(amount), value)) &&
          !inTenThousands(Number(amount)) &&
          !known.worked?.some(value => roundsToHundred(Number(amount), value))
      )
    )
      return null;
  }
  if (zhAmounts(written).some(amount => !evidence.includes(amount))) return null;
  // A per cent sign the old passage has none of needs that per cent in the evidence or in a checked calculation, not only its number.
  if (known.verified && !/[%％]/.test(quote)) {
    const shares = percentsIn(evidence);
    if (
      percentsIn(written).some(
        value =>
          !shares.some(item => roundsTo(value, item)) &&
          !known.verified!.some(item => Math.abs(item * 100 - value) < 1e-9)
      )
    )
      return null;
  }
  // Every occurrence is masked, so a passage that is there twice is still refused.
  const aside = (value: string): string => value.split(issue.old).join(quote);
  const result = applyAiEdits(aside(parts[at]), [{ id: "X" }], [{ id: "X", quote, replacement }], {
    shown: aside(shown[at]),
    percent: !!known.verified
  });
  if (!result.applied) return null;
  // An added link is written with the address that was opened, never with the one of the reply.
  const restored = links.map(link => {
    const match = kept.includes(link) ? null : NEW_LINK.exec(link);
    return match ? `[${match[1]}](${allowed.get(webUrlKey(match[2]))})` : link;
  });
  parts[at] = links.length ? result.text.replace(MASKS, char => restored[char.charCodeAt(0) - 0xe000]) : result.text;
  return { summary: parts[0], detail: parts[1] };
}

const amountsOf = (note: NoteText): Set<string> => noteAmounts(`${note.summary}\n${note.detail}`);

/**
 * The numbers of a settled value. A last sentence "條件：…" after the result is what it was worked out from, and a note may hold only
 * the result of that; a condition anywhere else is part of the value.
 */
const figureAmounts = (figure: Pick<CrossFigure, "value">): string[] => {
  const result = amountsIn(
    figure.value.split(/(?:條件|条件|conditions?)(?<=[。.]\s*(?:條件|条件|conditions?))\s*[:：]/i)[0]
  );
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

/** A number that only stands in brackets, is named as the middle there, and is the middle of two other numbers of the value, both in the note ("（1.2–1.5，中間值 1.35）"), is no loss. */
const isMiddle = (figure: Pick<CrossFigure, "value">, amount: string, held: ReadonlySet<string>): boolean => {
  const brackets: string[] = figure.value.match(/[（(][^（()）]*[）)]/g) ?? [];
  const named = brackets.some(
    text => /中間|中间|平均|\bmiddle\b|\bmidpoint\b|\baverage\b/i.test(text) && amountsIn(text).includes(amount)
  );
  if (!named || amountsIn(brackets.reduce((rest, text) => rest.replace(text, " "), figure.value)).includes(amount))
    return false;
  const others = figureAmounts(figure).filter(other => other !== amount && holds(held, other));
  return others.some((low, at) =>
    others.slice(at + 1).some(high => Math.abs((Number(low) + Number(high)) / 2 - Number(amount)) < 1e-9)
  );
};

/** The figures with a number that the note does not hold; how the number is written does not matter. */
export function absentFigures<T extends Pick<CrossFigure, "value">>(figures: readonly T[], note: NoteText): T[] {
  const held = amountsOf(note);
  return figures.filter(figure =>
    figureAmounts(figure).some(amount => !holds(held, amount) && !isMiddle(figure, amount, held))
  );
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

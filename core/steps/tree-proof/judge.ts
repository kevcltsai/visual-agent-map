/**
 * Which edits of a tree proofread are accepted: the card family as read and the reply go in; the new text of each card, the applied
 * edits and the refusals come out. Pure: no notes, no AI calls, no writes. The cards are judged one by one, in `order`, each against the
 * latest text of the others (`now`), so what the caller could not write does not count for the cards after it.
 */
import type { NoteText } from "../research-proof/step";
import {
  applyTreeEdit,
  type TreeEdit,
  type TreeFound,
  type TreeKind,
  type TreeProofCard,
  type TreeRefusal
} from "./step";
import { syncCharts } from "./chart-sync";
import { syncTotals } from "./totals";
import {
  cardNotes,
  dropsOwnNumber,
  leavesCited,
  linkedNames,
  ownNumbers,
  quotesOnly,
  restsOn,
  sentenceOf,
  takesOldQuote,
  withCardNotes,
  type CitedCard,
  type UserSummary
} from "./guards";

/** A card of the map, as it was when the run began. */
export interface JudgeMapCard extends NoteText {
  id: string;
  title: string;
  parentId: string | null;
  kind: TreeKind;
  researched: boolean;
  /** The name of its file, when a link to it may differ from the title. */
  file?: string;
  /** Its path in the vault: a footnote with a folder is this card only at exactly this path. */
  path?: string;
}

/** A card of a family as it was just read from its note. */
export interface JudgeRead extends NoteText {
  locked: boolean;
  /** An AI card: read as a basis, never written. */
  detailBy?: "ai" | "user";
  summaryBy?: "ai" | "user";
  /** Says which passages are the user's own sentences; absent when the user asked for the change of the numbers. */
  theirs?: (passage: string) => boolean;
}

/** "own": the number of the summary is the user's and stays; "cited": the change would differ from the card that number comes from. */
/** "old": the reply left an old number in a card that is changed as a whole or not at all. */
export type JudgeRefusal = TreeRefusal | "readonly" | "cited" | "own" | "old";

export interface AppliedEdit {
  before: string;
  after: string;
  why: string;
}

export interface CardVerdict {
  /** One entry for each edit that is not applied. */
  refused: JudgeRefusal[];
  /** A locked card the reply named: its text may be out of date. */
  outdated: boolean;
  /** A guard refused an edit: the family's head must not claim to be aligned. */
  unaligned: boolean;
  /** What would be written; it is held back only because an old number is left in it. */
  held?: CardWrite;
  /** Absent: the card is not to be written. */
  write?: CardWrite;
}
export interface CardWrite {
  read: NoteText;
  next: NoteText;
  /** The edits of the reply that were applied. */
  edits: AppliedEdit[];
  /** `edits`, then what the program changed itself (totals and charts). */
  changes: AppliedEdit[];
  /** A chart of the card holds a changed number it could not be sure of. */
  chartStale: boolean;
  /** The answer at the top of a question tree changes. */
  answerChanged: boolean;
}

export interface FamilyVerdicts {
  /** The cards to judge: a card after the ones it cites, the head last. */
  order: readonly string[];
  card(id: string, now: ReadonlyMap<string, NoteText>): CardVerdict;
  /** After all of them: the cards whose Detail did not follow the number the user put in the summary. */
  ownStayed(now: ReadonlyMap<string, NoteText>): string[];
}

export interface JudgeFamily {
  /** What the call reads: the family, then the cards it only quotes. */
  asked: TreeProofCard[];
  /** `asked` holds cards that are only quoted. */
  quotes: boolean;
  /** `earlier`: the edits of the head's first answer, which are in the text already: their calculations still count. */
  verdicts(
    head: string,
    edits: readonly TreeEdit[],
    found: readonly TreeFound[],
    earlier?: readonly TreeEdit[]
  ): FamilyVerdicts;
}

export interface FamilyState {
  /** The latest text of every card of the map. */
  now: ReadonlyMap<string, NoteText>;
  /** The cards that count as changed now. */
  changed: ReadonlySet<string>;
  /** The run has written this card: its text is no longer only the user's. */
  written(id: string): boolean;
  /** Also give the call the cards the family cites. */
  quote: boolean;
  /**
   * A card takes every edit or none, so it never shows new numbers beside old ones; an edit that only adds sentences is left out.
   * Says whether a card with this text still shows an old number.
   */
  whole?: (id: string, next: NoteText) => boolean;
}

/** A card as links are followed to it. */
export type CitableCard = Pick<JudgeMapCard, "id" | "title" | "researched" | "file" | "path">;

/** Which cards of the map a text cites, by a link, a name or a footnote. */
export function cardCiter(mapCards: readonly CitableCard[]): {
  citedIn: (text: string, named?: boolean) => string[];
  notesOf: (note: NoteText) => Record<string, string>;
} {
  const titleCounts = new Map<string, number>();
  for (const { title } of mapCards) titleCounts.set(title, (titleCounts.get(title) ?? 0) + 1);
  const unique = (title: string): boolean => titleCounts.get(title) === 1;
  /** The researched cards that `text` links to; with `named`, also the ones it names by their title (the longest name counts). */
  const citedIn = (text: string, named = false): string[] => {
    const links = linkedNames(text);
    const titles = mapCards.map(card => card.title).filter(title => named && title.length > 1 && text.includes(title));
    return mapCards
      .filter(
        card =>
          card.researched &&
          (links.has(card.file ?? card.title) ||
            (unique(card.title) &&
              (links.has(card.title) ||
                (titles.includes(card.title) &&
                  !titles.some(title => title !== card.title && title.includes(card.title))))))
      )
      .map(card => card.id);
  };
  /** The footnotes that are cards of this map. A link with a folder is the card at that path, or the moved one with its id: never a namesake. */
  const notesOf = (note: NoteText): Record<string, string> =>
    cardNotes(note, (target, nodeId) => {
      const bare = target.includes("/") ? [] : citedIn(`[[${target}]]`);
      const card =
        mapCards.find(item => item.path?.replace(/\.md$/, "") === target) ??
        mapCards.find(item => item.id === (bare.length === 1 ? bare[0] : nodeId));
      return card?.researched ? (card.file ?? card.title) : undefined;
    });
  return { citedIn, notesOf };
}

/** The edit asks for nothing (more): it changes nothing, or an applied one took its passage out of the card and brought its text in. */
const settled = ({ old, new: next }: TreeEdit, applied: readonly AppliedEdit[], note: NoteText): boolean =>
  old === next ||
  (![note.summary, note.detail].some(text => text.replaceAll(next, "").includes(old)) &&
    applied.some(({ before, after }) => before.includes(old) && after.includes(next)));
/** It keeps whole sentences as they are and adds others. */
const onlyAdds = ({ old, new: next }: TreeEdit): boolean =>
  next.length > old.length && next.startsWith(old) && /[。！？!?.][\s）)」”"]*$/.test(old);

/** One per run. `changedBefore`: the cards changed before it; `byAi`: those of them an AI run changed, so their numbers are not the user's. */
export function proofJudge(
  mapCards: readonly JudgeMapCard[],
  changedBefore: ReadonlySet<string>,
  byAi: ReadonlySet<string> = new Set()
) {
  const byId = new Map(mapCards.map(card => [card.id, card]));
  /** The text of each card before the run wrote it, as last read. */
  const before = new Map(mapCards.map(card => [card.id, { summary: card.summary, detail: card.detail }]));
  /** The cards whose summary is the user's: a hash says so (its own, or the Detail's: the card changed and the Detail is the AI's), or it only looks so (an older note). */
  const userSummaries = new Map<string, UserSummary>();
  const { citedIn, notesOf } = cardCiter(mapCards);

  /** `members` in family order; `reads` holds the researched ones. */
  function family(
    members: ReadonlyArray<{ id: string; readonly: boolean }>,
    reads: ReadonlyMap<string, JudgeRead>,
    state: FamilyState
  ): JudgeFamily {
    for (const [id, read] of reads) {
      if (state.written(id) || userSummaries.has(id) || read.summaryBy === "ai") continue;
      if (read.summaryBy === "user") userSummaries.set(id, { all: true, calc: !changedBefore.has(id) });
      else if (byAi.has(id)) continue;
      else if (changedBefore.has(id) && read.detailBy === "ai") userSummaries.set(id, { all: true, calc: false });
      else if (changedBefore.has(id) && ownNumbers(read).length) userSummaries.set(id, { all: false, calc: true });
      before.set(id, { summary: read.summary, detail: read.detail });
    }
    const cards = members
      .filter(member => reads.has(member.id))
      .map(member => {
        const read = reads.get(member.id) as JudgeRead;
        const card = byId.get(member.id) as JudgeMapCard;
        return {
          id: member.id,
          title: card.title,
          parentId: card.parentId,
          summary: read.summary,
          detail: read.detail,
          changed: state.changed.has(member.id),
          locked: read.locked,
          readonly: member.readonly,
          ...(userSummaries.has(member.id) && read.detailBy === "ai" && ownNumbers(read).length
            ? { userSummary: true }
            : {}),
          ...(Object.keys(notesOf(read)).length ? { cardNotes: notesOf(read) } : {})
        };
      });
    // The cards the family quotes from, as they are now: a number copied from an older version of them is no basis.
    const cited = new Set([...reads.values()].flatMap(read => citedIn(`${read.summary}\n${read.detail}`)));
    const quoted: TreeProofCard[] = [...cited]
      .filter(id => state.quote && !members.some(member => member.id === id))
      .map(id => ({
        id,
        title: (byId.get(id) as JudgeMapCard).title,
        parentId: null,
        summary: (state.now.get(id) as NoteText).summary,
        detail: "",
        changed: changedBefore.has(id),
        locked: false,
        readonly: true
      }));

    function verdicts(
      head: string,
      reply: readonly TreeEdit[],
      found: readonly TreeFound[],
      earlier: readonly TreeEdit[] = []
    ): FamilyVerdicts {
      const facts = found.flatMap(item => item.facts);
      // A card after the ones it cites, the head last: it is checked against what they were really given.
      const ids = new Set(reply.map(edit => edit.id));
      const order = new Set<string>();
      const visited = new Set<string>([head]);
      const visit = (id: string): void => {
        if (visited.has(id) || !ids.has(id)) return;
        visited.add(id);
        const read = reads.get(id);
        if (read) citedIn(`${read.summary}\n${read.detail}`).forEach(visit);
        order.add(id);
      };
      ids.forEach(visit);
      if (ids.has(head)) order.add(head);
      const list = [...order];
      const writable = (id: string): boolean =>
        reads.get(id)?.locked === false && !cards.find(card => card.id === id)?.readonly;

      function card(id: string, now: ReadonlyMap<string, NoteText>): CardVerdict {
        const verdict: CardVerdict = { refused: [], outdated: false, unaligned: false };
        const read = reads.get(id);
        // A card that is only quoted is never written.
        if (!read) return verdict;
        // The cards that have not had their turn and may still be written.
        const open = new Set(list.slice(list.indexOf(id) + 1).filter(writable));
        // The summary last: it may follow a number only when the Detail did.
        const inSummary = (edit: { old: string }): boolean => read.summary.includes(edit.old);
        const all = reply.filter(edit => edit.id === id && !(state.whole && onlyAdds(edit)));
        const edits = [...all.filter(edit => !inSummary(edit)), ...all.filter(inSummary)];
        if (read.locked) return { ...verdict, outdated: true, refused: edits.map(() => "locked") };
        if ((cards.find(item => item.id === id) as { readonly: boolean }).readonly)
          return { ...verdict, refused: edits.map(() => "readonly") };
        const others = [
          ...cards.filter(item => item.id !== id).map(item => reads.get(item.id) as JudgeRead),
          ...quoted
        ];
        const trusted = cards
          .filter(item => item.id !== id && changedBefore.has(item.id))
          .map(item => reads.get(item.id) as JudgeRead);
        // The other cards do not change while this one is judged: each is put together once, whatever the number of edits.
        const citedOnce = new Map<string, CitedCard>();
        const citedCard = (other: string): CitedCard => {
          const known = citedOnce.get(other) ?? {
            ...(now.get(other) as NoteText),
            // Only an edit that may still be written; of a card that had its turn, the text says it.
            next: open.has(other) ? reply.filter(item => item.id === other).map(item => item.new) : []
          };
          citedOnce.set(other, known);
          return known;
        };
        const citedCards = (sentence: string, named: boolean): CitedCard[] =>
          citedIn(sentence, named)
            .filter(other => other !== id)
            .map(citedCard);
        /** A footnote that is a card reads as a link to it. */
        const linked = (text: string, note: NoteText, see = ""): string =>
          withCardNotes(text, notesOf(note), name => `${see}[[${name}]]`);
        const linkedFamily = others
          .filter(note => !quoted.includes(note as TreeProofCard))
          .map(note => ({ summary: linked(note.summary, note), detail: linked(note.detail, note) }));
        const calcs = [...edits, ...earlier.filter(edit => edit.id === id)].map(item => item.calc);
        const leaves = (edit: TreeEdit): boolean =>
          // The card the number is cited from, in the same sentence; or the new number is an old quote of a card.
          leavesCited(edit, citedCards(quotesOnly(linked(sentenceOf(read, edit.old), read, "見 ")), true), trusted) ||
          takesOldQuote(edit, linkedFamily, sentence => citedCards(sentence, false), calcs, {
            summary: linked(read.summary, read),
            detail: linked(read.detail, read)
          });
        const astray = restsOn(edits, edits.filter(leaves));
        let note: NoteText = { summary: read.summary, detail: read.detail };
        const applied: Array<AppliedEdit & { answer: boolean }> = [];
        const attempt = (edit: TreeEdit): JudgeRefusal | undefined => {
          const reason = astray.includes(edit)
            ? "cited"
            : userSummaries.has(id) &&
                dropsOwnNumber(before.get(id) as NoteText, note, edit, userSummaries.get(id) as UserSummary)
              ? "own"
              : read.theirs?.(edit.old)
                ? "own"
                : undefined;
          if (reason) return reason;
          const done = applyTreeEdit({ ...note, locked: false, readonly: false, cardNotes: notesOf(read) }, edit, {
            others,
            found: facts,
            calcs,
            title: (byId.get(id) as JudgeMapCard).title,
            // The Detail may take the user's number from the summary.
            ...(userSummaries.has(id)
              ? { figures: [{ card: "", name: "", value: (before.get(id) as NoteText).summary, note: "" }] }
              : {})
          });
          if (!done.note) return done.reason;
          note = done.note;
          applied.push({ before: edit.old, after: edit.new, why: edit.why, answer: edit.answerChanged });
          return undefined;
        };
        // A calculation may start from what another edit of the reply puts in the card, in whatever order they stand.
        let left = edits;
        for (let before = -1; left.length && before !== applied.length;) {
          before = applied.length;
          verdict.refused = [];
          left = left.filter(edit => {
            const reason = state.whole && settled(edit, applied, note) ? undefined : attempt(edit);
            if (reason) verdict.refused.push(reason);
            return !!reason;
          });
        }
        // Refused: the family's head is known to be out of step, so it must not claim to be aligned.
        verdict.unaligned = verdict.refused.some(reason => reason !== "locked");
        if (!applied.length) return verdict;
        // A total that was the sum of its rows follows them; like a chart line it is the program's own change.
        const totals = syncTotals(read, note);
        note = totals.note;
        let old = false;
        if (state.whole) {
          if (!verdict.refused.length && state.whole(id, note)) old = true;
          // The passed ones are held back too, so this card is not as the answer wants it, whatever the reason.
          if (verdict.refused.length)
            return {
              ...verdict,
              unaligned: true,
              refused: verdict.refused.map(why => (why === "cited" ? "refused" : why))
            };
        }
        const changes = [...applied];
        for (const line of totals.lines) changes.push({ ...line, why: "chart", answer: false });
        // The charts follow the numbers the applied edits replaced, where that is certain.
        const charts = syncCharts(
          note,
          changes.map(item => ({ old: item.before, new: item.after }))
        );
        note = charts.note;
        for (const line of charts.lines) changes.push({ ...line, why: "chart", answer: false });
        const plain = ({ before, after, why }: AppliedEdit): AppliedEdit => ({ before, after, why });
        const at = byId.get(id) as JudgeMapCard;
        const write: CardWrite = {
          read: { summary: read.summary, detail: read.detail },
          next: note,
          edits: applied.map(plain),
          changes: changes.map(plain),
          chartStale: charts.stale,
          answerChanged: at.kind === "question" && at.parentId === null && changes.some(item => item.answer)
        };
        return old ? { ...verdict, unaligned: true, refused: ["old"], held: write } : { ...verdict, write };
      }

      // The summary keeps the user's number; where the Detail did not follow, the user is told and the card stays marked.
      const ownStayed = (now: ReadonlyMap<string, NoteText>): string[] =>
        cards
          .map(item => item.id)
          .filter(id => {
            if (!userSummaries.get(id)?.all || !changedBefore.has(id)) return false;
            const mine = ownNumbers(before.get(id) as NoteText);
            return ownNumbers(now.get(id) as NoteText).some(value => mine.includes(value));
          });

      return { order: list, card, ownStayed };
    }

    return { asked: [...cards, ...quoted], quotes: quoted.length > 0, verdicts };
  }

  return { family };
}

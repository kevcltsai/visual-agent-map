/** What core/user-words.ts means for one write of a note: which text is really written, and what the note then says of who wrote it. */
import type { ContentLanguage } from "../i18n";
import {
  DETAIL_AI_HASH_KEY,
  detailAiHash,
  isPureAiDetail,
  matchesAiHash,
  mixedDetailHash,
  summaryOwner
} from "./detail-ai-hash";
import type { Note, NotePatch } from "./repository-note-types";
import {
  askedWords,
  asksToGo,
  comparedWords,
  HELD_MIN,
  joinedRecord,
  missing,
  keepUserWords,
  ownedUnits,
  readWordsRecord,
  recordOver,
  takenAway,
  wordsUnits,
  type AskedWords,
  type OwnedUnit,
  type WordsOwner,
  type WordsUnit,
  type WordsRecord
} from "./user-words";

type Written = Pick<
  Note,
  | "title"
  | "summary"
  | "detail"
  | "detailAiHash"
  | "detailWords"
  | "summaryAiHash"
  | "summaryTextHash"
  | "summaryNeverWritten"
  | "researchOutline"
> & { status?: string };

const inBoxes = (units: readonly WordsUnit[]): Set<string> =>
  new Set(units.filter(unit => unit.box).map(unit => unit.code));

/** What an AI write kept of the user's, for the line that tells what was done. */
export interface KeptOfUser {
  /** The user's sentences the AI had left out and the program put back, as the note writes them. */
  kept: string[];
  /** The user's sentences that went because the message asked for exactly that. */
  gone: string[];
  /** The message asked for some change, but not clearly of the kept ones. */
  offer: boolean;
  /** The Detail without them. */
  without: string;
}

const unitsOf = (note: Pick<Note, "detail" | "detailAiHash" | "detailWords">): OwnedUnit[] =>
  ownedUnits(note.detail, readWordsRecord(note.detailWords), isPureAiDetail(note));

/** The sentences of a conclusion, with who owns the whole of it. One that only repeats the title says nothing. */
function summaryUnits(note: Parameters<typeof summaryOwner>[0]): OwnedUnit[] {
  const owner = summaryOwner(note);
  if (owner !== "user" && owner !== "unknown") return [];
  const title = comparedWords(note.title ?? "");
  return wordsUnits(note.summary ?? "")
    .filter(unit => unit.words !== title)
    .map(unit => ({ ...unit, owner: owner === "user" ? "user" : "unsure" }));
}

/** The text of a step that only changes a note (`next`), with what it took away of others' sentences back in it; `sure`: only of the user's. */
export function putBackTaken(
  before: Written,
  next: string,
  language: ContentLanguage,
  sure = false
): { detail?: string } {
  const old = unitsOf(before);
  const gone = takenAway(old, next).filter(unit => !sure || unit.owner === "user");
  const taken = new Set(gone.map(unit => unit.code));
  if (!taken.size) return {};
  const { detail } = keepUserWords({
    before: before.detail,
    record: readWordsRecord(before.detailWords),
    pure: isPureAiDetail(before),
    next,
    language,
    asked: {
      dropped: new Set(old.map(unit => unit.code).filter(code => !taken.has(code))),
      written: inBoxes(wordsUnits(next))
    }
  });
  return { detail };
}

/** What several messages ask, each read by itself: a question in one note of the reader's takes back no order in another. */
function askedInAll(messages: readonly string[], old: readonly OwnedUnit[], next: readonly WordsUnit[]): AskedWords {
  const asked = messages.map(message => askedWords(message, old, next));
  return {
    dropped: new Set(asked.flatMap(item => [...item.dropped])),
    written: new Set(asked.flatMap(item => [...item.written])),
    offer: asked.some(item => item.offer)
  };
}

/**
 * The write of `patch` over `before`. `detail`: the Detail to write (undefined: the write leaves it alone). `stamp` notes down who wrote
 * the Detail as it was saved: the hash in the note, the sentences through `put`.
 */
export function userWordsWrite(
  patch: NotePatch,
  before: Written,
  language: ContentLanguage,
  put: (hash: string, record: WordsRecord) => void
): { detail?: string; kept?: KeptOfUser; stamp(fm: Record<string, unknown>, saved: string): void } {
  const record = readWordsRecord(before.detailWords);
  const pure = isPureAiDetail(before);
  const mark = (fm: Record<string, unknown>, hash: string, now: WordsRecord): void => {
    fm[DETAIL_AI_HASH_KEY] = hash;
    put(hash, now);
  };
  const made = patch.madeFrom ?? [];
  if (!patch.aiDetail) {
    // Cards joined by hand: each sentence stays whose it was.
    if (made.length)
      return { stamp: (fm, saved) => mark(fm, mixedDetailHash(saved), joinedRecord(saved, made.map(unitsOf))) };
    if (patch.detail === undefined) return { stamp: () => undefined };
    // The user's own write. A card that was all the AI's until now is the last chance to note down what the AI wrote.
    return {
      stamp: () => {
        if (!record && matchesAiHash(before)) put(before.detailAiHash!, recordOver("", undefined, true, before.detail));
      }
    };
  }
  if (patch.aiDetail === "follow-up") {
    // The program's own step (a chart, a number put right): a sentence it changes stays whose it was, one it takes away comes back.
    if (patch.detail === undefined) return { stamp: () => undefined };
    return {
      ...(patch.letGo ? {} : putBackTaken(before, patch.detail, language)),
      stamp: (fm, saved) => {
        if (!before.detailAiHash) return;
        const now = recordOver(before.detail, record, pure, saved, patch.letGo ? patch.previewEdits : undefined);
        mark(fm, matchesAiHash(before) ? detailAiHash(saved) : mixedDetailHash(saved), now);
      }
    };
  }
  const newSummary = patch.summary !== undefined && patch.summary !== before.summary;
  const also = [
    ...(newSummary ? [{ units: summaryUnits(before), text: before.detail }] : []),
    ...made.map(note => ({ units: [...summaryUnits(note), ...unitsOf(note)], text: note.detail }))
  ].filter(item => item.units.length);
  if (patch.detail === undefined && (!also.length || !before.detail.trim())) return { stamp: () => undefined };
  const next = patch.detail ?? before.detail;
  const old = [...unitsOf(before), ...also.flatMap(item => item.units)];
  const users = old.filter(unit => unit.owner === "user");
  const nextUnits = wordsUnits(`${patch.summary ?? ""}\n\n${next}`);
  let asked: AskedWords | undefined = patch.letGo
    ? { dropped: new Set(users.map(unit => unit.code)), written: inBoxes(nextUnits), offer: false }
    : patch.userSaid
      ? askedInAll(patch.userNoted ? patch.userSaid.split("\n") : [patch.userSaid], old, nextUnits)
      : undefined;
  // A note on a whole sentence that asks to take it out is clear; whatever else it asks, what the user wrote stays beside the new text.
  if (asked && patch.userNoted)
    asked = {
      ...asked,
      dropped: new Set([
        ...asked.dropped,
        ...old.flatMap(unit => (unit.noted && asksToGo(unit.noted) ? [unit.code] : []))
      ])
    };
  const words = keepUserWords({
    before: before.detail,
    record,
    pure,
    next,
    language,
    also,
    // Asked for in the chat, a sentence may move to the conclusion. Else it stays in the text too: the next conclusion is the AI's to write.
    ...(patch.userSaid ? { beside: patch.summary } : {}),
    ...(asked ? { asked } : {}),
    ...(patch.userSaid ? { said: patch.userSaid } : {})
  });
  return {
    detail: words.detail,
    kept: {
      kept: words.yours.map(unit => unit.raw.trim()),
      gone: users.filter(unit => asked?.dropped.has(unit.code)).map(unit => unit.raw.trim()),
      offer: !!asked?.offer,
      without: next
    },
    stamp: (fm, saved) => {
      const made = words.recordOf(saved);
      // Undo puts back single paragraphs of applied notes: what others wrote in them stays theirs.
      const theirs = (owner: WordsOwner): string[] =>
        patch.userNoted ? old.flatMap(unit => (unit.owner === owner && !unit.box ? [unit.code] : [])) : [];
      const now = {
        ai: new Set([...made.ai, ...theirs("ai")]),
        unsure: new Set([...made.unsure, ...theirs("unsure")])
      };
      const allAi = ownedUnits(saved, now).every(unit => unit.owner === "ai" || unit.box === "unsure");
      const wasAi = patch.detail === undefined ? matchesAiHash(before) : patch.aiDetail === "rewrite" || pure;
      mark(fm, allAi && wasAi ? detailAiHash(saved) : mixedDetailHash(saved), now);
    }
  };
}

/**
 * A step of the AI or the program that changed the note's text itself (a proofread sentence, a picture, a formula put right). Only what it
 * wrote is added to the entry the note names, so an undo of the step finds everything as it was.
 */
export function followUserWords(
  before: Pick<Note, "detail" | "detailAiHash" | "detailWords">,
  now: string,
  put: (hash: string, record: WordsRecord) => void
): void {
  const record = readWordsRecord(before.detailWords);
  const pure = matchesAiHash(before);
  if (!before.detailAiHash || (!record && !pure) || before.detail === now) return;
  const known = record ?? recordOver("", undefined, true, before.detail);
  const next = recordOver(before.detail, record, pure, now);
  put(before.detailAiHash, {
    ai: new Set([...known.ai, ...next.ai]),
    unsure: new Set([...known.unsure, ...next.unsure].filter(code => !next.ai.has(code)))
  });
}

/** Whether a conclusion of the user's would go for good: the card has no Detail to keep it in, and the message did not ask for that. */
export function summaryAtRisk(
  note: Parameters<typeof summaryOwner>[0] & Pick<Note, "detail">,
  summary: string,
  said: string
): boolean {
  if (note.detail.trim() || summaryOwner(note) !== "user") return false;
  const next = wordsUnits(summary);
  const old = summaryUnits(note);
  const { dropped } = askedWords(said, old, next);
  return missing(old, next).some(unit => !dropped.has(unit.code));
}

/** The sentences of the user in a text, as the note has them, for the AI that is to write the card again. */
export const userWordsOf = (note: Pick<Note, "detail" | "detailAiHash" | "detailWords">): string => {
  const lines = new Map<string, string>();
  for (const unit of unitsOf(note))
    if (unit.owner === "user" && unit.kind !== "heading") lines.set(unit.code, unit.raw.trim());
  return [...lines.values()].join("\n");
};

/**
 * Whether a passage an AI wants to change (as the note writes it) is, or reaches into, a sentence of the user. One that stands in a sentence
 * of the AI too may be either, so it counts as the user's.
 */
export function inUserWords(note: Pick<Note, "detail" | "detailAiHash" | "detailWords">): (passage: string) => boolean {
  const own = unitsOf(note).filter(unit => unit.owner === "user");
  if (!own.length) return () => false;
  return passage => {
    // A part of a table row reads as plain words.
    const parts = wordsUnits(passage).map(({ code, words }) => ({ code, words: words.replace(/^\|/, "") }));
    const long = parts.some(part => part.words.length >= HELD_MIN);
    return parts.some(part =>
      own.some(
        unit =>
          unit.code === part.code ||
          // Beside a whole sentence, a scrap (the name of a source) stands in others by chance.
          (unit.kind !== "heading" && (!long || part.words.length >= HELD_MIN) && unit.words.includes(part.words))
      )
    );
  };
}

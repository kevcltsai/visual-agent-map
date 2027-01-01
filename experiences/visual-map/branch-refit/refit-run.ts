/** The run that fits the texts of a moved branch to its new place, without the view: the calls, the checks and the writes come in as ports. */
import { mapPool } from "../../../core/map-pool";
import { applyRefit, type RefitCard, type RefitEdit } from "../../../core/steps/branch-refit/step";
import type { NoteText } from "../../../core/steps/research-proof/step";

/** Characters of card text one call reads at most; a longer card has a call of its own. */
const CALL_CHARS = 24_000;
const CALLS_AT_ONCE = 4;

export interface RefitChange {
  old: string;
  new: string;
  why: string;
}
export interface RefitPorts {
  ask(cards: readonly RefitCard[], signal: AbortSignal): Promise<RefitEdit[]>;
  /** Saves a copy of the note; false: it could not be saved, so the card is not written. */
  backup(id: string): Promise<boolean>;
  /** Writes `next` only while the note is still `read`. */
  write(
    id: string,
    read: NoteText,
    next: NoteText,
    edits: readonly RefitChange[],
    signal: AbortSignal
  ): Promise<boolean>;
  /** `failed`: the call for these cards gave nothing. */
  progress(done: number, checked: readonly string[], failed: boolean): void;
}
export interface RefitResult {
  changed: { id: string; edits: RefitChange[] }[];
  /** Cards a call or a write failed for. */
  failed: string[];
  stopped: boolean;
}

/** The cards in parts one call can read, a card after the one above it. */
export function refitParts(cards: readonly RefitCard[]): RefitCard[][] {
  const parts: RefitCard[][] = [];
  let left = 0;
  for (const card of cards) {
    const size = card.summary.length + card.detail.length;
    if (!parts.length || size > left) {
      parts.push([]);
      left = CALL_CHARS;
    }
    parts[parts.length - 1].push(card);
    left -= size;
  }
  return parts;
}

export async function runBranchRefit(
  ports: RefitPorts,
  cards: readonly RefitCard[],
  signal: AbortSignal
): Promise<RefitResult> {
  const changed = new Map<string, RefitChange[]>();
  const failed = new Set<string>();
  let done = 0;
  const writeCard = async (card: RefitCard, edits: readonly RefitEdit[]): Promise<void> => {
    let next: NoteText = { summary: card.summary, detail: card.detail };
    const taken: RefitChange[] = [];
    for (const edit of edits) {
      const text = applyRefit(next, edit, card.theirs);
      if (!text) continue;
      next = text;
      taken.push({ old: edit.old, new: edit.new.trim(), why: edit.why });
    }
    if (!taken.length || signal.aborted) return;
    const wrote =
      (await ports.backup(card.id)) &&
      !signal.aborted &&
      (await ports.write(card.id, { summary: card.summary, detail: card.detail }, next, taken, signal));
    if (wrote) changed.set(card.id, taken);
    else if (!signal.aborted) failed.add(card.id);
  };
  await mapPool(refitParts(cards), CALLS_AT_ONCE, async part => {
    if (signal.aborted) return;
    const open = part.filter(card => !card.locked);
    let broken = false;
    try {
      const edits = open.length ? await ports.ask(part, signal) : [];
      for (const card of open)
        await writeCard(
          card,
          edits.filter(edit => edit.id === card.id)
        );
    } catch {
      broken = true;
      if (!signal.aborted) for (const card of open) if (!changed.has(card.id)) failed.add(card.id);
    }
    done += part.length;
    ports.progress(
      done,
      part.map(card => card.id),
      broken
    );
  });
  return {
    changed: cards.flatMap(({ id }) => (changed.has(id) ? [{ id, edits: changed.get(id)! }] : [])),
    failed: [...failed],
    stopped: signal.aborted
  };
}

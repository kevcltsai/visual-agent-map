import type VisualAgentMapPlugin from "../../main";
import type { MapNode } from "../../map-model";
import type { Note } from "../../repository";
import { withoutEarlierText } from "../../core/earlier-text";
import { detailAiHash, summaryOwner, writtenBy } from "../../core/detail-ai-hash";
import {
  goneNumbers,
  numbersIn,
  numberChanges,
  oldQuotes,
  reasonFor,
  type NumberCard,
  type NumberChange
} from "../../core/old-numbers";

/** A changed card whose old numbers still stand in other cards. */
export interface NumberRow {
  /** The card whose numbers changed. */
  id: string;
  changes: NumberChange[];
  by: "ai" | "user" | "unknown";
  /** Why, as the AI wrote it in the card's update log. */
  why?: string;
  /** The cards that still show an old one. */
  quotedIn: string[];
}
interface Kept {
  /** The card as it was when the cards that quote it were written. */
  before: Note;
  /** All it was since: a card written between two changes quotes the text of that moment. */
  texts: Note[];
}
interface MapState {
  /** The notes as last looked at. In memory only: a change made while Obsidian is closed is not known. */
  seen: Map<string, Note>;
  kept: Map<string, Kept>;
  /** Counts the changed texts, so the rows are worked out only when there is something new. */
  texts: number;
  rows?: { texts: number; list: NumberRow[] };
  /** The cards in the store. */
  told: Set<string>;
}

const slotOf = (mapId: string): string => `vam-number-changes:${mapId}`;
/** So many older texts of one card are looked at. */
const MAX_TEXTS = 5;
/** Whole notes are kept, on a device store of a few MB. */
const MAX_KEPT = 40;

interface DeviceStorage {
  loadLocalStorage?(key: string): unknown;
  saveLocalStorage?(key: string, data: unknown): void;
}

/** A map's cards as the text that quotes and is quoted. */
export const numberCards = (nodes: readonly MapNode[], notes: ReadonlyMap<string, Note>): NumberCard[] =>
  nodes.flatMap(node => {
    const note = notes.get(node.id);
    return note
      ? [
          {
            id: node.id,
            title: note.title,
            path: node.path,
            file: node.path.split("/").pop()!.replace(/\.md$/, ""),
            researched: note.status !== "idea" && note.status !== "error",
            summary: note.summary,
            detail: withoutEarlierText(note.detail)
          }
        ]
      : [];
  });

/** What an AI write set aside from an older version is no text of the card: a number in it is a number that is gone. */
const bare = (note: Note): Note => {
  const detail = withoutEarlierText(note.detail);
  return detail === note.detail ? note : { ...note, detail };
};

function changedBy(before: Note, now: Note): NumberRow["by"] {
  const owners = [
    ...(before.detail !== now.detail ? [writtenBy(now.detailAiHash, detailAiHash(now.detail))] : []),
    ...(before.summary !== now.summary ? [summaryOwner(now)] : [])
  ];
  if (owners.includes("user")) return "user";
  return owners.includes("ai") ? "ai" : "unknown";
}

/**
 * The cards whose numbers changed while others quote the old ones. It compares what the map shows with what it showed before, whoever wrote
 * it: an AI run, the user in the note, an undo. Kept by map on this device until the quotes follow or the user puts it away.
 */
export class NumberChanges {
  private readonly maps = new Map<string, MapState>();
  constructor(private readonly plugin: VisualAgentMapPlugin) {}

  private state(mapId: string): MapState {
    let state = this.maps.get(mapId);
    if (!state) {
      let saved: unknown = null;
      try {
        saved = (this.plugin.app as DeviceStorage | undefined)?.loadLocalStorage?.(slotOf(mapId));
      } catch {
        // Nothing kept on this device.
      }
      const kept = Object.entries(saved && typeof saved === "object" ? saved : {}).flatMap(
        ([id, value]): Array<[string, Kept]> => {
          const before = (value as Partial<Pick<Kept, "before">> | null)?.before;
          return typeof before?.summary === "string" && typeof before.detail === "string"
            ? [[id, { before, texts: [before] }]]
            : [];
        }
      );
      this.maps.set(
        mapId,
        (state = { seen: new Map(), kept: new Map(kept), texts: 0, told: new Set(kept.map(([id]) => id)) })
      );
    }
    return state;
  }
  /** Only what is told is worth a place in the store; the rest stays for this session, as an undo may bring the quotes back. */
  private save(mapId: string, told: ReadonlySet<string>): void {
    const kept = [...this.state(mapId).kept].filter(([id]) => told.has(id)).slice(-MAX_KEPT);
    try {
      (this.plugin.app as DeviceStorage | undefined)?.saveLocalStorage?.(
        slotOf(mapId),
        kept.length ? Object.fromEntries(kept.map(([id, { before }]) => [id, { before }])) : null
      );
    } catch {
      // Not kept on this device: it lasts until Obsidian is closed.
    }
  }

  /** The cards to tell about, from the notes as the map has them now. */
  rows(mapId: string, nodes: readonly MapNode[], notes: ReadonlyMap<string, Note>): NumberRow[] {
    const state = this.state(mapId);
    const { seen, kept } = state;
    for (const { id } of nodes) {
      const now = notes.get(id);
      const was = seen.get(id);
      if (!now || now === was) continue;
      seen.set(id, now);
      if (was && was.summary === now.summary && was.detail === now.detail) continue;
      state.texts++;
      // A card nothing was in yet had no number to quote.
      if (!was || was.status === "idea" || !goneNumbers(bare(was), bare(now)).length) continue;
      const texts = [...(kept.get(id)?.texts ?? []), bare(was)].slice(-MAX_TEXTS);
      kept.set(id, { before: texts[0], texts });
    }
    if (!kept.size) return [];
    if (state.rows?.texts === state.texts) return state.rows.list;
    const cards = numberCards(nodes, notes);
    const quotes = oldQuotes(cards, new Map([...kept].map(([id, { texts }]) => [id, texts])));
    const list = nodes.flatMap(({ id }): NumberRow[] => {
      const own = quotes.filter(quote => quote.source === id);
      const now = notes.get(id);
      const was = kept.get(id);
      if (!own.length || !now || !was) return [];
      const amounts = [...new Set(own.flatMap(quote => quote.amounts))];
      // The text most of the quotes are from; the first of those.
      const before = was.texts.reduce((best, text) =>
        numbersIn(text, amounts) > numbersIn(best, amounts) ? text : best
      );
      was.before = before;
      const why = reasonFor(before, now, amounts);
      return [
        {
          id,
          changes: numberChanges(before, bare(now), amounts),
          by: changedBy(before, now),
          ...(why ? { why } : {}),
          quotedIn: [...new Set(own.map(quote => quote.card))]
        }
      ];
    });
    const told = new Set(list.map(row => row.id));
    const was = state.told;
    if (told.size !== was.size || [...told].some(id => !was.has(id))) this.save(mapId, told);
    state.told = told;
    state.rows = { texts: state.texts, list };
    return list;
  }
  /** The card as it was before its numbers changed. */
  before(mapId: string, id: string): Note | undefined {
    return this.state(mapId).kept.get(id)?.before;
  }
  /** All the card was since the cards that quote it were written. */
  texts(mapId: string, id: string): readonly Note[] {
    return this.state(mapId).kept.get(id)?.texts ?? [];
  }
  /** Nothing more is told about the changes so far; the notes stay as they are. */
  drop(mapId: string): void {
    const state = this.state(mapId);
    state.kept.clear();
    state.rows = undefined;
    state.told = new Set();
    this.save(mapId, state.told);
  }
}

const STORES = new WeakMap<VisualAgentMapPlugin, NumberChanges>();
export function numberChangesOf(plugin: VisualAgentMapPlugin): NumberChanges {
  let store = STORES.get(plugin);
  if (!store) STORES.set(plugin, (store = new NumberChanges(plugin)));
  return store;
}

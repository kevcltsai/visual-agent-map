/**
 * 「相關卡片」: where the topic of a card is also treated in the user's other maps. One for the plugin, so a search goes on while
 * another card is read, and every tab shows the same. A search is made only when the user asks (it uses AI); what it found is kept on
 * this device and shown at once the next time. Nothing is written to a note or a map.
 */
import { isNoteBackupPath } from "../../../core/blocks/block-files";
import { contentHash } from "../../../core/content-hash";
import { runRelatedPick, runRelatedWords } from "../../../core/related-cards-service";
import { RELATED_EXCERPT_CHARS, type RelatedCandidate } from "../../../core/steps/related-pick/step";
import type { RelatedCardSaid } from "../../../core/steps/related-words/step";
import type VisualAgentMapPlugin from "../../../main";
import { readAiLocked } from "../../../note-values";
import { plainErrorText } from "../../../ui/error-notice-log";
import type { CorpusCard } from "../cross-map-corpus";
import { excerptOf, raceAbort } from "../knowledge-retrieval";
import { resolveKnowledgeRefs } from "../knowledge-refs";
import { quoteIn, relatedCandidates, rootLabel } from "./find-related";

/** The card whose related cards are asked for. */
export interface RelatedFor {
  mapId: string;
  mapPath: string;
  nodeId: string;
  notePath: string;
}
/** One row of the list, as its card is named now. */
export interface RelatedRow {
  card: CorpusCard;
  /** The topic above it; "" when that says nothing new. */
  root: string;
  why: string;
  /** The sentence of the card that talks about the topic; "" when none was found. */
  quote: string;
}
export type RelatedState =
  /** Never looked for. */
  | { phase: "new" }
  /** `slow`: it takes long enough to say so. */
  | { phase: "busy"; slow: boolean }
  /** `old`: the card or the other maps have changed a good deal since. */
  | { phase: "found"; rows: readonly RelatedRow[]; old: boolean }
  | { phase: "stopped" }
  | { phase: "failed"; text: string };

interface Saved {
  at: number;
  /** What the card said, and how much there was to look through. */
  said: string;
  maps: number;
  cards: number;
  picks: { mapId: string; nodeId: string; why: string; quote: string }[];
}
interface DeviceStorage {
  loadLocalStorage?(key: string): unknown;
  saveLocalStorage?(key: string, data: unknown): void;
}

const SLOT = "vam-related-cards";
/** Cards whose list is kept; the ones looked up longest ago go first. */
const KEPT = 200;
/** A wait shorter than this says nothing: the words would only flash. */
const SLOW_MS = 1000;
const keyOf = ({ mapId, nodeId }: { mapId: string; nodeId: string }): string => `${mapId}\u0000${nodeId}`;

export class RelatedCards {
  private readonly states = new Map<string, RelatedState>();
  private readonly running = new Map<string, AbortController>();
  private saved: Map<string, Saved> | null = null;
  /** There is another map to look in; unknown until the maps were counted. */
  private others = false;
  constructor(private readonly plugin: VisualAgentMapPlugin) {}

  /** Whether more than one map has cards: with a single one the list is not offered at all. */
  get offered(): boolean {
    return this.others;
  }
  /** Looks again whether two maps have cards (an empty one has nothing to find); the views follow when the answer changed. */
  async count(): Promise<void> {
    const others = await this.twoMaps().catch(() => false);
    if (others === this.others) return;
    this.others = others;
    this.changed(true);
  }
  private async twoMaps(): Promise<boolean> {
    const io = this.plugin.repo?.knowledgeRefIO?.();
    const paths = [...new Set(await io?.mapPaths())].filter(path => !isNoteBackupPath(path));
    let filled = 0;
    // Nearly always the first two are enough.
    for (let i = 0; filled < 2 && filled + paths.length - i >= 2; i++)
      if ((await io.readMap(paths[i]).catch(() => null))?.nodes.length) filled++;
    return filled > 1;
  }

  stateOf(card: { mapId: string; nodeId: string }): RelatedState | undefined {
    return this.states.get(keyOf(card));
  }
  private set(key: string, state: RelatedState): void {
    this.states.set(key, state);
    this.changed();
  }
  private changed(offer = false): void {
    for (const view of this.plugin.views?.() ?? []) view.relatedJumps.refresh(offer);
  }

  /** The user opens the list: what was found before is shown again. A search uses AI, so it starts only with its own button. */
  show(card: RelatedFor): void {
    const key = keyOf(card);
    if (this.running.has(key)) return;
    const saved = this.kept().get(key);
    if (saved) void this.run(card, () => this.rowsOf(card, saved));
    else if (!this.states.has(key)) this.set(key, { phase: "new" });
  }
  /** Searches anew. */
  again(card: RelatedFor): void {
    if (!this.running.has(keyOf(card))) void this.run(card, signal => this.search(card, signal));
  }
  stop(card: { mapId: string; nodeId: string }): void {
    this.running.get(keyOf(card))?.abort();
  }
  close(): void {
    for (const controller of this.running.values()) controller.abort();
  }

  private async run(card: RelatedFor, find: (signal: AbortSignal) => Promise<RelatedState | null>): Promise<void> {
    const key = keyOf(card);
    const controller = new AbortController();
    this.running.set(key, controller);
    // A list that is already there stays while its cards are read again.
    if (this.states.get(key)?.phase !== "found") this.set(key, { phase: "busy", slow: false });
    const timer = window.setTimeout(() => {
      if (this.states.get(key)?.phase === "busy") this.set(key, { phase: "busy", slow: true });
    }, SLOW_MS);
    let state: RelatedState;
    try {
      state = (await raceAbort(find(controller.signal), controller.signal, null)) ?? { phase: "stopped" };
    } catch (error) {
      state = controller.signal.aborted ? { phase: "stopped" } : { phase: "failed", text: plainErrorText(error) };
    }
    window.clearTimeout(timer);
    this.running.delete(key);
    this.set(key, state);
  }

  /** The kept cards as they are now; one that is gone is left out. */
  private async rowsOf(card: RelatedFor, saved: Saved): Promise<RelatedState> {
    const cards = await this.plugin.knowledgeIndex.get();
    const byKey = new Map(cards.map(each => [keyOf(each), each]));
    const rows = saved.picks.flatMap(({ mapId, nodeId, why, quote }): RelatedRow[] => {
      const found = byKey.get(keyOf({ mapId, nodeId }));
      return found ? [{ card: found, root: this.rootOf(found, byKey), why, quote }] : [];
    });
    const now = sizeOf(cards, card.mapId);
    const said = await this.saidBy(card.notePath);
    const old = said !== saved.said || now.maps > saved.maps || now.cards > saved.cards * 1.1 + 5;
    return { phase: "found", rows, old };
  }
  private rootOf(card: CorpusCard, byKey: ReadonlyMap<string, CorpusCard>): string {
    return rootLabel(card, card.rootId ? byKey.get(keyOf({ mapId: card.mapId, nodeId: card.rootId }))?.title : "");
  }
  private async saidBy(path: string): Promise<string> {
    const note = await this.plugin.repo.knowledgeRefIO().readNote(path);
    return note ? contentHash(`${note.title}\n${note.summary}`) : "";
  }

  /** null: stopped, or the user has no AI for it. */
  private async search(card: RelatedFor, signal: AbortSignal): Promise<RelatedState | null> {
    const { plugin } = this;
    const { model, reasoning } = plugin.currentModelChoice();
    const result: { picks?: Saved["picks"] } = {};
    let cards: CorpusCard[] = [];
    await plugin.confirmAiUsage(model, async () => {
      if (signal.aborted) return;
      const io = plugin.repo.knowledgeRefIO();
      const note = await io.readNote(card.notePath);
      cards = await plugin.knowledgeIndex.get();
      if (!note || signal.aborted) return;
      const byKey = new Map(cards.map(each => [keyOf(each), each]));
      const own = byKey.get(keyOf(card));
      const said: RelatedCardSaid = {
        title: note.title,
        root: own ? this.rootOf(own, byKey) : "",
        map: own?.mapTitle ?? "",
        text: `${note.summary}\n${note.detail}`
      };
      const call = { card: said, usageMapPath: card.mapPath, model, reasoning };
      const words = await runRelatedWords(plugin.aiCalls, call, signal);
      const read = await this.readCandidates(
        relatedCandidates(cards, [note.title, ...words], card.mapId),
        words,
        byKey
      );
      if (signal.aborted) return;
      if (!read.length) return void (result.picks = []);
      const chosen = await runRelatedPick(
        plugin.aiCalls,
        { ...call, cards: read.map(({ said }) => said), language: plugin.settings.language },
        signal
      );
      result.picks = chosen.map(({ id, why, quote }) => {
        const from = read.find(({ said }) => said.id === id)!;
        return { mapId: from.card.mapId, nodeId: from.card.nodeId, why, quote: quoteIn(from.text, quote) };
      });
    });
    const { picks } = result;
    if (!picks || signal.aborted) return null;
    const saved = { at: Date.now(), said: await this.saidBy(card.notePath), ...sizeOf(cards, card.mapId), picks };
    this.keep(keyOf(card), saved);
    return this.rowsOf(card, saved);
  }
  /** The candidates read again now: one that is gone, archived or AI-locked by now is not sent. */
  private async readCandidates(
    cards: readonly CorpusCard[],
    words: readonly string[],
    byKey: ReadonlyMap<string, CorpusCard>
  ): Promise<{ card: CorpusCard; text: string; said: RelatedCandidate }[]> {
    const io = this.plugin.repo.knowledgeRefIO();
    const now = await resolveKnowledgeRefs(
      cards.map(({ mapId, nodeId, mapPath }, i) => ({ id: String(i), mapId, nodeId, pathHint: mapPath })),
      io,
      { withBody: true }
    );
    const read: { card: CorpusCard; text: string; said: RelatedCandidate }[] = [];
    for (const [i, card] of cards.entries()) {
      const found = now.get(String(i));
      if (!found?.ok) continue;
      const fm = await io.noteFrontmatter(found.notePath).catch(() => null);
      if (!fm || readAiLocked(fm)) continue;
      const { summary = "", detail = "" } = found;
      const part = excerptOf(summary, detail, words.join(" "), RELATED_EXCERPT_CHARS);
      read.push({
        card,
        text: `${summary}\n${detail}`,
        said: {
          id: `c${read.length + 1}`,
          title: found.title,
          root: this.rootOf(card, byKey),
          map: card.mapTitle,
          excerpt: `${part.summary}\n${part.detail}`
        }
      });
    }
    return read;
  }

  private kept(): Map<string, Saved> {
    if (this.saved) return this.saved;
    let stored: unknown = null;
    try {
      stored = (this.plugin.app as DeviceStorage | undefined)?.loadLocalStorage?.(SLOT);
    } catch {
      // Nothing kept on this device.
    }
    const entries = stored && typeof stored === "object" && !Array.isArray(stored) ? Object.entries(stored) : [];
    return (this.saved = new Map(entries.filter((entry): entry is [string, Saved] => isSaved(entry[1]))));
  }
  private keep(key: string, saved: Saved): void {
    const all = this.kept();
    all.delete(key);
    all.set(key, saved);
    for (const [oldest] of [...all].sort((a, b) => a[1].at - b[1].at).slice(0, Math.max(0, all.size - KEPT)))
      all.delete(oldest);
    try {
      (this.plugin.app as DeviceStorage | undefined)?.saveLocalStorage?.(SLOT, Object.fromEntries(all));
    } catch {
      // Not kept on this device: the lists last until Obsidian is closed.
    }
  }
}

const STORES = new WeakMap<VisualAgentMapPlugin, RelatedCards>();
export function relatedCardsOf(plugin: VisualAgentMapPlugin): RelatedCards {
  let store = STORES.get(plugin);
  if (!store) {
    const made = (store = new RelatedCards(plugin));
    STORES.set(plugin, made);
    plugin.register?.(() => made.close());
  }
  return store;
}

const sizeOf = (cards: readonly CorpusCard[], own: string): Pick<Saved, "maps" | "cards"> => {
  const others = cards.filter(card => card.mapId !== own);
  return { maps: new Set(others.map(card => card.mapId)).size, cards: others.length };
};
function isSaved(value: unknown): value is Saved {
  const saved = value as Partial<Saved> | null;
  return (
    typeof saved?.at === "number" &&
    typeof saved.said === "string" &&
    typeof saved.maps === "number" &&
    typeof saved.cards === "number" &&
    Array.isArray(saved.picks) &&
    saved.picks.every(pick =>
      [pick?.mapId, pick?.nodeId, pick?.why, pick?.quote].every(part => typeof part === "string")
    )
  );
}

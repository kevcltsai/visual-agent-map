// The tones of a picture explained by cards, while it is read (levels/): one set for the whole picture, over its older per-part tabs.
// Which tone is chosen lives here and in memory only. The ring never hears of it: its cards keep their texts, sizes and places.
import { Notice, TFile, type Vault } from "obsidian";
import { t } from "../../i18n";
import { NOTE_READS, mapPool } from "../../core/map-pool";
import type { Note } from "../../repository";
import type { MapNode } from "../../map-model";
import { readPlain, readPlainDetail } from "../../core/plain-language/note-store";
import { changeTone, mayAddTone, type PictureTone, type TonePlace } from "../../core/plain-language/picture-tabs";
import { newPlainTabId, putPlainTabs, storedPlainTabs, type PlainTab } from "../../core/plain-language/tabs";
import { pictureTree, type PictureTree } from "./levels/picture-tree";
import { tonedNote, toneOwners, tonesOf, toneText, type ToneText } from "./picture-tone-places";
import type { PlainCardState, PlainLanguageRun, PlainOrder, PlainTree } from "./plain-language-run";
import type { TabSource } from "./plain-tab-buttons";
import type { PlainTabDraft, PlainView } from "./plain-view";
import type { MapSession } from "./session/map-session";
import type { PlanNode } from "./subtree-plan";
import { cardStamp } from "../../core/card-vault";

export interface PictureTonesHost {
  session(): Pick<MapSession, "map" | "notes" | "history">;
  vault(): Vault;
  closed(): boolean;
  plain(): Pick<PlainView, "steps" | "deleteTabs">;
  run(): Pick<PlainLanguageRun, "cardState" | "owes">;
  planNodes(): readonly PlanNode[];
  start(order: PlainOrder): Promise<void>;
  /** These cards show another text now. */
  shown(cards: ReadonlySet<string>): void;
}
/** What the note of a card holds, as of the file read. */
interface Held {
  stamp: string;
  /** By tab id. */
  texts: ReadonlyMap<string, ToneText>;
  state: PlainCardState;
}
/** Stands for a tone a card has no tab of yet: the state says whether there is anything to write. No stored tab has this id. */
const NONE = "none0";

export class PictureTones implements TabSource {
  /** The tone each picture was left on, by one of its places: it stays the same tone when its name changes. */
  private readonly chosen = new Map<string, TonePlace>();
  private readonly held = new Map<string, Held>();
  constructor(private readonly host: PictureTonesHost) {}

  /** Draws the picture being read again. */
  onChange: () => void = () => {};
  /** The picture being read now. */
  reading: () => string | null = () => null;
  /** This card is read on the page of its picture now: what its tree shows on the ring does not hold there. */
  reads(card: string): boolean {
    const id = this.reading();
    return !!id && !!this.picture(id)?.tree.has(card);
  }
  /** Every card read there now, and whether in a tone. */
  readApart(): { cards: ReadonlySet<string>; toned: boolean } | null {
    const id = this.reading();
    const at = id && this.picture(id);
    if (!at) return null;
    const cards = this.once(`cards|${id}`, () => new Set(this.nodes(at).map(node => node.id)));
    return { cards, toned: !!this.shown(id) };
  }
  /** The stored tab with the text of this card in the tone it is read in; undefined for the original. */
  tabOf(card: string): string | undefined {
    const id = this.reading();
    const at = id && this.picture(id);
    const tone = id && this.shown(id);
    return at && tone ? this.placeOf(at, tone, card)?.tabId : undefined;
  }
  /** This card is read in the tone that `tabs` write. */
  shows(card: string, tabs: ReadonlyMap<string, PlainTab>): boolean {
    const id = this.reads(card) ? this.reading() : null;
    const written = new Set([...tabs.values()].map(tab => tab.id));
    return !!id && !!this.shown(id)?.places.some(place => written.has(place.tabId));
  }
  private get map() {
    return this.host.session().map;
  }
  /** Asked for every card of a drawing: worked out once, and forgotten before anything else can change the map. */
  private once<T>(key: string, work: () => T): T {
    if (!this.memo) {
      this.memo = new Map();
      void Promise.resolve().then(() => (this.memo = null));
    }
    if (!this.memo.has(key)) this.memo.set(key, work());
    return this.memo.get(key) as T;
  }
  private memo: Map<string, unknown> | null = null;
  /** The stored tabs just changed. */
  private forget(): void {
    this.memo = null;
  }
  private picture(id: string): PictureTree | null {
    const { map } = this;
    if (!map) return null;
    return this.once(`at|${map.id}|${id}`, () => pictureTree(map.canvasItems ?? [], map.nodes, [], id));
  }
  private tones(id: string): PictureTone[] {
    return this.once(`tones|${id}`, () => this.readTones(id));
  }
  private readTones(id: string): PictureTone[] {
    const at = this.picture(id);
    if (!at || !this.map?.plainTabs) return [];
    const { notes } = this.host.session();
    return tonesOf(at, this.map.plainTabs, part => notes.get(part)?.title ?? "", t("ui.list_separator"));
  }
  private shown(id: string): PictureTone | undefined {
    const place = this.chosen.get(id);
    return place && this.tones(id).find(tone => tone.places.some(at => same(at, place)));
  }
  private tone(id: string, key: string): PictureTone | undefined {
    return this.tones(id).find(tone => tone.key === key);
  }
  /** The tab of this tone that holds the texts of a card; undefined when it has none yet. */
  private placeOf(at: PictureTree, tone: PictureTone, card: string): TonePlace | undefined {
    return toneOwners(at, card)
      .map(owner => tone.places.find(place => place.owner === owner))
      .find(Boolean);
  }
  private nodes(at: PictureTree): MapNode[] {
    return this.map!.nodes.filter(node => at.tree.has(node.id));
  }

  // ---- What the buttons over the text ask ----

  tabsOf(id: string): PlainTab[] {
    return this.tones(id).map(({ key, label, instruction }) => ({ id: key, name: label, instruction }));
  }
  stored(id: string, key: string): PlainTab | undefined {
    const tone = this.tone(id, key);
    return tone && { id: key, name: tone.name, instruction: tone.instruction };
  }
  activeTab(id: string): string | undefined {
    return this.shown(id)?.key;
  }
  mayAdd(id: string): boolean {
    return mayAddTone(this.tones(id));
  }
  async select(id: string, key: string | null): Promise<void> {
    const tone = key === null ? undefined : this.tone(id, key);
    if (tone) this.chosen.set(id, tone.places[0]);
    else this.chosen.delete(id);
    await this.look(id);
    if (this.host.closed()) return;
    this.onChange();
    const at = this.picture(id);
    if (at) this.host.shown(new Set(this.nodes(at).map(node => node.id)));
  }
  async afterPaint(): Promise<void> {}

  // ---- What the cards say ----

  /** The note of a card in the tone that shows; what is not rewritten yet is the original's. */
  note(id: string, card: string, note: Note): Note {
    const at = this.picture(id);
    const tone = at && this.shown(id);
    if (!tone) return note;
    const texts = this.held.get(card)?.texts;
    return tonedNote(
      note,
      toneText(at, tone, card, tab => texts?.get(tab))
    );
  }
  /** Changes with every choice, name and text read: the page is drawn anew by it. */
  version(id: string): string {
    return JSON.stringify([this.tabsOf(id), this.activeTab(id), this.changes]);
  }
  private changes = 0;
  /** Reads the notes that changed since the last look; true when a tone says something else or needs something else now. */
  async look(id: string): Promise<boolean> {
    const at = this.picture(id);
    const { map } = this;
    const tones = this.tones(id);
    if (!at || !map || !tones.length) return false;
    const vault = this.host.vault();
    let differs = false;
    await mapPool(this.nodes(at), NOTE_READS, async node => {
      const owners = toneOwners(at, node.id);
      const tabs = tones.flatMap(({ places }) =>
        places.flatMap(({ owner, tabId }) => (owners.includes(owner) ? tabId : []))
      );
      const file = vault.getAbstractFileByPath(node.path);
      const stat = file instanceof TFile ? file.stat : undefined;
      const stamp = stat ? `${stat.mtime}:${stat.size}:${tabs.join()}:${cardStamp(vault, node.path)}` : "";
      const old = this.held.get(node.id);
      if (stamp && old?.stamp === stamp) return;
      const raw = file instanceof TFile ? await vault.read(file).catch(() => "") : "";
      const texts = new Map<string, ToneText>();
      for (const tab of tabs) {
        const plain = readPlain(raw, tab);
        const detail = readPlainDetail(raw, tab)?.text ?? "";
        if (plain || detail) texts.set(tab, { summary: plain?.summary ?? "", preview: plain?.preview ?? "", detail });
      }
      const state = await this.host.run().cardState(node.path, map, [...tabs, NONE]);
      const said = (held?: Pick<Held, "texts" | "state">): string =>
        JSON.stringify([[...(held?.texts ?? [])], held?.state]);
      if (said(old) !== said({ texts, state })) {
        differs = true;
        this.changes++;
      }
      this.held.set(node.id, { stamp, texts, state });
    });
    return differs;
  }

  // ---- Rewriting ----

  outdated(id: string, tab: PlainTab): { cards: string[]; owed: boolean; first: boolean } {
    const at = this.picture(id);
    const tone = this.tone(id, tab.id);
    const result = { cards: [] as string[], owed: false, first: true };
    if (!at || !tone) return result;
    for (const node of this.nodes(at)) {
      const state = this.held.get(node.id)?.state;
      if (!state) continue;
      const place = this.placeOf(at, tone, node.id);
      if (place && state.written.includes(place.tabId)) result.first = false;
      if (state.write.includes(place?.tabId ?? NONE)) result.cards.push(node.id);
      else if (
        place &&
        state.redo.includes(place.tabId) &&
        this.host.run().owes(node.path, { id: place.tabId, name: tone.name, instruction: tone.instruction })
      ) {
        result.cards.push(node.id);
        result.owed = true;
      }
    }
    return result;
  }
  async pending(id: string, tab: PlainTab): Promise<number> {
    await this.look(id);
    return this.outdated(id, tab).cards.length;
  }
  /**
   * Writes the tone that shows, each card where its texts of this tone already stand. Cards that have no tab of it (only another part
   * had one) get one of the picture, which goes again when nothing was written in it (not agreed to, stopped, failed).
   */
  async rewrite(id: string, redo: boolean): Promise<void> {
    if (this.starting) return;
    this.starting = true;
    try {
      const { map } = this;
      const added = await this.placeForAll(id);
      if (this.map !== map && this.map?.id !== map?.id) return;
      await this.start(id, redo);
      if (!added || this.host.closed() || this.map?.id !== map?.id) return;
      await this.look(id);
      if ([...this.held.values()].some(({ state }) => state.written.includes(added))) return;
      await this.host.plain().steps.quiet(stored => changeTone(stored, { owner: id, tabId: added }, null));
      this.forget();
    } finally {
      this.starting = false;
    }
  }
  /** A second press before the run of the first is there would add the place twice. */
  private starting = false;
  /** The id of the tab the picture got for the cards that have none of the tone that shows; undefined when each has one. */
  private async placeForAll(id: string): Promise<string | undefined> {
    const at = this.picture(id);
    const tone = this.shown(id);
    if (!at || !tone || this.nodes(at).every(node => this.placeOf(at, tone, node.id))) return undefined;
    const { name, instruction } = tone;
    const tabId = newPlainTabId(this.taken(id));
    await this.host
      .plain()
      .steps.quiet(stored =>
        putPlainTabs(stored, id, [...storedPlainTabs(stored, id), { id: tabId, name, instruction }])
      );
    this.forget();
    return tabId;
  }
  private async start(id: string, redo: boolean): Promise<void> {
    const at = this.picture(id);
    const tone = this.shown(id);
    if (!at || !tone) return;
    const plan = new Map(this.host.planNodes().map(node => [node.id, node]));
    const ids = [at.tree.rootId, ...at.tree.under(at.tree.rootId)];
    const groups = new Map<string, { place: TonePlace; cards: PlanNode[] }>();
    for (const card of ids) {
      const node = plan.get(card);
      const place = node && this.placeOf(at, tone, card);
      if (!place) continue;
      const group = groups.get(place.owner) ?? { place, cards: [] };
      groups.set(place.owner, group);
      group.cards.push(node);
    }
    const trees: PlainTree[] = [];
    const tabs = new Map<string, PlainTab>();
    const owners = new Map<string, string>();
    for (const { place, cards } of groups.values()) {
      const inside = new Set(cards.map(card => card.id));
      const own = cards.map(card => ({ ...card, parentId: inside.has(card.parentId ?? "") ? card.parentId : null }));
      trees.push({ cards: own, write: own.map(card => card.id), leave: [] });
      tabs.set(own[0].id, { id: place.tabId, name: tone.name, instruction: tone.instruction });
      owners.set(own[0].id, place.owner);
    }
    if (trees.length) await this.host.start({ tabs, redo, picture: { id, trees, owners } });
  }
  private taken(id: string): string[] {
    return this.tones(id).flatMap(({ places }) => places.map(({ tabId }) => tabId));
  }

  // ---- The tones themselves ----

  /** A new tone, stored with the picture and shown at once: its cards say the original until they are rewritten. */
  async addTab(id: string, draft: PlainTabDraft): Promise<void> {
    if (!this.mayAdd(id)) return void new Notice(t("ui.plain_tab_limit"));
    let tabId = "";
    await this.host.plain().steps.step(stored => {
      this.forget();
      if (!this.mayAdd(id)) return null;
      tabId = newPlainTabId(this.taken(id));
      return { to: putPlainTabs(stored, id, [...storedPlainTabs(stored, id), { id: tabId, ...draft }]) };
    }, t("ui.plain_menu_add"));
    this.forget();
    if (!tabId) return;
    this.chosen.set(id, { owner: id, tabId });
    await this.look(id);
    if (!this.host.closed()) this.onChange();
  }
  async editTab(id: string, key: string, draft: PlainTabDraft): Promise<void> {
    const tone = this.tone(id, key);
    if (tone) await this.host.plain().steps.edit(tone.places, draft);
  }
  async deleteTab(id: string, key: string): Promise<void> {
    const at = this.picture(id);
    const tone = this.tone(id, key);
    if (!at || !tone) return;
    const all = this.nodes(at).map(node => node.id);
    await this.host.plain().deleteTabs(
      tone.places.map(place => {
        const mine = new Set(all.filter(card => toneOwners(at, card).includes(place.owner)));
        return {
          ...place,
          cards: () => (this.map?.nodes ?? []).filter(node => mine.has(node.id)),
          capped: place.owner !== id
        };
      })
    );
  }
}
const same = (a: TonePlace, b: TonePlace): boolean => a.owner === b.owner && a.tabId === b.tabId;

import { TFile, TFolder, type App } from "obsidian";
import {
  canSplit,
  changedProps,
  changeOf,
  joinNote,
  hasProperties,
  holdsRecord,
  keepingCardData,
  mapCards,
  readCardData,
  readNoteText,
  settledNote,
  splitNote,
  withCardBlock,
  withoutCardBlock,
  writeCardData,
  type CardChange,
  type CardProps
} from "./card-data";
import { isShared } from "./card-props";
import { linksParents } from "./map-page";
import type { NoteLanguage } from "../i18n";
import { isMarkedMap } from "./map-file-in";
import { mapPool, NOTE_READS } from "./map-pool";
import { readAhead, readOneOfMany } from "./read-ahead";
import { frontmatter } from "./repository-frontmatter";
import { differOnlyInPlace, withParentLink } from "./repository-note-references";
import { withUsersSummary } from "./users-summary";

/** In a map file that was put back to the old way: the {@link CardData.round} whose data went back to the notes. */
export const PUT_BACK_KEY = "agent-map-cards-back";

/** The card data of a copy of a map file, for a map whose own was overwritten by an older file (Sync). */
export type SpareCards = (mapPath: string) => Promise<string | null>;

interface KeptMap {
  id: string | undefined;
  /** Card id by the path of its note. */
  ids: ReadonlyMap<string, string>;
  cards: ReadonlyMap<string, CardProps>;
  round: number;
  /** The file cannot take data: its block is damaged, or the file is gone. What is written stays in the notes. */
  readOnly: boolean;
  /** The user put the data back in the notes: it is a map like any other, but for {@link pad}. */
  gaveBack: boolean;
  /**
   * What an earlier text or a copy of the map has of cards this one says nothing about. It is read for a note that holds no record
   * itself, and only then: one that does was given its data back.
   */
  pad: ReadonlyMap<string, CardProps>;
  /** The path of the card above by card id, for a map whose notes link to it; undefined: they do not. */
  above: ReadonlyMap<string, string | null> | undefined;
}
/** The path of the card above, by card id. */
function cardsAbove(content: string): Map<string, string | null> | undefined {
  if (!linksParents(content)) return undefined;
  const { nodes } = mapCards(content);
  const paths = new Map(nodes.map(node => [node.id, node.path]));
  return new Map(nodes.map(({ id, parentId }) => [id, (typeof parentId === "string" && paths.get(parentId)) || null]));
}
/** Card data from somewhere else than the map file that is looked at. */
type Kept = Pick<KeptMap, "id" | "cards" | "round">;
interface Card {
  mapPath: string;
  id: string;
}
interface Leaver {
  id: string;
  path: string;
  props: CardProps;
}
/** `asked` is the caller's own change, when `change` is made around one. */
type RawProcess = (
  file: TFile,
  change: (content: string) => string,
  asked?: (content: string) => string
) => Promise<unknown>;

/** A write that lost against others this often is given up; the data stays in memory and goes along with the next one. */
const TRIES = 3;

/**
 * The notes of a map that keeps its own data, read and written as if everything still stood in the note: the repository's vault goes
 * through here, so its callers need not know that a card has two files. A write changes the note first and the map after it; when
 * only the note was reached, its marks no longer fit the text, which then counts as the user's.
 *
 * A card is told by the path the map has for it. Any other note (just made, a copy, removed) is left whole.
 */
export class CardStore {
  private on = false;
  private readonly maps = new Map<string, KeptMap>();
  private readonly byNote = new Map<string, Card>();
  /** Changes on their way to a map file, by map path and card id. */
  private readonly pending = new Map<string, Map<string, CardChange>>();
  private readonly flushes = new Map<string, { started: boolean; done: Promise<void> }>();
  /** Notes that were renamed while their map still has the old path: new path to old path. */
  private readonly moves = new Map<string, string>();
  /** Notes that were given everything back because they leave their map: no longer its cards, though it may still list them. */
  private readonly left = new WeakSet<object>();
  /** What notes were given for leaving with a file or folder, until it is known whether that went through. */
  private readonly gave = new WeakMap<object, [path: string, card: Card, props: CardProps][]>();
  /** The write whose change is running now: the text it was given, and the file's own. */
  private now: { path: string; text: string; raw: string } | null = null;
  /** Notes this program just put on a map, with their record still in them: the next write takes it out. */
  private readonly entered = new Set<string>();
  /**
   * Notes whose card above is another since a map file was written here: they are written for that line alone. Forgotten when
   * Obsidian is closed in between; the line is then right with the next write of the note.
   */
  private readonly moved = new Set<string>();
  /** Whether notes link to the card above on a map nothing says it of yet, and in which language. */
  asSet: () => { parentLinks: boolean; language: NoteLanguage } = () => ({ parentLinks: false, language: "en" });
  /** Files to look at again; null: all of them. */
  private touched: Set<string> | null = null;
  private looking: Promise<void> | null = null;
  /** The maps that open first and the notes of their cards, which can be read before all others were (see {@link lookFirst}): each with its map. */
  private readonly shownFirst = new Map<string, string>();
  private lookedAll = false;
  /** Files that could not be read the last time. */
  private readonly unread: string[] = [];
  spare?: SpareCards;
  /** Keeps the text of a map file whose card data is damaged, before it is put right. False: it could not. */
  keepDamaged?: (content: string) => Promise<boolean>;
  /** The data of these notes was written, which their own files may not show. */
  changed?: (paths: string[]) => void;
  failed?: (mapPath: string, error: unknown) => void;
  /** Guards the list of cards in a map file against a late link update of Obsidian (core/rename-repair.ts). */
  mapFiles?: {
    heal(path: string, content: string): string;
    wrote(path: string, before: string, after: string, renamed: [string, string][]): void;
  };

  constructor(
    private readonly app: App,
    /** The vault's own `process`, with the recovery copy but without this store. */
    private readonly process: RawProcess
  ) {}

  /** From here on the store is used; the caller tells it of every change in the vault (`touch`, `renamed`). */
  start(): void {
    this.on = true;
  }
  get active(): boolean {
    return this.on;
  }
  /** The file at `path` is another one now, or (`indexed`) the same one of which Obsidian just learned what is in it. */
  touch(path: string, indexed = false): void {
    // Not as it was read any more: its next read waits for the look at everything, which is on the way.
    if (!indexed)
      for (const [file, map] of this.shownFirst) if (file === path || map === path) this.shownFirst.delete(file);
    this.touched?.add(path);
  }

  renamed(from: string, to: string): void {
    this.touch(from);
    this.touch(to);
    const waiting = this.pending.get(from);
    if (waiting) {
      this.pending.delete(from);
      this.pending.set(to, waiting);
      // Its write may have looked for the file at the old place.
      this.flushSoon(to);
    }
    // Said twice, by who renamed it and by the vault: the second time nothing is known at `from` any more.
    const first = this.moves.get(from) ?? (this.byNote.has(from) ? from : undefined);
    this.moves.delete(from);
    const file = this.app.vault.getAbstractFileByPath(to);
    if (this.byNote.has(to)) {
      if (file) this.left.delete(file);
    } else if (first !== undefined && first !== to && !(file && this.left.has(file))) this.moves.set(to, first);
  }

  /** The files at or under `path` this store knows of. */
  notesUnder(path: string): string[] {
    const known = [...this.maps.keys(), ...this.byNote.keys(), ...this.moves.keys()];
    return known.filter(item => item === path || item.startsWith(`${path}/`));
  }

  private cardAt(path: string): Card | undefined {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (file && this.left.has(file)) return undefined;
    const card = this.byNote.get(path);
    if (card) return card;
    const from = this.moves.get(path);
    // The old place taken by another file: that one is the card.
    return from !== undefined && !this.app.vault.getAbstractFileByPath(from) ? this.byNote.get(from) : undefined;
  }
  private propsOf({ mapPath, id }: Card): CardProps {
    const change = this.pending.get(mapPath)?.get(id);
    const props = this.maps.get(mapPath)?.cards.get(id);
    return change ? changedProps(props, change) : (props ?? {});
  }
  /** What goes to the text `raw` of a card's note when it is read. */
  private propsFor(card: Card, raw: string): CardProps {
    const map = this.maps.get(card.mapPath);
    const pad = map?.pad.get(card.id);
    const own = map?.cards.has(card.id) || this.pending.get(card.mapPath)?.has(card.id);
    return pad && !own && !holdsRecord(raw) ? pad : this.propsOf(card);
  }

  /** The text of a file as the program reads it. `raw` reads the file itself. */
  async read(file: TFile, raw: () => Promise<string>): Promise<string> {
    if (!this.shownFirst.has(file.path)) await this.look();
    if (!this.maps.size) return raw();
    const card = this.cardAt(file.path);
    const text = await raw();
    // It was given everything back while it was read.
    return this.joined(file.path, card && !this.cardAt(file.path) ? await raw() : text);
  }
  /** What the note at `path` reads as when its file, or an open editor, holds `text`. */
  joined(path: string, text: string): string {
    const card = this.cardAt(path);
    if (!card) return text;
    const props = this.propsFor(card, text);
    return this.maps.get(card.mapPath)?.readOnly ? joinNote(text, props) : readNoteText(text, props);
  }

  /** Whether the map file at `path` keeps its own data and takes changes to it. */
  keeps(path: string): boolean {
    const map = this.on ? this.maps.get(path) : undefined;
    return !!map && !map.readOnly;
  }
  /** The same for a map told by its id. */
  keepsMap(id: string): boolean {
    return [...this.maps].some(([path, map]) => map.id === id && this.keeps(path));
  }
  /** The files of the maps that keep their own data and take changes to it. */
  async ownMaps(): Promise<string[]> {
    await this.look();
    return [...this.maps.keys()].filter(path => this.takes(path));
  }
  /** Whether a new map has its notes link to the card above: as the maps here do, whichever computer said so, or as the setting is. */
  linksParents(): boolean {
    const own = [...this.maps.values()].filter(map => !map.readOnly);
    return own.length ? own.some(map => map.above) : this.asSet().parentLinks;
  }
  /** The text of the note at `path` with the link to the card above it, or without one, as its map says. */
  placed(path: string, text: string): string {
    const card = this.on ? this.cardAt(path) : undefined;
    const map = card && this.maps.get(card.mapPath);
    if (!map || map.readOnly) return text;
    const above = map.above?.get(card.id) ?? null;
    return withParentLink(text, above === null ? null : this.nowAt(above), this.asSet().language);
  }
  /**
   * The note at `path` when nothing but that line is due: it alone changes, not how the user wrote the properties. Null: nothing is due.
   */
  movedOnly(path: string, content: string): string | null {
    const text = this.staysAsIs(path) && this.moved.has(path) ? this.placed(path, content) : content;
    if (text !== content) return text;
    this.moved.delete(path);
    return null;
  }
  /** What a rebuild of the note at `path`, which made `result` of it, writes. */
  rebuilt(path: string, result: string, content: string): string {
    const text = this.placed(path, this.settled(path, result, content));
    return this.staysAsIs(path) && differOnlyInPlace(text, content) ? (this.movedOnly(path, content) ?? content) : text;
  }
  /** Whether the card at `path` was just put on its map and not written since. */
  isNew(path: string): boolean {
    return this.entered.has(path) && !!this.cardAt(path);
  }

  /**
   * Who has the data of the cards of the map at `path`: the map (`own`) or their notes; `unread` when nobody can tell, as its data is
   * damaged or the file is gone. From what was read last, for a menu that cannot wait; null when nothing was read yet.
   */
  knownState(path: string): "own" | "notes" | "unread" | null {
    if (!this.on || !this.touched || this.unread.includes(path)) return null;
    const map = this.maps.get(path);
    if (!map) return "notes";
    return this.keeps(path) ? "own" : map.gaveBack ? "notes" : "unread";
  }
  /** The same for who can wait: every file that changed is read first. */
  async stateOf(path: string): Promise<ReturnType<CardStore["knownState"]>> {
    await this.look();
    return this.knownState(path);
  }
  /** Which time the data of a map is moved to it, when it is moved now: more than any other computer or copy knows of. */
  nextRound(path: string, content: string): number {
    return Math.max(putBackRound(content), this.maps.get(path)?.round ?? 0) + 1;
  }
  /** What the map at `path` keeps of its cards, by card id: also what came from a copy, for a card whose note has no record. */
  recordOf(path: string, id: string, note: string): CardProps {
    return this.propsFor({ mapPath: path, id }, note);
  }
  /**
   * Writes a file as it stands on the disk, past the joining of notes with their map: for moving that data from the one to the other
   * (core/own-data.ts). Of a map file, what it holds is known from then on.
   */
  async writeFile(file: TFile, change: (raw: string) => string): Promise<string> {
    let text = "";
    await this.process(file, raw => (text = change(raw)));
    if (this.maps.has(file.path) || readCardData(text).state !== "none") this.load(file.path, text);
    return text;
  }
  /** Takes the record out of the file of a card for good; the map has it, or gets what is newer here ({@link settle}). */
  takeRecord(file: TFile, change: (note: string) => string): Promise<string> {
    return this.writeFile(file, raw => {
      const card = this.cardAt(file.path);
      if (!card || !this.takes(card.mapPath) || !canSplit(raw)) return raw;
      const newer = this.newer(card, file.path, raw);
      this.queue(card, newer.change);
      return change(newer.note);
    });
  }
  /**
   * The map file at `mapPath` came back as it was, while leaving gave its notes everything ({@link giveBack}): they let go of it again.
   * `change` is done to the note that is left.
   */
  async takeAgain(mapPath: string, change: (note: string, path: string) => string): Promise<void> {
    await this.look();
    await this.letGo(
      [...this.byNote].flatMap(([path, card]) => (card.mapPath === mapPath ? path : [])),
      change
    );
  }
  /**
   * What a note says itself is the newer of the two: the map has it before the first note lets go, so nothing is in memory only when
   * Obsidian is closed in between. A note that cannot be written keeps its record and holds none of the others back.
   */
  private async letGo(paths: readonly string[], change = (note: string, _path: string): string => note): Promise<void> {
    const held: TFile[] = [];
    const maps = new Set<string>();
    await mapPool(paths, NOTE_READS, async path => {
      const file = this.app.vault.getAbstractFileByPath(this.nowAt(path));
      const card = file && this.cardAt(file.path);
      if (!(file instanceof TFile) || !card || !this.takes(card.mapPath)) return;
      const raw = await this.readFile(file).catch(error => {
        this.failed?.(file.path, error);
        return "";
      });
      if (!holdsRecord(raw)) return;
      this.queue(card, this.newer(card, file.path, raw).change);
      maps.add(card.mapPath);
      held.push(file);
    });
    for (const mapPath of maps) await this.settle(mapPath);
    await mapPool(held, NOTE_READS, async file => {
      try {
        await this.takeRecord(file, note => change(note, file.path));
      } catch (error) {
        this.failed?.(file.path, error);
      }
    });
    for (const mapPath of maps) await this.settle(mapPath);
  }
  /** Whether the map file is there to write to: one that is gone leaves its notes all they were given. */
  private takes(mapPath: string): boolean {
    return this.keeps(mapPath) && this.app.vault.getAbstractFileByPath(mapPath) instanceof TFile;
  }
  /** A card's note without its record, and what of that record its map does not say yet. */
  private newer(card: Card, path: string, raw: string): { note: string; change: CardChange } {
    const { note, props } = splitNote(withUsersSummary(path, raw));
    return { note, change: changeOf(this.propsOf(card), { ...this.propsOf(card), ...props }) };
  }
  /** Notes that were just put on a map with their record still in them: the next write takes it out. */
  enter(paths: Iterable<string>): void {
    if (this.on) for (const path of paths) this.entered.add(path);
  }
  /** The file as it stands on the disk. */
  readFile(file: TFile): Promise<string> {
    return this.app.vault.read(file);
  }
  /** Has everything that is on its way to the map file written. */
  async settle(mapPath: string): Promise<void> {
    if (this.pending.get(mapPath)?.size) await this.flush(mapPath);
  }

  /**
   * Whether a note has nothing of its record while its map cannot be gone by: the map's data is damaged, or it was given back to notes
   * that are not here yet. It is left as it is until one of the two has arrived.
   */
  async waits(file: TFile): Promise<boolean> {
    const card = this.on ? this.cardAt(file.path) : undefined;
    if (!card || !this.maps.get(card.mapPath)?.readOnly) return false;
    return !holdsRecord(await this.app.vault.cachedRead(file));
  }
  /** Whether the note at `path` is a card of such a map that is written only for a change in it (see `differOnlyInPlace`). */
  staysAsIs(path: string): boolean {
    const card = this.on ? this.cardAt(path) : undefined;
    return !!card && this.keeps(card.mapPath) && !this.isNew(path);
  }

  stamp(path: string): string {
    const card = this.on ? this.cardAt(path) : undefined;
    return card ? JSON.stringify(this.propsFor(card, "")) : "";
  }
  /** The properties of the note at `path`, of which its file has `own`. */
  properties(path: string, own: Readonly<Record<string, unknown>>): Record<string, unknown> | undefined {
    const card = this.on ? this.cardAt(path) : undefined;
    if (!card) return undefined;
    const kept = frontmatter(joinNote("---\n\n---\n", this.propsFor(card, "")));
    const facts = { props: own, heading: undefined };
    const mine = Object.entries(own).filter(([key]) => !(key in kept && isShared(key, facts)));
    return { ...kept, ...Object.fromEntries(mine) };
  }
  /**
   * For an open editor, which is changed instead of the file: what goes in it for the whole text `text`. The map gets the rest on its own;
   * should the editor never be saved, that rest no longer fits the file, whose text then counts as the user's.
   */
  edited(path: string, text: string): string {
    const card = this.on ? this.cardAt(path) : undefined;
    if (!card || this.maps.get(card.mapPath)?.readOnly) return text;
    const { note, props } = splitNote(withUsersSummary(path, text));
    if (canSplit(text)) this.queue(card, changeOf(this.propsOf(card), props));
    if (this.pending.get(card.mapPath)?.size) this.flushSoon(card.mapPath);
    return this.placed(path, note);
  }

  /** `change` sees and returns the text as {@link read} gives it. */
  async write(file: TFile, change: (content: string) => string): Promise<string> {
    await this.look();
    if (this.mayBeMap(file)) return this.writeMap(file, change);
    let result = "";
    // Told when its turn comes: until then the note may have left its map.
    let card: Card | undefined;
    let written: string | undefined;
    let undo: CardChange | undefined;
    try {
      await this.process(
        file,
        raw => {
          card = this.maps.size ? this.cardAt(file.path) : undefined;
          if (!card || this.maps.get(card.mapPath)?.readOnly) {
            const now = card ? joinNote(raw, this.propsFor(card, raw)) : raw;
            card = undefined;
            result = change(now);
            return result === now ? raw : result;
          }
          const before = this.propsOf(card);
          const now = readNoteText(raw, this.propsFor(card, raw));
          this.now = { path: file.path, text: now, raw };
          try {
            result = this.settled(file.path, change(now), now);
          } finally {
            this.now = null;
          }
          if (result === now && !this.entered.has(file.path)) return raw;
          this.entered.delete(file.path);
          // The user took the properties out, or a file without them arrived first: the map's line is all there is of them.
          if (!canSplit(raw) || !canSplit(result)) {
            const { note, props } = splitNote(result);
            const whole = joinNote(note, props);
            result = readNoteText(whole, this.propsFor(card, whole));
            return whole;
          }
          const { note, props } = splitNote(result);
          undo = changeOf(props, before);
          this.queue(card, changeOf(before, props));
          written = note;
          return note;
        },
        change
      );
    } catch (error) {
      // An error after the file was written: what left the note is still on its way to the map.
      const stands = undo && (await this.app.vault.read(file).catch(() => null)) === written;
      if (card && undo && !stands) this.queue(card, undo);
      throw error;
    }
    if (written !== undefined) this.moved.delete(file.path);
    // Also when this write changes none: an earlier one may have reached its note only.
    if (card && this.pending.get(card.mapPath)?.size) await this.flush(card.mapPath);
    return result;
  }
  /** What the file of a note holds, for a text of it as the program reads it: for who measures places in the file. */
  inFile(path: string, text: string): string {
    if (this.now?.path === path && this.now.text === text) return this.now.raw;
    const card = this.on ? this.cardAt(path) : undefined;
    return card && !this.maps.get(card.mapPath)?.readOnly ? splitNote(text).note : text;
  }
  /** What a write of `text` leaves behind, for who compares with it later; `was` is the text it was made from. */
  settled(path: string, text: string, was?: string): string {
    const card = text === was ? undefined : this.cardAt(path);
    // A map that was given back to its notes, or cannot be written now: the note stays as it is written.
    if (!card || this.maps.get(card.mapPath)?.readOnly) return text;
    return this.placed(path, settledNote(withUsersSummary(path, text, was), was));
  }

  /** Has `change` wait for the next write of the map file. */
  private queue({ mapPath, id }: Card, change: CardChange): void {
    if (!Object.keys(change).length) return;
    const cards = this.pending.get(mapPath) ?? new Map<string, CardChange>();
    cards.set(id, { ...cards.get(id), ...change });
    this.pending.set(mapPath, cards);
  }

  /** Writes what waits for a map file. Callers that come while a write is under way share the next one. */
  private flush(mapPath: string): Promise<void> {
    const last = this.flushes.get(mapPath);
    if (last && !last.started) return last.done;
    const turn = { started: false, done: Promise.resolve() };
    turn.done = (last?.done ?? Promise.resolve())
      .catch(() => undefined)
      .then(async () => {
        turn.started = true;
        await this.flushNow(mapPath);
      })
      .finally(() => {
        if (this.flushes.get(mapPath) === turn) this.flushes.delete(mapPath);
      });
    this.flushes.set(mapPath, turn);
    return turn.done;
  }

  private flushSoon(mapPath: string): void {
    void this.flush(mapPath).catch(error => this.failed?.(mapPath, error));
  }

  private async flushNow(mapPath: string): Promise<void> {
    for (let attempt = 1; this.pending.get(mapPath)?.size; attempt++) {
      const file = this.app.vault.getAbstractFileByPath(mapPath);
      // The map is gone: the notes say it themselves.
      if (!(file instanceof TFile)) {
        await this.putBack(this.takePending(mapPath));
        return;
      }
      try {
        await this.writeMap(file, content => content);
        return;
      } catch (error) {
        if (attempt >= TRIES) throw error;
      }
    }
  }

  /**
   * Any write of a map file. The card data in it is this store's alone: whatever text `change` makes, the data stays as it is now, plus
   * what waits to be written. A map that lost its block to an older file gets it back here, with the write that comes anyway.
   */
  private async writeMap(file: TFile, change: (content: string) => string): Promise<string> {
    const from = file.path;
    const broken = this.maps.get(from)?.readOnly ? await this.keptDamaged(file) : null;
    let sent: ReadonlyMap<string, CardChange> = new Map();
    let leaving: Leaver[] = [];
    let orphans: Leaver[] = [];
    let swapped: Leaver[] = [];
    let text = "";
    const made = (content: string): string => {
      const mapPath = this.maps.has(file.path) ? file.path : from;
      const known = this.maps.get(mapPath);
      const held = readCardData(content);
      text = change(content);
      // Not known, as nobody could read which cards it has: what it says about them stays all the same.
      if (!known) return held.state === "whole" && text !== content ? (text = keepingCardData(content, text)) : text;
      if (known.readOnly || held.state === "damaged") {
        if (text === content) return text;
        // Only the map's own part could not be read: what puts it right brings older card data along.
        if (held.state === "whole") text = keepingCardData(content, text);
        else if (content === broken)
          text = keepingCardData(withLostData(withoutCardBlock(content), known), withoutCardBlock(text));
        return text;
      }
      if (held.state === "none" && known.round <= putBackRound(content)) {
        // Another computer gave all data back to the notes: what was on its way here goes there too.
        orphans = this.takePending(mapPath);
        return text;
      }
      const base = held.state === "none" ? withLostData(content, known) : content;
      sent = new Map(this.pending.get(file.path) ?? this.pending.get(mapPath));
      if (text !== content || base !== content) text = keepingCardData(base, text);
      text = writeCardData(text, sent);
      // Who takes a card off the map gives its data back first (`giveBack`). For who does not: the line stays until its note has it.
      leaving = text === content ? [] : this.leavers(content, text, mapPath);
      // The line of a card that got another note is that note's from now on.
      swapped = leaving.filter(({ id }) => mapCards(text).nodes.some(node => node.id === id));
      if (swapped.length)
        text = writeCardData(text, new Map(swapped.map(({ id, props }) => [id, changeOf(props, {})])));
      return text;
    };
    await this.process(
      file,
      raw => {
        const content = this.mapFiles?.heal(file.path, raw) ?? raw;
        const next = made(content);
        if (this.keeps(from) && next !== content) this.followed(file.path, content, next);
        return next;
      },
      change
    );
    // It may have been moved while it was written.
    const mapPath = file.path;
    if (mapPath !== from) this.forget(from);
    for (const path of new Set([from, mapPath])) this.sent(path, sent);
    this.load(mapPath, text);
    const loaded = this.maps.get(mapPath);
    if (loaded && swapped.length)
      this.maps.set(mapPath, {
        ...loaded,
        pad: new Map([...loaded.pad].filter(([id]) => !swapped.some(item => item.id === id)))
      });
    if (sent.size) {
      const written = [...(this.maps.get(mapPath)?.ids ?? [])].flatMap(([path, id]) => (sent.has(id) ? path : []));
      this.changed?.(written.map(path => this.nowAt(path)));
    }
    await this.putBack(orphans);
    for (const { id, props } of await this.putBack(leaving))
      if (readCardData(text).cards.has(id)) this.queue({ mapPath, id }, changeOf(props, {}));
    if (leaving.length && this.pending.get(mapPath)?.size) this.flushSoon(mapPath);
    return text;
  }

  /** Notes which cards a write of a map file put on it, and which got another path: Obsidian may still be changing links to those. */
  private followed(mapPath: string, before: string, after: string): void {
    const was = new Map(mapCards(before).nodes.map(node => [node.id, node.path]));
    const renamed: [string, string][] = [];
    for (const { id, path } of mapCards(after).nodes) {
      const old = was.get(id);
      if (old === undefined) this.entered.add(path);
      else if (old !== path) renamed.push([old, path]);
    }
    const above = cardsAbove(after);
    const earlier = above && cardsAbove(before);
    if (above && earlier)
      for (const { id, path } of mapCards(after).nodes) if (above.get(id) !== earlier.get(id)) this.moved.add(path);
    this.mapFiles?.wrote(mapPath, before, after, renamed);
  }

  /** The text of a map file whose card data is damaged, once a copy of it was kept: only then may it be put right. */
  private async keptDamaged(file: TFile): Promise<string | null> {
    const content = await this.app.vault.read(file);
    if (readCardData(content).state !== "damaged") return null;
    return (await this.keepDamaged?.(content).catch(() => false)) ? content : null;
  }

  /** Cards of `before` that `after` has no more, whose data only the map has. */
  private leavers(before: string, after: string, mapPath: string): Leaver[] {
    const stay = new Map(mapCards(after).nodes.map(node => [node.id, node.path]));
    // The card got another note, which is not this one renamed.
    const swapped = (path: string, now: string): boolean =>
      now !== path && this.moves.get(now) !== path && !!this.app.vault.getAbstractFileByPath(path);
    return mapCards(before)
      .nodes.filter(({ id, path }) => !stay.has(id) || swapped(path, stay.get(id)!))
      .map(({ id, path }) => ({ id, path: this.nowAt(path), props: this.propsOf({ mapPath, id }) }))
      .filter(({ props }) => Object.keys(props).length);
  }
  private nowAt(path: string): string {
    for (const [to, from] of this.moves) if (from === path) return to;
    return path;
  }

  private sent(mapPath: string, sent: ReadonlyMap<string, CardChange>): void {
    const waiting = this.pending.get(mapPath);
    if (!waiting) return;
    for (const [id, change] of sent) {
      if (!waiting.has(id)) continue;
      const rest = Object.entries(waiting.get(id) ?? {}).filter(([key, value]) => change[key] !== value);
      if (rest.length) waiting.set(id, Object.fromEntries(rest));
      else waiting.delete(id);
    }
    if (!waiting.size) this.pending.delete(mapPath);
  }

  private takePending(mapPath: string): Leaver[] {
    const paths = new Map([...(this.maps.get(mapPath)?.ids ?? [])].map(([path, id]) => [id, path]));
    const cards = [...(this.pending.get(mapPath)?.keys() ?? [])].flatMap(id => {
      const path = paths.get(id);
      return path === undefined ? [] : { id, path: this.nowAt(path), props: this.propsOf({ mapPath, id }) };
    });
    this.pending.delete(mapPath);
    return cards;
  }
  /** Gives notes what only their map had; returns those that have it now. One that cannot be written does not keep it from the others. */
  private async putBack(cards: readonly Leaver[]): Promise<Leaver[]> {
    const done: Leaver[] = [];
    for (const card of cards) {
      const file = this.app.vault.getAbstractFileByPath(card.path);
      if (!(file instanceof TFile)) continue;
      try {
        let given = false;
        await this.process(file, raw => {
          given = hasProperties(raw);
          return joinNote(raw, card.props);
        });
        if (given) done.push(card);
      } catch (error) {
        this.failed?.(card.path, error);
      }
    }
    return done;
  }

  /**
   * Before a note leaves its map (removed, moved to another map, put in the trash): the note gets everything the map keeps of it, and
   * then the map lets go. For a folder or a map file: every card in it, or on it.
   */
  async giveBack(item: { path: string }): Promise<void> {
    await this.look();
    const cards = [...this.byNote].filter(
      ([path, card]) => path === item.path || path.startsWith(`${item.path}/`) || card.mapPath === item.path
    );
    const moved = this.byNote.has(item.path) ? undefined : this.cardAt(item.path);
    if (moved) cards.push([item.path, moved]);
    const maps = new Set<string>();
    const gave: [path: string, card: Card, props: CardProps][] = [];
    this.gave.set(item, gave);
    try {
      for (const [path, card] of cards) {
        const file = this.app.vault.getAbstractFileByPath(this.nowAt(path));
        if (!file || this.left.has(file)) continue;
        const props = this.propsOf(card);
        const pad = this.maps.get(card.mapPath)?.pad.has(card.id);
        if (file instanceof TFile && (pad || Object.keys(props).length)) {
          let given: CardProps | undefined;
          await this.process(file, raw => {
            const all = this.propsFor(card, raw);
            given = hasProperties(raw) ? all : undefined;
            // From this moment on it is no card any more: a write that waits for its turn leaves everything in it.
            this.left.add(file);
            return joinNote(raw, all);
          });
          if (!given) continue;
          gave.push([path, card, given]);
          this.queue(card, changeOf(given, {}));
          maps.add(card.mapPath);
        } else this.left.add(file);
      }
      for (const mapPath of maps) await this.flush(mapPath);
    } catch (error) {
      await this.stays(item);
      throw error;
    }
  }
  /** The note stays after all: what was to take it away did not work. The map has its data again, and the note lets go of it. */
  async stays(item: { path: string }): Promise<void> {
    const ofMap = [...this.byNote].flatMap(([path, card]) => (card.mapPath === item.path ? path : []));
    const paths = [item.path, ...this.notesUnder(item.path), ...ofMap];
    for (const path of paths) {
      const file = this.app.vault.getAbstractFileByPath(this.nowAt(path));
      if (file) this.left.delete(file);
    }
    try {
      await this.look();
      // Not from the notes alone: a `status` of the user's own stands there in the place of the program's.
      const maps = new Set<string>();
      for (const [path, card, props] of this.gave.get(item) ?? []) {
        if (this.cardAt(this.nowAt(path))?.id !== card.id || !this.takes(card.mapPath)) continue;
        this.queue(card, props);
        maps.add(card.mapPath);
      }
      this.gave.delete(item);
      for (const mapPath of maps) await this.settle(mapPath);
      await this.letGo([...new Set(paths)]);
    } catch (error) {
      // Each card reads the same either way; what went wrong before is what the caller has to tell.
      this.failed?.(item.path, error);
    }
  }

  /**
   * The map at `path` is to be shown and nothing was looked at yet: it and its cards can be read right after this, while the other maps
   * of the vault are still to come. Only read: a write waits for all of them, as another map may have the data of one of these cards.
   */
  async lookFirst(path: string): Promise<void> {
    if (!this.on || this.lookedAll || this.shownFirst.has(path)) return;
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile) || !this.mayBeMap(file)) return;
    await readAhead(this.app, file, true);
    const content = await this.app.vault.cachedRead(file);
    await this.lookAt(path, content);
    if (this.lookedAll) return;
    this.shownFirst.set(path, path);
    for (const node of mapCards(content).nodes) this.shownFirst.set(node.path, path);
  }

  /** Reads the map files that changed since the last time. */
  private async look(): Promise<void> {
    if (!this.looking) for (const path of this.unread.splice(0)) this.touch(path);
    while (this.looking || !this.touched || this.touched.size) {
      this.looking ??= this.lookNow().finally(() => {
        this.looking = null;
      });
      await this.looking;
    }
  }
  private async lookNow(): Promise<void> {
    const paths = [...(this.touched ?? this.app.vault.getMarkdownFiles().map(file => file.path))];
    this.touched = new Set();
    // At a start these are all the maps of the vault, and a file not read since the computer has it may take a second. So they are read
    // some at a time, and taken over one after the other, in the order of `paths`: of two maps with the same note, the last one has it.
    const texts = await mapPool(paths, NOTE_READS, async path => {
      const file = this.app.vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile) || !this.mayBeMap(file)) return null;
      return readOneOfMany(this.app, file).catch(() => null);
    });
    for (const [index, path] of paths.entries()) {
      try {
        await this.lookAt(path, this.touched.has(path) ? null : texts[index]);
      } catch {
        // Tried again with the next read or write; the other maps are not held up by it.
        this.unread.push(path);
      }
    }
    this.lookedAll = true;
    // Another map has the data of these: they were shown without it.
    const others = [...this.shownFirst]
      .filter(([note, mapPath]) => (this.byNote.get(note)?.mapPath ?? mapPath) !== mapPath)
      .map(([note]) => note);
    this.shownFirst.clear();
    if (others.length) this.changed?.(others);
  }
  /** `text` is what the file held a moment ago; one that changed since is in `touched` and looked at again. */
  private async lookAt(path: string, text: string | null): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(path);
    const known = this.maps.get(path);
    if (!(file instanceof TFile)) {
      // Deleted past VAM: its notes read as before until they are written, which puts back what only the map had.
      if (known) this.maps.set(path, { ...known, readOnly: true, gaveBack: false });
      return;
    }
    if (!this.mayBeMap(file)) {
      if (known) this.forget(path);
      return;
    }
    const content = text ?? (await this.app.vault.cachedRead(file));
    const { id, nodes } = mapCards(content);
    if (id === undefined) {
      // Nobody can tell its cards: as they were, or as the copy has them, only to be read from.
      const spare = known ? null : await this.spare?.(path);
      if (spare) this.load(path, spare);
      const map = this.maps.get(path);
      if (map) this.maps.set(path, { ...map, readOnly: true, gaveBack: false });
      return;
    }
    const { state, cards } = readCardData(content);
    const lacks = state !== "whole" || nodes.some(node => !cards.has(node.id));
    const remembered = known?.id === id;
    const spare = lacks && !remembered ? await this.spare?.(path) : null;
    this.load(path, content, spare ? { ...readCardData(spare), id: mapCards(spare).id } : undefined);
  }
  private mayBeMap(file: TFile): boolean {
    if (this.maps.has(file.path) || isMarkedMap(this.app, file)) return true;
    // Not indexed yet: its name tells, and the index says it again when it is done.
    return file.name === "Map.md" && !this.app.metadataCache.getFileCache(file);
  }

  /**
   * Takes over what a map file holds. What it lacks of its cards comes from what was known of the same map, or else from a copy; it is
   * only read from: nothing is written because of it.
   */
  private load(path: string, content: string, spare?: Kept): void {
    const known = this.maps.get(path);
    const held = readCardData(content);
    if (held.state === "none" && !known && !spare) return;
    const { id, nodes } = mapCards(content);
    // Another map that was at this place says nothing about this one.
    const earlier = [known, spare].find(kept => kept?.id !== undefined && kept.id === id);
    // Of a file that was gone or could not be read, nobody knows which cards it had.
    const before = known?.readOnly ? undefined : known?.ids;
    this.forget(path);
    let { cards, round } = held;
    let readOnly = held.state === "damaged";
    let gaveBack = false;
    let pad: KeptMap["pad"] = new Map();
    if (earlier) {
      const all = new Map([...((earlier as Partial<KeptMap>).pad ?? []), ...earlier.cards]);
      if (held.state === "none") {
        round = earlier.round;
        // Given back to the notes by the user, maybe on another computer whose notes are not here yet.
        readOnly = gaveBack = round <= putBackRound(content);
        if (readOnly) pad = all;
        else cards = new Map(all);
      } else if (held.state === "damaged") cards = new Map([...all, ...cards]);
      else pad = new Map([...all].filter(([card]) => !cards.has(card) && nodes.some(node => node.id === card)));
    } else if (held.state === "none") return;
    const ids = new Map(nodes.map(node => [node.path, node.id]));
    this.maps.set(path, { id, ids, round, readOnly, gaveBack, cards, pad, above: cardsAbove(content) });
    for (const [notePath, card] of ids) {
      const other = this.byNote.get(notePath);
      // The same map at its old place, before it was moved.
      if (other && !this.app.vault.getAbstractFileByPath(other.mapPath)) this.maps.delete(other.mapPath);
      this.byNote.set(notePath, { mapPath: path, id: card });
      this.moves.delete(notePath);
      const file = before?.has(notePath) ? null : this.app.vault.getAbstractFileByPath(notePath);
      if (file) this.left.delete(file);
    }
  }
  private forget(path: string): void {
    for (const notePath of this.maps.get(path)?.ids.keys() ?? [])
      if (this.byNote.get(notePath)?.mapPath === path) this.byNote.delete(notePath);
    this.maps.delete(path);
  }
}

/** The file with the data the store knows of it, for one that lost its own. */
function withLostData(content: string, { cards, round }: KeptMap): string {
  return writeCardData(withCardBlock(content, round), cards);
}

/** Up to which round a map was put back to the old way by the user. */
export function putBackRound(content: string): number {
  try {
    return Number(frontmatter(content)[PUT_BACK_KEY]) || 0;
  } catch {
    return 0;
  }
}

/** The files a move or a removal touches, whatever the vault hands over. */
export const isVaultItem = (item: unknown): item is TFile | TFolder => item instanceof TFile || item instanceof TFolder;

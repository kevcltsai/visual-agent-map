import { TFile, TFolder, type App } from "obsidian";
import {
  changedProps,
  changeOf,
  joinNote,
  keepingCardData,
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
import { isMarkedMap } from "./map-file-in";
import { frontmatter } from "./repository-frontmatter";

/** In a map file that was put back to the old way: the {@link CardData.round} whose data went back to the notes. */
export const PUT_BACK_KEY = "agent-map-cards-back";

/** The card data of a copy of a map file, for a map whose own was overwritten by an older file (Sync). */
export type SpareCards = (mapPath: string) => Promise<string | null>;

interface KeptMap {
  /** Card id by the path of its note. */
  ids: ReadonlyMap<string, string>;
  cards: ReadonlyMap<string, CardProps>;
  round: number;
  /** The file cannot take data: its block is damaged, or the file is gone. What is written stays in the notes. */
  readOnly: boolean;
}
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

function readMapBlock(content: string): { id?: unknown; nodes?: unknown } {
  const block = /```agent-map\s*\n([\s\S]*?)\n```/.exec(content)?.[1];
  try {
    return (JSON.parse(block ?? "") as { id?: unknown; nodes?: unknown } | null) ?? {};
  } catch {
    return {};
  }
}
const mapIdOf = (content: string): unknown => readMapBlock(content).id;
function nodesOf(content: string): { id: string; path: string }[] {
  const { nodes } = readMapBlock(content);
  return Array.isArray(nodes)
    ? (nodes as { id?: unknown; path?: unknown }[]).filter(
        (node): node is { id: string; path: string } => typeof node?.id === "string" && typeof node.path === "string"
      )
    : [];
}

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
  /** The write whose change is running now: the text it was given, and the file's own. */
  private now: { path: string; text: string; raw: string } | null = null;
  /** Files to look at again; null: all of them. */
  private touched: Set<string> | null = null;
  private looking: Promise<void> | null = null;
  spare?: SpareCards;
  /** Keeps the text of a map file whose card data is damaged, before it is put right. False: it could not. */
  keepDamaged?: (content: string) => Promise<boolean>;
  /** The data of these notes was written, which their own files may not show. */
  changed?: (paths: string[]) => void;
  failed?: (mapPath: string, error: unknown) => void;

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
  touch(path: string): void {
    this.touched?.add(path);
  }

  renamed(from: string, to: string): void {
    this.touch(from);
    this.touch(to);
    const waiting = this.pending.get(from);
    if (waiting) {
      this.pending.delete(from);
      this.pending.set(to, waiting);
    }
    const first = this.moves.get(from) ?? from;
    this.moves.delete(from);
    const file = this.app.vault.getAbstractFileByPath(to);
    if (this.byNote.has(to)) {
      if (file) this.left.delete(file);
    } else if (first !== to && !(file && this.left.has(file))) this.moves.set(to, first);
  }

  /** The files at or under `path` this store knows of. */
  notesUnder(path: string): string[] {
    const known = [...this.maps.keys(), ...this.byNote.keys(), ...this.moves.keys()];
    return known.filter(item => item === path || item.startsWith(`${path}/`));
  }
  /** Whether the map at `path` keeps its own data. */
  async keeps(path: string): Promise<boolean> {
    if (!this.on) return false;
    await this.look();
    return this.maps.has(path);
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

  /** The text of a file as the program reads it. `raw` reads the file itself. */
  async read(file: TFile, raw: () => Promise<string>): Promise<string> {
    await this.look();
    return this.maps.size ? this.joined(file.path, await raw()) : raw();
  }
  /** What the note at `path` reads as when its file, or an open editor, holds `text`. */
  joined(path: string, text: string): string {
    const card = this.cardAt(path);
    if (!card) return text;
    const props = this.propsOf(card);
    return this.maps.get(card.mapPath)?.readOnly ? joinNote(text, props) : readNoteText(text, props);
  }

  stamp(path: string): string {
    const card = this.on ? this.cardAt(path) : undefined;
    return card ? JSON.stringify(this.propsOf(card)) : "";
  }
  properties(path: string): Record<string, unknown> | undefined {
    const card = this.on ? this.cardAt(path) : undefined;
    return card && frontmatter(joinNote("---\n---\n", this.propsOf(card)));
  }
  /**
   * For an open editor, which is changed instead of the file: what goes in it for the whole text `text`. The map gets the rest on its own;
   * should the editor never be saved, that rest no longer fits the file, whose text then counts as the user's.
   */
  edited(path: string, text: string): string {
    const card = this.on ? this.cardAt(path) : undefined;
    if (!card || this.maps.get(card.mapPath)?.readOnly) return text;
    const { note, props } = splitNote(text);
    this.note(card, changeOf(this.propsOf(card), props));
    if (this.pending.get(card.mapPath)?.size)
      void this.flush(card.mapPath).catch(error => this.failed?.(card.mapPath, error));
    return note;
  }

  /** `change` sees and returns the text as {@link read} gives it. */
  async write(file: TFile, change: (content: string) => string): Promise<string> {
    await this.look();
    if (this.maps.has(file.path)) return this.writeMap(file, change);
    const card = this.maps.size ? this.cardAt(file.path) : undefined;
    if (!card || this.maps.get(card.mapPath)?.readOnly) {
      const kept = card && this.propsOf(card);
      let text = "";
      await this.process(
        file,
        raw => {
          const now = joinNote(raw, kept);
          text = change(now);
          return text === now ? raw : text;
        },
        change
      );
      return text;
    }
    let result = "";
    let written: string | undefined;
    let undo: CardChange | undefined;
    try {
      await this.process(file, raw => {
        const before = this.propsOf(card);
        const now = readNoteText(raw, before);
        this.now = { path: file.path, text: now, raw };
        try {
          result = settledNote(change(now));
        } finally {
          this.now = null;
        }
        if (result === now) return raw;
        const { note, props } = splitNote(result);
        undo = changeOf(props, before);
        this.note(card, changeOf(before, props));
        written = note;
        return note;
      });
    } catch (error) {
      // An error after the file was written: what left the note is still on its way to the map.
      const stands = undo && (await this.app.vault.read(file).catch(() => null)) === written;
      if (undo && !stands) this.note(card, undo);
      throw error;
    }
    // Also when this write changes none: an earlier one may have reached its note only.
    if (!this.pending.get(card.mapPath)?.size) return result;
    if (this.maps.has(card.mapPath)) await this.flush(card.mapPath);
    else {
      // The map stopped keeping data while the note was written: the note says it itself.
      this.pending.delete(card.mapPath);
      await this.putInto(file.path, splitNote(result).props);
    }
    return result;
  }
  /** What the file of a note holds, for a text of it as the program reads it: for who measures places in the file. */
  inFile(path: string, text: string): string {
    if (this.now?.path === path && this.now.text === text) return this.now.raw;
    const card = this.on ? this.cardAt(path) : undefined;
    return card && !this.maps.get(card.mapPath)?.readOnly ? splitNote(text).note : text;
  }
  /** A guard outside this store sees the text a write leaves behind, not the one it was given. */
  settled(path: string, text: string): string {
    return this.cardAt(path) ? settledNote(text) : text;
  }

  private note({ mapPath, id }: Card, change: CardChange): void {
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

  private async flushNow(mapPath: string): Promise<void> {
    for (let attempt = 1; this.pending.get(mapPath)?.size; attempt++) {
      const file = this.app.vault.getAbstractFileByPath(mapPath);
      if (!(file instanceof TFile)) return;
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
    const mapPath = file.path;
    const broken = this.maps.get(mapPath)?.readOnly ? await this.keptDamaged(file) : null;
    let sent: Map<string, CardChange> | undefined;
    let left: Leaver[] = [];
    let text = "";
    await this.process(
      file,
      content => {
        const known = this.maps.get(mapPath);
        const held = readCardData(content);
        text = change(content);
        if (!known) return text;
        if (known.readOnly || held.state === "damaged") {
          if (content !== broken || text === content) return text;
          text = keepingCardData(withLostData(withoutCardBlock(content), known), withoutCardBlock(text));
          return text;
        }
        const base = held.state === "none" ? withLostData(content, known) : content;
        sent = new Map(this.pending.get(mapPath));
        text = writeCardData(keepingCardData(base, text), sent);
        left = this.leavers(content, text, mapPath);
        if (left.length) text = writeCardData(text, new Map(left.map(({ id, props }) => [id, changeOf(props, {})])));
        return text;
      },
      change
    );
    if (sent) this.sent(mapPath, sent);
    this.load(mapPath, text);
    if (sent?.size) {
      const written = [...(this.maps.get(mapPath)?.ids ?? [])].flatMap(([path, id]) => (sent!.has(id) ? path : []));
      this.changed?.(written.map(path => this.nowAt(path)));
    }
    // Safety net: whoever takes a card off the map gives its data back first (see `giveBack`).
    for (const { path, props } of left) await this.putInto(path, props);
    return text;
  }

  /** The text of a map file whose card data is damaged, once a copy of it was kept: only then may it be put right. */
  private async keptDamaged(file: TFile): Promise<string | null> {
    const content = await this.app.vault.read(file);
    if (readCardData(content).state !== "damaged") return null;
    return (await this.keepDamaged?.(content).catch(() => false)) ? content : null;
  }

  /** Cards of `before` that `after` has no more, whose data only the map has. */
  private leavers(before: string, after: string, mapPath: string): Leaver[] {
    const stay = new Map(nodesOf(after).map(node => [node.id, node.path]));
    // The card got another note, which is not this one renamed.
    const swapped = (path: string, now: string): boolean =>
      now !== path && this.moves.get(now) !== path && !!this.app.vault.getAbstractFileByPath(path);
    return nodesOf(before)
      .filter(({ id, path }) => !stay.has(id) || swapped(path, stay.get(id)!))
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
      const rest = Object.entries(waiting.get(id) ?? {}).filter(([key, value]) => change[key] !== value);
      if (rest.length) waiting.set(id, Object.fromEntries(rest));
      else waiting.delete(id);
    }
    if (!waiting.size) this.pending.delete(mapPath);
  }

  private async putInto(path: string, props: CardProps): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) await this.process(file, raw => joinNote(raw, props));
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
    for (const [path, card] of cards) {
      const props = this.propsOf(card);
      if (!Object.keys(props).length) continue;
      await this.putInto(this.nowAt(path), props);
      this.note(card, changeOf(props, {}));
      maps.add(card.mapPath);
    }
    for (const mapPath of maps) await this.flush(mapPath);
    this.eachFile(cards, file => this.left.add(file));
  }
  /** The note stays after all: what was to take it away did not work. */
  stays(item: { path: string }): void {
    this.eachFile(
      [item.path, ...this.notesUnder(item.path)].map(path => [path]),
      file => this.left.delete(file)
    );
  }
  private eachFile(cards: readonly (readonly [string, ...unknown[]])[], use: (file: object) => void): void {
    for (const [path] of cards) {
      const file = this.app.vault.getAbstractFileByPath(this.nowAt(path));
      if (file) use(file);
    }
  }

  /** Reads the map files that changed since the last time. */
  private async look(): Promise<void> {
    while (this.looking || !this.touched || this.touched.size) {
      this.looking ??= this.lookNow().finally(() => {
        this.looking = null;
      });
      await this.looking;
    }
  }
  private async lookNow(): Promise<void> {
    const paths = this.touched ?? this.app.vault.getMarkdownFiles().map(file => file.path);
    this.touched = new Set();
    for (const path of paths) {
      const file = this.app.vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) {
        // Deleted past VAM: its notes read as before until they are written, which puts back what only the map had.
        const map = this.maps.get(path);
        if (map) this.maps.set(path, { ...map, readOnly: true });
        continue;
      }
      if (!this.mayBeMap(file)) {
        if (this.maps.has(path)) this.forget(path);
        continue;
      }
      const content = await this.app.vault.cachedRead(file);
      if (mapIdOf(content) === undefined) {
        // Nobody can tell its cards: as they were, or as the copy has them, only to be read from.
        const known = this.maps.get(path);
        const spare = known ? null : await this.spare?.(path);
        if (spare) this.load(path, spare);
        const map = this.maps.get(path);
        if (map) this.maps.set(path, { ...map, readOnly: true });
        continue;
      }
      this.load(path, readCardData(content).state === "whole" ? content : await this.withSpare(path, content));
    }
  }
  private mayBeMap(file: TFile): boolean {
    if (this.maps.has(file.path) || isMarkedMap(this.app, file)) return true;
    // Not indexed yet: its name tells, and the index says it again when it is done.
    return file.name === "Map.md" && !this.app.metadataCache.getFileCache(file);
  }

  /** The text with the data of a copy under it, only to be read from: nothing is written because of it. */
  private async withSpare(path: string, content: string): Promise<string> {
    const spare = await this.spare?.(path);
    if (!spare) return content;
    const kept = readCardData(spare);
    // A copy of another map that was at this place says nothing about this one.
    if (kept.state !== "whole" || kept.round <= putBackRound(content) || mapIdOf(spare) !== mapIdOf(content))
      return content;
    const held = readCardData(content);
    if (held.state === "none") return keepingCardData(spare, content);
    this.damaged.set(path, new Map([...kept.cards, ...held.cards]));
    return content;
  }
  /** What a copy has of the cards of a map whose own data is damaged. */
  private readonly damaged = new Map<string, Map<string, CardProps>>();

  private load(path: string, content: string): void {
    const known = this.maps.get(path);
    // Of a file that was gone or could not be read, nobody knows which cards it had.
    const before = known?.readOnly ? undefined : known?.ids;
    this.forget(path);
    const { state, cards, round } = readCardData(content);
    if (state === "none") return;
    const ids = new Map(nodesOf(content).map(node => [node.path, node.id]));
    const readOnly = state === "damaged";
    this.maps.set(path, { ids, round, readOnly, cards: (readOnly && this.damaged.get(path)) || cards });
    if (!readOnly) this.damaged.delete(path);
    for (const [notePath, id] of ids) {
      const other = this.byNote.get(notePath);
      // The same map at its old place, before it was moved.
      if (other && !this.app.vault.getAbstractFileByPath(other.mapPath)) this.maps.delete(other.mapPath);
      this.byNote.set(notePath, { mapPath: path, id });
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

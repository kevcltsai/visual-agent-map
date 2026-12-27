/** One opening of the export window: what is ticked, what a note would say, and the writing of it. It has no part of the screen in it. */
import { basename, posix } from "node:path";
import { splitLinks } from "./compose";
import {
  CardTree,
  changeOf,
  defaultTitle,
  INDEX,
  indexParts,
  noteParts,
  noteText,
  propsOf,
  sameConclusion,
  type NoteScene,
  type NoteWords
} from "./compose";
import { linkName, untouched, updated } from "./compare";
import type { FilePart } from "./clean";
import { fileName, freeName, nameKey } from "./names";
import type { ExportBatch, ExportRecords, ExportStep } from "./records";
import { FIRST_OPTIONS, type ExportCard, type ExportOptions, type NoteParts, type NoteRecord } from "./types";
import { hashOf, recover, takeBack } from "./undo";
import type { VaultFiles } from "./vaults";

/**
 * How a card stands in the vault chosen. "new": never exported there; "gone": not where it was written; "edited": the user changed it;
 * the others are notes nobody touched, by what an export would change.
 */
export type CardState = "new" | "gone" | "edited" | "conclusion" | "text" | "below" | "same" | "options";
export interface ExportSource {
  cards: readonly ExportCard[];
  words: NoteWords;
  mapTitle: string;
  /** The absolute path of a file that a card shows or links. */
  file(ref: string, card: string): string | undefined;
  /** The card a link in `from`'s note points at. */
  cardAt: (target: string, from: string) => string | undefined;
  today: () => string;
}
export interface Exported {
  added: number;
  updated: number;
  /** The list of notes: made, brought up to date, or left alone because the user changed it. */
  index: "made" | "updated" | "edited" | "none";
  /** What to open: the list when there is a new one, else the first note written. */
  first: string;
  batch: ExportBatch;
}
interface Known {
  record: NoteRecord;
  status: "clean" | "edited" | "gone";
  now: string | undefined;
}

/** An export that did not come out. `left`: how many notes stayed because the user had just changed them; "stuck": not all taken back. */
export class ExportStopped extends Error {
  constructor(
    cause: unknown,
    readonly left: number | "stuck"
  ) {
    super("the export stopped", { cause });
  }
}

export class ExportSession {
  readonly tree: CardTree;
  readonly rows: readonly { id: string; depth: number }[];
  private picked = new Set<string>();
  options: ExportOptions = { ...FIRST_OPTIONS };
  folder = "";
  /** The user wants the note that lists the others. */
  withIndex = true;
  vault: VaultFiles | undefined;
  /** What every row asks for again and again; gone with the next change. */
  private nameList: Map<string, string> | undefined;
  private noteList: Set<string> | undefined;
  /** The titles the user typed. */
  private readonly typed = new Map<string, string>();
  private known = new Map<string, Known>();
  private renamed = new Map<string, string>();
  constructor(
    private readonly source: ExportSource,
    private readonly records: ExportRecords,
    /** The card it was opened from; null: the whole map. */
    readonly top: string | null
  ) {
    this.tree = new CardTree(source.cards);
    this.rows = this.tree.rows(top);
  }

  /** Goes to a vault (undefined: none chosen). An export that was cut off is taken back first. */
  async useVault(vault: VaultFiles | undefined): Promise<void> {
    if (vault && this.records.pending(vault.place.root).length) {
      await this.records.alone(() => recover(this.records, vault.place.root));
      await vault.scan();
    }
    this.vault = vault;
    await this.look();
  }
  private async look(): Promise<void> {
    this.known = new Map();
    this.renamed = new Map();
    this.changed();
    const { vault } = this;
    if (!vault) return;
    for (const record of Object.values(this.records.of(vault.place.root))) {
      const now = await vault.read(record.path);
      const status =
        now === undefined ? "gone" : untouched(record.text, now, record.titled, vault.leadsTo) ? "clean" : "edited";
      this.known.set(record.id, { record, now, status });
      if (now === undefined) continue;
      const was = splitLinks(record.text).targets;
      const is = splitLinks(now).targets;
      if (was.length === is.length)
        was.forEach((target, at) => {
          if (target !== is[at] && !vault.leadsTo(target) && vault.leadsTo(is[at]))
            this.renamed.set(linkName(target), linkName(is[at]));
        });
    }
  }

  private changed(): void {
    this.nameList = undefined;
    this.noteList = undefined;
  }
  isPicked(id: string): boolean {
    return this.picked.has(id);
  }
  get count(): number {
    return this.picked.size;
  }
  pick(id: string, on: boolean): void {
    if (on) this.picked.add(id);
    else this.picked.delete(id);
    this.changed();
  }
  pickAll(on: boolean): void {
    this.picked = new Set(on ? this.rows.map(row => row.id) : []);
    this.changed();
  }

  /** What is ticked before the user ticks anything. From the whole map: only notes written before that are out of date. */
  tickFirst(): void {
    const first = new Set<string>();
    this.picked = new Set();
    this.changed();
    for (const { id } of this.rows) {
      const state = this.state(id);
      const fresh = state === "new" && this.top !== null && (id === this.top || this.tree.hasBody(id));
      if (fresh || state === "conclusion" || state === "text" || state === "below") first.add(id);
    }
    this.picked = first;
    this.changed();
  }

  recordOf(id: string): NoteRecord | undefined {
    return this.known.get(id)?.record;
  }
  /** The name of the note a card has there now; undefined when it can't be linked to. */
  private noteThere(id: string): string | undefined {
    const record = this.known.get(id)?.record;
    if (!record || !this.vault) return undefined;
    const name = basename(record.path, ".md");
    if (this.vault.hasNote(name)) return name;
    const renamed = this.renamed.get(name);
    return renamed !== undefined && this.vault.hasNote(renamed) ? renamed : undefined;
  }
  /** The cards with a note in that vault after an export: the ticked ones and those written before. */
  private notes(): ReadonlySet<string> {
    if (this.noteList) return this.noteList;
    const notes = new Set(this.picked);
    for (const id of this.known.keys()) if (this.tree.cards.has(id) && this.noteThere(id) !== undefined) notes.add(id);
    return (this.noteList = notes);
  }
  private writesOver(id: string): boolean {
    return this.known.get(id)?.status === "clean";
  }

  /** An export brings the card's note up to date where it is. */
  staysPut(id: string): boolean {
    return this.writesOver(id);
  }
  /** The note there still has the conclusion the card has now. */
  sameWords(id: string): boolean {
    const record = this.known.get(id)?.record;
    return !!record && sameConclusion(record.summary, this.tree.card(id).summary);
  }
  /** What a card without a text says goes into a note above it. One the user changed is not written to. */
  goesAbove(id: string): boolean {
    const notes = [...this.notes()].filter(
      other => this.picked.has(other) || this.known.get(other)?.status === "clean"
    );
    return this.tree.home(id, new Set(notes)) !== null;
  }

  /** The names of the notes that this export makes. Every card of the window gets one, so ticking another never renames a note. */
  names(): ReadonlyMap<string, string> {
    if (this.nameList) return this.nameList;
    const { words, mapTitle } = this.source;
    const taken = this.vault?.taken() ?? new Set<string>();
    const names = new Map<string, string>();
    for (const { id } of this.rows) {
      const record = this.known.get(id)?.record;
      if (this.writesOver(id)) names.set(id, basename(record!.path, ".md"));
      else {
        const wanted = record
          ? `${record.base} ${this.source.today()}`
          : fileName(this.typed.get(id) ?? defaultTitle(this.tree.card(id).title, mapTitle, words)) || id;
        names.set(id, freeName(wanted, taken, ".md"));
      }
    }
    if (!this.writesOver(INDEX)) names.set(INDEX, freeName(fileName(words.index(mapTitle)) || INDEX, taken, ".md"));
    else names.set(INDEX, basename(this.known.get(INDEX)!.record.path, ".md"));
    return (this.nameList = names);
  }
  /** A note's name without the map's name behind it. */
  shortName(name: string): string {
    const map = fileName(this.source.words.titleOf("", this.source.mapTitle));
    return name.endsWith(map) ? name.slice(0, -map.length).trimEnd() : name;
  }
  /** A title of the user's; "" goes back to the card's own. Only for a card that has no note there yet. */
  rename(id: string, title: string): void {
    if (fileName(title)) this.typed.set(id, title);
    else this.typed.delete(id);
    this.changed();
  }

  private scene(names: ReadonlyMap<string, string>, notes: ReadonlySet<string>, file: NoteScene["file"]): NoteScene {
    const { words, cardAt } = this.source;
    const pathOf = (id: string): string => {
      const name = names.get(id);
      if (name !== undefined && (this.picked.has(id) || id === INDEX) && !this.writesOver(id))
        return posix.join(this.folder, `${name}.md`);
      const there = this.noteThere(id);
      return there !== undefined
        ? (this.vault?.pathsOf(`${there}.md`)[0] ?? `${there}.md`)
        : posix.join(this.folder, `${name ?? id}.md`);
    };
    return {
      tree: this.tree,
      words,
      notes,
      cardAt,
      file,
      link: (id, label, from, cell = false) => {
        const path = pathOf(id);
        const shown = label.replace(/[[\]|\n]/g, " ").trim();
        if (this.vault?.markdownLinks)
          return `[${shown}](${addressOf(posix.relative(posix.dirname(pathOf(from)), path))})`;
        const name = basename(path, ".md");
        // Two notes of the user's may have the same name: then the folder goes with it.
        const target = (this.vault?.pathsOf(`${name}.md`).length ?? 0) > 1 ? path.replace(/\.md$/, "") : name;
        return shown === target ? `[[${target}]]` : `[[${target}${cell ? "\\|" : "|"}${shown}]]`;
      }
    };
  }

  /** What an export of the card would write, with the files as `file` says them; and the files it names. */
  private compose(
    id: string,
    file: (part: Omit<FilePart, "kind">, path: string) => string,
    options = this.options,
    names = this.names()
  ): { parts: NoteParts; files: Map<string, string> } {
    const files = new Map<string, string>();
    const known = this.known.get(id);
    const beside =
      known?.status === "edited" ? this.noteThere(id) : known?.status === "clean" ? known.record.beside : undefined;
    const scene = this.scene(names, this.notes(), (ref, label, embed, from, cell) => {
      const path = this.source.file(ref, from);
      if (path === undefined) return undefined;
      files.set(ref, path);
      return file({ ref, label, embed, cell }, path);
    });
    return { parts: noteParts(id, scene, options, known?.record.history, beside), files };
  }

  state(id: string): CardState {
    const known = this.known.get(id);
    if (!known) return "new";
    if (known.status !== "clean") return known.status;
    const { record } = known;
    const card = this.tree.card(id);
    const written = this.compose(
      id,
      ({ ref, label, embed, cell }) => fileLink(ref, label, embed, cell),
      record.options
    );
    const change = changeOf(record, { card, parts: written.parts, files: [...written.files.keys()] });
    if (change !== "none") return change;
    const now = this.compose(id, ({ ref, label, embed, cell }) => fileLink(ref, label, embed, cell));
    return now.parts.main === written.parts.main && now.parts.old === written.parts.old ? "same" : "options";
  }

  /** The note as the preview shows it; its files are still the map's. */
  preview(id: string): { title: string; props: [string, string][]; parts: NoteParts } {
    const names = this.names();
    if (id === INDEX) return { title: names.get(INDEX)!, props: [], parts: this.index(names, this.notes()) };
    const { parts } = this.compose(
      id,
      ({ ref, label, embed, cell }) => fileLink(ref, label, embed, cell),
      undefined,
      names
    );
    return { title: names.get(id)!, props: propsOf(this.tree.card(id), this.source.words), parts };
  }
  private index(names: ReadonlyMap<string, string>, notes: ReadonlySet<string>): NoteParts {
    return indexParts(
      this.scene(names, notes, () => undefined),
      id => (!this.picked.has(id) && this.known.get(id)?.record) || this.tree.card(id)
    );
  }
  /** Two notes or more get one that lists them, unless the user wants none. "edited": the user changed it, so it is left alone. */
  indexState(): "new" | "there" | "edited" | "none" {
    const known = this.known.get(INDEX);
    if (known) return known.status === "clean" ? "there" : known.status === "edited" ? "edited" : "none";
    return this.notes().size > 1 ? "new" : "none";
  }

  /** Writes the ticked cards. It either comes out whole or leaves everything as it was. */
  run(): Promise<Exported> {
    return this.records.alone(() => this.write());
  }
  private async write(): Promise<Exported> {
    const vault = this.vault!;
    // The user may have written in that vault while the window was open.
    await vault.mustBeThere();
    await recover(this.records, vault.place.root);
    await vault.scan();
    await this.look();
    const { words, today } = this.source;
    const ids = this.rows.map(row => row.id).filter(id => this.picked.has(id));
    const names = this.names();
    const batch: ExportBatch = { root: vault.place.root, at: Date.now(), steps: [], folders: [], before: {} };
    const next: Record<string, NoteRecord> = {};
    const copies = new Map<string, { path: string; hash: string; from: string }>();
    const taken = vault.taken();
    for (const name of names.values()) taken.add(nameKey(`${name}.md`));
    const write = (id: string, props: [string, string][], parts: NoteParts, rest: Partial<NoteRecord>): void => {
      const known = this.known.get(id);
      const over = this.writesOver(id);
      const title = names.get(id)!;
      const titled = over ? known!.record.titled : vault.titleInText;
      const path = over ? known!.record.path : posix.join(this.folder, `${title}.md`);
      const text = over ? updated(known!.now!, known!.record, { props, parts }) : noteText(title, titled, props, parts);
      if (over && text !== known!.now)
        batch.steps.push({ kind: "update", path, before: known!.now!, after: text, titled });
      if (!over) batch.steps.push({ kind: "note", path, text });
      batch.before[id] = known?.record ?? null;
      next[id] = {
        ...{
          id,
          path,
          text,
          titled,
          parts,
          props,
          files: {},
          options: { ...this.options },
          author: "ai",
          summary: "",
          history: []
        },
        base: known?.record.base ?? title,
        ...rest
      };
    };
    for (const id of ids) {
      const card = this.tree.card(id);
      const known = this.known.get(id);
      const found = this.compose(id, () => "", undefined, names).files;
      const folder = this.writesOver(id) ? posix.dirname(known!.record.path).replace(/^\.$/, "") : this.folder;
      for (const [ref, from] of found)
        if (!copies.has(from)) copies.set(from, await this.placeOf(from, ref, known?.record, folder, taken));
      const { parts } = this.compose(
        id,
        ({ label, embed, cell }, from) => this.linkTo(copies.get(from)!.path, label, embed, cell, id, names),
        undefined,
        names
      );
      const history = [...(known?.record.history ?? [])];
      if (!history.length || !sameConclusion(history.at(-1)!.summary, card.summary))
        history.push({ date: today(), summary: card.summary });
      write(id, propsOf(card, words), parts, {
        files: Object.fromEntries([...found].map(([ref, from]) => [ref, copies.get(from)!.path])),
        held: Object.fromEntries([...found].map(([ref, from]) => [ref, copies.get(from)!.hash])),
        author: card.author,
        proof: card.proof,
        summary: card.summary,
        history,
        beside:
          known?.status === "edited" ? this.noteThere(id) : known?.status === "clean" ? known.record.beside : undefined
      });
    }
    const added = batch.steps.filter(step => step.kind === "note").length;
    const changed = batch.steps.length - added;
    const wanted = this.withIndex ? this.indexState() : "none";
    if (wanted === "new" || wanted === "there") write(INDEX, [], this.index(names, this.notes()), {});
    const madeIndex = batch.steps.at(-1)?.path === next[INDEX]?.path;
    const files = [...copies.values()].filter(copy => copy.from);
    batch.steps.unshift(...files.map(({ path, hash }): ExportStep => ({ kind: "file", path, hash })));
    // First what is about to happen, then the writing: an export that is cut off is taken back at the next opening.
    batch.folders = await vault.missingFolders(batch.steps.map(step => posix.dirname(step.path)));
    await this.records.setPending(batch);
    let done = 0;
    try {
      for (const step of batch.steps) {
        await vault.makeFolder(posix.dirname(step.path));
        if (step.kind === "file")
          await vault.create(step.path, { copyOf: files.find(copy => copy.path === step.path)!.from });
        else if (step.kind === "note") await vault.create(step.path, step.text);
        else if (!(await vault.replace(step.path, step.before, step.after)))
          throw Object.assign(new Error(`${step.path}: changed just now`), { code: "EEXIST" });
        done++;
      }
      await this.records.commit(vault.place.root, next);
    } catch (error) {
      const left = await takeBack(batch, vault, this.records, done).catch(() => "stuck" as const);
      await this.look().catch(() => undefined);
      throw new ExportStopped(error, left);
    }
    return {
      added,
      updated: changed,
      index:
        wanted === "new"
          ? "made"
          : wanted === "edited"
            ? "edited"
            : wanted === "there" && madeIndex
              ? "updated"
              : "none",
      first: next[wanted === "new" ? INDEX : ids[0]].path,
      batch
    };
  }

  /** Where a file goes: the same one that is there already, else a new one under a free name. `from` "": nothing to copy. */
  private async placeOf(
    from: string,
    ref: string,
    record: NoteRecord | undefined,
    folder: string,
    taken: Set<string>
  ): Promise<{ path: string; hash: string; from: string }> {
    const vault = this.vault!;
    const name = basename(from);
    const hash = await hashOf(from);
    const before = record?.files[ref];
    const renamed = this.renamed.get(linkName(before ?? name));
    const others = renamed === undefined ? [] : vault.pathsOf(renamed);
    // The same picture as last time: the copy there stays the one, also when the user cut it or drew on it.
    if (before !== undefined && record?.held?.[ref] === hash) {
      const path = vault.pathsOf(basename(before)).includes(before) ? before : others[0];
      if (path !== undefined) return { path, hash, from: "" };
    }
    for (const path of [...others, ...vault.pathsOf(name)])
      if (await vault.holds(path, from)) return { path, hash, from: "" };
    const dot = name.lastIndexOf(".");
    const extension = dot > 0 ? name.slice(dot) : "";
    const free = freeName(fileName(dot > 0 ? name.slice(0, dot) : name) || "file", taken, extension);
    return { path: posix.join(vault.attachmentFolder(folder), free + extension), hash, from };
  }
  private linkTo(
    path: string,
    label: string,
    embed: boolean,
    cell: boolean,
    from: string,
    names: ReadonlyMap<string, string>
  ): string {
    const vault = this.vault!;
    if (vault.markdownLinks) {
      const note = this.writesOver(from)
        ? this.known.get(from)!.record.path
        : posix.join(this.folder, `${names.get(from)}.md`);
      return `${embed ? "!" : ""}[${label}](${addressOf(posix.relative(posix.dirname(note), path))})`;
    }
    return fileLink(vault.pathsOf(basename(path)).length > 1 ? path : basename(path), label, embed, cell);
  }
}

const addressOf = (path: string): string =>
  encodeURI(path).replace(/[()#?]/g, char => `%${char.charCodeAt(0).toString(16)}`);
const fileLink = (target: string, label: string, embed: boolean, cell: boolean): string =>
  `${embed ? "!" : ""}[[${target}${label ? `${cell ? "\\|" : "|"}${label.replace(/[[\]\n]/g, " ")}` : ""}]]`;

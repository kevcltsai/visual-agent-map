/**
 * Copies a map, or one branch of it, into a new map of its own: new card ids, new note files, links between the copied notes following
 * the copies. The source is only read. Every text is made ready before anything is written, so the new map can be opened at once and its
 * files written behind it, each of them once (repository.pendingNotes).
 */
import { stringifyYaml, TFile } from "obsidian";
import { splitNote, type CardProps } from "../../../core/card-data";
import { rewriteCopiedLinks, type ResolveLink } from "../../../core/copy-links";
import { copyAttachments, mapAttachmentPaths } from "../../../core/duplicate-attachments";
import { withLegacyRegionHeld } from "../../../core/legacy-ai-card";
import { splitFrontmatter } from "../../../core/link-rewrite";
import { mapFileIn } from "../../../core/map-file-in";
import { mapPool, NOTE_READS } from "../../../core/map-pool";
import type { PendingCopy, PendingNote } from "../../../core/pending-notes";
import { frontmatter } from "../../../core/repository-frontmatter";
import { noteTitle } from "../../../core/repository-note-body";
import { withoutPlaceLines, withParentLink } from "../../../core/repository-note-references";
import { withUsersSummary } from "../../../core/users-summary";
import { foldEntryName, safeName } from "../../../core/repository-names";
import type { MapDocument, MapNode } from "../../../map-model";
import type { Repository } from "../../../repository";
import { translate } from "../../../i18n";
import { startExternalSources } from "../external-sources";
import { branchAsMap, fillCopy } from "./copied-map";

export interface MapCopyOptions {
  /** Only this card and everything below it. */
  rootId?: string;
  /** Leaves the text of the notes behind: titles, summaries and the look of the cards are copied. */
  withoutNotes?: boolean;
  /** Returns once the map can be opened; {@link writeCopiedNotes} then writes the notes. */
  notesLater?: (copy: PendingCopy) => void;
}

/** A free name in the new, empty Notes folder for each title. */
function notePaths(folder: string): (title: string) => string {
  const taken = new Set<string>();
  return title => {
    const base = safeName(title);
    let name = `${base}.md`;
    for (let n = 2; taken.has(foldEntryName(name, true)); n++) name = `${base} ${n}.md`;
    taken.add(foldEntryName(name, true));
    return `${folder}/${name}`;
  };
}

/**
 * How a link reads from a copied note, before Obsidian knows the copies: as Obsidian does, the whole path or a path from the note's
 * folder first, then a bare name, for which the copies in the note's own folder come before any other file.
 */
function resolverWith(repo: Repository, folder: string, copies: readonly string[]): ResolveLink {
  const byPath = new Map(copies.map(path => [path.toLowerCase(), path]));
  const copyAt = (path: string): string | undefined => {
    const key = path.toLowerCase();
    return byPath.get(key) ?? byPath.get(`${key}.md`);
  };
  return (link, from) => {
    if (!link) return undefined;
    if (from.startsWith(`${folder}/`)) {
      const found = link.includes("/")
        ? (copyAt(link.replace(/^\//, "")) ?? copyAt(joined(folder, link)))
        : copyAt(`${folder}/${link}`);
      if (found) return found;
    }
    return repo.app.metadataCache.getFirstLinkpathDest(link, from)?.path;
  };
}
function joined(folder: string, link: string): string {
  const parts = folder.split("/");
  for (const part of link.split("/")) {
    if (part === "..") parts.pop();
    else if (part !== ".") parts.push(part);
  }
  return parts.join("/");
}

/** The note `text` as the note of the card `id` of the map `mapId`. */
function asNoteOf(text: string, title: string, id: string, mapId: string): string {
  const fm = frontmatter(text);
  Object.assign(fm, { "node-id": id, "topic-id": mapId, "agent-map-id": mapId, "topic-state": "active", title });
  // What the original last saw is about the old card ids: the copy starts with no mark.
  delete fm["aligned-to"];
  const body = text.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "").replace(/^# .*$/m, () => `# ${title}`);
  return `---\n${stringifyYaml(fm)}---\n${body}`;
}

export async function copyMap(
  repo: Repository,
  sourcePath: string,
  title: string,
  { rootId, withoutNotes, notesLater }: MapCopyOptions = {}
): Promise<string> {
  const whole = await repo.readMap(sourcePath);
  if (whole.aim) throw new Error(translate(repo.settings.language, "error.duplicate_map_unsupported"));
  const source = rootId ? branchAsMap(whole, rootId) : whole;
  // A card without its note cannot be copied: said before anything is made, so no half a map is left behind.
  for (const node of source.nodes) if (!repo.hasNote(node.path)) repo.file(node.path);
  const root = repo.plannedMapFolder(title);
  const mapPath = `${root}/Map.md`;
  const map: MapDocument = {
    version: 1,
    id: crypto.randomUUID(),
    title,
    nodes: [],
    viewport: { x: 40, y: 40, zoom: 1 }
  };
  const texts = await mapPool(source.nodes, NOTE_READS, node => sourceText(repo, node));
  const copy: PendingCopy = { version: 1, id: crypto.randomUUID(), mapId: map.id, root, files: [], notes: [] };
  const cards = new Map<string, PendingNote>();
  const free = notePaths(`${root}/Notes`);
  source.nodes.forEach((node, index) => {
    const name = noteTitle(texts[index], frontmatter(texts[index]), node.path.split("/").at(-1)!.replace(/\.md$/, ""));
    const card = { id: crypto.randomUUID(), path: free(name), text: "" };
    const text = withoutNotes ? repo.bareNote(node.path, texts[index]) : texts[index];
    card.text = asNoteOf(text, name, card.id, map.id);
    cards.set(node.id, card);
  });
  copy.notes = [...cards.values()];
  let reserved = false;
  try {
    await repo.reserveMapFolder(root);
    reserved = true;
    // The pictures the map holds are copied with it, so the copy keeps them when the original's are deleted.
    const pictures = await copyAttachments(repo.app, root, mapAttachmentPaths(repo.app, source));
    copy.files = pictures.map(pair => pair.to);
    if (!withoutNotes) followCopies(repo, source.nodes, cards, pictures, `${root}/Notes`);
    fillCopy(map, source, cards, new Map(pictures.map(pair => [pair.from, pair.to])));
    // Named here first: the text of a card says which other notes it stands beside.
    repo.pendingNotes.hold(copy);
    const derive = repo.noteDeriver(map, mapPath);
    const data = new Map<string, CardProps>();
    const above = new Map(map.nodes.map(node => [node.id, node.parentId]));
    const paths = new Map(map.nodes.map(node => [node.id, node.path]));
    const linked = repo.cards.linksParents();
    for (const note of copy.notes) {
      note.text = derive(note.path, note.text);
      if (!repo.cards.active) continue;
      const { note: text, props } = splitNote(withUsersSummary(note.path, note.text));
      const parent = linked ? paths.get(above.get(note.id) ?? "") : undefined;
      note.text = withParentLink(withoutPlaceLines(text), parent ?? null, repo.cards.asSet().language);
      data.set(note.id, props);
    }
    await repo.pendingNotes.begin(copy);
    startExternalSources(repo.app, map.id, whole.id);
    await repo.publishMap(root, map, [], { data });
    if (notesLater) notesLater(copy);
    else await writeCopiedNotes(repo, copy);
    return mapPath;
  } catch (error) {
    // Nothing of a failed copy is left: its folder goes to the trash. One it could not take may be another's by now, and stays.
    await repo.pendingNotes.end(copy).catch(() => undefined);
    const folder = repo.app.vault.getAbstractFileByPath(root);
    if (!reserved) await dropUnpublished(repo, copy).catch(() => undefined);
    else if (folder) await repo.app.fileManager.trashFile(folder).catch(() => undefined);
    throw error;
  }
}

function sourceText(repo: Repository, node: MapNode): Promise<string> {
  const held = repo.pendingNotes.text(node.path);
  return held === undefined ? repo.app.vault.cachedRead(repo.file(node.path)) : Promise.resolve(held);
}

/** The links of the copied notes read from the place of the original and written for the copy's, following the copies. */
function followCopies(
  repo: Repository,
  nodes: readonly MapNode[],
  cards: ReadonlyMap<string, PendingNote>,
  pictures: ReadonlyArray<{ from: string; to: string }>,
  folder: string
): void {
  const copies = new Map(pictures.map(pair => [pair.from, pair.to]));
  for (const node of nodes) copies.set(node.path, cards.get(node.id)!.path);
  const resolve = resolverWith(repo, folder, [...copies.values()]);
  for (const node of nodes) {
    const card = cards.get(node.id)!;
    const { head, body } = splitFrontmatter(card.text);
    card.text =
      head +
      withLegacyRegionHeld(
        body,
        held => rewriteCopiedLinks(held, { sourcePath: node.path, newPath: card.path, copies, resolve }).text
      );
  }
}

/** Writes the notes of a copied map that have no file yet. Unloaded in the middle, it stops, and the next start goes on. */
export async function writeCopiedNotes(repo: Repository, copy: PendingCopy): Promise<void> {
  await repo.pendingNotes.writeAll(copy);
  if (copy.notes.some(note => repo.pendingNotes.has(note.path))) return;
  await repo.pendingNotes.end(copy);
}

/**
 * Goes on with the copies an earlier run of Obsidian did not finish. Only a card that is still on its map, and has no note, gets one; a
 * copy that never became a map leaves nothing behind. Runs before anything repairs maps by the notes they lack.
 */
export async function finishCopies(repo: Repository, copies: readonly PendingCopy[]): Promise<void> {
  if (!copies.length) return;
  const maps = await repo.readableMaps();
  for (const copy of copies) {
    const found = maps.find(({ map }) => map.id === copy.mapId);
    if (!found) {
      // A map file that is there but does not read now may be this one: it is asked again at the next start.
      if (mapFileIn(repo.app, copy.root)) continue;
      await dropUnpublished(repo, copy);
      await repo.pendingNotes.end(copy);
      continue;
    }
    const cards = new Map(found.map.nodes.map(node => [node.id, node]));
    const missing: PendingNote[] = [];
    for (const note of copy.notes) {
      const card = cards.get(note.id);
      if (!card) continue;
      const file = repo.app.vault.getAbstractFileByPath(card.path);
      if (file instanceof TFile) await completeNote(repo, file, note.text);
      // The folder of the map may have another name by now.
      else missing.push({ ...note, path: card.path });
    }
    await repo.pendingNotes.end(copy, missing);
    await repo.ensureTopicFolders(repo.topicRoot(found.file.path));
    await writeCopiedNotes(repo, { ...copy, notes: missing });
    // References name the folder and the cards as they were when the copy was made.
    await repo.rebuildDerivedData({ roots: [repo.topicRoot(found.file.path)] });
  }
}

/** A file whose writing was cut off holds the beginning of its text only (or nothing): it gets the whole of it. Any other text is the user's. */
async function completeNote(repo: Repository, file: TFile, text: string): Promise<void> {
  if (file.stat.size >= new TextEncoder().encode(text).length) return;
  await repo.cards.writeFile(file, now => (now.length < text.length && text.startsWith(now) ? text : now));
}

/** A folder made for a copy that was cut off before its Map.md: gone, unless something that is not the copy's is in it. */
async function dropUnpublished(repo: Repository, copy: PendingCopy): Promise<void> {
  const folder = repo.app.vault.getAbstractFileByPath(copy.root);
  if (!folder) return;
  const own = new Set(copy.files);
  const strange = repo.app.vault.getFiles().some(file => file.path.startsWith(`${copy.root}/`) && !own.has(file.path));
  if (!strange) await repo.app.fileManager.trashFile(folder);
}

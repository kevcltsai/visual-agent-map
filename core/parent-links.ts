import type { TFile } from "obsidian";
import { canSplit, mapCards, readCardData } from "./card-data";
import type { CardStore } from "./card-store";
import { isRecord } from "./is-record";
import { mapPool, NOTE_READS, writePool } from "./map-pool";
import { linksParents } from "./map-page";
import { relinked } from "./repository-map-content";
import { canLink, tellsPlace } from "./repository-note-references";
import type { UnfinishedWork } from "./unfinished-work";

/**
 * Has the notes of the maps that keep their own data link to the card above them, or not (`linksParents` in core/map-page.ts). It is the
 * user's switch for all of these maps: each map file says it first, then its notes follow. Every write can be done again, so an Obsidian
 * that is closed in the middle does all of it once more at its next start.
 */
export interface LinkWork {
  id: string;
  /** Only the computer that began goes on: another one may not have all files yet. */
  device: string;
  on: boolean;
  /** The map files that say it since. When one says otherwise at the next start, another computer decided after this one. */
  said: string[];
}
const WORK = "parent-links";
export const readLinkWork = (value: unknown): LinkWork | null =>
  isRecord(value) && value.id === WORK && typeof value.device === "string" && typeof value.on === "boolean"
    ? { id: WORK, device: value.device, on: value.on, said: Array.isArray(value.said) ? value.said.map(String) : [] }
    : null;

export interface ParentLinkPorts {
  cards: CardStore;
  file(path: string): TFile | null;
  hasNote(path: string): boolean;
  kept: UnfinishedWork<LinkWork>;
  device: string;
  failed(path: string, error: unknown): void;
  /** Told before each map: how many are done. */
  progress?(done: number, all: number): void;
}
export interface LinkCount {
  maps: number;
  notes: number;
  /** Files that could not be written; the next start tries again. */
  left: string[];
}

/** What {@link setLinks} would change now. */
export async function countLinks(ports: ParentLinkPorts, on: boolean): Promise<LinkCount> {
  const count: LinkCount = { maps: 0, notes: 0, left: [] };
  for (const path of await ports.cards.ownMaps()) {
    const file = ports.file(path);
    const content = file && (await ports.cards.readFile(file));
    if (!content || linksParents(content) === on) continue;
    const { nodes } = mapCards(content);
    const paths = new Map(nodes.map(node => [node.id, node.path]));
    count.maps++;
    count.notes += nodes.filter(node => {
      const above = paths.get(String(node.parentId));
      return above !== undefined && canLink(above) && ports.file(node.path);
    }).length;
  }
  return count;
}

export async function setLinks(ports: ParentLinkPorts, on: boolean): Promise<LinkCount> {
  const { cards } = ports;
  const work: LinkWork = { id: WORK, device: ports.device, on, said: [] };
  await ports.kept.keep(work);
  const count: LinkCount = { maps: 0, notes: 0, left: [] };
  const write = async (path: string, change: (text: string) => string): Promise<boolean> => {
    const file = ports.file(path);
    if (!file) return false;
    try {
      const before = await cards.readFile(file);
      if (change(before) === before) return false;
      await cards.writeFile(file, change);
      return true;
    } catch (error) {
      ports.failed(path, error);
      count.left.push(path);
      return false;
    }
  };
  const maps = await cards.ownMaps();
  for (const [index, path] of maps.entries()) {
    ports.progress?.(index, maps.length);
    const said = await write(path, raw => {
      if (readCardData(raw).state !== "whole") return raw;
      return relinked(raw, on, note => ports.hasNote(note));
    });
    // A map file that could not be written: its notes stay as it says.
    if (count.left.includes(path)) continue;
    work.said.push(path);
    await ports.kept.keep(work);
    const before = count.notes;
    const { nodes } = mapCards(await cards.readFile(ports.file(path)!));
    await writePool(nodes, NOTE_READS, async node => {
      // One that VAM could not take its lines from (its properties cannot be read) links to the card above already.
      if (await write(node.path, raw => (tellsPlace(raw) && !canSplit(raw) ? raw : cards.placed(node.path, raw))))
        count.notes++;
    });
    if (said || count.notes > before) count.maps++;
  }
  if (!count.left.length) await ports.kept.done(WORK);
  return count;
}

/** Goes on with what a closed Obsidian, or a file that could not be written, left undone. */
export async function finishLinks(ports: ParentLinkPorts): Promise<void> {
  for (const work of await ports.kept.left()) {
    if (work.device !== ports.device) continue;
    const others = await mapPool(work.said, NOTE_READS, async path => {
      const file = ports.file(path);
      if (!file) return false;
      const content = await ports.cards.readFile(file);
      return readCardData(content).state === "whole" && linksParents(content) !== work.on;
    });
    if (others.includes(true)) await ports.kept.done(work.id);
    else await setLinks(ports, work.on);
  }
}

import { LatestSnapshotWriter, readStoreValue, writeStoreAtomically, type StoreAdapter } from "../../store-adapter";
import { segmentHash } from "./share-translate-plan";

/** What the files need from the vault's adapter besides reading and writing one file. */
export type TranslationFileAdapter = StoreAdapter & {
  mkdir(path: string): Promise<void>;
  list(path: string): Promise<{ files: string[] }>;
};

// Cut: inside, only a finished translation nobody asked for lately goes; it is made again when it is asked for.
const MAX_FILE_CHARS = 3_000_000;

/** A map's id is a plain id; one that could not be a file name gets a name made from it. */
const fileName = (mapId: string): string => `${/^[\w-]{1,80}$/.test(mapId) ? mapId : `id-${segmentHash(mapId)}`}.json`;

function decode(text: string): Map<string, string> {
  const parsed = JSON.parse(text) as { version?: unknown; entries?: unknown } | null;
  if (parsed?.version !== 1 || !Array.isArray(parsed.entries)) throw new Error("not a file of translations");
  return new Map(
    parsed.entries.filter(
      (entry): entry is [string, string] =>
        Array.isArray(entry) && typeof entry[0] === "string" && typeof entry[1] === "string"
    )
  );
}

/** The newest entries (they stand last) that fit. */
function encode(entries: ReadonlyMap<string, string>): string {
  const kept: [string, string][] = [];
  let size = 0;
  for (const entry of [...entries].reverse()) {
    size += entry[0].length + entry[1].length;
    if (size > MAX_FILE_CHARS) break;
    kept.push(entry);
  }
  return JSON.stringify({ version: 1, entries: kept.reverse() });
}

/**
 * The translated passages of each shared map, one file per map in the plugin's folder: sharing again, also after Obsidian
 * was closed, sends only what changed to AI. They are copies made by AI, never the user's only copy of anything, so a file
 * that cannot be read is made anew.
 */
export class ShareTranslationFiles {
  private readonly writers = new Map<string, { entries: ReadonlyMap<string, string>; writer: LatestSnapshotWriter }>();

  private readonly unreachable = new Set<string>();

  constructor(
    private readonly adapter: TranslationFileAdapter,
    private readonly folder: string,
    private readonly onError: (error: unknown) => void
  ) {}

  async read(mapId: string): Promise<Map<string, string>> {
    try {
      return (await readStoreValue(this.adapter, this.path(mapId), text => this.decoded(text))) ?? new Map();
    } catch (error) {
      // The file is there and cannot be reached now (another program holds it): it is not written over.
      this.unreachable.add(mapId);
      this.onError(error);
      return new Map();
    }
  }
  private decoded(text: string): Map<string, string> {
    try {
      return decode(text);
    } catch (error) {
      this.onError(error);
      return new Map();
    }
  }

  /** Writes at once, after what is being written now. */
  changed(mapId: string, entries: ReadonlyMap<string, string>): void {
    if (this.unreachable.has(mapId)) return;
    let known = this.writers.get(mapId);
    if (!known) {
      const writer = new LatestSnapshotWriter(() => this.write(mapId), this.onError);
      this.writers.set(mapId, (known = { entries, writer }));
    }
    known.entries = entries;
    known.writer.request();
  }

  async flush(): Promise<void> {
    for (const { writer } of [...this.writers.values()]) await writer.flush();
  }

  /** Takes away the files of maps that are gone; while a map cannot be read, nobody knows which one is, so all stay. */
  async keepOnlyMapsOf(repo: {
    scanMaps(): Promise<{ readable: { map: { id: string } }[]; skippedRoots: string[] }>;
  }): Promise<void> {
    if (!(await this.adapter.exists(this.folder))) return;
    const { readable, skippedRoots } = await repo.scanMaps();
    if (!skippedRoots.length) await this.keepOnly(readable.map(({ map }) => map.id));
  }

  /** Takes away every file but those of these maps. */
  async keepOnly(mapIds: Iterable<string>): Promise<void> {
    if (!(await this.adapter.exists(this.folder))) return;
    await this.flush();
    const wanted = new Set([...mapIds].map(fileName));
    for (const path of (await this.adapter.list(this.folder)).files) {
      const name = path.slice(path.lastIndexOf("/") + 1).replace(/\.json\.tmp(\.writing)?$/, ".json");
      if (name.endsWith(".json") && !wanted.has(name)) await this.adapter.remove(path);
    }
  }

  private path(mapId: string): string {
    return `${this.folder}/${fileName(mapId)}`;
  }

  private async write(mapId: string): Promise<void> {
    if (!(await this.adapter.exists(this.folder))) await this.adapter.mkdir(this.folder);
    const path = this.path(mapId);
    await writeStoreAtomically(this.adapter, path, encode(this.writers.get(mapId)?.entries ?? new Map()));
  }
}

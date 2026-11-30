import { readStoreValue, writeStoreAtomically, type StoreAdapter } from "../store-adapter";

/**
 * The durable receipt of Knowledge Flow create operations (plugin-folder kf-operations.json, same atomic JSON pattern as
 * pending-suggestions.json). A receipt is saved before the first vault write of an operation, so a crash or a failure leaves a
 * record that names the folder and the ids already given out. It holds ids and paths only, never note text.
 */
export type KfOperationState = "started" | "partial" | "published" | "failed";

export interface KfOperationRecord {
  opId: string;
  /** Digest of the approved draft this operation writes; a replay with another one is refused. */
  digest: string;
  revision: number;
  state: KfOperationState;
  mapId: string;
  /** The folder reserved for the map (it holds Map.md only once the state is "published"). */
  folder: string;
  /** Ids given out in advance, one per draft node. */
  nodes: { draftId: string; id: string }[];
  mapPath?: string;
  notePaths?: string[];
  error?: string;
  updatedAt: number;
}

const MAX_RECORDS = 200;
const STATES: readonly string[] = ["started", "partial", "published", "failed"];

function decode(text: string): Map<string, KfOperationRecord> {
  const parsed: unknown = JSON.parse(text);
  const ops = (parsed as { ops?: unknown } | null)?.ops;
  if (!Array.isArray(ops)) throw new Error("kf-operations.json is not valid");
  const records = new Map<string, KfOperationRecord>();
  for (const item of ops as unknown[]) {
    const r = item as Partial<KfOperationRecord> | null;
    if (
      !r ||
      typeof r.opId !== "string" ||
      typeof r.digest !== "string" ||
      typeof r.mapId !== "string" ||
      typeof r.folder !== "string" ||
      typeof r.state !== "string" ||
      !STATES.includes(r.state) ||
      !Array.isArray(r.nodes)
    )
      throw new Error("kf-operations.json has an invalid record");
    records.set(r.opId, r as KfOperationRecord);
  }
  return records;
}

export class KfOperationStore {
  private records = new Map<string, KfOperationRecord>();
  private writes: Promise<unknown> = Promise.resolve();
  private loadError: unknown = null;
  constructor(
    private readonly adapter: StoreAdapter,
    private readonly path: string
  ) {}

  async load(): Promise<void> {
    try {
      const loaded = await readStoreValue(this.adapter, this.path, decode);
      if (loaded) this.records = loaded;
      this.loadError = null;
    } catch (error: unknown) {
      this.loadError = error;
    }
  }

  get(opId: string): KfOperationRecord | undefined {
    const record = this.records.get(opId);
    return record ? { ...record, nodes: record.nodes.map(node => ({ ...node })) } : undefined;
  }

  /** Saves the record durably before resolving; rejects when the file cannot be written (memory is then unchanged). A store that could not be read refuses every write. */
  put(record: KfOperationRecord): Promise<void> {
    const run = async (): Promise<void> => {
      if (this.loadError)
        throw this.loadError instanceof Error ? this.loadError : new Error("kf-operations.json unreadable");
      const next = new Map(this.records);
      next.delete(record.opId);
      next.set(record.opId, { ...record, updatedAt: record.updatedAt });
      for (const [id, item] of next) {
        if (next.size <= MAX_RECORDS) break;
        if (item.state === "published" || item.state === "failed") next.delete(id);
      }
      await writeStoreAtomically(this.adapter, this.path, JSON.stringify({ version: 1, ops: [...next.values()] }));
      this.records = next;
    };
    const result = this.writes.then(run, run);
    this.writes = result.catch(() => undefined);
    return result;
  }
}

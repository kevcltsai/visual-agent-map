import type { MapDocument } from "../../map-model";
import type { TreeAlignment } from "./tree-alignment";

/** The marks of a finished 全部校對 that ask the user to look at a card: 答案已改變 and 可能過時. */
const KEPT_MARKS = ["answer", "outdated"] as const;
export type KeptMark = (typeof KEPT_MARKS)[number];

/** A mark with the key of the card it was put on: its text and the text of the cards it is built on. */
interface KeptRecord {
  mark: KeptMark;
  key: string;
}
const slotOf = (mapId: string): string => `vam-proof-marks:${mapId}`;

/** The records read back from the device; anything else counts as none. */
function readRecords(raw: unknown, ids: ReadonlySet<string>): Map<string, KeptRecord> {
  return new Map(
    Object.entries(raw && typeof raw === "object" ? raw : {}).flatMap(([id, value]): Array<[string, KeptRecord]> => {
      const { mark, key } = (value ?? {}) as Partial<KeptRecord>;
      return ids.has(id) && KEPT_MARKS.includes(mark as KeptMark) && typeof key === "string"
        ? [[id, { mark: mark as KeptMark, key }]]
        : [];
    })
  );
}

/**
 * Keeps the marks on this device, so closing the map does not lose something the user has not looked at. A mark goes when the
 * card's text (or a card it is built on) changes, when a later proofread checks the card, and 答案已改變 also when the card is opened.
 */
export class ProofKeptMarks {
  /** Read from the device once per map. */
  private cache: { mapId: string; records: Map<string, KeptRecord> } | null = null;
  constructor(
    private readonly alignment: () => TreeAlignment,
    private readonly keys: () => ReadonlyMap<string, string>
  ) {}
  private records(map: MapDocument): Map<string, KeptRecord> {
    if (!this.cache || this.cache.mapId !== map.id) {
      const ids = new Set(map.nodes.map(node => node.id));
      this.cache = { mapId: map.id, records: readRecords(this.alignment().loadDeviceValue(slotOf(map.id)), ids) };
    }
    return this.cache.records;
  }
  /** The mark of a card whose text still is what it was put on; "stale" when the text changed since; undefined without one. */
  of(map: MapDocument, id: string): KeptMark | "stale" | undefined {
    const record = this.records(map).get(id);
    if (!record) return undefined;
    return this.keys().get(id) === record.key ? record.mark : "stale";
  }
  /** After a proofread: the cards it checked lose their old mark, the new marks are added, and stale ones are dropped. */
  save(map: MapDocument, checked: Iterable<string>, marks: Record<KeptMark, readonly string[]>): void {
    const keys = this.keys();
    const kept = new Map(this.records(map));
    for (const id of checked) kept.delete(id);
    for (const mark of KEPT_MARKS)
      for (const id of marks[mark]) {
        const key = keys.get(id);
        if (key) kept.set(id, { mark, key });
      }
    for (const [id, record] of [...kept]) if (keys.get(id) !== record.key) kept.delete(id);
    this.store(map, kept);
  }
  /** The user opened the card: 答案已改變 has been looked at. True when there was such a mark. */
  seen(map: MapDocument, id: string): boolean {
    if (this.records(map).get(id)?.mark !== "answer") return false;
    const kept = new Map(this.records(map));
    kept.delete(id);
    this.store(map, kept);
    return true;
  }
  private store(map: MapDocument, records: Map<string, KeptRecord>): void {
    this.cache = { mapId: map.id, records };
    this.alignment().saveDeviceValue(slotOf(map.id), records.size ? Object.fromEntries(records) : null);
  }
}

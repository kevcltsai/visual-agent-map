import { approvalCurrent, compileDraft, type CompiledNode, type Draft, type DraftApproval } from "./analysis-draft";
import type { ReadSetCheck } from "./analysis-scope";
import { KfOperationStore, type KfOperationRecord } from "./kf-operation-store";
import type { ModelSource } from "./repository-note-types";
import { arrangeNewTree } from "../map-layout";
import type { MapDocument, MapNode } from "../map-model";

/**
 * The Knowledge Flow commit (spec §6, decision D3): turns an approved draft into a new map that is either complete or not a map.
 * Order: approval -> replay -> read-set recheck -> cancel check -> receipt `started` (ids, folder) -> reserve folder -> notes ->
 * layout -> card configuration -> Map.md LAST (the publish boundary: a folder without Map.md is no map) -> receipt `published`.
 * Nothing already on disk is deleted or overwritten; a failure leaves the notes, reports the folder, and a retry with the same
 * operation id resumes in that folder. No Run is started. The source map is never touched (the commit never receives it).
 */

/** What the commit needs of the repository (structurally satisfied by `Repository`). */
export interface CommitRepo {
  plannedMapFolder(title: string): string;
  reserveMapFolder(root: string, resume?: boolean): Promise<void>;
  createNote(
    title: string,
    model: string,
    map: MapDocument,
    mapPath: string,
    modelSource: ModelSource,
    initial: { nodeId: string }
  ): Promise<MapNode>;
  findNodeNote(root: string, nodeId: string): Promise<string | null>;
  publishedMapId(root: string): Promise<string | null>;
  publishMap(root: string, map: MapDocument): Promise<string>;
  readNote(path: string, map?: MapDocument): Promise<{ prompt: string; aiCard?: boolean }>;
  readNoteText(path: string): Promise<string>;
  previewNote(
    title: string,
    model: string,
    map: MapDocument,
    mapPath: string,
    modelSource: ModelSource,
    initial: { nodeId: string },
    avoid: ReadonlySet<string>
  ): { content: string };
}

export interface CommitPorts {
  repo: CommitRepo;
  store: KfOperationStore;
  /** The read-set recheck bound to the source map and snapshot (core/analysis-scope.ts recheckReadSet). */
  recheck(): Promise<ReadSetCheck>;
  isCancelled(): boolean;
  /** Saves the prompt and the AI Card mark of one new note (saveLivingConfig through `configureAnalysisCard`). */
  configureCard(map: MapDocument, id: string, prompt: string): Promise<void>;
}

export interface CommitRequest {
  opId: string;
  draft: Draft;
  approval: DraftApproval;
  model: string;
  modelSource: ModelSource;
}

export interface CommitResult {
  mapPath: string;
  mapId: string;
  /** True when this call found the map already published by the same operation. */
  replayed: boolean;
}

/** Recovery data of a commit that wrote part of the map: the folder, the operation id and the notes that exist. */
export class CommitPartialError extends Error {
  constructor(
    readonly folder: string,
    readonly opId: string,
    readonly notePaths: string[],
    readonly reason: string
  ) {
    super(`analysis tree commit stopped; written files stay in ${folder}: ${reason}`);
    this.name = "CommitPartialError";
  }
}

/** Nothing was written: the approval is stale, the operation id belongs to another draft, the store is unusable, or the folder could not be reserved. */
export class CommitRejectedError extends Error {
  constructor(
    readonly reason: "stale_approval" | "op_mismatch" | "receipt_unavailable" | "reserve_failed",
    detail = ""
  ) {
    super(`analysis tree commit refused: ${reason}${detail ? ` (${detail})` : ""}`);
    this.name = "CommitRejectedError";
  }
}

/** The source changed since the snapshot (spec §6.1). No write happened. */
export class CommitStaleError extends Error {
  constructor(readonly check: ReadSetCheck) {
    super("analysis tree commit blocked: the source changed since the draft was built");
    this.name = "CommitStaleError";
  }
}

export class CommitCancelledError extends Error {
  constructor() {
    super("analysis tree commit cancelled before any write");
    this.name = "CommitCancelledError";
  }
}

const inflight = new WeakMap<KfOperationStore, Map<string, Promise<CommitResult>>>();

/** Single-flight per operation id: a second call while the first runs gets the same result, so a double submit makes one map. */
export function commitAnalysisTree(request: CommitRequest, ports: CommitPorts): Promise<CommitResult> {
  let running = inflight.get(ports.store);
  if (!running) inflight.set(ports.store, (running = new Map<string, Promise<CommitResult>>()));
  const active = running.get(request.opId);
  if (active) return active;
  const promise = run(request, ports).finally(() => running.delete(request.opId));
  running.set(request.opId, promise);
  return promise;
}

/** The model lines are the one thing a later attempt may legitimately differ in (the current model choice can change between attempts). */
const withoutModel = (text: string): string => text.replace(/^(?:model|model-source|reasoning-level): .*\n/gm, "");

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

async function run(request: CommitRequest, ports: CommitPorts): Promise<CommitResult> {
  const { repo, store } = ports;
  const { opId, draft, approval } = request;
  if (!approvalCurrent(draft, approval)) throw new CommitRejectedError("stale_approval");
  const known = store.get(opId);
  if (known && known.digest !== approval.digest) throw new CommitRejectedError("op_mismatch");
  if (known?.state === "published" && known.mapPath)
    return { mapPath: known.mapPath, mapId: known.mapId, replayed: true };
  if (known && known.state !== "failed" && (await repo.publishedMapId(known.folder)) === known.mapId)
    return await settle(store, known, `${known.folder}/Map.md`, true);

  const check = await ports.recheck();
  if (!check.ok) throw new CommitStaleError(check);
  if (ports.isCancelled()) throw new CommitCancelledError();

  const resume = !!known && known.state !== "failed";
  let record: KfOperationRecord;
  if (resume) record = known;
  else {
    const ids = new Map<string, string>();
    compileDraft(draft, draftId => {
      const id = crypto.randomUUID();
      ids.set(draftId, id);
      return id;
    });
    record = {
      opId,
      digest: approval.digest,
      revision: draft.revision,
      state: "started",
      mapId: crypto.randomUUID(),
      folder: repo.plannedMapFolder(draft.proposedMapTitle.trim()),
      nodes: [...ids].map(([draftId, id]) => ({ draftId, id })),
      updatedAt: Date.now()
    };
  }
  const saved = async (patch: Partial<KfOperationRecord>): Promise<void> => {
    record = { ...record, ...patch, updatedAt: Date.now() };
    await store.put(record);
  };
  if (!resume) {
    try {
      await store.put(record);
    } catch (error: unknown) {
      throw new CommitRejectedError("receipt_unavailable", message(error));
    }
  }
  const folder = record.folder;
  const mapPath = `${folder}/Map.md`;
  try {
    await repo.reserveMapFolder(folder, resume);
  } catch (error: unknown) {
    await saved({ state: "failed", error: message(error) }).catch(() => undefined);
    throw new CommitRejectedError("reserve_failed", message(error));
  }

  const map: MapDocument = {
    version: 1,
    id: record.mapId,
    title: draft.proposedMapTitle.trim(),
    nodes: [],
    viewport: { x: 40, y: 40, zoom: 1 }
  };
  const notePaths: string[] = [];
  try {
    const ids = new Map(record.nodes.map(node => [node.draftId, node.id]));
    const compiled = compileDraft(draft, draftId => ids.get(draftId) ?? "");
    const configure = new Set<string>();
    for (const item of compiled) {
      const existing = resume ? await repo.findNodeNote(folder, item.id) : null;
      let node: MapNode;
      if (existing) {
        // A note of an earlier attempt: reused only while its text is exactly the empty note this commit wrote (or it already is the
        // draft's card); anything else, even an added line, is the user's.
        const note = await repo.readNote(existing);
        const done = !!note.aiCard && note.prompt === item.prompt;
        if (!done) {
          const empty = repo.previewNote(
            item.title,
            request.model,
            map,
            mapPath,
            request.modelSource,
            { nodeId: item.id },
            new Set()
          ).content;
          if (withoutModel(await repo.readNoteText(existing)) !== withoutModel(empty) || note.aiCard)
            throw new Error(`${existing} was changed after the earlier attempt and is left as it is`);
        }
        if (!done) configure.add(item.id);
        node = { id: item.id, path: existing, parentId: null, x: 80, y: 80, collapsed: false };
      } else {
        node = await repo.createNote(item.title, request.model, map, mapPath, request.modelSource, { nodeId: item.id });
        configure.add(item.id);
      }
      notePaths.push(node.path);
      map.nodes.push({ ...node, parentId: item.parentId });
    }
    const root = compiled.find((item: CompiledNode) => item.parentId === null)!;
    map.nodes = arrangeNewTree(map.nodes, root.id, new Set(compiled.map(item => item.id)));
    for (const item of compiled) if (configure.has(item.id)) await ports.configureCard(map, item.id, item.prompt);
    await repo.publishMap(folder, map);
  } catch (error: unknown) {
    await saved({ state: "partial", error: message(error), notePaths }).catch(() => undefined);
    throw new CommitPartialError(folder, opId, notePaths, message(error));
  }
  return await settle(store, { ...record, notePaths }, mapPath, false);
}

/** Map.md exists: record it. A receipt that cannot be saved does not unpublish the map; a replay finds Map.md by its id. */
async function settle(
  store: KfOperationStore,
  record: KfOperationRecord,
  mapPath: string,
  replayed: boolean
): Promise<CommitResult> {
  await store.put({ ...record, state: "published", mapPath, updatedAt: Date.now() }).catch(() => undefined);
  return { mapPath, mapId: record.mapId, replayed };
}

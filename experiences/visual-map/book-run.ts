// The plugin side of the picture-book engine (core/book/book-run.ts): a BookHost made of the plugin's existing parts (model calls, vault,
// Map.md, structure transaction, Commons / cover downloads). It never imports `obsidian` at run time; the plugin hands in everything below
// (`BookHostDeps`), so a test can drive it with plain fakes. Wiring into main.ts is a later step.
import type { AiCalls } from "../../core/ai-calls";
import { prepareStep, type StepDefinition } from "../../core/step-runner";
import { stepEffort } from "../../core/provider-step-runner";
import type { ReasoningLevel } from "../../ai/types";
import type { ContentLanguage } from "../../i18n";
import type { MapDocument } from "../../map-model";
import type { Repository } from "../../repository";
import searchReminderTemplate from "../../core/book/prompts/search-reminder.md";
import { isSearchNotPerformed } from "../../ai/search-not-performed";
import { arrangeMap, layoutOf } from "../../map-layout";
import { frontmatter, setFrontmatterKeys } from "../../core/repository-frontmatter";
import { roleIsOwners } from "../../core/book/state";
import { COMMONS_API, coverFileName, coverFrontmatterValue, coverPath, readCoverRecord } from "../../core/book/images";
import type { CommonsFetch, CoverFetch, CoverRecord } from "../../core/book/images";
import { BookRun, type BookHost, type MapView, type StructureResult } from "../../core/book/book-run";
import { simulateStructure, type SimulatedStructure } from "../../core/book/structure";
import type { InverseOp } from "../../core/book/structure";
import {
  SIDECAR_NAME,
  type AiCall,
  type AppliedOp,
  type BookRunData,
  type PipelineFieldsPatch,
  type StepFailure,
  type StructureNode,
  type StructureOp
} from "../../core/book/types";
import type { StructureWork, StructureResult as PortResult } from "./book-run-structure";
import { withCover } from "./card-cover";
import { bookReadingOrder } from "./presentation-order";

/** Web searches one model call may make (research, plan, editor, proof). */
const WEB_SEARCH_BUDGET = 8;

/** A model call is one plain prompt in, the final message out; the engine owns the prompt text and the parsing. */
const CALL_STEP: StepDefinition<{ prompt: string }, string> = {
  id: "book2.call",
  version: 1,
  render: input => input.prompt,
  parse: raw => raw
};

export interface BookHostDeps {
  /** Map.md of the book. */
  mapPath: string;
  repo: Pick<Repository, "readMap" | "updateMap" | "readNote" | "writePipelineFields" | "updateNoteRawGuarded">;
  aiCalls: Pick<AiCalls, "run" | "capabilitiesFor">;
  /** The models for the four roles and the reasoning level, read at call time (settings may change between calls). */
  models(): { plan: string; write: string; images: string; proof: string; reasoning: ReasoningLevel };
  language(): ContentLanguage;
  /** Shrinks a picture to the model's image input limits (`fitImageForInput`). */
  fitImage(
    dataUrl: string,
    limits: { maxEdgePx: number; maxBytes: number } | undefined,
    signal: AbortSignal
  ): Promise<string>;
  /** `createBookStructurePort({ repo, rebuildDerivedData })`. */
  structure(mapPath: string, work: StructureWork): Promise<PortResult>;
  files: {
    /** The file's text, or null when there is none. */
    read(path: string): Promise<string | null>;
    /** The text an editor shows for the note when it is open (unsaved edits included). */
    openText(path: string): string | undefined;
    create(path: string, text: string): Promise<void>;
    modify(path: string, text: string): Promise<void>;
    exists(path: string): Promise<boolean>;
    createBinary(path: string, data: ArrayBuffer): Promise<void>;
    ensureFolder(path: string): Promise<void>;
    /** Redraws reading views of the note once it is written. */
    rerender?(path: string): void;
  };
  backupNote(path: string, content: string): Promise<{ ok: boolean }>;
  /** Obsidian's `requestUrl` with `throw: false`. */
  request(req: {
    url: string;
    method?: string;
    headers?: Record<string, string>;
  }): Promise<{ status: number; text: string; headers: Record<string, string>; arrayBuffer: ArrayBuffer }>;
  /** Plugin version and its public repository page, for the User-Agent Wikimedia asks for. */
  version: string;
  repoUrl: string;
  /** The run state or the chapters in work changed. */
  changed?(): void;
  log(line: string): void;
  now?(): string;
  newId?(): string;
  budgetLimit?(): number;
}

interface Card {
  id: string;
  path: string;
  title: string;
  summary: string;
  parent: string | null;
  locked: boolean;
  ownerRole: boolean;
}

const SEARCH_REMINDER = searchReminderTemplate.trim();

export function createBookHost(deps: BookHostDeps): BookHost {
  const { repo, files, aiCalls } = deps;
  const read = async (path: string): Promise<string | null> => files.openText(path) ?? (await files.read(path));
  let sidecarTurn: Promise<void> = Promise.resolve();
  const isSidecar = (path: string): boolean => path === SIDECAR_NAME || path.endsWith(`/${SIDECAR_NAME}`);

  const ai: BookHost["ai"] = {
    async call(req: AiCall) {
      const models = deps.models();
      const model = models[req.role];
      // The engine's timeout is ours as well: a runtime that cannot stop itself must still end the call.
      const own = new AbortController();
      let timedOut = false;
      const timer = window.setTimeout(() => {
        timedOut = true;
        own.abort();
      }, req.timeoutMs);
      const onAbort = (): void => own.abort();
      req.signal.addEventListener("abort", onAbort, { once: true });
      if (req.signal.aborted) own.abort();
      try {
        const image = req.imageDataUrl
          ? await deps.fitImage(req.imageDataUrl, aiCalls.capabilitiesFor(model).imageInput, own.signal)
          : undefined;
        const send = (prompt: string, optional: boolean): Promise<string> => {
          const prepared = prepareStep(CALL_STEP, { prompt });
          return aiCalls.run(
            prepared,
            {
              model,
              effort: stepEffort(models.reasoning),
              topic: `Book ${req.role}`,
              taskName: `book-${req.role}`,
              signal: own.signal,
              localCodex: !req.web,
              noContentLog: true,
              failMessage: () => "failed",
              usage: { action: "other", mapPath: deps.mapPath },
              task: {
                ...(req.web
                  ? // The web is offered; only the fact sheet demands a search (plan, revise, proof must not fail for skipping it).
                    { webSearchOnly: true, optionalWebSearch: optional, searchBudget: WEB_SEARCH_BUDGET }
                  : { textOnly: true, searchBudget: 0 }),
                timeoutMs: req.timeoutMs,
                // The result is the model's last message only (earlier turns and tool talk are not part of the answer).
                resolveLast: true,
                ...(image ? { imageDataUrl: image } : {})
              }
            },
            raw => prepared.parse(raw)
          );
        };
        let text: string;
        const demand = req.web === true && req.requireWeb === true;
        try {
          text = await send(req.prompt, !demand);
        } catch (error) {
          if (!demand || !isSearchNotPerformed(error) || own.signal.aborted) throw error;
          // Asked once more to search; the second reply is taken even without a search, and the defect is logged.
          deps.log(`book-research-no-search chapter=${req.label ?? "?"}`);
          text = await send(`${req.prompt}\n\n${SEARCH_REMINDER}`, true);
        }
        if (req.signal.aborted) return { ok: false, code: "cancelled" };
        return text.trim() ? { ok: true, text } : { ok: false, code: "empty" };
      } catch (error) {
        if (!req.signal.aborted && !timedOut)
          deps.log(
            `book-ai-failed role=${req.role} ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`.slice(
              0,
              300
            )
          );
        const code: StepFailure = req.signal.aborted ? "cancelled" : timedOut ? "timeout" : "provider";
        return { ok: false, code };
      } finally {
        window.clearTimeout(timer);
        req.signal.removeEventListener("abort", onAbort);
      }
    }
  };

  const vault: BookHost["vault"] = {
    read,
    async writeIf(path, expected, next) {
      try {
        if (isSidecar(path)) {
          // Read, compare, then create or modify, one at a time (the engine queues its writes as well).
          const turn = sidecarTurn.then(async () => {
            const current = await files.read(path);
            if (current !== expected) return false;
            if (current === null) await files.create(path, next);
            else await files.modify(path, next);
            return true;
          });
          sidecarTurn = turn.then(
            () => undefined,
            () => undefined
          );
          return await turn;
        }
        if (expected === null) return false;
        const outcome = await repo.updateNoteRawGuarded(path, () => next, {
          expectedContent: expected,
          rejectAiCard: true
        });
        if (outcome === "written") files.rerender?.(path);
        return outcome === "written";
      } catch {
        // A living note, a vanished file: nothing was written.
        return false;
      }
    },
    async backup(path, text) {
      return (await deps.backupNote(path, text)).ok;
    }
  };

  const fetch: CommonsFetch = async url => {
    if (!url.startsWith(`${COMMONS_API}?`)) throw new Error("refused");
    const response = await deps.request({
      url,
      method: "GET",
      headers: { "Api-User-Agent": `VisualAgentMap-Obsidian-plugin/${deps.version}` }
    });
    return { status: response.status, text: response.text, headers: response.headers };
  };
  const download: CoverFetch = async (url, init) => {
    const response = await deps.request({
      url,
      method: init.method ?? "GET",
      headers: { ...init.headers, "User-Agent": `VisualAgentMap-Obsidian-plugin/${deps.version} (${deps.repoUrl})` }
    });
    return {
      status: response.status,
      headers: response.headers,
      bytes: init.method ? new ArrayBuffer(0) : response.arrayBuffer
    };
  };

  /** Every card of the map in reading order, as the engine and the structure edit see it (notes are read once per call). */
  async function cardsOf(map: MapDocument): Promise<Card[]> {
    const byId = new Map(map.nodes.map(node => [node.id, node]));
    const out: Card[] = [];
    for (const id of bookReadingOrder(map)) {
      const node = byId.get(id);
      if (!node) continue;
      const note = await repo.readNote(node.path, map);
      out.push({
        id,
        path: node.path,
        title: note.title,
        summary: note.summary,
        parent: node.parentId ?? null,
        locked: note.aiLocked === true,
        ownerRole: note.bookRoleBy === "owner" || roleIsOwners(frontmatter((await read(node.path)) ?? ""))
      });
    }
    return out;
  }
  const chaptersOf = (cards: Card[], rootId: string): StructureResult["chapters"] =>
    cards.filter(c => c.parent === rootId).map(c => ({ id: c.id, title: c.title, path: c.path }));

  async function readMap(): Promise<MapView> {
    const map = await repo.readMap(deps.mapPath);
    const cards = await cardsOf(map);
    const root = cards.find(c => c.parent === null);
    if (!root) throw new Error("no_root");
    const note = await repo.readNote(root.path, map);
    const dir = root.path.split("/").slice(0, -1);
    const coverKey = readCoverRecord((await read(root.path)) ?? "")?.key;
    return {
      rootId: root.id,
      title: root.title,
      summary: root.summary,
      cards: cards
        .filter(c => c.parent !== null)
        .map(c => ({ id: c.id, title: c.title, summary: c.summary, parent: c.parent })),
      settings: note.bookSettings ?? {},
      language: deps.language(),
      sidecarPath: [...dir, SIDECAR_NAME].join("/"),
      paths: Object.fromEntries(cards.map(c => [c.id, c.path])),
      ownerRoles: cards.filter(c => c.ownerRole).map(c => c.id),
      ...(coverKey ? { coverKey } : {})
    };
  }

  /**
   * Writes the new tree as one map transaction: new cards are created (`create`), cards that left the tree are parked in Archive, `restore`
   * puts parked notes (card -> Archive path) back, renamed cards are renamed; Map.md is rearranged. Throws when the transaction fails
   * (nothing is changed then).
   */
  async function rewrite(
    cards: Card[],
    final: StructureNode[],
    create: { ref: string; summary: string }[],
    restore: Record<string, string>
  ): Promise<{ idOf: Map<string, string>; archived: Record<string, string>; chapters: StructureResult["chapters"] }> {
    const rootId = cards.find(c => c.parent === null)!.id;
    const finalTitle = new Map(final.map(n => [n.id, n.title]));
    const gone = cards.filter(c => !finalTitle.has(c.id));
    const renamed = cards.filter(c => finalTitle.has(c.id) && finalTitle.get(c.id) !== c.title);
    const renamedIds = new Set(renamed.map(c => c.id));
    const idOf = new Map<string, string>();
    const archived: Record<string, string> = {};
    let chapters: StructureResult["chapters"] = [];
    const work: StructureWork = {
      create: create.map(c => ({ ref: c.ref, title: finalTitle.get(c.ref) ?? c.ref, summary: c.summary })),
      archive: gone.map(c => ({ id: c.id, path: c.path })),
      restore: Object.entries(restore).map(([id, path]) => ({ id, path })),
      rename: renamed.map(c => ({ id: c.id, path: c.path, title: finalTitle.get(c.id) as string })),
      edit: (map, tools) => {
        for (const c of create) idOf.set(c.ref, tools.created(c.ref).id);
        const real = (id: string): string => idOf.get(id) ?? id;
        const byId = new Map(map.nodes.map(node => [node.id, node]));
        const nodes = final.map(item => {
          const id = real(item.id);
          const parentId = item.parentId === null ? null : real(item.parentId);
          const own = byId.get(id);
          if (own) return { ...own, parentId, ...(renamedIds.has(id) ? { path: tools.pathOf(own.path) } : {}) };
          if (idOf.has(item.id))
            return { id, path: tools.created(item.id).path, parentId, x: 0, y: 0, collapsed: false };
          if (restore[item.id] !== undefined)
            return { id, path: tools.pathOf(restore[item.id]), parentId, x: 0, y: 0, collapsed: false };
          throw new Error("card missing from the map");
        });
        for (const c of gone) {
          const node = byId.get(c.id);
          if (!node) throw new Error("card missing from the map");
          archived[c.id] = tools.pathOf(node.path);
        }
        const survivors = new Set(nodes.map(n => n.id));
        const leaving = new Set(gone.map(c => c.id));
        if (map.nodes.some(n => !survivors.has(n.id) && !leaving.has(n.id))) throw new Error("map changed");
        map.nodes = arrangeMap(nodes, undefined, undefined, layoutOf(map));
        const order = bookReadingOrder(map);
        if (order.length !== nodes.length || order.some(id => !survivors.has(id))) throw new Error("order differs");
        const titleOf = new Map(final.map(n => [real(n.id), n.title]));
        const byNew = new Map(map.nodes.map(n => [n.id, n]));
        chapters = order.flatMap(id => {
          const node = byNew.get(id);
          return node && node.parentId === rootId ? [{ id, title: titleOf.get(id) ?? "", path: node.path }] : [];
        });
      }
    };
    const result = await deps.structure(deps.mapPath, work);
    if (!result.ok) throw new Error(`structure_failed:${result.code}`);
    return { idOf, archived, chapters };
  }

  async function applyStructure(ops: StructureOp[]): Promise<StructureResult> {
    const map = await repo.readMap(deps.mapPath);
    const cards = await cardsOf(map);
    const root = cards.find(c => c.parent === null);
    if (!root) throw new Error("no_root");
    const base: StructureNode[] = cards.map(c => ({ id: c.id, parentId: c.parent, title: c.title }));
    const sim: SimulatedStructure = simulateStructure(
      { rootId: root.id, nodes: base },
      ops,
      new Set(cards.filter(c => c.locked).map(c => c.id))
    );
    const rejected = sim.rejected.map(r => ({ id: r.op.id, code: r.code }));
    const edit = (applied: AppliedOp[], archived: Record<string, string>): StructureResult["edit"] => ({
      applied,
      rejected,
      ...(sim.overCap ? { overCap: true as const } : {}),
      ...(Object.keys(archived).length ? { archived } : {}),
      before: { rootId: root.id, nodes: base }
    });
    if (!sim.applied.length) return { edit: edit([], {}), chapters: chaptersOf(cards, root.id) };
    const adds = sim.applied.flatMap(a => (a.op.kind === "add" ? [a.op] : []));
    const done = await rewrite(
      cards,
      sim.result,
      adds.map(op => ({ ref: op.ref, summary: op.summary })),
      {}
    );
    const real = (id: string): string => done.idOf.get(id) ?? id;
    const byId = new Map(cards.map(c => [c.id, c]));
    const applied: AppliedOp[] = sim.applied.map(a => {
      const out: Record<string, unknown> = { ...a.op };
      for (const key of ["ref", "card", "into", "parent", "after"])
        if (typeof out[key] === "string") out[key] = real(out[key]);
      return {
        id: a.id,
        op: out as unknown as StructureOp,
        before: {
          parent: a.before.parent === null ? null : real(a.before.parent),
          ...(a.before.after !== undefined ? { after: real(a.before.after) } : {}),
          title: a.before.title,
          ...(a.op.kind === "merge" ? { summary: byId.get(a.op.card)?.summary ?? "" } : {})
        }
      };
    });
    return { edit: edit(applied, done.archived), chapters: done.chapters };
  }

  async function undoStructure(ops: InverseOp[], archived: Record<string, string>): Promise<StructureResult> {
    const map = await repo.readMap(deps.mapPath);
    const cards = await cardsOf(map);
    const root = cards.find(c => c.parent === null);
    if (!root) throw new Error("no_root");
    const nodes: StructureNode[] = cards.map(c => ({ id: c.id, parentId: c.parent, title: c.title }));
    const restore: Record<string, string> = {};
    const detach = (id: string): void => {
      const at = nodes.findIndex(n => n.id === id);
      if (at >= 0) nodes.splice(at, 1);
    };
    // Children stay in the order they are listed; a node goes right after its `after` sibling, else first.
    const attach = (node: StructureNode, after?: string): void => {
      const siblings = nodes.filter(n => n.parentId === node.parentId);
      const behind = after !== undefined ? siblings.find(n => n.id === after) : undefined;
      const at = behind ? nodes.indexOf(behind) + 1 : siblings.length ? nodes.indexOf(siblings[0]) : nodes.length;
      nodes.splice(at, 0, node);
    };
    for (const op of ops) {
      if (op.kind === "remove") detach(op.card);
      else if (op.kind === "restore") {
        if (archived[op.card] === undefined) continue;
        restore[op.card] = archived[op.card];
        attach({ id: op.card, parentId: op.parent || null, title: op.title }, op.after);
      } else if (op.kind === "move") {
        const node = nodes.find(n => n.id === op.card);
        if (!node) continue;
        detach(op.card);
        attach({ ...node, parentId: op.parent || null }, op.after);
      } else {
        const node = nodes.find(n => n.id === op.card);
        if (node) node.title = op.title;
      }
    }
    // Depth first from the root, so a card's children follow it (the map's reading order).
    const final: StructureNode[] = [];
    const walk = (parent: string | null): void => {
      for (const child of nodes.filter(n => n.parentId === parent)) {
        final.push(child);
        walk(child.id);
      }
    };
    walk(null);
    if (final.length !== nodes.length) throw new Error("unsafe");
    const done = await rewrite(cards, final, [], restore);
    return { edit: { applied: [], rejected: [], before: { rootId: root.id, nodes: [] } }, chapters: done.chapters };
  }

  return {
    ai,
    vault,
    fetch,
    download,
    readMap,
    async loadRun() {
      return (await repo.readMap(deps.mapPath)).bookPipeline;
    },
    async saveRun(next: BookRunData | undefined) {
      await repo.updateMap(deps.mapPath, map => {
        if (next === undefined) delete map.bookPipeline;
        else map.bookPipeline = next;
      });
    },
    applyStructure,
    undoStructure,
    async setFields(path: string, patch: PipelineFieldsPatch) {
      await repo.writePipelineFields(path, patch);
    },
    async saveCover(folder, title, url, dl) {
      const name = coverFileName(title, url, dl.ext);
      const path = name ? coverPath(folder, name) : undefined;
      if (!path) return { ok: false };
      try {
        await files.ensureFolder(folder);
        // The name carries the picture's hash: a file already there is the one in use, never overwritten.
        if (!(await files.exists(path))) {
          const data = dl.bytes.buffer.slice(
            dl.bytes.byteOffset,
            dl.bytes.byteOffset + dl.bytes.byteLength
          ) as ArrayBuffer;
          await files.createBinary(path, data);
        }
        return { ok: true, file: path };
      } catch {
        // Another writer created the same path first: that file is the one in use.
        return (await files.exists(path).catch(() => false)) ? { ok: true, file: path } : { ok: false };
      }
    },
    async setCover(path, record: Omit<CoverRecord, "block">) {
      const outcome = await repo.updateNoteRawGuarded(
        path,
        content => {
          const next = setFrontmatterKeys(content, {
            "book-cover": JSON.parse(coverFrontmatterValue(record)) as string
          });
          // The card shows the picture through `topic-cover`; a `topic-cover` the note already has (the owner's) stays.
          const declared = /^---\r?\n[\s\S]*?^topic-cover:/m.test(content);
          return record.file && !record.missing && !declared ? withCover(next, record.file) : next;
        },
        { rejectAiCard: true }
      );
      if (outcome === "written") files.rerender?.(path);
    },
    changed: deps.changed ? () => deps.changed?.() : undefined,
    now: () => (deps.now ? deps.now() : new Date().toISOString()),
    newId: () => (deps.newId ? deps.newId() : crypto.randomUUID()),
    budgetLimit: deps.budgetLimit ? () => deps.budgetLimit?.() ?? 0 : undefined,
    log: line => deps.log(line)
  };
}

/** One BookRun per map path. */
export class BookRuns {
  private readonly runs = new Map<string, BookRun>();
  constructor(private readonly makeHost: (mapPath: string, changed: () => void) => BookHost) {}
  /** The map's run, created on first use (the caller `load()`s it when the map opens). */
  get(mapPath: string, changed: () => void = () => undefined): BookRun {
    let run = this.runs.get(mapPath);
    if (!run) {
      run = new BookRun(this.makeHost(mapPath, changed));
      this.runs.set(mapPath, run);
    }
    return run;
  }
  has(mapPath: string): boolean {
    return this.runs.has(mapPath);
  }
  disposeAll(): void {
    for (const run of this.runs.values()) run.dispose();
    this.runs.clear();
  }
}

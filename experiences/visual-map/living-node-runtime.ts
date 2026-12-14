import { TFile, type App } from "obsidian";
import { isPlaceholder } from "../../core/note-placeholder";
import { decodeCalloutSections, removeSection } from "../../core/repository-note-body";
import { frontmatter, marker } from "../../core/repository-frontmatter";
import { normalizeVaultPath } from "../../core/map-chat-guard";
import { createNoteReadContext, readOnce, type NoteReadContext } from "../../core/note-read-context";
import type { Repository, Note } from "../../repository";
import type { MapDocument } from "../../map-model";
import type { ReferenceGroup } from "../../ai/reference-materials";
import { isAiCard, promptSourceLinks, splitPrompt } from "./prompt-run";
import {
  introducesLivingCycle,
  livingDependencyGraph,
  planLivingMap,
  type LivingDependencyGraph,
  type LivingMapCard
} from "./living-node-map";
import {
  readLivingReferences,
  livingConfigPrompt,
  livingConfigRef,
  livingIdentityStore,
  type LivingAuthorizedNote,
  type LivingSourceRef,
  type resolveLivingSources
} from "./living-node-sources";
import { livingNoteForModel, livingSnapshotRevision, readLivingMarkdown } from "./living-node-markdown";
import {
  livingSelfMaterial,
  livingSourceRevisionText,
  livingValidity,
  type LivingValidity
} from "./living-node-freshness";
import { livingConfigRevision, livingInputRevision, type LivingRead } from "./living-node-state";
import { fitLivingContext, livingModelView, parseLivingSelectors, resolveLivingSection } from "./living-node-retrieval";
import { hasLivingResult, type LivingEvidence } from "./living-node-changes";

export { setLivingIdentityStore } from "./living-node-sources";

/** Map-level sources remain optional, but a missing read must be disclosed instead of silently disappearing. */
export interface LivingMapContext {
  groups: ReferenceGroup[];
  unavailable: number;
}
type LivingMapSources = ReferenceGroup[] | LivingMapContext;

async function readLivingMapContext(
  port: Pick<LivingReadPort, "mapSources" | "signal" | "current">
): Promise<LivingMapContext> {
  try {
    const result = await port.mapSources(port.signal);
    if (port.signal.aborted || !port.current()) throw new Error("cancelled");
    return Array.isArray(result) ? { groups: result, unavailable: 0 } : result;
  } catch (error) {
    if (port.signal.aborted || !port.current() || (error instanceof Error && error.name === "AbortError")) throw error;
    return { groups: [], unavailable: 1 };
  }
}

/** What a local read of the map's cards needs; nothing here calls a model or writes. */
export interface LivingReadPort {
  app: App;
  repo: Repository;
  mapPath: string;
  signal: AbortSignal;
  current(): boolean;
  language(map: MapDocument, note: Note): string;
  mapSources(signal: AbortSignal): Promise<LivingMapSources>;
  /** Notes the caller already read (the view's hydrate); one pass never reads a note the context holds. */
  noteReads?: NoteReadContext;
}

interface Snapshot {
  note: Note;
  content: string;
}

const rawText = (raw: string): string => raw.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "");

function readableMarkdown(raw: string): string {
  let body = decodeCalloutSections(rawText(livingNoteForModel(raw)));
  for (const heading of ["Prompt", "Rules"] as const) body = removeSection(body, heading);
  return body;
}

function ownKnowledge(note: Note, includeTitle = true): string {
  return [
    includeTitle ? note.title : "",
    note.thinkingOrigin,
    note.summary,
    note.preview,
    note.detail,
    note.newFindings
  ]
    .filter(value => value && value.trim() && !isPlaceholder(value))
    .join("\n\n");
}

function usableKnowledge(snapshot: Snapshot): boolean {
  const base = readLivingMarkdown(snapshot.content);
  return (
    hasLivingResult(base) ||
    (base.revision === "empty" &&
      base.output.owner === "ai" &&
      (snapshot.note.aiRun?.result === "ok" || frontmatter(snapshot.content)["living-node-copy-snapshot"] === true) &&
      !!ownKnowledge(snapshot.note, false))
  );
}

function refs(snapshot: Snapshot): LivingSourceRef[] {
  return readLivingReferences(
    frontmatter(snapshot.content)["living-node-refs"],
    promptSourceLinks(snapshot.note.prompt)
  );
}

function allowedLivingNotePath(app: App, path: string): boolean {
  const key = normalizeVaultPath(path);
  const config = normalizeVaultPath(app.vault.configDir);
  return (
    !!key &&
    key === path &&
    !!config &&
    key.toLowerCase() !== config.toLowerCase() &&
    !key.toLowerCase().startsWith(config.toLowerCase() + "/") &&
    key.toLowerCase().endsWith(".md")
  );
}

/** The persisted identity of the note at `path`, bound on first sight. Without a store the path is the identity. */
function noteIdentity(app: App, file: TFile) {
  const store = livingIdentityStore(app);
  if (!store) return { identity: file.path, resolved: true };
  const entry = store.observe(file.path, { ctime: file.stat.ctime, size: file.stat.size });
  return { identity: entry.refId, resolved: entry.state === "resolved" };
}

/** A VAM map file: a `Map.md`, or any note marked `visual-agent-map` (legacy maps). It is VAM's own data, never a note source. */
function isVamMapFile(app: App, file: TFile): boolean {
  return file.name === "Map.md" || marker(app.metadataCache.getFileCache(file)?.frontmatter?.["visual-agent-map"]);
}

export function sourceResolver(app: App) {
  return {
    resolveAuthorized(
      link: string,
      fromPath: string,
      _role?: "explicit" | "map",
      exact?: true
    ): LivingAuthorizedNote | undefined {
      const file = exact
        ? app.vault.getAbstractFileByPath(link)
        : app.metadataCache.getFirstLinkpathDest(link, fromPath);
      if (
        !(file instanceof TFile) ||
        !allowedLivingNotePath(app, file.path) ||
        app.vault.getAbstractFileByPath(file.path) !== file
      )
        return undefined;
      // Refused before an identity is bound, so a map file never enters the identity store.
      if (isVamMapFile(app, file)) return { identity: file.path, path: file.path, mapFile: true };
      const { identity, resolved } = noteIdentity(app, file);
      return { identity, path: file.path, ...(resolved ? {} : { unresolved: true as const }) };
    }
  };
}

function configKey(
  snapshot: Snapshot,
  map: MapDocument,
  id: string,
  port: Pick<LivingReadPort, "language" | "app">
): string {
  const node = map.nodes.find(item => item.id === id);
  if (!node) return "";
  const children = map.nodes.filter(item => item.parentId === id).map(item => item.id);
  return livingSnapshotRevision(
    JSON.stringify([
      livingConfigRevision(
        livingConfigPrompt(snapshot.note.prompt, link => {
          const file = port.app.metadataCache.getFirstLinkpathDest(link, node.path);
          return file instanceof TFile && allowedLivingNotePath(port.app, file.path)
            ? noteIdentity(port.app, file).identity
            : undefined;
        }),
        refs(snapshot).map(ref =>
          livingConfigRef(ref, path => {
            const file = port.app.vault.getAbstractFileByPath(path);
            return file instanceof TFile ? noteIdentity(port.app, file).identity : undefined;
          })
        )
      ),
      node.path,
      [...children].sort(),
      snapshot.note.aiCard === true,
      snapshot.note.aiLocked === true,
      snapshot.note.model,
      snapshot.note.reasoning,
      port.language(map, snapshot.note)
    ])
  );
}

async function prepareMap(port: Pick<LivingReadPort, "repo" | "app">, map: MapDocument, reads?: NoteReadContext) {
  const snapshots = new Map<string, Snapshot>();
  const cards: LivingMapCard[] = [];
  for (const node of map.nodes) {
    let snapshot: Snapshot | undefined;
    try {
      if (!allowedLivingNotePath(port.app, node.path)) throw new Error("unauthorized-source");
      snapshot = await port.repo.readNoteSnapshot(node.path, map, reads);
      snapshots.set(node.id, snapshot);
    } catch {
      // Missing notes cannot execute. A consumer that needs one will fail closed when reading its source.
    }
    let hasKnowledge = false;
    let sourceUnavailable = false;
    let explicitRefs: LivingSourceRef[] = [];
    if (snapshot) {
      try {
        explicitRefs = refs(snapshot);
        hasKnowledge = usableKnowledge(snapshot);
      } catch {
        sourceUnavailable = true;
      }
    }
    cards.push({
      id: node.id,
      parentId: node.parentId,
      path: node.path,
      prompt: snapshot?.note.prompt ?? "",
      aiCard: snapshot?.note.aiCard,
      aiLocked: snapshot?.note.aiLocked,
      hasKnowledge,
      sourceUnavailable,
      explicitRefs
    });
  }
  return { snapshots, cards };
}

/** Before a removal moves files, identify surviving consumers of explicit card
 * references. The removal itself does not erase or retarget the saved IDs. */
export async function livingRemovalConsumers(
  app: App,
  repo: Repository,
  map: MapDocument,
  removed: ReadonlySet<string>
): Promise<string[]> {
  if (!removed.size) return [];
  const { cards } = await prepareMap({ repo, app }, map);
  const planned = planLivingMap(cards, [], sourceResolver(app));
  return cards
    .filter(
      card =>
        !removed.has(card.id) &&
        isAiCard(card) &&
        planned.sources
          .get(card.id)
          ?.sources.some(source => !!source.cardId && removed.has(source.cardId) && source.roles.includes("explicit"))
    )
    .map(card => card.id);
}

/** Preserve the original file and stable node ID when cutting a Living Node
 * or any of its inputs across maps. The old copy/park behavior remains for
 * ordinary, unrelated branches. Refuse identity collisions rather than let
 * an existing explicit reference silently bind to an unrelated card. */
export async function livingCrossCut(
  app: App,
  repo: Repository,
  source: MapDocument,
  destination: MapDocument,
  moved: ReadonlySet<string>,
  destinationParentId?: string | null
): Promise<{ preserveIdentity: boolean; affected: string[] }> {
  const { cards, snapshots } = await prepareMap({ repo, app }, source);
  const planned = planLivingMap(cards, [], sourceResolver(app));
  const affected = cards
    .filter(
      card =>
        isAiCard(card) &&
        (moved.has(card.id)
          ? planned.sources.get(card.id)?.sources.some(input => input.cardId && !moved.has(input.cardId))
          : planned.sources.get(card.id)?.sources.some(input => input.cardId && moved.has(input.cardId)))
    )
    .map(card => card.id);
  const destinationParent = destination.nodes.find(node => node.id === destinationParentId);
  const destinationNote = destinationParent && (await repo.readNoteSnapshot(destinationParent.path, destination));
  const preserveIdentity =
    !!destinationNote?.note.aiCard ||
    affected.length > 0 ||
    cards.some(card => moved.has(card.id) && (card.aiCard || snapshots.get(card.id)?.note.livingNode));
  if (!preserveIdentity) return { preserveIdentity, affected };
  const destinationIds = new Set(destination.nodes.map(node => node.id));
  if (source.nodes.some(node => destinationIds.has(node.id))) throw new Error("ambiguous-card-identity");
  for (const card of cards) {
    if (!moved.has(card.id)) continue;
    if (!snapshots.has(card.id) || card.sourceUnavailable) throw new Error("invalid-source");
    if (card.explicitRefs.some(ref => ref.kind === "card" && !moved.has(ref.id) && destinationIds.has(ref.id)))
      throw new Error("ambiguous-card-identity");
  }
  return { preserveIdentity, affected };
}

/** The metadata cache describes the file only once it has indexed the file's latest write; until then the note is read. */
function cacheSettled(app: App, file: TFile): boolean {
  const indexed = (app.metadataCache as unknown as { fileCache?: Record<string, { mtime?: number } | undefined> })
    .fileCache?.[file.path];
  return !indexed || indexed.mtime === undefined || indexed.mtime >= file.stat.mtime;
}

/** Check the final structural snapshot before Map.md is published. Reordering,
 * layout, viewport and collapse do not change dependencies. Existing cards use
 * their current note bytes (including after a file move); only graph edges that
 * the structural edit creates are prohibited. */
export async function validateLivingStructure(
  app: App,
  repo: Repository,
  before: MapDocument,
  after: MapDocument
): Promise<void> {
  const parentGraph = (map: MapDocument): string =>
    JSON.stringify(
      map.nodes.map(node => [node.id, node.parentId ?? null]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))
    );
  if (parentGraph(before) === parentGraph(after)) return;
  // A cycle needs an AI card. The metadata cache answers this without reading a note; a note it has not indexed yet is unknown.
  const mayBeAi = after.nodes.some(node => {
    const file = app.vault.getAbstractFileByPath(node.path);
    if (!(file instanceof TFile)) return false;
    const cache = app.metadataCache.getFileCache(file);
    return !cache || !cacheSettled(app, file) || !!cache.frontmatter?.["ai-card"];
  });
  if (!mayBeAi) return;
  const { cards } = await prepareMap({ repo, app }, after);
  const oldById = new Map(before.nodes.map(node => [node.id, node]));
  const oldCards = cards
    .filter(card => oldById.has(card.id))
    .map(card => ({
      ...card,
      parentId: oldById.get(card.id)!.parentId
    }));
  if (introducesLivingCycle(oldCards, cards, sourceResolver(app))) throw new Error("living-node-cycle");
}

/** A bounded context read. Revisions cover full readable content, even when only a summary is delivered. */
async function readInputs(
  port: LivingReadPort,
  map: MapDocument,
  id: string,
  snapshot: Snapshot,
  resolved: ReturnType<typeof resolveLivingSources>,
  additionalWarnings: readonly string[] = []
) {
  const base = readLivingMarkdown(snapshot.content);
  const reads: LivingRead[] = [];
  const evidence: LivingEvidence[] = [];
  const documents: { id: string; title: string; scope: string; text: string; revision: string }[] = [];
  const seen = new Set<string>();
  const warnings = [
    ...resolved.failures.filter(failure => !failure.required).map(failure => failure.reason),
    ...additionalWarnings
  ];
  let characters = 0;
  const at = new Date().toISOString();
  const prompt = splitPrompt(snapshot.note.prompt).question;
  const full = /full (?:text|content|history)|complete (?:text|history)|全文|完整內容|完整内容|歷史紀錄|历史记录/i.test(
    prompt
  );
  const selectors = parseLivingSelectors(
    prompt,
    base.records.map(record => record.id)
  );
  const candidates: {
    identity: string;
    title: string;
    content: string;
    scoped: string;
    scope: string;
    revision: string;
    evidenceId: string;
    optional: boolean;
  }[] = [];
  const add = (
    identity: string,
    title: string,
    content: string,
    summary?: string,
    optional = false,
    selected?: string,
    revisionText = content
  ): void => {
    if (seen.has(identity)) return;
    seen.add(identity);
    const revision = livingSnapshotRevision(revisionText);
    const scoped = selected ?? (!full && summary?.trim() && !isPlaceholder(summary) ? summary : content);
    const scope = selected !== undefined ? "section" : scoped === content ? "full" : "summary";
    if (candidates.length >= 100 || characters + scoped.length > 60_000) {
      if (!optional) throw new Error("living-node-context-too-large");
      // Do not grant a citation handle to context that the model never receives.
      warnings.push("map-source-budget-omitted: " + title);
      return;
    }
    characters += scoped.length;
    const evidenceId = "note:" + livingSnapshotRevision(identity + ":" + revision);
    candidates.push({ identity, title, content, scoped, scope, revision, evidenceId, optional });
  };
  /** A quoted `Note > H2 > H3` path whose note is this source delivers exactly that section; none or several fail closed. */
  const sectionTitles = new Set<string>();
  const sections = (title: string, text: string): string | undefined => {
    sectionTitles.add(title);
    const picked = selectors.paths
      .filter(path => path[0] === title)
      .map(path => resolveLivingSection(text, path.slice(1), path));
    return picked.length ? picked.join("\n\n") : undefined;
  };
  // Own user material participates in the input revision independently from AI-generated records.
  add(
    "self:" + id,
    snapshot.note.title,
    ownKnowledge(livingSelfMaterial(snapshot.note, frontmatter(snapshot.content), base.output.text))
  );
  for (const source of resolved.sources) {
    if (port.signal.aborted || !port.current()) throw new Error("cancelled");
    if (!allowedLivingNotePath(port.app, source.path)) throw new Error("unauthorized-source");
    if (source.cardId) {
      const data = await port.repo.readNoteSnapshot(source.path, map, port.noteReads);
      if (isAiCard(data.note) && !usableKnowledge(data)) throw new Error("missing-ai-knowledge");
      const knowledge = readLivingMarkdown(data.content);
      const current = knowledge.output.text || data.note.summary;
      const text = [ownKnowledge(data.note), JSON.stringify(livingModelView(knowledge))].filter(Boolean).join("\n\n");
      const revisionText = livingSourceRevisionText(
        frontmatter(data.content),
        ownKnowledge(data.note),
        livingModelView(knowledge)
      );
      add(source.identity, data.note.title, text, current, false, undefined, revisionText);
    } else {
      const file = port.app.vault.getAbstractFileByPath(source.path);
      if (!(file instanceof TFile) || !allowedLivingNotePath(port.app, file.path)) throw new Error("missing-source");
      const text = port.noteReads
        ? await readOnce(port.noteReads, file.path, () => port.app.vault.read(file))
        : await port.app.vault.read(file);
      const readable = readableMarkdown(text);
      add(source.identity, file.basename, readable, undefined, false, sections(file.basename, readable));
    }
  }
  for (const path of selectors.paths)
    if (!sectionTitles.has(path[0])) warnings.push("section-path-no-source: " + path.join(" > "));
  const mapContext = await readLivingMapContext(port);
  if (mapContext.unavailable > 0) warnings.push("map-source-unavailable");
  for (const group of mapContext.groups) {
    for (const document of group.documents) {
      if (document.external) {
        // External paths require the existing scrubbed gateway identity, never a new direct file read.
        add(
          "map:" + (document.key ?? document.path),
          document.path,
          readableMarkdown(document.content),
          undefined,
          true
        );
        continue;
      }
      if (document.path === map.nodes.find(node => node.id === id)?.path) continue;
      if (!allowedLivingNotePath(port.app, document.path)) {
        warnings.push("map-source-unavailable");
        continue;
      }
      if (resolved.sources.some(source => source.path === document.path)) continue;
      add("map:" + document.path, document.path, readableMarkdown(document.content), undefined, true);
    }
  }
  // One budget for the whole prompt: shell, required sources, required range, recent records, then optional sources.
  const size = (item: (typeof candidates)[number]): number =>
    JSON.stringify({
      id: item.evidenceId,
      title: item.title,
      scope: item.scope,
      text: item.scoped,
      revision: item.revision
    }).length + 1;
  const kept = fitLivingContext({
    prompt,
    language: port.language(map, snapshot.note),
    base,
    documents: candidates.map(item => ({ size: size(item), optional: item.optional })),
    warningRoom:
      candidates.reduce((sum, item) => sum + (item.optional ? item.title.length + 40 : 0), 0) +
      warnings.reduce((sum, item) => sum + item.length + 4, 0)
  });
  candidates.forEach((item, index) => {
    if (item.optional && !kept.has(index)) {
      warnings.push("map-source-budget-omitted: " + item.title);
      return;
    }
    reads.push({ id: item.identity, revision: item.revision, scope: item.scope });
    if (item.scoped.trim()) evidence.push({ id: item.evidenceId, source: item.title, retrievedAt: at });
    documents.push({
      id: item.evidenceId,
      title: item.title,
      scope: item.scope,
      text: item.scoped,
      revision: item.revision
    });
  });
  const inputRevision = livingInputRevision({
    configRevision: configKey(snapshot, map, id, port),
    model: snapshot.note.model,
    language: port.language(map, snapshot.note),
    reads
  });
  return { base, evidence, reads, inputRevision, context: JSON.stringify({ documents, warnings }), prompt, warnings };
}

/** Local validity inspection makes no AI calls. A stale upstream is derived, not persisted as a knowledge change. */
export async function inspectLivingValidity(
  port: LivingReadPort & { onDependencies?: (graph: LivingDependencyGraph) => void }
) {
  const map = await port.repo.readMap(port.mapPath);
  // One pass reads each note once: the view's reads are reused, and every other read is shared across cards.
  const noteReads = port.noteReads ?? createNoteReadContext(map);
  const { snapshots, cards } = await prepareMap(port, map, noteReads);
  const planned = planLivingMap(cards, [], sourceResolver(port.app));
  port.onDependencies?.(livingDependencyGraph(cards, planned));
  const validity = new Map<string, LivingValidity>();
  for (const card of cards) {
    if (!isAiCard(card)) continue;
    if (card.aiLocked) validity.set(card.id, card.hasKnowledge ? "valid" : "none");
    else if (planned.plan.blocked.has(card.id)) validity.set(card.id, card.hasKnowledge ? "stale" : "none");
  }
  // Read the optional map context once, not once per card.
  let groups: Promise<LivingMapSources> | undefined;
  const readPort: LivingReadPort = { ...port, noteReads, mapSources: signal => (groups ??= port.mapSources(signal)) };
  for (const item of planned.plan.order) {
    if (!port.current() || port.signal.aborted) break;
    const snapshot = snapshots.get(item.id);
    const resolved = planned.sources.get(item.id);
    if (!snapshot || !resolved) continue;
    try {
      const data = await readInputs(readPort, map, item.id, snapshot, resolved);
      const pending = (planned.plan.dependencies.get(item.id) ?? []).some(id => validity.get(id) !== "valid");
      validity.set(
        item.id,
        livingValidity(frontmatter(snapshot.content), {
          hasKnowledge: usableKnowledge(snapshot),
          baseRevision: data.base.revision,
          inputRevision: data.inputRevision,
          pending
        })
      );
    } catch {
      validity.set(item.id, cards.find(card => card.id === item.id)?.hasKnowledge ? "stale" : "none");
    }
  }
  return validity;
}

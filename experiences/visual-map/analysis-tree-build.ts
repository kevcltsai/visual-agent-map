import { movedPaths } from "../../core/moved-paths";
import { subtreeIds } from "../../core/subtree-ids";
import { TopicSelection } from "./topic-selection";
import { t, type ContentLanguage } from "../../i18n";
import { Notice } from "obsidian";
import { plainFailure } from "../../ai/plain-error";
import { clone, type MapDocument, type MapNode, type TopicRelation } from "../../map-model";
import { layoutOf, type HeightOf } from "../../map-layout";
import { allowsBranchLayout } from "../../layouts/compose";
import { isManagedMapPath, type Note } from "../../repository";
import {
  AnalysisDraftModal,
  type AnalysisBuildHost,
  type AnalysisBuildInput,
  type AnalysisBuildMemo,
  type AnalysisScopeChoice
} from "./analysis-draft-modal";
import {
  buildScopeSnapshot,
  defaultScope,
  recheckReadSet,
  ScopeError,
  ScopeOverBudgetError,
  type ReadSetCheck,
  type ScopeReader,
  type ScopeSnapshot
} from "../../core/analysis-scope";
import { approvalCurrent, compileDraft, type Draft, type DraftApproval } from "../../core/analysis-draft";
import {
  CommitCancelledError,
  CommitRejectedError,
  CommitStaleError,
  commitAnalysisTree
} from "../../core/analysis-commit";
import { clearOfTexts } from "../../map-layout-text";
import { addAnalysisTree, analysisTreeNode } from "../../core/analysis-commit-here";
import { AnalysisDraftError } from "../../core/analysis-draft-service";
import { BookTreeBuild } from "./book-tree-build";
import type { App } from "obsidian";
import type VisualAgentMapPlugin from "../../main";

/** What Build Analysis Tree needs from the map view. */
export interface AnalysisTreeHost {
  app(): App;
  plugin(): VisualAgentMapPlugin;
  map(): MapDocument | null;
  path(): string;
  notes(): Map<string, Note>;
  selection(): TopicSelection;
  captureSession(): () => boolean;
  usageMapField(): { usageMapPath?: string };
  writeNewBranches(
    before: MapDocument,
    create: (
      copies: MapNode[],
      pairs: Array<{ from: string; to: string }>,
      relations: TopicRelation[]
    ) => Promise<void>,
    placeTree: (nodes: MapNode[], copies: MapNode[], map: MapDocument) => MapNode[]
  ): Promise<MapNode[]>;
  contentLanguage(map: MapDocument, goal: string): ContentLanguage;
  cardHeightOf(): HeightOf;
  /** Opens the written map in a new tab; false when it did not open there. */
  openInNewTab(path: string): Promise<boolean>;
  render(): void;
  focusNode(node: MapNode): void;
}

/** Build Analysis Tree: the window's host, and writing the approved tree into the open map. */
export class AnalysisTreeBuild {
  constructor(private readonly host: AnalysisTreeHost) {}
  private get app(): App {
    return this.host.app();
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get map(): MapDocument | null {
    return this.host.map();
  }
  private get path(): string {
    return this.host.path();
  }
  /** Scope budget of a Build: nodes and characters of titles plus saved summaries. Over it the user narrows the scope; nothing is cut. */
  static readonly ANALYSIS_SCOPE_BUDGET = { maxNodes: 100, maxChars: 40_000 };
  /**
   * Build Analysis Tree (map level): opens the Build window on the selected topic's subtree, else the map's only root; with several
   * roots and no selection the window asks the user to choose. Nothing is written until a later review creates the map.
   */
  open(): void {
    const map = this.map;
    if (!map) {
      new Notice(t("ui.analysis_build_no_topics"));
      return;
    }
    // An empty map still opens the window: only the goal-only mode is available there.
    const picked = map.nodes.length
      ? defaultScope(map, this.host.selection().state.selected)
      : { kind: "choose" as const };
    new AnalysisDraftModal(this.app, this.buildHost(picked.kind === "choose" ? null : picked.rootId)).open();
  }
  /** "Make a book tree": a book tree from the selected topic, on this same map (see book-tree-build.ts). */
  makeBook(): void {
    void new BookTreeBuild(this.host).make();
  }
  selectedCards(): string[] {
    const { selected, multiSelected } = this.host.selection().state;
    return selected ? [selected, ...multiSelected] : [...multiSelected];
  }
  /** The book tree for the topic `sourceId` (its branches, or the cards picked by hand), made the same way (the picture-book start uses it so the research is never written to). */
  makeBookFrom(sourceId: string, picks?: readonly string[]): Promise<boolean> {
    return new BookTreeBuild(this.host).make(sourceId, picks);
  }
  /** The Build window's inputs when it was closed without creating (this view's memory only; created or reloaded: empty). */
  private analysisBuildMemo: AnalysisBuildMemo | null = null;
  /**
   * "This map, a new tree" needs a map that is managed, ordinary and in a direction that lets one tree go down on its own: not an
   * AIM map, and not radial, timeline or fishbone (they take no branch arrangement).
   */
  private analysisHereAvailable(): boolean {
    const map = this.map;
    if (!map || !isManagedMapPath(this.plugin.settings, this.path)) return false;
    if (map.aim) return false;
    return allowsBranchLayout(layoutOf(map).direction);
  }
  buildHost(initialRootId: string | null): AnalysisBuildHost {
    const session = this.host.captureSession();
    const titleOf = (id: string, path: string): string => this.host.notes().get(id)?.title || path;
    const countBelow = (rootId: string): number => subtreeIds(this.map?.nodes ?? [], [rootId]).size;
    // The snapshot of the latest build: the create step rechecks the source against it (spec section 6.1).
    let snapshot: ScopeSnapshot | null = null;
    let sourceMapPath: string | null = null;
    const readerFor = (map: MapDocument): ScopeReader => ({
      readNote: async path => {
        const note = await this.plugin.repo.readNote(path, map);
        return { title: note.title, summary: note.summary };
      }
    });
    const getMemo = (): AnalysisBuildMemo | null => this.analysisBuildMemo;
    const recheck = async (): Promise<ReadSetCheck> => {
      // Goal-only build: there is no source scope to recheck.
      if (!snapshot)
        return { ok: true, scopeInvalid: false, changed: [], missing: [], added: [], permissionChanged: [] };
      const map = this.map;
      if (!map || !session() || !movedPaths.same(this.path, sourceMapPath))
        return { ok: false, scopeInvalid: true, changed: [], missing: [], added: [], permissionChanged: [] };
      return recheckReadSet(readerFor(map), map, snapshot);
    };
    return {
      initialRootId,
      hereAvailable: () => this.analysisHereAvailable(),
      get remembered() {
        return getMemo();
      },
      remember: next => {
        this.analysisBuildMemo = next;
      },
      review: {
        unavailable: () => (this.plugin.kfOperations ? null : t("ui.analysis_review_unavailable")),
        create: async (request, isCancelled) => {
          if (request.placement === "here")
            return this.writeAnalysisTreeHere(request, { isCancelled, recheck, session });
          const store = this.plugin.kfOperations;
          if (!store) throw new Error(t("ui.analysis_review_unavailable"));
          const { model } = this.plugin.currentModelChoice();
          const result = await commitAnalysisTree(
            { ...request, model, modelSource: "workspace" },
            {
              repo: this.plugin.repo,
              store,
              recheck,
              isCancelled
            }
          );
          // The commit wrote notes and Map.md directly; derive their Reference Links. Never after a partial write (that throws above).
          await this.plugin
            .mutate(() => this.plugin.rebuildDerivedData({ roots: [this.plugin.repo.topicRoot(result.mapPath)] }))
            .catch(() => undefined);
          return result;
        },
        open: async (path, focusNodeId) => {
          if (focusNodeId && movedPaths.same(path, this.path)) return this.focusAnalysisRoot(focusNodeId);
          if (!(await this.host.openInNewTab(path))) throw new Error(t("ui.analysis_review_open_failed"));
        },
        notify: message => void new Notice(message)
      },
      choices: () => {
        const nodes = this.map?.nodes ?? [];
        const children = new Map<string | null, typeof nodes>();
        for (const node of nodes) children.set(node.parentId, [...(children.get(node.parentId) ?? []), node]);
        const out: AnalysisScopeChoice[] = [];
        const seen = new Set<string>();
        const walk = (parent: string | null, depth: number): void => {
          for (const node of children.get(parent) ?? []) {
            if (seen.has(node.id)) continue;
            seen.add(node.id);
            out.push({ id: node.id, title: titleOf(node.id, node.path), depth });
            walk(node.id, depth + 1);
          }
        };
        walk(null, 0);
        return out;
      },
      describe: rootId => {
        const node = this.map?.nodes.find(item => item.id === rootId);
        return node ? { title: titleOf(node.id, node.path), nodes: countBelow(rootId) } : null;
      },
      generate: async (input: AnalysisBuildInput, signal) => {
        const map = this.map;
        if (!session() || !map || signal.aborted) throw new Error(t("ui.analysis_build_not_started"));
        const settings = this.plugin.settings;
        const { model, reasoning } = this.plugin.currentModelChoice();
        let result: Awaited<ReturnType<AnalysisBuildHost["generate"]>> = null;
        try {
          const ran = await this.plugin.confirmAiUsage(model, async () => {
            if (!session() || signal.aborted) return;
            let scope: ScopeSnapshot | undefined;
            if (input.rootId !== null) {
              scope = await buildScopeSnapshot(
                readerFor(map),
                map,
                input.rootId,
                AnalysisTreeBuild.ANALYSIS_SCOPE_BUDGET
              );
              if (!session() || signal.aborted) return;
            }
            snapshot = scope ?? null;
            sourceMapPath = scope ? this.path : null;
            result = await this.plugin.analysisDraft.generate(
              {
                goal: input.goal,
                ...(input.framework.length ? { userFramework: input.framework } : {}),
                ...(scope ? { scope } : {}),
                language: settings.language,
                contentLanguage: this.host.contentLanguage(map, input.goal),
                model,
                reasoning,
                ...this.host.usageMapField()
              },
              signal
            );
          });
          return ran ? result : null;
        } catch (error) {
          if (error instanceof AnalysisDraftError) throw error;
          if (error instanceof ScopeOverBudgetError) throw new Error(t("error.analysis_draft_over_budget"));
          if (error instanceof ScopeError) throw new Error(t("ui.analysis_build_scope_gone"));
          throw new Error(plainFailure(t("error.plain_analysis_context"), error));
        }
      }
    };
  }
  /**
   * Build Analysis Tree, "this map, a new tree": writes the approved outline as a new top-level tree of the open map, to the right of
   * every existing card, in one transaction and one history step (Cmd+Z removes the whole tree). Nothing is written when the window
   * closed, the source changed or the map is not the one the window was opened on; a failure midway parks the notes in Unassigned
   * and leaves the map as it was. No map sources are written (the material is this map's own cards; sources are not undoable).
   */
  private async writeAnalysisTreeHere(
    request: { draft: Draft; approval: DraftApproval },
    ports: { isCancelled(): boolean; recheck(): Promise<ReadSetCheck>; session(): boolean }
  ): Promise<{ mapPath: string; focusNodeId: string }> {
    if (!approvalCurrent(request.draft, request.approval)) throw new CommitRejectedError("stale_approval");
    let outcome: { rootId: string } | { error: unknown } | undefined;
    // Failures are returned to the window (plain words in its banner), not announced a second time by the write queue.
    await this.plugin.mutate(async () => {
      try {
        const map = this.map;
        if (!map || !ports.session() || !this.analysisHereAvailable())
          throw new Error(t("ui.analysis_placement_here_off"));
        const { model } = this.plugin.currentModelChoice();
        const before = clone(map);
        const tops = await this.host.writeNewBranches(
          before,
          async copies => {
            const check = await ports.recheck();
            if (!check.ok) throw new CommitStaleError(check);
            if (ports.isCancelled()) throw new CommitCancelledError();
            const compiled = compileDraft(request.draft, () => crypto.randomUUID());
            for (const item of compiled) {
              const note = await this.plugin.repo.createNote(item.title, model, before, this.path, "workspace", {
                nodeId: item.id
              });
              copies.push(analysisTreeNode(item, note));
            }
          },
          (nodes, copies, current) =>
            clearOfTexts(
              {
                nodes: addAnalysisTree(
                  nodes.filter(node => !copies.some(copy => copy.id === node.id)),
                  copies,
                  this.host.cardHeightOf(),
                  layoutOf(current)
                ),
                items: current.canvasItems ?? []
              },
              new Set(copies.map(copy => copy.id)),
              this.host.cardHeightOf()
            ).nodes
        );
        const root = tops[0];
        if (!root) throw new Error(t("ui.analysis_review_cancelled"));
        outcome = { rootId: root.id };
      } catch (error) {
        outcome = { error };
      }
    });
    if (!outcome || "error" in outcome) throw outcome ? outcome.error : new Error(t("ui.analysis_review_cancelled"));
    return { mapPath: this.path, focusNodeId: outcome.rootId };
  }
  /** After "this map, a new tree": the new root card is chosen, in view and holds the keyboard focus. */
  private focusAnalysisRoot(id: string): void {
    const node = this.map?.nodes.find(item => item.id === id);
    if (!node) return;
    this.host.selection().setSelected(id);
    this.host.render();
    this.host.focusNode(node);
  }
}

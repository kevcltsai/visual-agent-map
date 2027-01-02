import { movedPaths } from "../../core/moved-paths";
import type { ChatTurns } from "./chat-turns";
import { bookIdOfTree, openBook } from "../../core/book-pipeline/books";
import { bookRootOf, bookTreeRoots, bookScopeNodes, bookTreeNodes, planBookTree } from "../../core/book-tree";
import { bookLanguage } from "../../core/book-pipeline/run-models";
import { aiToolMissing } from "./book-ai-gate";
import { refusedWithoutWeb } from "./web-switch";
import { unitForLanguage } from "../../core/book-pipeline/length-plan";
import { bookStructure } from "../../core/book-pipeline/structure";
import { bookReadingOrder } from "./presentation-order";
import { t } from "../../i18n";
import { Notice } from "obsidian";
import { BookPipelineRunError, type AuthorInput, type AuthorOutcome } from "./book-pipeline-run";
import {
  BOOK_OPEN_SOURCES_RULE,
  bookAuthorRequirements,
  bookCheckedCardsRule,
  effectiveSettings
} from "../../core/book-pipeline/settings";
import { parseBookPlanDecisions } from "../../core/book-pipeline/plan-text";
import {
  BOOK_SETTING_FIELDS,
  bookKindOf,
  type BookSettings,
  readBookPipeline,
  readPipelineStage
} from "../../core/book-pipeline/model";
import type { BookProgressModel, CardLights } from "../../core/book-pipeline/progress";
import { bookProgressAnswerText, bookProgressOf, bookRefusalText, isBookGate1Waiting } from "./book-pipeline-ui";
import { CARD_ACTION_REASONS, type CardAvailability } from "./card-actions";
import {
  BOOK_SUGGEST_TIMEOUT_MS,
  BookSettingsViewModal,
  BookStartModal,
  type BookStartModels,
  deletedChapterTitles
} from "./book-pipeline-start-modal";
import { TaskOptions } from "./modals";
import { type App } from "obsidian";
import type VisualAgentMapPlugin from "../../main";
import { type AnalysisTreeBuild } from "./analysis-tree-build";
import { type BookBar } from "./book-bar";
import {
  BookSourcePick,
  bookMaterial,
  bookSourceTrees,
  bookTreesToPick,
  meantSourceTree,
  picksOf,
  sourceTreeRows,
  type BookMaterial
} from "./book-source-tree";
import type { MapDocument } from "../../map-model";
import { type BookChapterReview } from "./book-chapter-review";
import { Modal } from "obsidian";
import { type ResearchRun } from "./research-run";
import { type ResearchOutcome } from "./card-research";
import { type RunAvailability } from "./run-availability";
import { type MapSession } from "./session/map-session";
import { chapterReferenceSources } from "./chapter-ref-sources";

/** What starting and running a picture book needs from the map view. */
export interface BookStartHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  app(): App;
  bookBar(): BookBar;
  chapterReview(): BookChapterReview;
  chatTurns(): Pick<ChatTurns, "round">;
  researchRun(): ResearchRun;
  runAvailability(): RunAvailability;
  closed(): boolean;
  render(): void;
  notesLoading(): boolean;
  /** Makes a book tree from a topic (see book-tree-build.ts) and says which cards are selected. */
  bookTrees(): Pick<AnalysisTreeBuild, "makeBookFrom" | "selectedCards">;
  openMapModal<M extends Modal>(modal: M): M;
}

/** The book's progress model, its start and settings cards, and the runner's author step. */
export class BookStart {
  constructor(private readonly host: BookStartHost) {}
  private get map(): MapSession["map"] {
    return this.host.session().map;
  }
  private get path(): string {
    return this.host.session().path;
  }
  private get notes(): MapSession["notes"] {
    return this.host.session().notes;
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get app(): App {
    return this.host.app();
  }
  private get bookBar(): BookBar {
    return this.host.bookBar();
  }
  private get chapterReview(): BookChapterReview {
    return this.host.chapterReview();
  }
  private get chatTurns(): ReturnType<BookStartHost["chatTurns"]> {
    return this.host.chatTurns();
  }
  private get researchRun(): ResearchRun {
    return this.host.researchRun();
  }
  private get runAvailability(): RunAvailability {
    return this.host.runAvailability();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  /** The picture-book start card while it is open (closed with the view). */
  bookStartModal: BookStartModal | null = null;
  /** The book's progress model for the paint in progress (built once, not once per card); null outside a paint. */
  paintBookModel: { value: BookProgressModel | undefined } | null = null;
  /** The book's one progress model, with the inputs the bar reads; undefined without a usable (old-engine) book. */
  bookModel(): BookProgressModel | undefined {
    if (!this.map || !this.path || this.bookBar.isV2BookMap()) return undefined;
    const read = readBookPipeline(this.map);
    if (read.kind !== "usable") return undefined;
    return bookProgressOf(
      read.data,
      this.plugin.getBookPipelineProgress(this.path),
      id => readPipelineStage(this.notes.get(id)?.pipelineStage),
      id => this.notes.get(id)?.pipelineIssue,
      id => this.chapterReview.isResolved(id)
    );
  }
  /** A card's three lights from the one progress model (the bar reads the same model); undefined for a card outside the run. */
  bookLightsOf(nodeId: string): CardLights | undefined {
    return (this.paintBookModel ? this.paintBookModel.value : this.bookModel())?.cards.find(
      card => card.nodeId === nodeId
    );
  }
  /** The chat's answer when asked how far the book is; null on a map without a book (the message then goes to the AI). */
  bookProgressFromChat(): string | null {
    if (this.host.notesLoading()) return null;
    const model = this.bookModel();
    return model ? bookProgressAnswerText(model) : null;
  }
  /** The bar's "Book settings": the root topic's six settings as the run reads them (its own value, else the plan's decision), read-only. */
  async showBookSettings(): Promise<void> {
    const root = this.map ? bookRootOf(this.map) : undefined;
    const run = this.map ? readBookPipeline(this.map) : undefined;
    try {
      if (!root) throw new Error("missing");
      const card = await this.plugin.readBookCardForChat(root.path);
      this.host.openMapModal(
        new BookSettingsViewModal(
          this.app,
          effectiveSettings(card.settings, parseBookPlanDecisions(card.raw)),
          card.sourceCheck ?? "summary",
          card.tokenLimit ?? null,
          // The run's own reading time (an older run has none: nothing is shown, and the old hint stays).
          run?.kind === "usable" ? run.data.lengthPlan?.minutes : undefined,
          // The kind is the book tree's own (its root's `book-kind`); a value this version cannot read is said so, never shown as illustrated.
          card.bookKindUnreadable
            ? "unreadable"
            : run?.kind === "usable" || card.bookKind
              ? bookKindOf(card.bookKind ?? (run?.kind === "usable" ? run.data.kind : undefined))
              : undefined
        )
      );
    } catch {
      new Notice(t("ui.book_settings_view_failed"));
    }
  }
  /** The chat's "continue" while the run waits at gate 1: confirms the plan. null when this map is not waiting there. */
  bookGate1FromChat(): Promise<string> | null {
    const path = this.path;
    const read = this.map ? readBookPipeline(this.map) : null;
    if (!path || !read || read.kind !== "usable") return null;
    if (!isBookGate1Waiting(this.plugin.getBookPipelineProgress(path), read.data)) return null;
    return this.plugin.confirmBookGate1(path).then(
      () => {
        if (!this.closed) this.host.render();
        return t("ui.book_chat_gate1_confirmed");
      },
      error => {
        if (!this.closed) this.host.render();
        return bookRefusalText(error);
      }
    );
  }
  /** What the start window would be about; `startable`: it can open, else the entry answers with its own sentence. */
  private startsWith(
    material: BookMaterial | undefined,
    restartAsked: boolean,
    of: MapDocument | null = this.map
  ): {
    preview: ReturnType<BookStart["bookTreePreview"]>;
    map: MapDocument;
    existing: ReturnType<typeof readBookPipeline>;
    roots: MapDocument["nodes"];
    restart: boolean;
    startable: boolean;
  } | null {
    if (!of) return null;
    // A map with research and no book yet: the card opens on the book tree that Start will make (nothing is on the map until then).
    // A title alone whose note is still empty becomes the book's own root; one with text in it stays as it is, the book grows beside it.
    const title = material?.kind === "title" ? of.nodes.find(node => node.id === material.sourceId) : undefined;
    const inPlace = !!title && (title.treeKind === "book" || !this.notes.get(title.id)?.detail.trim());
    const preview = inPlace ? null : this.bookTreePreview(material);
    const map = preview?.map ?? of;
    const scoped = bookScopeNodes(map);
    const roots = scoped.filter(node => !node.parentId);
    // A map with a run still going (or one that cannot be read) has nothing to confirm: the entry answers with its own sentence.
    // So does a map without exactly one root topic: the card would only lead to the same refusal.
    const existing = readBookPipeline(map);
    // A restart is only for a run that is stopped (any phase before done): the card opens, and confirming replaces that run.
    const restart = restartAsked && existing.kind === "usable" && existing.data.status === "stopped";
    const free =
      existing.kind === "absent" || (existing.kind === "usable" && existing.data.phase === "done") || restart;
    const startable = free && roots.length === 1 && (scoped.length >= 2 || !!material);
    return { preview, map, roots, existing, restart, startable };
  }
  /**
   * Which book tree a start is about, on a map with several: the picked one, the one holding the selected cards, or "ask". Undefined
   * where nothing is to choose (one book tree or none, a book in the middle of its work, a restart of the open one).
   */
  private bookTreeMeant(options: {
    restart?: boolean;
    tree?: string;
  }): { tree: string } | { ask: string[] } | undefined {
    const trees = this.map && !options.restart ? bookTreesToPick(this.map) : [];
    if (!this.map || !trees.length) return undefined;
    if (options.tree && trees.includes(options.tree)) return { tree: options.tree };
    const tree = meantSourceTree(this.map, trees, this.host.bookTrees().selectedCards());
    return tree ? { tree } : { ask: trees };
  }
  /** Opens the book of another tree of this map, as it was left: its bar takes the place of the one shown now. */
  private openBookOf(path: string, tree: string): Promise<void> {
    return this.bookBar.bookEntry(() => this.plugin.bookPipelineRuns.openBook(path, tree));
  }
  /** Whether a press of 圖文書 leads straight to its start window: nothing is asked, refused or set up first. */
  opensWindow(): boolean {
    if (!this.path || !this.map || this.plugin.settings.webResearch === false || this.bookBar.isV2BookMap())
      return false;
    if (aiToolMissing(this.plugin)) return false;
    // Several book trees: a press asks which one, or opens the book of the selected one.
    if (bookTreesToPick(this.map).length) return false;
    const material = bookMaterial(this.map, this.host.bookTrees().selectedCards(), {});
    if (!material && bookSourceTrees(this.map).length > 1) return false;
    return !!this.startsWith(material, false)?.startable;
  }
  /** The toolbar button and the command: start a picture-book run on this map. */
  async startBookPipelineFromUi(
    options: {
      restart?: boolean;
      prefill?: { reader?: string; minutes: number };
      /** The tree the owner picked when asked which one. */
      sourceId?: string;
      /** The book tree the owner picked when the map holds several. */
      tree?: string;
      /** "Use the whole tree": the selection is not the book's material. */
      whole?: boolean;
    } = {}
  ): Promise<void> {
    if (!this.path || !this.map || refusedWithoutWeb(this.plugin.settings)) return;
    if (this.bookBar.isV2BookMap()) {
      new Notice(t("ui.book_v2_notice"));
      return;
    }
    const path = this.path;
    const pick = (trees: readonly string[], onPick: (rootId: string) => object): void =>
      void this.host.openMapModal(
        new BookSourcePick(
          this.app,
          sourceTreeRows(this.map!, trees, id => this.notes.get(id)?.title ?? ""),
          rootId => {
            if (!this.closed && movedPaths.same(this.path, path))
              void this.startBookPipelineFromUi({ ...options, ...onPick(rootId) });
          }
        )
      );
    // Several book trees: the selected one, else the owner is asked. A tree whose book was put aside is opened again as it was left.
    const meant = this.bookTreeMeant(options);
    if (meant && "ask" in meant) return pick(meant.ask, tree => ({ tree }));
    const tree = meant && meant.tree !== bookRootOf(this.map)?.id ? meant.tree : undefined;
    if (tree && bookIdOfTree(this.map, tree)) return this.openBookOf(path, tree);
    const opened = { ...this.map };
    if (tree) openBook(opened, tree);
    // No book yet: the book is made of what is selected, else of the whole tree; with several trees and none meant the owner is asked once.
    const trees = bookSourceTrees(opened);
    const material = bookMaterial(opened, this.host.bookTrees().selectedCards(), options);
    if (!material && trees.length > 1) return pick(trees, sourceId => ({ sourceId }));
    const about = this.startsWith(material, options.restart === true, opened);
    if (!about) return;
    const { preview, map, roots, existing, restart } = about;
    if (!about.startable) return this.bookBar.bookEntry(() => this.plugin.startBookPipeline(path));
    if (this.bookStartModal?.isShown) return;
    // Before anything is asked: no AI tool found opens the setup with Codex and Claude Code; only Claude Code switches to Sonnet.
    if (this.plugin.bookAiBlocked?.()) return;
    const root = roots.length === 1 ? roots[0] : undefined;
    const rootNote = root && !preview ? await this.plugin.repo.readNote(root.path).catch(() => null) : null;
    if (this.closed || this.bookStartModal?.isShown) return;
    // The grey suggestions: one call on the picture model, made only once "More settings" is open (nobody sees them before), dropped
    // when the card closes (Start, Cancel, view closed) or after 20 s.
    const suggesting = new AbortController();
    let suggestTimer: number | undefined;
    // A chapter not loaded into the view is named by its file name, so a deleted chapter of the same name is not reported as gone.
    const chapterTitles = new Map(
      map.nodes.map(node => [
        node.id,
        preview?.titles.get(node.id) ??
          this.notes.get(node.id)?.title ??
          (node.path.split("/").pop() ?? "").replace(/\.md$/, "")
      ])
    );
    // The card's language: the map's remembered one, else the one the titles are written in, else the interface's (the owner may change it).
    const language = bookLanguage({
      map,
      titles: [rootNote?.title ?? "", ...chapterTitles.values()],
      ui: this.plugin.settings.language
    });
    const startOrder = bookReadingOrder(map);
    const parentIds = new Map(map.nodes.map(node => [node.id, node.parentId]));
    const startStructure = bookStructure(startOrder, id => parentIds.get(id), root?.id ?? "");
    const modal = new BookStartModal(this.app, {
      cards: startOrder.length,
      // With one tree there is nothing to mix up.
      ...(preview && trees.length > 1 ? { treeTitle: this.notes.get(preview.sourceId)?.title } : {}),
      ...(!preview && root && bookTreeRoots(map.nodes).length > 1 ? { treeTitle: this.notes.get(root.id)?.title } : {}),
      material: {
        kind: material?.kind ?? "all",
        count: material?.cards.length ?? startOrder.length,
        title: material ? this.notes.get(material.sourceId)?.title : undefined,
        over: preview?.over
      },
      ...(material?.kind === "picked" || material?.kind === "branch"
        ? { onWholeTree: () => void this.startBookPipelineFromUi({ ...options, whole: true }) }
        : {}),
      trialCards: startStructure.trialOf().length,
      structure: {
        chapters: startStructure.chapters.length,
        sections: startStructure.chapters.reduce((sum, id) => sum + startStructure.sectionsOf(id).length, 0)
      },
      models: {
        plan: this.plugin.settings.bookPlanModel,
        write: this.plugin.settings.bookWriteModel,
        images: this.plugin.settings.bookImageModel,
        proof: this.plugin.settings.bookProofModel
      },
      modelChoice: {
        options: () => this.plugin.availableModels(),
        label: model => this.plugin.modelLabel(model)
      },
      onMoreOpen: () => beginSuggesting(),
      settings: rootNote?.bookSettings ?? {},
      sourceCheck: rootNote?.bookSourceCheck ?? "summary",
      tokenLimit: rootNote?.bookTokenLimit,
      ...(rootNote?.bookReadingMinutes !== undefined ? { readingMinutes: rootNote.bookReadingMinutes } : {}),
      ...(rootNote?.bookKind ? { kind: rootNote.bookKind } : {}),
      ...(options.prefill ? { prefill: options.prefill } : {}),
      unit: unitForLanguage(language),
      language,
      deletedChapterTitles: deletedChapterTitles(
        existing.kind === "usable" ? existing.data.chapters : undefined,
        chapterTitles
      ),
      chapterTitles: [...chapterTitles.values()],
      onClose: () => {
        window.clearTimeout(suggestTimer);
        suggesting.abort();
      },
      onStart: (patch, sourceCheck, tokenLimit, minutes, kind, chosen, models) => {
        void this.bookBar.bookEntry(async () => {
          // A chat chain holding the map refuses before anything is written.
          if (this.bookPipelineBlocked()) throw new BookPipelineRunError("blocked");
          // The book tree is made only now: a card closed with Cancel leaves the map as it was. The settings go on its root.
          let target = root;
          if (preview) {
            if (!(await this.host.bookTrees().makeBookFrom(preview.sourceId, material && picksOf(material)))) return;
            target = this.map ? bookRootOf(this.map) : undefined;
            if (!target) return;
          }
          // The models picked in the card are saved only now (a Cancel leaves the settings as they were); the run reads them from there.
          await this.saveBookModels(models);
          // Only the fields the owner changed are written, and only to the root topic; an empty field is left for the global plan.
          if (target && Object.keys(patch).length) await this.plugin.repo.writeBookSettings(target.path, patch);
          // The source check is stored on the root only when it changed (summary removes the key).
          if (target && sourceCheck !== (rootNote?.bookSourceCheck ?? "summary"))
            await this.plugin.repo.writeBookSourceCheck(target.path, sourceCheck);
          // The token limit is stored on the root only when it changed (automatic removes the key).
          if (target && tokenLimit !== rootNote?.bookTokenLimit)
            await this.plugin.repo.writeBookTokenLimit(target.path, tokenLimit);
          // The reading time is saved before the run starts: the runner reads it from the root and keeps it with the run. A failed write
          // throws here, so the run never starts with another length.
          if (target && minutes !== rootNote?.bookReadingMinutes)
            await this.plugin.repo.writeBookReadingMinutes(target.path, minutes);
          // The kind of book is saved the same way (illustrated removes the key), still before the run reads it.
          if (target && kind !== bookKindOf(rootNote?.bookKind))
            await this.plugin.repo.writeBookKind(target.path, kind);
          await this.plugin.startBookPipeline(path, {
            ...(restart ? { restart: true } : {}),
            ...(tree ? { tree } : {}),
            ...(chosen ? { language: chosen } : {})
          });
        });
      }
    });
    const suggestCall = !!root && BOOK_SETTING_FIELDS.some(field => !rootNote?.bookSettings?.[field]?.trim());
    const beginSuggesting = (): void => {
      if (!root || !suggestCall) return;
      suggestTimer = window.setTimeout(() => suggesting.abort(), BOOK_SUGGEST_TIMEOUT_MS);
      const children = map.nodes.filter(node => node.parentId === root.id).slice(0, 40);
      const request = (async (): Promise<BookSettings> => {
        const chapters = (
          await Promise.all(
            children.map(node =>
              preview
                ? Promise.resolve(chapterTitles.get(node.id) ?? "")
                : this.plugin.repo.readNote(node.path).then(
                    note => note.title,
                    () => ""
                  )
            )
          )
        ).filter(Boolean);
        return this.plugin.suggestBookSettings(
          { mapPath: path, language, title: rootNote?.title ?? "", summary: rootNote?.summary ?? "", chapters },
          suggesting.signal
        );
      })();
      const dropped = new Promise<never>((_, reject) =>
        suggesting.signal.addEventListener("abort", () => reject(new Error("suggestion dropped")), { once: true })
      );
      // Failed, timed out or late: the fields stay blank and the card starts as usual.
      void Promise.race([request, dropped]).then(
        found => modal.setSuggestions(found),
        () => modal.setSuggestions(null)
      );
      request.catch(() => undefined);
    };
    this.bookStartModal = modal;
    this.host.openMapModal(modal);
    // No call is made (every field filled, or no root): the "thinking up suggestions" line must not stay.
    if (!suggestCall) modal.setSuggestions(null);
  }
  private async saveBookModels(models: BookStartModels): Promise<void> {
    const settings = this.plugin.settings;
    const picked = {
      bookPlanModel: models.plan,
      bookWriteModel: models.write,
      bookImageModel: models.images,
      bookProofModel: models.proof
    };
    if ((Object.keys(picked) as (keyof typeof picked)[]).every(key => settings[key] === picked[key])) return;
    Object.assign(settings, picked);
    await this.plugin.saveSettings();
  }
  /**
   * The old whole-map start rewrote the research cards (plan callout, properties, positions, then their text). A map without a book
   * tree or a book run therefore starts on a book tree made of `material` (see bookMaterial); this is that tree as
   * the start card shows it (cards in memory only). Null without a source: a map with a run already (an older book, started or
   * finished) or a book tree is left as it is.
   */
  private bookTreePreview(
    material: BookMaterial | undefined
  ): { map: MapDocument; sourceId: string; titles: Map<string, string>; over: number } | null {
    const map = this.map;
    if (!map || !material) return null;
    const { sourceId } = material;
    const titleOf = (id: string): string => this.notes.get(id)?.title || "";
    const plan = planBookTree(
      map.nodes,
      sourceId,
      titleOf,
      title => t("ui.book_tree_root_0", title),
      () => crypto.randomUUID(),
      picksOf(material)
    );
    if (!plan) return null;
    const cards = [plan.root, ...plan.chapters];
    const blank = cards.map(() => ({ id: "", path: "", parentId: null, x: 0, y: 0, collapsed: false }));
    return {
      map: { ...map, nodes: [...map.nodes, ...bookTreeNodes(plan, blank)] },
      sourceId,
      over: plan.over,
      titles: new Map(cards.map(card => [card.id, card.title]))
    };
  }
  /** True while a conversation chain or a multi-select research holds this map: a picture-book run must not start or write then. */
  bookPipelineBlocked(): boolean {
    return (
      (!!this.chatTurns.round && !this.bookBar.bookStructureOwn) ||
      this.bookBar.bookPlanApplying ||
      this.plugin.expansionBatches.get(this.runAvailability.multiResearchKey())?.status === "running"
    );
  }
  /** The picture-book author step: one card's single-card research (rewrite, no charts), mapped to the runner's outcomes. */
  async runBookAuthor(input: AuthorInput): Promise<AuthorOutcome> {
    const node = this.map?.nodes.find(item => item.id === input.nodeId);
    if (!node || !movedPaths.same(node.path, input.path)) return { outcome: "failed", reason: "missing" };
    let outcome: ResearchOutcome | undefined;
    const choices: TaskOptions = {
      rewrite: true,
      runOnce: { model: input.model, reasoning: input.reasoning },
      researchMode: "research",
      researchDepth: "normal",
      visualMode: "off",
      requirements:
        (input.requirements ??
          (input.instruction
            ? `${bookAuthorRequirements(input.settings, input.slots, input.chapters, input.group, input.kind)}\n\n${input.instruction}`
            : bookAuthorRequirements(input.settings, input.slots, input.chapters, input.group, input.kind))) +
        (input.sourceCheck === "open" ? `\n\n${BOOK_OPEN_SOURCES_RULE}` : ""),
      outputLanguage: input.language
    };
    this.bookBar.bookAuthoring.set(node.path, Date.now());
    try {
      // The research cards this chapter points at (cross-map references) are read now, from the originals: their latest text, nothing stored.
      const linked = this.map
        ? await chapterReferenceSources(this.map, node.id, this.plugin.repo.knowledgeRefIO(), "chapter-refs").catch(
            () => ({ group: null, cut: 0, checked: [] })
          )
        : { group: null, cut: 0, checked: [] };
      if (linked.cut)
        this.plugin.logs.appendLog("warn", `Book chapter ${node.id}: ${linked.cut} linked cards not sent`);
      outcome = await this.researchRun.researchCard(node, {
        // A chapter is written from its requirements and the research cards linked to it: no map sources, no research plan.
        choices: {
          ...choices,
          ...(linked.checked.length
            ? { requirements: `${choices.requirements ?? ""}\n\n${bookCheckedCardsRule(linked.checked)}` }
            : {}),
          referenceGroups: linked.group ? [linked.group] : []
        },
        plan: "none",
        signal: input.signal,
        charts: false,
        book: {
          pipeline: {
            authorize: input.authorize,
            finalize: input.finalize,
            ...(input.refusal ? { refusal: input.refusal } : {}),
            ...(input.keepSummary ? { keepSummary: true } : {}),
            ...(input.inPlace ? { keepStatusOnFailure: true } : {})
          },
          request: {
            admission: input.admission,
            noContentLog: true,
            sourceCheck: input.sourceCheck ?? "summary",
            bookPictures: true,
            // With researched cards the web is only for what they do not have, which may be nothing.
            ...(input.inPlace || linked.checked.length ? { searchOptional: true } : {})
          },
          template: "book-chapter"
        }
      });
    } catch {
      // It did not start: told like any failure below; the error text is never inspected.
    } finally {
      this.bookBar.bookAuthoring.delete(node.path);
    }
    if (outcome?.kind === "written") return { outcome: "written" };
    if (outcome?.why === "budget") return { outcome: "budget-exhausted" };
    if (input.signal.aborted) return { outcome: "cancelled" };
    if (outcome?.why === "outdated") return { outcome: "discarded" };
    return { outcome: "failed", reason: "author_failed" };
  }
  /** The action is off because a picture-book run owns the map: the bar and its More leave such an action out. */
  offForBook(availability: CardAvailability): boolean {
    return !availability.ok && availability.reasonKey === CARD_ACTION_REASONS.bookLock;
  }
}

/** Whether the open map can become a book: a tree with chapter cards under its root, and no book run on the map yet; otherwise the first thing in the way. */
export function bookReadiness(
  map: MapDocument | null | undefined
): { ok: true } | { ok: false; reason: "root" | "empty" | "exists" } {
  if (map && bookSourceTrees(map).length) return { ok: true };
  const nodes = bookScopeNodes(map ?? { nodes: [] });
  const roots = nodes.filter(node => !node.parentId);
  if (!nodes.some(node => node.parentId)) return { ok: false, reason: "empty" };
  // Several book trees: the start asks which one.
  if (map && bookTreesToPick(map).length) return { ok: true };
  if (roots.length !== 1) return { ok: false, reason: "root" };
  if (!map || readBookPipeline(map).kind !== "absent") return { ok: false, reason: "exists" };
  return { ok: true };
}

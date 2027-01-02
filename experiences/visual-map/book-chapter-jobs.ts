import { movedPaths } from "../../core/moved-paths";
import type { App } from "obsidian";
import type { Repository } from "../../repository";
import {
  BookPipelineRunError,
  BookPipelineRuns,
  type NotesApplyResult,
  type RefindDirection,
  type RefindResult
} from "./book-pipeline-run";
import { bookErrorReason, bookRefusalText } from "./book-pipeline-ui";
import { BookCallouts, createNoteWriter, shownText } from "./book-pipeline-callouts";
import { BookNoteModal, BookNotes, type NotesLeaf } from "./book-pipeline-notes-ui";
import { BookNotesApply, type ChapterJobPorts } from "./book-pipeline-notes-apply";
import { BookRefindSlot } from "./book-pipeline-refind-slot";
import { showAppliedNotice } from "./book-applied-notice";
import { runningNotice } from "../../ui/background-run";
import { RunClock } from "./cards-progress";
import { RUN_LINE_WIDTH, showRunTime } from "./run-line";
import { rerenderReadingViews } from "./book-applied-highlight";
import { effectiveOrder, readBookPipeline } from "../../core/book-pipeline/model";
import { isNoteBackupPath } from "../../core/blocks/block-files";
import { marker } from "../../core/repository-frontmatter";
import { parseMap, type MapDocument } from "../../map-model";
import { t } from "../../i18n";
import { MarkdownView, Notice, TFile } from "obsidian";
/** What the two chapter jobs (the reader's notes, "Find another picture") need from the plugin. */
export interface BookChapterJobsHost {
  app(): App;
  write: ReturnType<typeof createNoteWriter>;
  cancelNotes: BookPipelineRuns["cancelNotes"];
  isRunning: BookPipelineRuns["isRunning"];
  isApplyingNotes: BookPipelineRuns["isApplyingNotes"];
  applyNotes: BookPipelineRuns["applyNotes"];
  refindSlot: BookPipelineRuns["refindSlot"];
  readableMaps: Repository["readableMaps"];
  reconcile: BookCallouts["reconcile"];
  showHighlight(
    path: string,
    ranges: readonly { from: number; to: number }[],
    afters: readonly string[]
  ): Promise<void>;
  releaseHighlights(): void;
}

/** The chapter notes of picture books: which tabs show one, and the jobs that run on it. */
export class BookChapterJobs {
  constructor(private readonly host: BookChapterJobsHost) {}
  /** The reader's notes of a picture-book chapter: editor-menu item, commands, input dialog and the header action. */
  readonly bookNotes = new BookNotes({
    leaves: () => this.bookNoteLeaves(),
    chapterPaths: paths => this.bookChapterPaths(paths),
    write: (path, transform) => this.host.write(path, transform),
    askNote: (selected, submit) => new BookNoteModal(this.host.app(), selected, submit).open(),
    notice: message => void new Notice(message),
    applyNotes: path => this.applyBookNotes(path),
    addBlocked: path => {
      const map = this.chapterMaps.get(path);
      return map && this.host.isRunning(map) ? t("ui.book_refused_drive_running") : null;
    },
    applyStatus: path => {
      const running = this.bookNotesApply.isRunning(path);
      const disabled = this.bookNotesApply.disabledReason(path);
      return {
        running,
        ...(running ? { elapsed: this.bookNotesApply.elapsed(path) ?? "0:00" } : {}),
        ...(disabled ? { disabled } : {})
      };
    }
  });
  /** Chapter note path to its map path, filled when the chapters are looked up (the header action needs the map synchronously). */
  readonly chapterMaps = new Map<string, string>();
  /** What both chapter jobs (the reader's notes, "Find another picture") take from the plugin: the chapter's map, texts, writer, Notices. */
  private chapterJobPorts(): ChapterJobPorts {
    const mapOf = (path: string): string | undefined => this.chapterMaps.get(path);
    return {
      cancel: path => {
        const map = mapOf(path);
        if (map) this.host.cancelNotes(map);
      },
      mapBusy: path => {
        const map = mapOf(path);
        if (!map) return null;
        if (this.host.isRunning(map)) return "drive";
        return this.host.isApplyingNotes(map) ? "notes" : null;
      },
      codeOf: error => (error instanceof BookPipelineRunError ? error.code : undefined),
      refusalText: error => bookRefusalText(error),
      reasonText: error => bookErrorReason(error),
      write: (path, transform) => this.host.write(path, transform),
      notice: message => void new Notice(message),
      noticeAction: (message, label, onClick, ms) =>
        showAppliedNotice(
          activeDocument.body,
          {
            set: (run, delay) => window.setTimeout(run, delay),
            clear: handle => window.clearTimeout(handle as number)
          },
          message,
          label,
          onClick,
          ms
        ),
      changed: () => this.bookNotes.paint(),
      setTimer: (run, ms) => window.setTimeout(run, ms),
      clearTimer: handle => window.clearTimeout(handle as number)
    };
  }
  /** The apply job of a chapter (clock, cancel, messages) and the undo of the last apply. */
  readonly bookNotesApply = new BookNotesApply({
    ...this.chapterJobPorts(),
    run: (path, signal) => this.runBookNotes(path, signal),
    highlight: (path, ranges, afters) => void this.host.showHighlight(path, ranges, afters),
    releaseHighlight: () => {
      this.host.releaseHighlights();
    },
    flush: async path => {
      for (const leaf of this.host.app().workspace.getLeavesOfType("markdown"))
        if (leaf.view instanceof MarkdownView && movedPaths.same(leaf.view.file?.path, path)) await leaf.view.save();
    },
    undone: path => {
      rerenderReadingViews(
        this.host
          .app()
          .workspace.getLeavesOfType("markdown")
          .flatMap(leaf => (leaf.view instanceof MarkdownView ? [leaf.view] : []))
          .map(view => ({
            path: view.file?.path,
            reading: view.getMode() === "preview",
            rerender: () => view.previewMode.rerender(true)
          })),
        path
      );
      const map = this.chapterMaps.get(path);
      if (map) void this.host.reconcile(map);
    },
    now: () => Date.now(),
    setTick: (run, ms) => window.setInterval(run, ms),
    clearTick: handle => window.clearInterval(handle as number)
  });
  /** "Find another picture" for one picture of a chapter (V3.3 P5.1b): the job, cancel, messages and the undo of the last swap. */
  readonly bookRefindSlot = new BookRefindSlot({
    ...this.chapterJobPorts(),
    working: stop =>
      runningNotice(
        t("ui.book_refind_started"),
        { label: t("ui.annotation_stop"), open: stop },
        line => showRunTime(line, new RunClock("one")),
        true
      ),
    run: (path, url, signal, direction) => this.runBookRefind(path, url, signal, direction)
  });
  /** The header action, the menu item and the command end here. */
  private applyBookNotes(path: string): void {
    this.bookNotesApply.press(path);
  }
  /** The chapter's map and card: the map it was last seen in when that still has it, else the first map that does. */
  private async findChapter(path: string): Promise<{ mapPath: string; nodeId: string }> {
    const idIn = (map: MapDocument): string | undefined => {
      const node = map.nodes.find(item => movedPaths.same(item.path, path));
      const read = readBookPipeline(map);
      return node && read.kind === "usable" && effectiveOrder(read.data).includes(node.id) ? node.id : undefined;
    };
    const known = this.host.app().vault.getAbstractFileByPath(this.chapterMaps.get(path) ?? "");
    if (known instanceof TFile) {
      const map = await this.readMap(known);
      const nodeId = map && idIn(map);
      if (nodeId) return { mapPath: known.path, nodeId };
    }
    for (const { file, map } of await this.host.readableMaps()) {
      const nodeId = idIn(map);
      if (nodeId) return { mapPath: file.path, nodeId };
    }
    throw new BookPipelineRunError("missing");
  }
  /** One map file; undefined when it cannot be read as a map. */
  private async readMap(file: TFile): Promise<MapDocument | undefined> {
    try {
      return parseMap(await this.host.app().vault.read(file));
    } catch {
      return undefined;
    }
  }
  /** Finds the chapter's map and card, then runs the runner's notes job (a refusal or failure is thrown to the controller). */
  private async runBookNotes(path: string, signal: AbortSignal): Promise<NotesApplyResult> {
    const { mapPath, nodeId } = await this.findChapter(path);
    return await this.host.applyNotes(mapPath, nodeId, { signal });
  }
  /** Finds the chapter's map and card, then runs the runner's picture job (a refusal or failure is thrown to the controller). */
  private async runBookRefind(
    path: string,
    url: string,
    signal: AbortSignal,
    direction?: RefindDirection
  ): Promise<RefindResult> {
    const { mapPath, nodeId } = await this.findChapter(path);
    return await this.host.refindSlot(mapPath, nodeId, url, { signal, ...(direction ? { direction } : {}) });
  }
  /** Every markdown tab as the notes controller sees it. */
  private bookNoteLeaves(): NotesLeaf[] {
    const out: NotesLeaf[] = [];
    for (const leaf of this.host.app().workspace.getLeavesOfType("markdown")) {
      const view = leaf.view;
      if (!(view instanceof MarkdownView)) continue;
      out.push({
        key: view,
        path: () => view.file?.path,
        text: () => shownText(view),
        addAction: (label, run) => {
          const el = view.addAction("pencil", label, run);
          el.addClass("vam-book-apply-notes");
          const span = el.createSpan({ cls: "vam-book-apply-label", text: label });
          let home: HTMLElement | null = null;
          return {
            setRunning: running => {
              el.toggleClass("is-running", running);
              // The button is also the only Stop: a narrow header, which would cut its words, hands it to the top of the note meanwhile.
              const header = el.hasClass("is-in-note") ? view.contentEl : el.parentElement?.parentElement;
              const inNote = running && !!header && header.clientWidth < RUN_LINE_WIDTH;
              if (inNote === el.hasClass("is-in-note")) return;
              if (inNote) home = el.parentElement;
              el.toggleClass("is-in-note", inNote);
              (inNote ? view.contentEl : home)?.prepend(el);
            },
            setLabel: next => {
              el.setAttr("aria-label", next);
              span.setText(next);
            },
            setDisabled: reason => {
              el.toggleClass("is-disabled", !!reason);
              if (reason) el.setAttr("aria-disabled", "true");
              else el.removeAttribute("aria-disabled");
              el.setAttr("title", reason ?? "");
            },
            remove: () => el.remove()
          };
        }
      });
    }
    return out;
  }
  /** Of the notes shown, the ones that are chapters of a usable picture book. Maps are read only when a shown note says it is a map node. */
  private async bookChapterPaths(paths: string[]): Promise<Set<string>> {
    const found = new Set<string>();
    const candidates = new Set(
      paths.filter(path => {
        const file = this.host.app().vault.getAbstractFileByPath(path);
        return (
          file instanceof TFile && this.host.app().metadataCache.getFileCache(file)?.frontmatter?.["agent-map-node"]
        );
      })
    );
    if (!candidates.size) return found;
    const maps = await this.bookChapters();
    for (const [mapPath, chapters] of maps)
      for (const path of candidates)
        if (chapters.has(path)) {
          found.add(path);
          this.chapterMaps.set(path, mapPath);
        }
    // A closed, renamed or deleted map, or a chapter that left the book, no longer points anywhere.
    for (const [chapter, mapPath] of this.chapterMaps)
      if (!maps.has(mapPath) || (candidates.has(chapter) && !found.has(chapter))) this.chapterMaps.delete(chapter);
    return found;
  }
  /** What {@link bookChapters} last read of each map file, and the state of the file it read it from. */
  private readonly mapsRead = new Map<string, { mtime: number; size: number; chapters?: Set<string> }>();
  /** The chapter notes of every readable map (none: no usable picture book), by map path. Only a map file that changed since the last look is read. */
  private async bookChapters(): Promise<Map<string, Set<string>>> {
    const { vault, metadataCache } = this.host.app();
    const files = vault
      .getMarkdownFiles()
      .filter(
        file =>
          marker(metadataCache.getFileCache(file)?.frontmatter?.["visual-agent-map"]) && !isNoteBackupPath(file.path)
      )
      .sort((a, b) => a.path.localeCompare(b.path));
    const out = new Map<string, Set<string>>();
    for (const file of files) {
      const { mtime, size } = file.stat;
      const path = file.path;
      let held = this.mapsRead.get(path);
      if (held?.mtime !== mtime || held.size !== size) {
        const map = await this.readMap(file);
        held = { mtime, size, ...(map ? { chapters: chapterPathsOf(map) } : {}) };
        this.mapsRead.set(path, held);
      }
      if (held.chapters) out.set(path, held.chapters);
    }
    const present = new Set(files.map(file => file.path));
    for (const path of this.mapsRead.keys()) if (!present.has(path)) this.mapsRead.delete(path);
    return out;
  }
}

/** The notes of the map that are chapters of its picture book. */
function chapterPathsOf(map: MapDocument): Set<string> {
  const read = readBookPipeline(map);
  if (read.kind !== "usable") return new Set();
  const order = new Set(effectiveOrder(read.data));
  return new Set(map.nodes.filter(node => order.has(node.id)).map(node => node.path));
}

import type { App, Plugin } from "obsidian";
import { registerPictureSwap } from "../book-figures/swap-button";
import type { Settings } from "../../repository";
import { type RefindDirection } from "./book-pipeline-run";
import { type OpenNoteView } from "./book-pipeline-callouts";
import { BookNotes, type NotesEditor } from "./book-pipeline-notes-ui";
import { BookRefindSlot } from "./book-pipeline-refind-slot";
import { figureUrlAt, nearestFigureUrl, readFigure } from "../../core/book-pipeline/refind-slot";
import { locateAppliedShown } from "../../core/book-pipeline/notes-apply";
import { AppliedHighlights, ReadingHighlight, setApplied, type HighlightTarget } from "./book-applied-highlight";
import type { EditorView } from "@codemirror/view";
import { t } from "../../i18n";
import { MarkdownView, type Editor, TFile } from "obsidian";
import { type PictureOutcome } from "../markdown-context/annotations/controller";
/** What the chapter notes' marks and editor helpers need from the plugin. */
export interface BookNoteViewHost {
  app(): App;
  openMarkdownViews(path: string): OpenNoteView[];
  language(): Settings["language"];
  isChapter: BookNotes["isChapter"];
  paintNotes(): void;
  refreshNotes(): Promise<void>;
  findPicture: BookRefindSlot["find"];
}

/** A chapter note as it is shown: the light-green marks, the delayed repaint and the picture under the cursor. */
export class BookNoteView {
  constructor(private readonly host: BookNoteViewHost) {}
  /** The light-green mark on the paragraphs just rewritten, in every open editor of the note (10 s). */
  readonly bookHighlights = new AppliedHighlights({
    targets: () => this.bookHighlightTargets(),
    setTimer: (run, ms) => window.setTimeout(run, ms),
    clearTimer: handle => window.clearTimeout(handle as number)
  });
  /** The reading view's mark: the rendered sections of the applied paragraphs wear the same light-green class for 10 s (post-processor + a re-render). */
  readonly readingHighlight = new ReadingHighlight({
    views: () =>
      this.host
        .app()
        .workspace.getLeavesOfType("markdown")
        .flatMap(leaf => {
          const view = leaf.view;
          if (!(view instanceof MarkdownView)) return [];
          return [
            {
              path: view.file?.path,
              reading: view.getMode() === "preview",
              rerender: () => view.previewMode.rerender(true),
              unmark: () =>
                view.previewMode?.containerEl
                  ?.querySelectorAll(".vam-book-applied")
                  .forEach(el => el.removeClass("vam-book-applied"))
            }
          ];
        }),
    setTimer: (run, ms) => window.setTimeout(run, ms),
    clearTimer: handle => window.clearTimeout(handle as number)
  });
  /** The marks follow the paragraphs' text in the note as it is now (the offsets of the apply are stale once the review box is stamped), never a callout. */
  async showBookHighlight(
    path: string,
    ranges: readonly { from: number; to: number }[],
    afters: readonly string[]
  ): Promise<void> {
    let found = ranges;
    try {
      const file = this.host.app().vault.getAbstractFileByPath(path);
      if (file instanceof TFile)
        found = await locateAppliedShown(
          { editor: () => this.host.openMarkdownViews(path)[0]?.text(), file: () => this.host.app().vault.read(file) },
          afters
        );
    } catch {
      found = [];
    }
    this.bookHighlights.show(path, found);
    this.readingHighlight.show(path, afters);
  }
  private bookHighlightTargets(): HighlightTarget[] {
    const out: HighlightTarget[] = [];
    for (const leaf of this.host.app().workspace.getLeavesOfType("markdown")) {
      const view = leaf.view;
      if (!(view instanceof MarkdownView)) continue;
      const cm = (view.editor as unknown as { cm?: EditorView }).cm;
      if (!cm) continue;
      out.push({
        key: view,
        path: () => view.file?.path,
        set: ranges => cm.dispatch({ effects: setApplied.of(ranges) })
      });
    }
    return out;
  }
  private bookPaintTimer: number | null = null;
  private bookNotesTimer: number | null = null;
  paintBookNotesSoon(): void {
    if (this.bookPaintTimer !== null) return;
    this.bookPaintTimer = window.setTimeout(() => {
      this.bookPaintTimer = null;
      this.host.paintNotes();
    }, 50);
  }
  refreshBookNotesSoon(): void {
    if (this.bookNotesTimer !== null) window.clearTimeout(this.bookNotesTimer);
    this.bookNotesTimer = window.setTimeout(() => {
      this.bookNotesTimer = null;
      void this.host.refreshNotes();
    }, 300);
  }
  /** The active markdown editor as the notes controller reads it (source and live preview; reading mode has no editor). */
  bookNotesEditor(editor: Editor, file: TFile | null): NotesEditor {
    return {
      path: file?.path,
      text: () => editor.getValue(),
      selection: () => ({
        from: editor.posToOffset(editor.getCursor("from")),
        to: editor.posToOffset(editor.getCursor("to"))
      })
    };
  }
  /** The picture at the cursor of a chapter in an editor (the image line, its caption or its source line); undefined elsewhere. */
  bookFigureAt(editor: Editor, path: string | undefined): { path: string; url: string } | undefined {
    if (!path || !this.host.isChapter(path)) return undefined;
    const url = figureUrlAt(editor.getValue(), editor.getCursor().line);
    return url ? { path, url } : undefined;
  }
  /** "Change picture" on hover and in a picture's own menu, in every window: the same job as the menu item. */
  watchPictures(plugin: Plugin, refind: BookRefindSlot): BookRefindSlot {
    registerPictureSwap(plugin, this.host.app(), {
      chapterAt: element => this.chapterAt(element),
      isFigure: (path, url) => this.isChapterFigure(path, url),
      isRunning: path => refind.isRunning(path),
      press: (path, url, running) => refind.press(path, url, running)
    });
    return refind;
  }
  /** The chapter shown in the note pane that holds `element` (reading view and live preview); undefined outside a chapter. */
  chapterAt(element: HTMLElement): string | undefined {
    for (const leaf of this.host.app().workspace.getLeavesOfType("markdown")) {
      if (!(leaf.view instanceof MarkdownView) || !leaf.view.contentEl.contains(element)) continue;
      const path = leaf.view.file?.path;
      return path && this.host.isChapter(path) ? path : undefined;
    }
    return undefined;
  }
  /** Whether `url` is one of the chapter's own pictures (its image line stands in the text the open note shows, reading view included). */
  isChapterFigure(path: string, url: string): boolean {
    return this.host
      .app()
      .workspace.getLeavesOfType("markdown")
      .some(
        ({ view }) =>
          view instanceof MarkdownView &&
          view.file?.path === path &&
          !!readFigure(view.getViewData(), url, this.host.language())
      );
  }
  /**
   * An annotation that asks for another picture (see the annotation controller): the picture at or nearest `line` of a book chapter is
   * searched again with the annotation's direction. Anything that is no book chapter, or has no picture, answers why not (no search).
   */
  async refindPictureForAnnotation(
    path: string,
    line: number,
    direction: RefindDirection,
    signal: AbortSignal
  ): Promise<PictureOutcome> {
    const notBook = { replaced: false as const, reason: t("ui.annotation_picture_not_book") };
    if (!this.host.isChapter(path)) return notBook;
    const file = this.host.app().vault.getAbstractFileByPath(path);
    const text =
      this.host.openMarkdownViews(path)[0]?.text() ??
      (file instanceof TFile ? await this.host.app().vault.read(file) : "");
    const near = nearestFigureUrl(text, line);
    if (!near) return notBook;
    const caption = near.exact ? "" : (readFigure(text, near.url, this.host.language())?.lines[1] ?? "").trim();
    const done = caption ? t("ui.annotation_picture_done_nearest_0", caption) : t("ui.annotation_picture_done");
    return await this.host.findPicture(path, near.url, direction, signal, done);
  }
  /** Plugin unload: no timer and no mark is left behind. */
  dispose(): void {
    if (this.bookNotesTimer !== null) window.clearTimeout(this.bookNotesTimer);
    this.bookNotesTimer = null;
    if (this.bookPaintTimer !== null) window.clearTimeout(this.bookPaintTimer);
    this.bookPaintTimer = null;
    this.bookHighlights.dispose();
    this.readingHighlight.release();
  }
}

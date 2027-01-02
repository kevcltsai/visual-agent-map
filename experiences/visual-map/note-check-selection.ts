import { movedPaths } from "../../core/moved-paths";
import { MarkdownView, type Plugin, type TFile } from "obsidian";
import type { CheckPick } from "../../core/note-check-pick";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import type { MapNode } from "../../map-model";
import { checkDeskOf } from "./note-check-view";
import type { VisualAgentMapView } from "./view";

/** Enough on both sides of a selection to hold the sentences it begins and ends in. */
const AROUND = 3000;
/** What stands in a drawn text and is no word of the note. */
const NOT_TEXT =
  ".vam-sr-only, sup.footnote-ref, [class~='internal-embed'], button, svg, .frontmatter, .metadata-container";

interface Place {
  /** The open map that has the card. */
  view: VisualAgentMapView;
  id: string;
  /** The words, read when the button is pressed. */
  pick(): CheckPick;
  rect: DOMRect;
}

const wordsIn = (range: Range): string => {
  const box = createDiv();
  box.append(range.cloneContents());
  for (const el of Array.from(box.querySelectorAll(NOT_TEXT))) el.remove();
  return box.textContent ?? "";
};
/** The selected words of a drawn text, with the words around them. */
export function pickIn(text: HTMLElement, range: Range): CheckPick {
  const part = (from: [Node, number], to: [Node, number]): string => {
    const piece = range.cloneRange();
    piece.setStart(...from);
    piece.setEnd(...to);
    return wordsIn(piece);
  };
  const start: [Node, number] = [range.startContainer, range.startOffset];
  const end: [Node, number] = [range.endContainer, range.endOffset];
  return {
    before: part([text, 0], start).slice(-AROUND),
    text: part(start, end),
    // Cut: inside, the text around the selection only finds its place; the selected words themselves are never cut
    after: part(end, [text, text.childNodes.length]).slice(0, AROUND)
  };
}
/** The same in an editor, from the note as it is written. */
export function pickFrom(content: string, from: number, to: number): CheckPick {
  return {
    before: content.slice(Math.max(0, from - AROUND), from),
    text: content.slice(from, to),
    after: content.slice(to, to + AROUND)
  };
}
function pickOf({ editor }: MarkdownView): CheckPick {
  const at = (side: "from" | "to"): number => editor.posToOffset(editor.getCursor(side));
  return pickFrom(editor.getValue(), at("from"), at("to"));
}

/**
 * 「核對這幾句」: beside a selection in a card's text (the reading screen of its map, or its note), and in the right-click menu of any note.
 * Nothing of it is on the screen without a selection; Escape or a press elsewhere takes it away.
 */
export class CheckSelection {
  private button: HTMLElement | null = null;
  private timer = 0;
  constructor(private readonly plugin: VisualAgentMapPlugin) {}

  private listen(owner: Pick<Plugin, "registerDomEvent">, doc: Document): void {
    const soon = (): void => {
      window.clearTimeout(this.timer);
      this.timer = window.setTimeout(() => this.follow(), 0);
    };
    owner.registerDomEvent(doc, "pointerup", soon);
    owner.registerDomEvent(doc, "keyup", event => {
      if (event.key === "Shift" || event.shiftKey || event.key.toLowerCase() === "a") soon();
    });
    owner.registerDomEvent(doc, "selectionchange", () => {
      if (this.button && doc.getSelection()?.isCollapsed !== false) this.hide();
    });
    owner.registerDomEvent(
      doc,
      "keydown",
      event => {
        if (!this.button || event.isComposing) return;
        if (event.key === "Escape") {
          // Only this goes: the reading screen would leave its page.
          event.preventDefault();
          event.stopPropagation();
        } else if (
          event.key === "Tab" &&
          !event.shiftKey &&
          doc.activeElement !== this.button &&
          // In an editor Tab indents.
          !doc.activeElement?.closest("[contenteditable='true'], input, textarea")
        ) {
          event.preventDefault();
          event.stopPropagation();
          return this.button.focus();
        } else if (event.key === "Shift" || doc.activeElement === this.button) return;
        this.hide();
      },
      true
    );
    // What it stands beside moves away under it.
    owner.registerDomEvent(doc, "scroll", () => this.hide(), true);
    owner.registerDomEvent(doc, "wheel", () => this.hide(), { capture: true, passive: true });
  }
  register(owner: Pick<Plugin, "registerDomEvent" | "registerEvent" | "register">): void {
    this.listen(owner, activeDocument);
    owner.registerEvent(this.plugin.app.workspace.on("window-open", ({ doc }) => this.listen(owner, doc)));
    owner.registerEvent(
      this.plugin.app.workspace.on("editor-menu", (menu, editor, info) => {
        if (!(info instanceof MarkdownView) || !info.file || !editor.somethingSelected()) return;
        const { file } = info;
        const card = this.cardOf(file.path);
        const closed = !card && this.isCard(file);
        menu.addItem(item =>
          item
            .setTitle(t(closed ? "ui.note_check_pick_open_map" : "ui.note_check_pick"))
            .setIcon("list-checks")
            .setDisabled(closed)
            .onClick(() => {
              const pick = pickOf(info);
              if (card) card.view.noteCheck.startPicked(card.id, pick);
              else checkDeskOf(this.plugin).startPlain(file.path, pick);
            })
        );
      })
    );
    // The last result of a note that is no card: a card has it in its AI menu.
    owner.registerEvent(
      this.plugin.app.workspace.on("editor-menu", (menu, _editor, info) => {
        const path = info.file?.path;
        const last = path === undefined ? undefined : checkDeskOf(this.plugin).lastPlain(path);
        if (!last?.items.length) return;
        menu.addItem(item =>
          item
            .setTitle(t("ui.note_check_last"))
            .setIcon("clipboard-check")
            .onClick(() => checkDeskOf(this.plugin).openPlain(last.card.id))
        );
      })
    );
    owner.register(() => {
      window.clearTimeout(this.timer);
      this.hide();
    });
  }

  private isCard(file: TFile): boolean {
    return this.plugin.app.metadataCache.getFileCache(file)?.frontmatter?.["agent-map-node"] === true;
  }
  private cardOf(path: string): { view: VisualAgentMapView; id: string } | undefined {
    for (const view of this.plugin.views()) {
      const node = view.closed ? undefined : view.map?.nodes.find((item: MapNode) => movedPaths.same(item.path, path));
      if (node) return { view, id: node.id };
    }
    return undefined;
  }
  /** What is selected now, when it is the text of a card. */
  private place(): Place | undefined {
    const selection = activeDocument.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return undefined;
    const range = selection.getRangeAt(0);
    const near = range.commonAncestorContainer;
    const el = near.instanceOf(Element) ? near : near.parentElement;
    const rects = range.getClientRects();
    const rect = rects[rects.length - 1] ?? range.getBoundingClientRect();
    if (!el || !selection.toString().trim()) return undefined;
    const text = el.closest<HTMLElement>("[data-vam-check-text]");
    if (text) {
      const view = this.plugin.views().find(item => !item.closed && item.contentEl.contains(text));
      const id = text.dataset.vamCheckText!;
      return view && { view, id, pick: () => pickIn(text, range), rect };
    }
    const note = this.plugin.app.workspace
      .getLeavesOfType("markdown")
      .map(leaf => leaf.view)
      .find((view): view is MarkdownView => view instanceof MarkdownView && view.contentEl.contains(el));
    const card = note?.file && this.cardOf(note.file.path);
    if (!note || !card) return undefined;
    if (note.getMode() !== "source") {
      const page = el.closest<HTMLElement>(".markdown-preview-view");
      return page ? { ...card, pick: () => pickIn(page, range), rect } : undefined;
    }
    // The annotation box opens there itself.
    if (this.plugin.markdownAnnotations?.isMarking(note) || !note.editor.somethingSelected()) return undefined;
    return { ...card, pick: () => pickOf(note), rect };
  }
  private follow(): void {
    // A press on the button itself.
    if (this.button?.contains(activeDocument.activeElement)) return;
    this.hide();
    if (this.plugin.settings.webResearch === false) return;
    const place = this.place();
    if (!place) return;
    const { view, id, rect } = place;
    const button = activeDocument.body.createEl("button", {
      cls: "vam-check-pick",
      text: t("ui.note_check_pick"),
      attr: { type: "button" }
    });
    // The words are read while they are still selected.
    button.addEventListener("pointerdown", event => event.preventDefault());
    button.addEventListener("click", () => {
      const pick = place.pick();
      this.hide();
      view.noteCheck.startPicked(id, pick);
    });
    const { offsetWidth: width, offsetHeight: height } = button;
    const below = rect.bottom + 6;
    button.style.left = `${Math.max(12, Math.min(rect.right - width / 2, activeWindow.innerWidth - width - 12))}px`;
    button.style.top = `${below + height < activeWindow.innerHeight - 8 ? below : Math.max(8, rect.top - height - 6)}px`;
    this.button = button;
  }
  private hide(): void {
    // The mouse went up on the button: its selection is still there, and is not offered again.
    window.clearTimeout(this.timer);
    this.button?.remove();
    this.button = null;
  }
}

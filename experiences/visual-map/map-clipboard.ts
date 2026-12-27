import { knowledgeRefsUnder } from "./knowledge-refs";
import { TopicSelection } from "./topic-selection";
import { t } from "../../i18n";
import { Notice } from "obsidian";
import { type MapDocument } from "../../map-model";
import { type Note } from "../../repository";
import { errorNotice } from "./note-style-picker";
import { OUTLINE_NODE_LIMIT, OUTLINE_TITLE_LIMIT } from "./outline-import";
import {
  buildClipboardPayload,
  clipboardOutline,
  parseClipboard,
  serializeClipboard,
  CLIPBOARD_MAX_NODES,
  type ClipboardPayload
} from "./clipboard";
import { marksOfBranch } from "./branch-marks";
import { withSlowNotice } from "./slow-notice";
import { inClipboardScope, readClipboardData, writeClipboardData } from "./clipboard-io";
import { PASTE_TEXT_MAX_CHARS, parseIndentedText, type IndentedTextRejection } from "./clipboard-text";
import { sessionFor } from "./clipboard-session";
import { type OutlineImportRequest, type OutlinePlacement } from "./outline-import-modal";
import type { ItemView } from "obsidian";
import type VisualAgentMapPlugin from "../../main";

/** What the clipboard events need from the map view. */
export interface MapClipboardHost {
  view(): Pick<ItemView, "contentEl">;
  plugin(): VisualAgentMapPlugin;
  map(): MapDocument | null;
  path(): string;
  closed(): boolean;
  loading(): boolean;
  readOnly(): boolean;
  /** True when one of these cards stands on a tab (a tab changes no tree); it says so. */
  offTab(ids: readonly string[]): boolean;
  isActiveView(): boolean;
  selection(): TopicSelection;
  notes(): Map<string, Note>;
  refreshCutMarks(): void;
  enqueue(work: () => Promise<void>): void;
  paste: {
    images(event: ClipboardEvent): boolean;
    outline(request: OutlineImportRequest, placement: Exclude<OutlinePlacement, { kind: "new" }>): Promise<void>;
    branches(payload: ClipboardPayload, raw: string): Promise<void>;
  };
}

/** Copy, cut and paste events of the map: what goes on the clipboard and where a paste is sent. */
export class MapClipboard {
  constructor(private readonly host: MapClipboardHost) {}
  private get contentEl(): HTMLElement {
    return this.host.view().contentEl;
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
  private get closed(): boolean {
    return this.host.closed();
  }
  /** Listeners are on the document (a card without focus sends the event with `body` as target), one per window. */
  unbindClipboard: (() => void) | null = null;
  bindClipboard(): void {
    this.unbindClipboard?.();
    const doc: Document | undefined = this.contentEl.doc ?? this.contentEl.ownerDocument;
    if (!doc?.addEventListener) return;
    const copy = (event: Event): void => this.onClipboardEvent("copy", event as ClipboardEvent);
    const cut = (event: Event): void => this.onClipboardEvent("cut", event as ClipboardEvent);
    const paste = (event: Event): void => this.onClipboardEvent("paste", event as ClipboardEvent);
    doc.addEventListener("copy", copy);
    doc.addEventListener("cut", cut);
    doc.addEventListener("paste", paste);
    this.unbindClipboard = () => {
      doc.removeEventListener("copy", copy);
      doc.removeEventListener("cut", cut);
      doc.removeEventListener("paste", paste);
    };
  }
  onClipboardEvent(kind: "copy" | "cut" | "paste", event: ClipboardEvent): void {
    if (this.closed || event.defaultPrevented) return;
    // Any copy or cut in this window, wherever it happens, drops a pending cut: the clipboard no longer holds it.
    if (kind !== "paste") {
      sessionFor(this.plugin).cancelCut();
      this.host.refreshCutMarks();
    }
    if (!this.map || !event.clipboardData || this.host.loading()) return;
    if (!inClipboardScope(event.target, this.contentEl) && !(kind === "paste" && this.ownsUnfocusedPaste(event.target)))
      return;
    if (kind === "paste") this.pasteFromClipboard(event);
    else this.copyToClipboard(event, kind);
  }
  private copyToClipboard(event: ClipboardEvent, mode: "copy" | "cut"): void {
    const map = this.map;
    const state = this.host.selection().state;
    const ids = state.multiSelected.size ? [...state.multiSelected] : state.selected ? [state.selected] : [];
    if (!map || !ids.length || !event.clipboardData) return;
    if (mode === "cut" && this.host.readOnly()) {
      new Notice(t("ui.clipboard_cut_readonly"));
      return;
    }
    // Selected text (for example in a preview) is copied as text, not as a branch.
    const selection = this.contentEl.ownerDocument?.getSelection?.();
    if (selection && !selection.isCollapsed && selection.anchorNode && this.contentEl.contains(selection.anchorNode))
      return;
    if (mode === "cut" && this.host.offTab(ids)) return;
    const visited: string[] = [];
    const built = buildClipboardPayload({
      nodes: map.nodes,
      order: [...map.nodes].sort((a, b) => a.y - b.y || a.x - b.x).map(node => node.id),
      selectedIds: ids,
      noteOf: id => {
        visited.push(id);
        const note = this.host.notes().get(id);
        const node = map.nodes.find(item => item.id === id);
        return {
          title: note?.title ?? node?.path.replace(/^.*\//, "").replace(/\.md$/, "") ?? "",
          body: note?.detail ?? "",
          kind: note?.topicKind ?? "topic",
          ...(note?.hypothesisStrength !== undefined ? { strength: note.hypothesisStrength } : {}),
          ...(note?.hypothesisLeaning !== undefined ? { leaning: note.hypothesisLeaning } : {})
        };
      },
      relations: map.topicRelations ?? [],
      marksOf: copied => marksOfBranch(map, copied),
      clipId: crypto.randomUUID()
    });
    if (!built.ok || !visited.length) {
      const reason = built.ok ? undefined : built.reason;
      new Notice(
        reason === "too-many-nodes"
          ? t("ui.clipboard_copy_too_many_0_1", CLIPBOARD_MAX_NODES, visited.length)
          : reason === "too-large"
            ? t("ui.clipboard_copy_too_long")
            : t("ui.clipboard_copy_failed")
      );
      return;
    }
    const serialized = serializeClipboard(built.payload);
    writeClipboardData(event.clipboardData, serialized, clipboardOutline(built.payload));
    event.preventDefault();
    sessionFor(this.plugin).record({
      clipId: built.payload.clipId,
      serialized,
      mode,
      sourceMapPath: this.path,
      sourceMapId: map.id,
      nodeIds: visited,
      notePaths: visited.map(id => map.nodes.find(node => node.id === id)?.path ?? "")
    });
    this.host.refreshCutMarks();
    // References hang on cards of this map only: a branch copy leaves them behind, and says so only when some were left.
    const skipped = knowledgeRefsUnder(map, visited);
    if (skipped) new Notice(t("ui.knowledge_ref_skipped_0", skipped));
  }
  private pasteFromClipboard(event: ClipboardEvent): void {
    const { vam, text } = readClipboardData(event.clipboardData);
    // A clipboard that is not exactly what this plugin wrote means the cut was overtaken: its mark goes away.
    if (!sessionFor(this.plugin).match(vam)) {
      if (sessionFor(this.plugin).cancelCut()) this.host.refreshCutMarks();
    }
    // Without the private format: a picture file (with nothing selected) is a free image, else plain text is an outline.
    if (!vam) {
      if (this.host.paste.images(event)) return;
      this.pasteText(event, text);
      return;
    }
    event.preventDefault();
    if (this.host.readOnly()) {
      new Notice(t("ui.clipboard_paste_readonly"));
      return;
    }
    const parsed = parseClipboard(vam);
    if (!parsed.ok) {
      // A private payload that cannot be read falls back to the plain text beside it; with no usable text, say so.
      if (text.trim()) this.pasteText(event, text);
      else new Notice(t("ui.clipboard_paste_invalid"));
      return;
    }
    const { payload } = parsed;
    this.host.enqueue(() =>
      withSlowNotice(t("ui.clipboard_pasting_0", payload.nodes.length), () => this.host.paste.branches(payload, vam))
    );
  }
  /** Plain text pasted onto the map: indentation makes the levels. Empty text is left alone; a refusal says why. */
  private pasteText(event: ClipboardEvent, text: string): void {
    if (!text.trim()) return;
    event.preventDefault();
    if (this.host.readOnly()) {
      new Notice(t("ui.clipboard_paste_readonly"));
      return;
    }
    const parsed = parseIndentedText(text);
    if (!parsed.ok) {
      new Notice(this.pasteTextRefusal(parsed.reason, parsed.line));
      return;
    }
    if (!parsed.nodes.length) return;
    const target = this.map?.nodes.find(node => node.id === this.host.selection().state.selected) ?? null;
    // importOutlineIntoMap queues its own write, so it is not wrapped in enqueue.
    void this.host.paste
      .outline(
        { nodes: parsed.nodes, source: null, shallowResearch: false },
        target ? { kind: "under", parentId: target.id } : { kind: "tree" }
      )
      .catch(error => errorNotice(error));
  }
  private pasteTextRefusal(reason: IndentedTextRejection, line?: number): string {
    const at = line ?? 0;
    switch (reason) {
      case "too-long":
        return t("ui.clipboard_text_too_long", PASTE_TEXT_MAX_CHARS);
      case "too-many-nodes":
        return t("ui.clipboard_text_too_many", at, OUTLINE_NODE_LIMIT);
      case "empty-title":
        return t("ui.clipboard_text_empty_title", at);
      case "title-too-long":
        return t("ui.clipboard_text_title_too_long", at, OUTLINE_TITLE_LIMIT);
      case "vam-note":
        return t("ui.clipboard_text_vam_note");
      case "outline":
        return line ? t("ui.clipboard_text_outline_line", line) : t("ui.clipboard_text_outline");
      default:
        return t("ui.clipboard_text_bad_title", at);
    }
  }
  /**
   * A paste with no element focused (target is body: the map was just opened, or its window was switched back to
   * without a click) belongs to this map when it is the active view; nothing else could take it.
   */
  private ownsUnfocusedPaste(target: EventTarget | null): boolean {
    const body = this.contentEl.ownerDocument?.body;
    return !!body && target === body && this.host.isActiveView();
  }
}

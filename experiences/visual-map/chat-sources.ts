import { type MapSession } from "./session/map-session";
import { type MapNode, type MapDocument } from "../../map-model";
import { type Note } from "../../repository";
import { type App, TFile, MarkdownView, type Editor } from "obsidian";
import { normalizeVaultPath } from "../../core/map-chat-guard";
import { type CardSearchSource, ancestorTrail } from "../../ui/card-search-field";
import { cardText, cardVault } from "../../core/card-vault";

export interface ChatSourcesHost {
  session(): MapSession;
  app(): App;
  contentEl(): HTMLElement;
  ancestorChain(node: MapNode): MapNode[];
  isImageRootId(id: string): boolean;
}

/** Where the chat and the card searches read from: the Markdown notes on screen, a note's current text, and a card's sources. */
export class ChatSources {
  constructor(private readonly host: ChatSourcesHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get notes(): Map<string, Note> {
    return this.host.session().notes;
  }
  private get app(): App {
    return this.host.app();
  }
  private get contentEl(): HTMLElement {
    return this.host.contentEl();
  }
  private ancestorChain(node: MapNode): MapNode[] {
    return this.host.ancestorChain(node);
  }
  private isImageRootId(id: string): boolean {
    return this.host.isImageRootId(id);
  }
  /** The note the user last had open beside the map; dropped text is assumed to come from it. */
  lastMarkdownPath: string | null = null;
  /**
   * The note a chat message goes with: only a note that is on screen beside the map right now (the shown tab of its tab group,
   * in this map's window). Background tabs, other windows and closed notes never count. With several on screen: the one the
   * user touched last, then one of this map's own topic notes, then the first.
   */
  visibleMarkdownFile(): TFile | null {
    const shown: string[] = [];
    const doc = this.contentEl.ownerDocument;
    for (const leaf of this.app.workspace.getLeavesOfType?.("markdown") ?? []) {
      const view = leaf.view;
      if (!(view instanceof MarkdownView) || !view.file) continue;
      const el = view.containerEl;
      if (!el || (doc && el.ownerDocument !== doc) || !el.isShown()) continue;
      if (!shown.includes(view.file.path)) shown.push(view.file.path);
    }
    const topicPaths = new Set(this.map?.nodes.map(node => node.path) ?? []);
    const candidates = [
      this.lastMarkdownPath && shown.includes(this.lastMarkdownPath) ? this.lastMarkdownPath : null,
      shown.find(path => topicPaths.has(path)),
      ...shown
    ];
    for (const path of candidates) {
      const file = path ? this.app.vault.getAbstractFileByPath(path) : null;
      if (file instanceof TFile && file.extension === "md") return file;
    }
    return null;
  }
  /**
   * Where dragged-in text most likely came from: the active note, else the one touched last (if still open), else any open
   * note, wherever it is. Only a guess for a snippet's source; what a message is sent with is {@link visibleMarkdownFile}.
   */
  sourceMarkdownFile(): TFile | null {
    const workspace = this.app.workspace;
    const open = new Set<string>();
    for (const leaf of workspace.getLeavesOfType?.("markdown") ?? [])
      if (leaf.view instanceof MarkdownView && leaf.view.file) open.add(leaf.view.file.path);
    const live = workspace.getActiveViewOfType?.(MarkdownView)?.file?.path;
    const candidates = [
      live,
      this.lastMarkdownPath && open.has(this.lastMarkdownPath) ? this.lastMarkdownPath : null,
      ...open
    ];
    for (const path of candidates) {
      const file = path ? this.app.vault.getAbstractFileByPath(path) : null;
      if (file instanceof TFile && file.extension === "md") return file;
    }
    return null;
  }
  private openMarkdownEditor(path: string): Editor | null {
    for (const leaf of this.app.workspace.getLeavesOfType?.("markdown") ?? [])
      if (leaf.view instanceof MarkdownView && leaf.view.file?.path === path) return leaf.view.editor;
    return null;
  }
  /** A vault note's text as it is right now (an open note is read from its editor, which may hold unsaved typing). */
  async readChatFile(path: string): Promise<{ file: TFile; text: string; editor: Editor | null } | null> {
    const key = normalizeVaultPath(path);
    const file = key ? this.app.vault.getAbstractFileByPath(key) : null;
    if (!(file instanceof TFile)) return null;
    const editor = this.openMarkdownEditor(file.path);
    return {
      file,
      editor,
      text: editor ? cardText(this.app, file.path, editor.getValue()) : await cardVault(this.app).read(file)
    };
  }
  /** Rows for a card search: the cards `include` keeps, each with its title and the titles above it. */
  cardSearchSources(include: (node: MapNode) => boolean, enabled?: (node: MapNode) => boolean): CardSearchSource[] {
    const nodes = this.map?.nodes ?? [];
    const byId = new Map(nodes.map(node => [node.id, node]));
    const titleOf = (id: string): string => this.notes.get(id)?.title ?? byId.get(id)?.path ?? "";
    return nodes.filter(include).map(item => ({
      id: item.id,
      title: titleOf(item.id),
      trail: ancestorTrail(byId, item.id, titleOf),
      enabled: enabled ? enabled(item) : true
    }));
  }
  referenceSourcePaths(note: Note, ownerPath: string): string[] {
    if (note.sourcePaths.length) return [...new Set(note.sourcePaths)];
    const markers = [
      "### 整合來源（保存內容）",
      "### 萃取來源（強連結備份）",
      "### 萃取來源（弱連結）",
      "### 合併來源"
    ];
    const marker = markers.find(value => note.detail.includes(value));
    if (!marker) return [];
    const section = note.detail.slice(note.detail.indexOf(marker) + marker.length);
    const paths = [...section.matchAll(/(?<!\[)\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g)].map(match => {
      const link = match[1],
        direct = link.endsWith(".md") ? link : `${link}.md`;
      if (this.app.vault.getAbstractFileByPath(direct) instanceof TFile) return direct;
      return this.app.metadataCache.getFirstLinkpathDest(link, ownerPath)?.path ?? direct;
    });
    return [...new Set(paths)];
  }
  /** The nearest picture root above this card that has a purpose, or undefined. */
  imagePurposeAbove(node: MapNode): Note | undefined {
    for (const item of this.ancestorChain(node).reverse()) {
      if (!this.isImageRootId(item.id)) continue;
      const note = this.notes.get(item.id);
      if (note?.prompt.trim()) return note;
    }
    return undefined;
  }
}

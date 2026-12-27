import {
  Component,
  FuzzySuggestModal,
  ItemView,
  MarkdownRenderer,
  setIcon,
  type App,
  type FuzzyMatch,
  type ViewStateResult,
  type WorkspaceLeaf
} from "obsidian";
import { versionAt, type NoteVersion } from "../../core/note-backup-files";
import { getUiLanguage, t } from "../../i18n";
import { playSocialVideos } from "../markdown-context/social-video-cards";
import type VisualAgentMapPlugin from "../../main";
import type { NoteBackups } from "./note-backup";
import { errorNotice } from "./note-style-picker";
import { OLD_VERSION_VIEW, openNoteVersion } from "./old-version-open";

const when = (date: Date): string => date.toLocaleString(getUiLanguage(), { dateStyle: "medium", timeStyle: "medium" });
/** How long the button shows that the text was copied. */
const COPIED_MS = 1500;

/**
 * An earlier version of a note, to read and to copy from. Its file is in a folder Obsidian does not show, so Obsidian cannot open it as
 * a note. Nothing can be changed here; the other versions of the same note are one choice away.
 */
export class OldVersionView extends ItemView {
  private path = "";
  private text = "";
  private page: Component | null = null;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly backups: NoteBackups
  ) {
    super(leaf);
  }
  getViewType(): string {
    return OLD_VERSION_VIEW;
  }
  getDisplayText(): string {
    return t("ui.old_version_tab_0", versionAt(this.path)?.title ?? "");
  }
  getIcon(): string {
    return "history";
  }
  getState(): Record<string, unknown> {
    return { ...super.getState(), version: this.path };
  }
  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    await super.setState(state, result);
    const version = (state as { version?: unknown } | undefined)?.version;
    if (typeof version === "string") await this.show(version);
  }
  async onOpen(): Promise<void> {
    this.contentEl.addClass("vam-old-version");
    const copy = this.addAction("copy", t("ui.old_version_copy"), () => {
      void navigator.clipboard.writeText(this.text).then(() => {
        setIcon(copy, "check");
        window.setTimeout(() => setIcon(copy, "copy"), COPIED_MS);
      }, errorNotice);
    });
  }

  private async show(asked: string): Promise<void> {
    this.path = asked;
    this.contentEl.empty();
    if (this.page) this.removeChild(this.page);
    this.page = null;
    const path = await this.backups.find(asked).catch(() => null);
    const text = path === null ? null : await this.backups.read(path).catch(() => null);
    // Another version was chosen meanwhile.
    if (this.path !== asked) return;
    if (path === null || text === null) {
      this.text = "";
      this.contentEl.createDiv({ cls: "vam-old-version-gone", text: t("ui.old_version_gone") });
      return;
    }
    this.path = path;
    // The line over the page was drawn before the version was known.
    this.containerEl.querySelector(".view-header-title")?.setText(this.getDisplayText());
    // The properties are the card's own data, not text somebody wrote.
    this.text = text.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "");
    const isCard = /^agent-map-node:\s*["']?true["']?\s*$/m.test(text.slice(0, text.length - this.text.length));
    const versions = await this.backups.beside(path);
    if (this.path !== path) return;
    this.contentEl.empty();
    const bar = this.contentEl.createDiv("vam-old-version-bar");
    if (versions.length > 1) {
      const pick = bar.createEl("select", { cls: "dropdown", attr: { "aria-label": t("ui.old_version_pick") } });
      for (const version of versions) pick.createEl("option", { text: when(version.saved), value: version.path });
      pick.value = path;
      pick.addEventListener("change", () => {
        void this.show(pick.value).then(() => {
          this.app.workspace.requestSaveLayout();
          this.contentEl.querySelector("select")?.focus();
        }, errorNotice);
      });
    } else {
      const own = versionAt(path);
      if (own) bar.createSpan({ text: when(own.saved) });
    }
    const body = this.contentEl.createDiv("vam-old-version-page markdown-preview-view markdown-rendered");
    const page = (this.page = this.addChild(new Component()));
    await MarkdownRenderer.render(this.app, this.text, body, "", page);
    // Versions of the user's other notes are kept too; those look as Obsidian shows them.
    if (isCard) playSocialVideos(body);
  }
}

/** "Open an earlier version of a note": every version, by the note's name; the way to those of cards that are gone, and of maps. */
class OldVersionModal extends FuzzySuggestModal<NoteVersion> {
  constructor(
    app: App,
    private readonly versions: NoteVersion[]
  ) {
    super(app);
    this.setPlaceholder(t("ui.old_version_search"));
    this.emptyStateText = t("ui.old_version_none");
  }
  getItems(): NoteVersion[] {
    return this.versions;
  }
  getItemText(version: NoteVersion): string {
    return version.title;
  }
  renderSuggestion(match: FuzzyMatch<NoteVersion>, el: HTMLElement): void {
    el.addClass("mod-complex");
    const content = el.createDiv("suggestion-content");
    content.createDiv({ cls: "suggestion-title", text: match.item.title, attr: { dir: "auto" } });
    content.createDiv({ cls: "suggestion-note", text: when(match.item.saved) });
  }
  onChooseItem(version: NoteVersion): void {
    void openNoteVersion(this.app, version.path);
  }
}

export function registerOldVersions(plugin: VisualAgentMapPlugin): void {
  plugin.registerView(OLD_VERSION_VIEW, leaf => new OldVersionView(leaf, plugin.noteBackups));
}
/** A tab that Obsidian opens again after its version went with the last closing has nothing to show. */
export async function closeGoneVersions({ app, noteBackups }: VisualAgentMapPlugin): Promise<void> {
  for (const leaf of app.workspace.getLeavesOfType(OLD_VERSION_VIEW)) {
    const { version } = (leaf.getViewState().state ?? {}) as { version?: unknown };
    if (typeof version !== "string" || (await noteBackups.find(version)) === null) leaf.detach();
  }
}
export const pickOldVersion = ({ app, noteBackups }: VisualAgentMapPlugin): void =>
  void noteBackups.all().then(versions => new OldVersionModal(app, versions).open(), errorNotice);

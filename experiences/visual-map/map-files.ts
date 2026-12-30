import { type MapChatPanel } from "./map-chat";
import { type MapActionsMenu } from "./map-actions-menu";
import { type MapSession } from "./session/map-session";
import { type MapQueue } from "./map-queue";
import { type UiParts } from "./ui-parts";
import { type App, TFile, type View, type WorkspaceLeaf, Notice } from "obsidian";
import { type MapDocument } from "../../map-model";
import { uniqueDefaultName } from "../../core/default-names";
import { t } from "../../i18n";
import { errorNotice } from "./note-style-picker";
import { MapSwitcherModal, type MapSwitcherItem } from "../../ui/modals/map-switcher-modal";
import { isManagedMapPath } from "../../repository";
import { NoteCollectionModal } from "./modals";
import { ChoiceModal } from "../../ui/modals/choice-modal";
import type VisualAgentMapPlugin from "../../main";

/** Kept per device and vault: what was looked at last here. */
const LAST_MAP_SLOT = "vam-last-map";
/** How long a press may stay without an answer. */
const WAIT_NOTICE_MS = 300;
function lastMapSaved(app: App): { id?: string; path?: string } | null {
  const saved: unknown = app.loadLocalStorage?.(LAST_MAP_SLOT);
  return saved && typeof saved === "object" ? saved : null;
}

/** The open map tab looked at last (`seen`, or the one kept from before a restart); else the first one. */
export function lastMapLeaf(
  app: App,
  leaves: readonly WorkspaceLeaf[],
  seen: View | null,
  find: (path: string) => WorkspaceLeaf | undefined
): WorkspaceLeaf | undefined {
  const shown = leaves.find(leaf => leaf.view === seen);
  if (shown) return shown;
  const saved = lastMapSaved(app)?.path;
  return (saved ? find(saved) : undefined) ?? leaves[0];
}

export interface MapFilesHost {
  session(): MapSession;
  app(): App;
  plugin(): VisualAgentMapPlugin;
  contentEl(): HTMLElement;
  mapQueue(): MapQueue;
  uiParts(): UiParts;
  chat(): MapChatPanel | null;
  render(): void;
  hasRunningWork(): boolean;
  openMapInMutation(path: string): Promise<void>;
  startMapTitleEdit(): void;
  deleteCurrentMap(): void;
  parkFile(file: TFile, collection: "Unassigned" | "Archive", state: "unassigned" | "archived"): Promise<void>;
}

/** See {@link MapFiles.open}; one set for all tabs of a plugin. */
const madeMaps = new WeakMap<object, Set<string>>();

/** The maps as files: switch, add, duplicate, repair or start one blank, and the list of archived notes. */
export class MapFiles {
  constructor(private readonly host: MapFilesHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get path(): string {
    return this.host.session().path;
  }
  private get app(): App {
    return this.host.app();
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get contentEl(): HTMLElement {
    return this.host.contentEl();
  }
  private get mapQueue(): MapQueue {
    return this.host.mapQueue();
  }
  private get uiParts(): UiParts {
    return this.host.uiParts();
  }
  private get chat(): MapChatPanel | null {
    return this.host.chat();
  }
  private render(): void {
    this.host.render();
  }
  private hasRunningWork(): boolean {
    return this.host.hasRunningWork();
  }
  private async openMapInMutation(path: string): Promise<void> {
    await this.plugin.repo.cards?.lookFirst(path);
    return this.host.openMapInMutation(path);
  }
  private startMapTitleEdit(): void {
    this.host.startMapTitleEdit();
  }
  private deleteCurrentMap(): void {
    this.host.deleteCurrentMap();
  }
  private parkFile(file: TFile, collection: "Unassigned" | "Archive", state: "unassigned" | "archived"): Promise<void> {
    return this.host.parkFile(file, collection, state);
  }
  private making: Promise<unknown> = Promise.resolve();
  /**
   * "New map": an untitled empty map opens at once (no name is asked); the first message names it, the title renames it.
   * With a map open it gets a tab of its own, so this tab's work is not stopped. Neither the file nor the tab waits for the write
   * queue: behind a long batch the map came seconds later and took the screen from a card the user was moving by then. What waits
   * there writes to maps that exist, and nobody has written to this one yet.
   */
  openNewMindMapModal(): void {
    const make = async (): Promise<string> => {
      const titles = (await this.plugin.repo.topics()).map(topic => topic.title);
      return this.plugin.repo.createMap(uniqueDefaultName(t("ui.untitled_mind_map"), titles));
    };
    if (!this.map) {
      this.mapQueue.enqueue(async () => this.openMapInMutation(await make()));
      return;
    }
    // One after the other: two quick presses must not pick the same name.
    this.making = this.making
      .then(make)
      .then(async path => {
        this.made.add(path);
        try {
          await this.plugin.openMapInNewTab(path);
        } finally {
          this.made.delete(path);
        }
      })
      .catch(error => errorNotice(error));
  }
  /** Maps {@link openNewMindMapModal} just made and whose tab is being opened: that tab need not wait for the queue. */
  private get made(): Set<string> {
    let made = madeMaps.get(this.plugin);
    if (!made) madeMaps.set(this.plugin, (made = new Set()));
    return made;
  }
  /** Shows `path` in this tab, in the write queue's order. */
  open(path: string): Promise<void> {
    const open = (): Promise<void> => this.openMapInMutation(path);
    return !this.map && madeMaps.get(this.plugin)?.has(path) ? open() : this.plugin.mutate(open);
  }
  /** Keeps the open map as the one looked at last on this device. */
  rememberLast(): void {
    if (this.map) this.app.saveLocalStorage?.(LAST_MAP_SLOT, { id: this.map.id, path: this.path });
  }
  /** The map a tab without one shows by itself: null when the vault has none, undefined when `stale` says so meanwhile. */
  async firstMap(stale: () => boolean): Promise<string | null | undefined> {
    const { repo } = this.plugin;
    const last = lastMapSaved(this.app);
    // The one looked at last is found with this one read; what the other maps hold can wait.
    if (last?.path && repo.workspaceExists() && this.app.vault.getAbstractFileByPath(last.path) instanceof TFile) {
      await repo.cards?.lookFirst(last.path);
      const map = await repo.readMap(last.path).catch(() => null);
      if (stale()) return undefined;
      if (map?.id !== undefined && map.id === last.id) return last.path;
    }
    if (!last && repo.cards) {
      const first = await this.firstReadable(stale);
      if (stale()) return undefined;
      if (first) return first;
    }
    const files = repo.workspaceExists() ? await repo.mapFiles() : [];
    if (!files.length) return null;
    return stale() ? undefined : ((await this.defaultMap(files, stale)) ?? undefined);
  }
  /** The maps as Obsidian's index has them; before there is one, those known by their name. No file is read. */
  private async nearFiles(): Promise<TFile[]> {
    const { vault, metadataCache } = this.app;
    const notes = vault.getMarkdownFiles();
    if (notes.every(file => metadataCache.getFileCache(file))) return this.plugin.repo.mapFiles();
    return notes
      .filter(file => file.name === "Map.md" && file.path.startsWith(`${this.plugin.settings.workspaceFolder}/`))
      .sort((a, b) => a.path.localeCompare(b.path));
  }
  /**
   * The map {@link defaultMap} finds where none was looked at yet, as in a vault last used with an older version, when it is among the
   * first few: they are read by themselves. Null when it is not.
   */
  private async firstReadable(stale: () => boolean): Promise<string | null> {
    const { repo } = this.plugin;
    if (!repo.workspaceExists()) return null;
    const files = await this.nearFiles();
    // Cut: inside, the maps after these are looked through by `defaultMap`, together with all others.
    for (const file of files.slice(0, 4)) {
      await repo.cards?.lookFirst(file.path);
      const map = await repo.readMap(file.path).catch(() => null);
      if (stale()) return null;
      if (map && !map.aim) return file.path;
    }
    return null;
  }
  /**
   * The map a view without one opens: the one looked at last (found by its id when it moved), else the first that is not an old
   * AIM map, else the first. Null when `stale` says so meanwhile.
   */
  async defaultMap(files: readonly TFile[], stale: () => boolean): Promise<string | null> {
    const last = lastMapSaved(this.app);
    // Its old place first, so an unmoved map is found with one read.
    const order = last ? [...files].sort((a, b) => Number(b.path === last.path) - Number(a.path === last.path)) : files;
    const usable: string[] = [];
    for (const file of order) {
      const map = await this.plugin.repo.readMap(file.path).catch(() => null);
      if (stale()) return null;
      if (last && map?.id === last.id) return file.path;
      if (map && !map.aim) usable.push(file.path);
      if (!last && usable.length) break;
    }
    return files.find(file => usable.includes(file.path))?.path ?? files[0]?.path ?? null;
  }
  /** "Switch mind map": a searchable list (type to filter) whose rows say how the maps differ. */
  openMapSwitcher(): void {
    let open = false;
    const show = (items: MapSwitcherItem[]): void => {
      if (open) return;
      open = true;
      this.uiParts.openMapModal(
        new MapSwitcherModal(this.app, items, this.path, item => this.switchToMap(item.mapPath, item.title))
      );
    };
    // The queue may be held by a map that is still being read: the list comes with what is known without reading any.
    const soon = window.setTimeout(() => void this.knownMaps().then(show, () => {}), WAIT_NOTICE_MS);
    this.mapQueue.enqueue(async () => {
      try {
        show(await this.plugin.repo.mapSwitcherItems());
      } finally {
        window.clearTimeout(soon);
      }
    });
  }
  /** The rows of the switcher without a read: the title from Obsidian's index, else the name of the map's folder. */
  private async knownMaps(): Promise<MapSwitcherItem[]> {
    const { repo } = this.plugin;
    return (await this.nearFiles()).map(file => {
      const root = repo.topicRoot(file.path);
      const heading = this.app.metadataCache.getFileCache(file)?.headings?.find(item => item.level === 1)?.heading;
      return {
        title: heading?.trim() || root.slice(root.lastIndexOf("/") + 1),
        mapPath: file.path,
        modified: file.stat.mtime,
        folder: root.includes("/") ? root.slice(0, root.lastIndexOf("/")) : ""
      };
    });
  }
  /** Opens `path` once what is before it in the queue is done, and says so when that takes a moment. The last one asked for counts. */
  private openWhenFree(path: string, title: string): void {
    const turn = (this.waiting = {});
    let notice: Notice | undefined;
    const say = window.setTimeout(() => (notice = new Notice(t("ui.map_switch_waits_0", title), 0)), WAIT_NOTICE_MS);
    this.mapQueue.enqueue(async () => {
      window.clearTimeout(say);
      notice?.hide();
      if (this.waiting === turn) await this.openMapInMutation(path);
    });
  }
  private waiting: object | null = null;
  /**
   * Choosing a map in the switcher: a map that is open in another tab is shown there; while this tab has running work the map
   * opens in a new tab (swapping would stop that work); otherwise it replaces this tab's map.
   */
  private switchToMap(path: string, title: string): void {
    const open = path === this.path ? undefined : this.plugin.findMapLeaf(path);
    // Deferred: the switcher is still closing and would take the focus back from the pane it is about to show.
    if (open) window.setTimeout(() => void this.plugin.showLeaf(open), 0);
    else if (path !== this.path && this.hasRunningWork())
      void this.plugin.openMapInNewTab(path).catch(error => errorNotice(error));
    else this.openWhenFree(path, title);
  }
  /** The title ▾ menu: switch, rename, duplicate and delete maps. Adding a map is the header button beside it. */
  openMapTitleMenu(event?: MouseEvent): void {
    const menu = this.uiParts.newMenu();
    const add = (title: string, icon: string, action: () => void, warning = false): void => {
      menu.addItem(item => {
        item.setTitle(title).setIcon(icon).onClick(action);
        if (warning) item.setWarning(true);
      });
    };
    add(t("ui.switch_mind_map"), "chevrons-up-down", () => this.openMapSwitcher());
    if (this.map) {
      menu.addSeparator();
      add(t("ui.rename_current_mind_map"), "pencil", () => this.startMapTitleEdit());
      if (!this.map.aim && isManagedMapPath(this.plugin.settings, this.path)) {
        add(t("ui.duplicate_current_mind_map"), "copy", () => this.duplicateCurrentMap());
        add(t("ui.duplicate_map_bare"), "copy-minus", () => this.duplicateCurrentMap(true));
      }
      menu.addSeparator();
      add(t("ui.delete_current_mind_map"), "trash-2", () => this.deleteCurrentMap(), true);
    }
    this.uiParts.showMenuUnder(menu, event);
  }
  /** Copies the map into a new, independent one named "<title> copy" (or " 1", " 2" when taken), with or without its notes, and opens it. */
  private duplicateCurrentMap(withoutNotes = false): void {
    if (this.map) void this.plugin.mapCopies.start({ path: this.path, title: this.map.title }, { withoutNotes });
  }
  openArchive(files: TFile[]): void {
    this.uiParts.openMapModal(
      new NoteCollectionModal(this.app, t("ui.archived_notes"), files, [
        {
          label: t("ui.unarchive"),
          run: file => this.mapQueue.enqueue(() => this.parkFile(file, "Unassigned", "unassigned"))
        }
      ])
    );
  }
  /** What the header's menu does with the files of maps. */
  upkeep(): Pick<MapActionsMenu, "record" | "repair"> {
    return {
      record: this.plugin.ownData?.menuEntry(this.path, this.map) ?? null,
      repair: () => this.mapQueue.enqueue(() => this.repairMissingTopic())
    };
  }
  async repairMissingTopic(): Promise<void> {
    const broken = await this.plugin.repo.brokenTopics();
    if (!broken.length) {
      new Notice(t("ui.no_topics_with_a_missing_map_md"));
      return;
    }
    new ChoiceModal(
      this.app,
      t("ui.repair_missing_map"),
      t("ui.choose_a_topic_to_repair"),
      broken.map(topic => ({
        label: t("ui.0_1_notes", topic.title, topic.noteCount),
        action: () => {
          new ChoiceModal(this.app, topic.title, t("ui.rebuild_a_map_from_notes_as_root_nodes_or_relink_an_existing"), [
            {
              label: t("ui.rebuild_from_notes"),
              action: () => this.openRepairedMap(() => this.plugin.repo.rebuildMissingMap(topic.root))
            },
            {
              label: t("ui.relink_existing_map"),
              action: () =>
                this.mapQueue.enqueue(async () => {
                  const candidates = (await this.plugin.repo.mapFiles()).filter(
                    file => !isManagedMapPath(this.plugin.settings, file.path)
                  );
                  new ChoiceModal(
                    this.app,
                    t("ui.choose_existing_map"),
                    t("ui.move_the_selected_map_into_this_topic_and_rebuild_node_paths"),
                    candidates.map(file => ({
                      label: file.path,
                      action: () => this.openRepairedMap(() => this.plugin.repo.relinkMissingMap(topic.root, file.path))
                    }))
                  ).open();
                })
            }
          ]).open();
        }
      }))
    ).open();
  }
  /**
   * Repair rebuild / relink: `write` runs in the queue; the map it gives replaces this tab's map, or (while this tab has running
   * work) opens in a new tab once the queue is left (openMapInNewTab inside mutate would never finish).
   */
  private openRepairedMap(write: () => Promise<string>): void {
    let later = "";
    void this.plugin
      .mutate(async () => {
        const path = await write();
        if (path !== this.path && this.hasRunningWork()) later = path;
        else await this.openMapInMutation(path);
      })
      .then(
        () => (later ? this.plugin.openMapInNewTab(later).catch(error => errorNotice(error)) : undefined),
        () => {}
      );
  }
  /** Maps the user chose to start blank ("Create an empty mind map"): they show the empty canvas, not the opening screen. */
  blankMapPaths = new Set<string>();
  /** The opening screen is already on an empty map: drop it and show that map's empty canvas. No new file, no name box, no AI. */
  startBlankMap(): void {
    if (!this.map) return;
    this.blankMapPaths.add(this.path);
    // A message typed on the opening screen was meant for the AI; starting by hand leaves no stale draft in the chat.
    this.chat?.clearDraft();
    this.render();
    // The pressed button is gone; the keyboard goes to the empty canvas's "Add first topic" (the one way to add a topic by hand).
    this.contentEl.querySelector<HTMLElement>(".vam-empty .vam-empty-add")?.focus();
  }
}

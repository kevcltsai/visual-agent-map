import { FileSystemAdapter, normalizePath, type Notice, TFile } from "obsidian";
import { contentHash } from "../../core/content-hash";
import { MapSpares, type MapSpare } from "../../core/map-spares";
import { isWholeMap } from "../../core/whole-map";
import { getUiLanguage, t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import { parseMap } from "../../map-model";
import { backgroundResultNotice } from "../../ui/background-run";
import { errorNotice } from "./note-style-picker";

/** A map is saved many times in a row while it is worked on: its copy is taken this long after the first of them. */
const COPY_AFTER_MS = 2000;
/** A file another program is still writing looks damaged for a moment: it is read again after this long before anything is said. */
const LOOK_AGAIN_MS = 5000;

/**
 * Keeps a copy of every map file (core/map-spares.ts) and, when a map file turns out damaged, offers to put it back. Nothing is
 * put back by itself: the user may be repairing the file by hand.
 */
export class MapRescue {
  private spares?: MapSpares;
  private snapshots = "";
  private readonly waiting = new Map<string, number>();
  /** The offer made for a damaged map, by its path: the damaged text it is about, and the notice. */
  private readonly told = new Map<string, { print: string; notice: Notice }>();
  private closed = false;

  constructor(private readonly plugin: VisualAgentMapPlugin) {}

  async load(): Promise<void> {
    const { adapter } = this.plugin.app.vault;
    const dir = this.plugin.manifest.dir;
    if (!(adapter instanceof FileSystemAdapter) || !dir) return;
    this.snapshots = normalizePath(`${dir}/write-recovery`);
    const spares = new MapSpares(adapter, normalizePath(`${dir}/map-spares`), isWholeMap);
    await spares.load();
    this.spares = spares;
  }

  /** Watches the map files; called once, after {@link load}. */
  watch(isMap: (file: TFile) => boolean): void {
    const { vault, workspace } = this.plugin.app;
    const touched = (file: unknown): void => {
      if (file instanceof TFile && (this.spares?.has(file.path) || isMap(file))) this.soon(file.path);
    };
    this.plugin.registerEvent(vault.on("modify", touched));
    this.plugin.registerEvent(vault.on("create", touched));
    this.plugin.registerEvent(
      vault.on("rename", (file, from) => {
        if (!(file instanceof TFile) || !this.spares?.has(from)) return;
        this.spares.moved(from, file.path).catch(error => this.failed(from, error));
        this.soon(file.path);
      })
    );
    // A damaged map that was put aside is offered again when its file is opened.
    this.plugin.registerEvent(
      workspace.on("file-open", file => {
        if (!file || !this.spares?.has(file.path)) return;
        if (!this.told.get(file.path)?.notice.containerEl?.isConnected) this.told.delete(file.path);
        void this.check(file.path, true);
      })
    );
  }

  /** At start: maps that changed while Obsidian was closed get a new copy, or the offer. */
  async catchUp(isMap: (file: TFile) => boolean): Promise<void> {
    const { spares } = this;
    if (!spares) return;
    const files = this.plugin.app.vault.getMarkdownFiles();
    for (const file of files)
      if (!this.closed && (spares.has(file.path) || isMap(file)) && !spares.fresh(file.path, file.stat))
        await this.check(file.path);
    if (!this.closed) await spares.forgetGone(files.map(file => file.path)).catch(error => this.failed("", error));
  }

  /** A map that cannot be read gets the offer to put it back; `otherwise` runs when there is nothing to put back. */
  async takes(path: string, otherwise: () => void): Promise<void> {
    if (await this.newest(path).catch(() => null)) await this.check(path);
    else otherwise();
  }

  dispose(): void {
    this.closed = true;
    for (const timer of this.waiting.values()) window.clearTimeout(timer);
    this.waiting.clear();
  }

  private soon(path: string, after = COPY_AFTER_MS): void {
    if (!this.spares || this.closed || this.waiting.has(path)) return;
    this.waiting.set(
      path,
      window.setTimeout(() => {
        this.waiting.delete(path);
        void this.check(path, after === LOOK_AGAIN_MS);
      }, after)
    );
  }

  /** Copies the map at `path` when it is whole; damaged, it is looked at once more (`sure`) and then offered. */
  private async check(path: string, sure = false): Promise<void> {
    const { spares } = this;
    const file = this.plugin.app.vault.getAbstractFileByPath(path);
    if (!spares || this.closed || !(file instanceof TFile)) return;
    try {
      const { mtime, size } = file.stat;
      const content = await this.plugin.app.vault.read(file);
      if (isWholeMap(content)) {
        this.told.delete(path);
        await spares.save(path, content, { mtime, size });
      } else if (!spares.has(path)) return;
      else if (!sure) this.soon(path, LOOK_AGAIN_MS);
      else await this.offer(path, content);
    } catch (error) {
      this.failed(path, error);
    }
  }

  private async offer(path: string, damaged: string): Promise<void> {
    const print = contentHash(damaged);
    const known = (): boolean => this.told.get(path)?.print === print;
    if (known()) return;
    const spare = await this.newest(path);
    if (!spare || this.closed || known()) return;
    const { title } = parseMap(spare.content);
    this.plugin.logs.appendLog("warn", t("log.map_damaged_0", path));
    const notice = backgroundResultNotice(
      t("ui.map_rescue_offer_0_1", title, new Date(spare.savedAt).toLocaleString(getUiLanguage())),
      {
        label: t("ui.map_rescue_do"),
        open: () => {
          this.told.delete(path);
          this.rescue(path).catch(errorNotice);
        }
      },
      0
    );
    this.told.set(path, { print, notice });
  }

  /** The newest whole text of the map: a copy, or what an interrupted write of VAM left behind when that is newer. */
  private async newest(path: string): Promise<MapSpare | null> {
    const { spares } = this;
    if (!spares) return null;
    let best = await spares.find(path);
    const { adapter } = this.plugin.app.vault;
    if (!(await adapter.exists(this.snapshots))) return best;
    for (const file of (await adapter.list(this.snapshots)).files) {
      const savedAt = file.endsWith(".json") ? ((await adapter.stat(file))?.mtime ?? 0) : 0;
      if (savedAt <= (best?.savedAt ?? 0)) continue;
      const content = await spares.contentOf(file, path);
      if (content !== null) best = { content, savedAt };
    }
    return best;
  }

  /** Puts the map file back and opens the map. The damaged text is kept beside the copies first; a file that is whole again is left alone. */
  async rescue(path: string): Promise<void> {
    const spare = await this.newest(path);
    const { spares } = this;
    if (!spares || !spare) return;
    await this.plugin.mutate(async () => {
      const file = this.plugin.repo.app.vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) return;
      const damaged = await this.plugin.app.vault.read(file);
      if (isWholeMap(damaged)) return;
      const { adapter } = this.plugin.app.vault;
      const kept = `${spares.folder}/damaged-${Date.now()}.md`;
      await adapter.write(kept, damaged);
      if ((await adapter.read(kept)) !== damaged) throw new Error(t("error.recovery_backup_failed"));
      await this.plugin.repo.app.vault.process(file, current => (isWholeMap(current) ? current : spare.content));
    });
    await this.plugin.openMapInNewTab(path);
  }

  private failed(path: string, error: unknown): void {
    this.plugin.logs.appendLog("warn", `${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

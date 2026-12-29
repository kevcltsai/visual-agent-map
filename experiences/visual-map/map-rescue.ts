import { FileSystemAdapter, normalizePath, Notice, TFile } from "obsidian";
import { MapSpares, type MapSpare } from "../../core/map-spares";
import { readAhead } from "../../core/read-ahead";
import { holdsCards, isWholeMap, mapFileState } from "../../core/whole-map";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import { parseMap } from "../../map-model";
import { DamagedMapsNotice } from "../../ui/damaged-maps-notice";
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
  private readonly offers = new DamagedMapsNotice(paths => void this.rescueAll(paths).catch(errorNotice));
  private readonly reported = new Map<string, number>();
  private closed = false;

  constructor(private readonly plugin: VisualAgentMapPlugin) {}

  async load(): Promise<void> {
    const { adapter } = this.plugin.app.vault;
    const dir = this.plugin.manifest.dir;
    if (!(adapter instanceof FileSystemAdapter) || !dir) return;
    this.snapshots = normalizePath(`${dir}/write-recovery`);
    const spares = new MapSpares(adapter, normalizePath(`${dir}/map-spares`), isWholeMap, Date.now, holdsCards);
    try {
      await spares.load();
      this.spares = spares;
    } catch (error) {
      this.failed("map-spares", error);
    }
  }

  /** Watches the map files, and looks at all of them once `ready` is done; called once, after {@link load}. */
  watch(isMap: (file: TFile) => boolean, ready?: Promise<unknown>): void {
    if (!this.spares) return;
    const { vault, workspace } = this.plugin.app;
    const touched = (file: unknown): void => {
      if (file instanceof TFile && (this.spares?.has(file.path) || isMap(file))) this.soon(file.path);
    };
    this.plugin.registerEvent(vault.on("modify", touched));
    // While Obsidian starts it says "create" for every file it finds. Those are for `catchUp`: reading them all here held up the first map.
    this.plugin.registerEvent(vault.on("create", file => workspace.layoutReady && touched(file)));
    this.plugin.registerEvent(
      vault.on("rename", (file, from) => {
        this.offers.drop(from);
        if (!(file instanceof TFile) || !this.spares?.has(from)) return;
        this.spares.moved(from, file.path).catch(error => this.failed(from, error));
        this.soon(file.path);
      })
    );
    this.plugin.registerEvent(vault.on("delete", file => this.offers.drop(file.path)));
    if (ready) workspace.onLayoutReady(() => void ready.then(() => this.catchUp(isMap)));
    // A damaged map that was put aside is offered again when its file is opened.
    this.plugin.registerEvent(
      workspace.on("file-open", file => {
        if (!file || !this.spares?.has(file.path)) return;
        this.offers.again(file.path);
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

  /** A copy of the map with what it keeps of its cards, for a file that lost it (core/card-store.ts). */
  async cardsOf(path: string): Promise<string | null> {
    return (await this.spares?.findCards(path))?.content ?? null;
  }
  /** A copy of the map as it is now. The last one that has the data of its cards is never dropped for newer ones that do not. */
  async keepCopy(path: string, content: string): Promise<void> {
    const file = this.plugin.app.vault.getAbstractFileByPath(path);
    if (!this.spares || !(file instanceof TFile)) throw new Error(t("ui.record_not_kept"));
    await this.spares.save(path, content, { mtime: file.stat.mtime, size: file.stat.size });
  }
  async keepDamaged(content: string): Promise<boolean> {
    return (await this.spares?.keepDamaged(content)) ?? false;
  }

  /** One Notice and log line per scan; the same map and error is not repeated within a few seconds (one rename = two scans). */
  unreadable(failures: { path: string; error: string }[]): void {
    const now = Date.now();
    for (const { path, error } of failures) {
      const key = `${path}\n${error}`;
      if (now - (this.reported.get(key) ?? 0) < 5000) continue;
      this.reported.set(key, now);
      this.failed(path, error);
      void this.takes(path, () => new Notice(t("ui.map_unreadable_skipped_0_1", path, error)));
    }
  }

  /** A map that cannot be read gets the offer to put it back; `otherwise` runs when there is nothing to put back. */
  async takes(path: string, otherwise: () => void): Promise<void> {
    const file = this.plugin.app.vault.getAbstractFileByPath(path);
    const text = file instanceof TFile ? await this.plugin.app.vault.read(file).catch(() => null) : null;
    const damaged = !!this.spares && text !== null && mapFileState(text) === "damaged";
    if (damaged && (await this.newest(path).catch(() => null))) await this.check(path);
    else otherwise();
  }

  dispose(): void {
    this.closed = true;
    for (const timer of this.waiting.values()) window.clearTimeout(timer);
    this.waiting.clear();
    this.offers.close();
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
      await readAhead(this.plugin.app, file);
      const content = await this.plugin.app.vault.read(file);
      const state = mapFileState(content);
      if (state !== "damaged") {
        this.offers.drop(path);
        if (state === "whole") await spares.save(path, content, { mtime, size });
      } else if (this.offers.knows(path) || !spares.has(path)) return;
      else if (!sure) this.soon(path, LOOK_AGAIN_MS);
      else await this.offer(path);
    } catch (error) {
      this.failed(path, error);
    }
  }

  private async offer(path: string): Promise<void> {
    const spare = await this.newest(path);
    if (!spare || this.closed || this.offers.knows(path)) return;
    this.plugin.logs.appendLog("warn", t("log.map_damaged_0", path));
    this.offers.offer(path, { title: parseMap(spare.content).title, savedAt: spare.savedAt });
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

  /** Puts back every map it can, then says how many, or opens the only one; the first reason why one was not is thrown at the end. */
  private async rescueAll(paths: string[]): Promise<void> {
    const back: string[] = [];
    const failures: unknown[] = [];
    for (const path of paths)
      try {
        await this.rescue(path);
        back.push(path);
      } catch (error) {
        this.failed(path, error);
        failures.push(error);
      }
    if (paths.length === 1 && back.length) await this.plugin.openMapInNewTab(paths[0]);
    else if (back.length) new Notice(t("ui.map_rescue_done_0", back.length));
    if (failures.length) throw failures[0];
  }

  /** Puts the map file back. The damaged text is kept beside the copies first; a file that is no longer damaged is left alone. */
  private async rescue(path: string): Promise<void> {
    const spare = await this.newest(path);
    const { spares } = this;
    if (!spares || !spare) throw new Error(t("error.map_rescue_no_copy"));
    await this.plugin.mutate(async () => {
      const file = this.plugin.repo.app.vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) return;
      const damaged = await this.plugin.app.vault.read(file);
      if (mapFileState(damaged) !== "damaged") return;
      if (!(await spares.keepDamaged(damaged))) throw new Error(t("error.recovery_backup_failed"));
      await this.plugin.repo.app.vault.process(file, current =>
        mapFileState(current) === "damaged" ? spare.content : current
      );
    });
  }

  private failed(path: string, error: unknown): void {
    this.plugin.logs.appendLog("warn", `${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

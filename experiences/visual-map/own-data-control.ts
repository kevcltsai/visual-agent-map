import { type App, type Command, Modal, normalizePath, Notice, TFile } from "obsidian";
import { countMove, finishMoves, moveData, readDataMove, type DataMove, type DataMovePorts } from "../../core/own-data";
import { UnfinishedWork } from "../../core/unfinished-work";
import { t, type TranslationKey } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import type { MapDocument } from "../../map-model";
import { isManagedMapPath } from "../../repository";
import { modalActions } from "../../ui/modals/action-bar";
import { errorNotice } from "./note-style-picker";
import { historyShelfOf } from "./session/history-shelf";
import { VisualAgentMapView } from "./view";

const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, "");

/**
 * 「把 VAM 的紀錄移出筆記」 and 「把 VAM 的紀錄放回筆記」 for one map (core/own-data.ts). Only the user starts either; new maps have the data
 * outside their notes from the start.
 */
export class OwnDataControl {
  constructor(private readonly plugin: VisualAgentMapPlugin) {}
  /** Nothing is moved where the texts before it could not be kept. */
  private get kept(): UnfinishedWork<DataMove> | null {
    const { adapter } = this.plugin.app.vault as Partial<App["vault"]>;
    const { dir } = this.plugin.manifest;
    return adapter && dir ? new UnfinishedWork(adapter, normalizePath(`${dir}/record-moves`), readDataMove) : null;
  }

  /** What the user can do with the map at `path` now: move its data out, put it back, or neither. */
  offer(path: string, map: MapDocument | null): "out" | "back" | null {
    if (!this.kept || !map || map.aim || !isManagedMapPath(this.plugin.settings, path)) return null;
    const state = this.plugin.repo.cards.knownState(path);
    return state === "own" ? "back" : state === "notes" ? "out" : null;
  }

  menuEntry(path: string, map: MapDocument | null): { back: boolean; open: () => void } | null {
    const offer = this.offer(path, map);
    const back = offer === "back";
    return offer && { back, open: () => void this.open(path, back).catch(errorNotice) };
  }

  commands(): { command: Command; key: TranslationKey }[] {
    return [false, true].map(back => {
      const key = back ? "ui.record_back" : "ui.record_out";
      const command = this.plugin.addCommand({
        id: back ? "record-back" : "record-out",
        name: t(key),
        checkCallback: checking => {
          const view = this.plugin.app.workspace.getActiveViewOfType(VisualAgentMapView);
          const entry = view && this.menuEntry(view.mapPath, view.map);
          if (entry?.back !== back) return false;
          if (!checking) entry.open();
          return true;
        }
      });
      return { command, key };
    });
  }

  /** Says what would change, and does it when the user presses the button. */
  async open(path: string, back: boolean): Promise<void> {
    const ports = this.ports();
    if (!ports) return;
    if (await this.busy(path)) return void new Notice(t("ui.record_busy"));
    const { notes, left } = await countMove(ports, path, back);
    new MoveDataModal(
      this.plugin,
      back,
      ports.cards.linksParents(),
      notes,
      left,
      () => void this.run(path, back).catch(() => undefined)
    ).open();
  }

  private run(path: string, back: boolean): Promise<void> {
    const { plugin } = this;
    return plugin.mutate(
      async () => {
        const ports = this.ports();
        if (!ports) return;
        // Work may have started while the window was open.
        if (await this.busy(path)) return void new Notice(t("ui.record_busy"));
        try {
          const { notes, left } = await moveData(ports, path, back);
          const done = t(back ? "ui.record_back_done_0" : "ui.record_out_done_0", notes);
          if (left.length) new Notice(`${done} ${leftText(left)}`, 0);
          else new Notice(done);
        } finally {
          // The steps hold notes as they were: none of them fits any more.
          for (const view of plugin.views()) if (view.mapPath === path) view.historyTravel.clearUndoHistory();
          historyShelfOf(plugin).forget(path);
        }
      },
      { sync: "full" }
    );
  }

  /** At the start, inside `mutate` and before anything else is written: what a closed Obsidian cut off is done. */
  async finish(): Promise<void> {
    const ports = this.ports();
    // The files are not all known before the layout is ready: a map would look gone.
    if (!ports || !this.plugin.app.workspace.layoutReady) return;
    await finishMoves(ports, (work, error) => void this.plugin.recordFailure(work.mapPath, error)).catch(
      (error: unknown) =>
        this.plugin.logs.appendLog("error", error instanceof Error ? error.message : String(error), error)
    );
  }

  /** AI or a picture book is writing cards of the map, in any tab or without one. */
  async busy(path: string): Promise<boolean> {
    const { plugin } = this;
    if (
      plugin.bookPipelineRuns.isRunning(path) ||
      plugin.views().some(view => view.mapPath === path && view.aiWorking())
    )
      return true;
    const { nodes } = await plugin.repo.readMap(path);
    return nodes.some(node => plugin.topicRuns.noteRuns.holds(node.path, "running"));
  }

  private ports(): DataMovePorts | null {
    const { plugin, kept } = this;
    const { repo } = plugin;
    if (!kept) return null;
    return {
      cards: repo.cards,
      file: path => {
        const file = plugin.app.vault.getAbstractFileByPath(path);
        return file instanceof TFile ? file : null;
      },
      hasNote: path => repo.hasNote(path),
      deriver: (map, mapPath) => repo.noteDeriver(map, mapPath),
      kept,
      keepCopy: (path, content) => plugin.mapRescue.keepCopy(path, content),
      device: plugin.noteBackups.computer,
      notKept: () => new Error(t("ui.record_not_kept")),
      notWritten: () => new Error(t("ui.record_not_written"))
    };
  }
}

// Cut: says ui.map_chat_ghost_more_0
const MAX_NAMES = 10;
export function leftText(left: readonly string[], key: TranslationKey = "ui.record_left_0"): string {
  const names = left.slice(0, MAX_NAMES).map(nameOf).join(t("ui.proof_join"));
  const more = left.length - MAX_NAMES;
  return t(key, more > 0 ? `${names} ${t("ui.map_chat_ghost_more_0", more)}` : names);
}

class MoveDataModal extends Modal {
  constructor(
    plugin: VisualAgentMapPlugin,
    private readonly back: boolean,
    private readonly links: boolean,
    private readonly notes: number,
    private readonly left: readonly string[],
    private readonly run: () => void
  ) {
    super(plugin.app);
  }
  onOpen(): void {
    const { back, contentEl, left } = this;
    this.titleEl.setText(t(back ? "ui.record_back" : "ui.record_out"));
    const say = (text: string): void => void contentEl.createEl("p", { text, cls: "vam-modal-intro" });
    const out = this.links ? "ui.record_out_linked_intro_0" : "ui.record_out_intro_0";
    say(t(back ? "ui.record_back_intro_0" : out, this.notes));
    if (!back)
      say(this.links ? t("ui.record_out_linked") : t("ui.record_out_lost_0", t("ui.settings_parent_links_name")));
    if (left.length) say(leftText(left));
    const actions = modalActions(this);
    actions.createEl("button", { text: t("ui.cancel") }).addEventListener("click", () => this.close());
    const start = t(back ? "ui.record_back_start" : "ui.record_out_start");
    actions.createEl("button", { text: start, cls: "mod-cta" }).addEventListener("click", () => {
      this.close();
      this.run();
    });
  }
}

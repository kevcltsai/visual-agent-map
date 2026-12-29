import { type App, Modal, normalizePath, Notice, TFile } from "obsidian";
import {
  countLinks,
  finishLinks,
  readLinkWork,
  setLinks,
  type LinkCount,
  type ParentLinkPorts
} from "../../core/parent-links";
import { UnfinishedWork } from "../../core/unfinished-work";
import { t, type TranslationKey } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import { modalActions } from "../../ui/modals/action-bar";
import { reportSettingsSave } from "../../ui/settings-save";
import { errorNotice } from "./note-style-picker";
import { historyShelfOf } from "./session/history-shelf";

const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, "");
// Cut: says ui.map_chat_ghost_more_0
const MAX_NAMES = 10;
export function leftText(left: readonly string[], key: TranslationKey = "ui.record_left_0"): string {
  const names = left.slice(0, MAX_NAMES).map(nameOf).join(t("ui.proof_join"));
  const more = left.length - MAX_NAMES;
  return t(key, more > 0 ? `${names} ${t("ui.map_chat_ghost_more_0", more)}` : names);
}

/** The switch 「在筆記裡連到上層卡片」 in the settings, for every map that keeps its own data (core/parent-links.ts). */
export class ParentLinksControl {
  constructor(private readonly plugin: VisualAgentMapPlugin) {}
  /** What the maps here say, also when another computer turned it on. */
  get on(): boolean {
    return this.plugin.repo.cards.linksParents();
  }

  /**
   * The user moved the switch: says what would change first. `show` puts the switch where things stand; what it returns is never passed on,
   * as a control of Obsidian has a `then` of its own, which a promise would wait for without end.
   */
  set(on: boolean, show: () => void): void {
    if (on === this.on) return;
    void this.ask(on, show).catch(error => {
      errorNotice(error);
      show();
    });
  }
  private async ask(on: boolean, show: () => void): Promise<void> {
    const ports = this.ports();
    if (!ports) throw new Error(t("ui.record_not_kept"));
    if (await this.busy()) {
      new Notice(t("ui.parent_links_busy"));
      show();
      return;
    }
    const count = await countLinks(ports, on);
    const old = on ? await this.oldMaps() : 0;
    if (!count.maps && !old) await this.save(on);
    else {
      const run = (): Promise<void> => (count.maps ? this.run(on) : this.save(on)).catch(() => undefined);
      new ParentLinksModal(this.plugin.app, on, count, old, run, show).open();
    }
  }
  /** Maps whose notes say all of it themselves: the switch leaves them alone until the user moves VAM's data out of the notes. */
  private async oldMaps(): Promise<number> {
    const { repo, ownData } = this.plugin;
    return (await repo.readableMaps()).filter(({ file, map }) => ownData.offer(file.path, map) === "out").length;
  }
  private async save(on: boolean): Promise<void> {
    this.plugin.settings.parentLinks = on;
    await reportSettingsSave(this.plugin, this.plugin.saveSettings());
  }

  private run(on: boolean): Promise<void> {
    const { plugin } = this;
    return plugin.mutate(
      async () => {
        // Work may have started while the window was open.
        if (await this.busy()) return void new Notice(t("ui.parent_links_busy"));
        const told = new Notice("", 0);
        const ports = this.ports((done, all) => void told.setMessage(t("ui.parent_links_progress_0_1", done, all)));
        if (!ports) return told.hide();
        await this.save(on);
        try {
          const { maps, notes, left } = await setLinks(ports, on);
          const done = t(on ? "ui.parent_links_on_done_0_1" : "ui.parent_links_off_done_0_1", maps, notes);
          if (left.length) new Notice(`${done} ${leftText(left, "ui.parent_links_left_0")}`, 0);
          else new Notice(done);
        } finally {
          told.hide();
          await this.forgetSteps(ports);
        }
      },
      { sync: "full" }
    );
  }
  /** The steps hold notes and maps as they were: none of them fits any more. */
  private async forgetSteps({ cards }: ParentLinkPorts): Promise<void> {
    const { plugin } = this;
    for (const path of await cards.ownMaps()) {
      for (const view of plugin.views()) if (view.mapPath === path) view.historyTravel.clearUndoHistory();
      historyShelfOf(plugin).forget(path);
    }
  }

  /** At the start, inside `mutate`: what a closed Obsidian cut off is done. */
  async finish(): Promise<void> {
    const ports = this.ports();
    if (!ports || !this.plugin.app.workspace.layoutReady) return;
    await finishLinks(ports).catch((error: unknown) =>
      this.plugin.logs.appendLog("error", error instanceof Error ? error.message : String(error), error)
    );
  }

  private async busy(): Promise<boolean> {
    for (const path of await this.plugin.repo.cards.ownMaps()) if (await this.plugin.ownData.busy(path)) return true;
    return false;
  }

  private ports(progress?: ParentLinkPorts["progress"]): ParentLinkPorts | null {
    const { plugin } = this;
    const { repo } = plugin;
    const { adapter } = plugin.app.vault as Partial<App["vault"]>;
    const { dir } = plugin.manifest;
    if (!adapter || !dir) return null;
    return {
      cards: repo.cards,
      file: path => {
        const file = plugin.app.vault.getAbstractFileByPath(path);
        return file instanceof TFile ? file : null;
      },
      hasNote: path => path.endsWith(".md") && repo.hasNote(path),
      kept: new UnfinishedWork(adapter, normalizePath(`${dir}/parent-links`), readLinkWork),
      device: plugin.noteBackups.computer,
      failed: (path, error) => void plugin.recordFailure(path, error),
      ...(progress ? { progress } : {})
    };
  }
}

class ParentLinksModal extends Modal {
  constructor(
    app: App,
    private readonly on: boolean,
    private readonly count: LinkCount,
    private readonly old: number,
    private readonly run: () => Promise<void>,
    private readonly show: () => void
  ) {
    super(app);
  }
  private started = false;
  onOpen(): void {
    const { on, contentEl, count, old } = this;
    this.titleEl.setText(t("ui.settings_parent_links_name"));
    const say = (text: string): void => void contentEl.createEl("p", { text, cls: "vam-modal-intro" });
    if (count.maps)
      say(t(on ? "ui.parent_links_on_intro_0_1" : "ui.parent_links_off_intro_0_1", count.maps, count.notes));
    if (old) say(t("ui.parent_links_on_old_0_1_2", old, t("ui.more_mind_map_actions"), t("ui.record_out")));
    if (count.maps) say(t("ui.parent_links_lost"));
    const actions = modalActions(this);
    actions.createEl("button", { text: t("ui.cancel") }).addEventListener("click", () => this.close());
    const start = t(on ? "ui.parent_links_turn_on" : "ui.parent_links_turn_off");
    actions.createEl("button", { text: start, cls: "mod-cta" }).addEventListener("click", () => {
      this.started = true;
      this.close();
      void this.run().then(() => void this.show());
    });
  }
  onClose(): void {
    if (!this.started) this.show();
  }
}

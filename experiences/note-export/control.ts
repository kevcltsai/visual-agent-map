import { FileSystemAdapter, Notice, type App, type Modal } from "obsidian";
import { realpath } from "node:fs/promises";
import { join } from "node:path";
import { t } from "../../i18n";
import type { MapDocument } from "../../map-model";
import type { Note } from "../../repository";
import { errorNotice } from "../visual-map/note-style-picker";
import { exportSource } from "./cards";
import { NoteExportModal, reasonOf } from "./modal";
import { ExportRecords } from "./records";
import { ExportSession, type Exported } from "./session";
import { recover, takeBack } from "./undo";
import { vaultAt, VaultFiles, type VaultPlace } from "./vaults";

const CHOICE = "vam-note-export";
interface DeviceStorage {
  loadLocalStorage?(key: string): unknown;
  saveLocalStorage?(key: string, data: unknown): void;
}
export interface NoteExportHost {
  app(): App;
  map(): MapDocument | null;
  notes(): ReadonlyMap<string, Note>;
  loading(): boolean;
  readText(path: string): Promise<string>;
  /** The folders of the vault that hold VAM's own files. */
  ownFolders(): readonly string[];
  openModal(modal: Modal): void;
}
/** The last export of a map: what it did, or how many notes an undo left there. */
type Told = { result: Exported; vault: VaultPlace; folder: string; root: string } | { stayed: number };
/** By map, for every tab that shows it, until the user puts it away, exports again or closes Obsidian. */
const toldIn = new WeakMap<App, Map<string, Told>>();

/** 「匯出成筆記」 of the open map: the window, and the line beside the map's name that says what came of it. */
export class NoteExport {
  private opening = false;
  /** Where the line stands in the header drawn last; empty while there is nothing to say. */
  private line: HTMLElement | undefined;
  constructor(private readonly host: NoteExportHost) {}

  private get told(): Map<string, Told> {
    const app = this.host.app();
    const told = toldIn.get(app) ?? new Map<string, Told>();
    toldIn.set(app, told);
    return told;
  }

  /** `top`: the card whose branch is offered; null: the whole map. */
  open(top: string | null): void {
    const map = this.host.map();
    if (!map || this.opening) return;
    if (this.host.loading()) {
      new Notice(t("ui.card_action_off_notes_loading"));
      return;
    }
    this.opening = true;
    void this.prepare(map, top)
      .catch(errorNotice)
      .finally(() => {
        this.opening = false;
      });
  }
  private async prepare(map: MapDocument, top: string | null): Promise<void> {
    const app = this.host.app();
    const { adapter } = app.vault;
    if (!(adapter instanceof FileSystemAdapter)) return;
    const root = await realpath(adapter.getBasePath());
    const records = new ExportRecords(root, map.id);
    // What can't be taken back now is tried again when its vault is chosen.
    await records.alone(() => recover(records).catch(error => console.warn("VAM: an export stays half done", error)));
    const notes = new Map(this.host.notes());
    const source = await exportSource({ app, map, notes, root, readText: path => this.host.readText(path) });
    // Another map was opened meanwhile.
    if (this.host.map()?.id !== map.id) return;
    const session = new ExportSession(source, records, top);
    if (!session.rows.length) return;
    const paths = new Map(map.nodes.map(node => [node.id, node.path]));
    const store = app as DeviceStorage;
    const choice = store.loadLocalStorage?.(CHOICE);
    this.host.openModal(
      new NoteExportModal(app, {
        session,
        records,
        choice: choice && typeof choice === "object" ? choice : {},
        notePath: id => paths.get(id) ?? "",
        source: { root, own: this.host.ownFolders() },
        done: (result, vault, folder, chosen) => {
          store.saveLocalStorage?.(CHOICE, chosen);
          this.tell(map.id, { result, vault, folder, root });
        }
      })
    );
  }

  tell(mapId: string, last: Told): void {
    this.told.set(mapId, last);
    this.paint();
  }
  /** What the last export did, beside the map's name. */
  renderTold(parent: HTMLElement): void {
    this.line = parent.createDiv({ cls: "vam-note-export-told", attr: { role: "status" } });
    this.paint();
  }
  private paint(): void {
    const { line } = this;
    const map = this.host.map();
    const last = map && this.told.get(map.id);
    line?.empty();
    if (!line || !map || !last) return;
    const press = (text: string, run: () => void): HTMLButtonElement => {
      const button = line.createEl("button", { text, attr: { type: "button" } });
      button.addEventListener("click", run);
      return button;
    };
    line.createSpan({ text: saidOf(last) });
    if ("result" in last) {
      press(t("ui.note_export_show"), () => this.show(last));
      press(t("ui.undo"), () => void this.undo(map.id, last));
    }
    const close = press("✕", () => {
      this.told.delete(map.id);
      this.paint();
    });
    close.setAttr("aria-label", t("ui.note_export_put_away"));
  }
  private show({ result, vault, root }: Extract<Told, { result: Exported }>): void {
    if (vault.root === root) void this.host.app().workspace.openLinkText(result.first, "", "tab");
    else window.open(`obsidian://open?path=${encodeURIComponent(join(vault.root, result.first))}`);
  }
  private async undo(mapId: string, last: Extract<Told, { result: Exported }>): Promise<void> {
    if (this.told.get(mapId) !== last) return;
    this.told.delete(mapId);
    try {
      const place = await vaultAt(last.vault.root);
      if (!place) throw new Error(t("ui.note_export_no_vault"));
      const records = new ExportRecords(last.root, mapId);
      const stayed = await records.alone(async () => {
        // A later one that stopped half way goes first.
        await recover(records, place.root);
        return await takeBack(last.result.batch, await VaultFiles.open(place), records);
      });
      if (stayed) this.told.set(mapId, { stayed });
    } catch (error) {
      this.told.set(mapId, last);
      new Notice(reasonOf(error));
    }
    this.paint();
  }
}

function saidOf(last: Told): string {
  if ("stayed" in last) return t("ui.note_export_stayed_0", last.stayed);
  const { result, vault, folder } = last;
  const said = [
    result.added && t("ui.note_export_added_0_1", result.added, [vault.name, folder].filter(Boolean).join("/")),
    result.updated && t("ui.note_export_updated_0", result.updated),
    result.index === "made" && t("ui.note_export_index_made"),
    result.index === "updated" && t("ui.note_export_index_updated"),
    result.index === "edited" && t("ui.note_export_index_left")
  ].filter(Boolean);
  return said.length ? said.join(t("ui.note_export_comma")) : t("ui.note_export_nothing");
}

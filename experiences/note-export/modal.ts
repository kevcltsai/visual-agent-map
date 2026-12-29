import { Component, MarkdownRenderer, Modal, type App } from "obsidian";
import { t } from "../../i18n";
import { INDEX, oneLine } from "./compose";
import { fileName } from "./names";
import type { ExportRecords } from "./records";
import { ExportStopped, type Exported, type ExportSession } from "./session";
import { joinParts, type ExportOptions } from "./types";
import { knownVaults, pickFolder, vaultAt, VaultFiles, type VaultPlace } from "./vaults";

/** What the last export chose, kept on this device. */
export interface ExportChoice {
  options?: ExportOptions;
  /** No note that lists the others. */
  noIndex?: boolean;
  root?: string;
  /** The folder in each vault. */
  folders?: Record<string, string>;
}
export interface NoteExportOptions {
  session: ExportSession;
  records: ExportRecords;
  choice: ExportChoice;
  /** The path of a card's own note, which the pictures of the preview are looked up from. */
  notePath(id: string): string;
  /** The folders of the map's vault that hold VAM's own files. */
  source: { root: string; own: readonly string[] };
  /** `folder`: where the new notes went. */
  done(result: Exported, vault: VaultPlace, folder: string, choice: ExportChoice): void;
}
const OTHER = "other";
interface Row {
  id: string;
  el: HTMLElement;
  box: HTMLInputElement;
  open: HTMLButtonElement;
  said: string;
}

/** 「匯出成筆記」: the cards on the left, what the chosen one becomes on the right, and where to at the bottom. Nothing is written before the button. */
export class NoteExportModal extends Modal {
  private readonly rows: Row[] = [];
  private shown: string;
  private vaults: VaultPlace[] = [];
  private readonly page = new Component();
  /** The user ticked something: another vault no longer ticks for them. */
  private touched = false;
  private busy = false;
  /** Files are being written: nothing may change, and the window stays until it is known how it ended. */
  private writing = false;
  private draws = 0;
  private timer: number | undefined;
  private left!: HTMLElement;
  private all!: HTMLInputElement;
  private indexRow!: HTMLElement;
  private preview!: HTMLElement;
  private vaultList!: HTMLSelectElement;
  private folderList!: HTMLSelectElement;
  private note!: HTMLElement;
  private go!: HTMLButtonElement;
  constructor(
    app: App,
    private readonly options: NoteExportOptions
  ) {
    super(app);
    this.shown = options.session.rows[0]?.id ?? INDEX;
  }
  private get session(): ExportSession {
    return this.options.session;
  }

  onOpen(): void {
    this.titleEl.setText(t("ui.note_export_title"));
    this.modalEl.addClass("vam-note-export");
    this.page.load();
    const { contentEl, options } = this;
    Object.assign(this.session.options, options.choice.options);
    this.session.withIndex = !options.choice.noIndex;
    const left = (this.left = contentEl.createDiv("vam-note-export-left"));
    this.makeAll(left);
    const list = left.createDiv("vam-note-export-list");
    this.makeIndexRow(list);
    for (const row of this.session.rows) this.makeRow(list, row.id, row.depth);
    this.makeOptions(left);
    this.preview = contentEl.createDiv({ cls: "vam-note-export-preview", attr: { tabindex: "0" } });
    this.preview.addEventListener("click", event => this.follow(event), true);
    this.makeFoot(contentEl);
    contentEl.addEventListener(
      "click",
      event => {
        if (!this.writing) return;
        event.preventDefault();
        event.stopPropagation();
      },
      true
    );
    this.session.tickFirst();
    this.showTicked();
    this.paint();
    void this.findVaults();
    // Obsidian goes to the first field of a window: here that is the note the preview shows.
    window.setTimeout(() => this.rows.find(row => row.id === this.shown)?.open.focus());
  }
  close(): void {
    if (!this.writing) super.close();
  }

  /** The first card that is ticked, so the preview starts with a note that will be written. */
  private showTicked(): void {
    const first = this.session.rows.find(row => this.session.isPicked(row.id));
    if (first && !this.touched) this.shown = first.id;
  }

  private makeAll(parent: HTMLElement): void {
    const label = parent.createEl("label", { cls: "vam-note-export-all" });
    this.all = label.createEl("input", { attr: { type: "checkbox" } });
    label.createSpan({ text: t("ui.note_export_all") });
    this.all.addEventListener("change", () => {
      this.touched = true;
      this.session.pickAll(this.all.checked);
      this.paint();
    });
  }
  private makeIndexRow(list: HTMLElement): void {
    this.indexRow = list.createDiv("vam-note-export-row is-index");
    const box = this.indexRow.createEl("input", {
      attr: { type: "checkbox", "aria-labelledby": "vam-note-export-index" }
    });
    box.checked = this.session.withIndex;
    box.addEventListener("change", () => {
      this.session.withIndex = box.checked;
      this.paint();
    });
    const open = this.indexRow.createEl("button", {
      cls: "vam-note-export-open",
      attr: { type: "button", id: "vam-note-export-index" }
    });
    open.addEventListener("click", () => this.show(INDEX));
  }
  private makeRow(list: HTMLElement, id: string, depth: number): void {
    const el = list.createDiv("vam-note-export-row");
    el.style.setProperty("--vam-pick-depth", String(Math.min(depth, 6)));
    const name = `vam-note-export-${id}`;
    const box = el.createEl("input", { attr: { type: "checkbox", "aria-labelledby": name } });
    const open = el.createEl("button", { cls: "vam-note-export-open", attr: { type: "button", id: name } });
    box.addEventListener("change", () => {
      this.touched = true;
      this.session.pick(id, box.checked);
      this.shown = id;
      this.paint();
    });
    open.addEventListener("click", () => this.show(id));
    this.rows.push({ id, el, box, open, said: "" });
  }
  private makeOptions(parent: HTMLElement): void {
    const group = parent.createEl("fieldset", { cls: "vam-note-export-options" });
    group.createEl("legend", { text: t("ui.note_export_each") });
    const add = (key: keyof ExportOptions, name: string, hint: string): void => {
      const label = group.createEl("label");
      const box = label.createEl("input", { attr: { type: "checkbox" } });
      box.checked = this.session.options[key];
      label.createSpan({ text: name });
      label.createSpan({ cls: "vam-note-export-hint", text: hint });
      box.addEventListener("change", () => {
        this.session.options = { ...this.session.options, [key]: box.checked };
        this.paint();
      });
    };
    add("why", t("ui.note_export_why"), t("ui.note_export_why_hint"));
    add("old", t("ui.note_export_old"), t("ui.note_export_old_hint"));
    add("open", t("ui.note_export_open"), t("ui.note_export_open_hint"));
  }
  private makeFoot(parent: HTMLElement): void {
    const foot = parent.createDiv("vam-note-export-foot");
    this.note = foot.createDiv({ cls: "vam-note-export-note", attr: { role: "status" } });
    foot.createSpan({ text: t("ui.note_export_to") });
    this.vaultList = foot.createEl("select", { cls: "dropdown", attr: { "aria-label": t("ui.note_export_vault") } });
    this.folderList = foot.createEl("select", { cls: "dropdown", attr: { "aria-label": t("ui.note_export_folder") } });
    this.vaultList.addEventListener("change", () => void this.vaultChosen());
    this.folderList.addEventListener("change", () => {
      this.session.folder = this.folderList.value;
      this.paint();
    });
    this.go = foot.createEl("button", { cls: "mod-cta", attr: { type: "button" } });
    this.go.addEventListener("click", () => void this.run());
    this.fillVaults();
    this.fillFolders();
  }

  private async findVaults(): Promise<void> {
    const { root } = this.options.choice;
    this.vaults = await knownVaults();
    const last = root === undefined ? undefined : await vaultAt(root);
    if (last && !this.vaults.some(place => place.root === last.root)) this.vaults.push(last);
    this.fillVaults();
    if (last) await this.useVault(last);
  }
  private fillVaults(): void {
    const { vaultList } = this;
    vaultList.empty();
    vaultList.createEl("option", { value: "", text: t("ui.note_export_pick_vault") });
    for (const place of this.vaults) {
      const same = this.vaults.filter(other => other.name === place.name).length > 1;
      vaultList.createEl("option", { value: place.root, text: same ? place.root : place.name });
    }
    vaultList.createEl("option", { value: OTHER, text: t("ui.note_export_other_folder") });
    vaultList.value = this.session.vault?.place.root ?? "";
  }
  private fillFolders(): void {
    const { folderList, session } = this;
    const { root, own } = this.options.source;
    const here = session.vault?.place.root === root;
    const folders = (session.vault?.folders ?? []).filter(
      path => !here || !own.some(folder => path === folder || path.startsWith(`${folder}/`))
    );
    folderList.empty();
    folderList.createEl("option", { value: "", text: t("ui.note_export_top_folder") });
    for (const path of folders) folderList.createEl("option", { value: path, text: path });
    if (!folders.includes(session.folder)) session.folder = "";
    folderList.value = session.folder;
  }
  private async vaultChosen(): Promise<void> {
    const { value } = this.vaultList;
    if (value !== OTHER) return this.useVault(this.vaults.find(place => place.root === value));
    this.vaultList.value = this.session.vault?.place.root ?? "";
    const folder = await pickFolder(t("ui.note_export_pick_vault")).catch(() => undefined);
    if (!folder) return;
    const place = await vaultAt(folder);
    if (!place) return this.say(t("ui.note_export_no_vault"));
    if (!this.vaults.some(other => other.root === place.root)) this.vaults.push(place);
    await this.useVault(place);
  }
  private async useVault(place: VaultPlace | undefined): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.say("");
    this.paint();
    try {
      await this.session.useVault(place && (await VaultFiles.open(place)));
      this.session.folder = (place && this.options.choice.folders?.[place.root]) ?? "";
      if (!this.touched) this.session.tickFirst();
      this.showTicked();
    } catch (error) {
      await this.session.useVault(undefined);
      this.say(t("ui.note_export_unread_0", reasonOf(error)));
    }
    this.busy = false;
    this.fillVaults();
    this.fillFolders();
    this.paint();
  }

  private say(text: string): void {
    this.note.setText(text);
    this.note.hidden = !text;
  }
  private show(id: string): void {
    this.shown = id;
    this.paint();
  }
  /** Everything that depends on the ticks, the options or the vault. */
  private paint(): void {
    const { session } = this;
    const index = session.indexState();
    this.indexRow.hidden = index === "none";
    if (index === "none" && this.shown === INDEX) this.shown = session.rows[0].id;
    this.indexRow.toggleClass("is-shown", this.shown === INDEX);
    const indexName = this.indexRow.querySelector("button")!;
    indexName.empty();
    indexName.createSpan({ cls: "vam-note-export-name", text: session.names().get(INDEX) ?? "" });
    indexName.createSpan({
      cls: "vam-note-export-hint",
      text: t(index === "edited" ? "ui.note_export_index_edited" : "ui.note_export_index_hint")
    });
    this.indexRow.querySelector("input")!.disabled = index === "edited";
    this.paintRows();
    const { count, vault } = session;
    this.all.checked = count === session.rows.length;
    this.all.indeterminate = count > 0 && count < session.rows.length;
    this.left.inert = this.preview.inert = this.writing;
    this.go.disabled = this.busy || !count || !vault;
    this.go.setText(
      this.busy
        ? t("ui.note_export_busy")
        : !count
          ? t("ui.note_export_tick_first")
          : !vault
            ? t("ui.note_export_vault_first")
            : t(index === "new" && session.withIndex ? "ui.note_export_go_index_0" : "ui.note_export_go_0", count)
    );
    this.vaultList.disabled = this.busy;
    // Notes that are only brought up to date stay where they are.
    this.folderList.disabled = this.busy || !vault;
    this.folderList.hidden = !!(
      vault &&
      count > 0 &&
      session.rows.every(row => !session.isPicked(row.id) || session.staysPut(row.id))
    );
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.draw(), 30);
  }
  private paintRows(): void {
    const { session } = this;
    const names = session.names();
    for (const row of this.rows) {
      // Every name ends in the map's: said once above, not on each row.
      const name = session.shortName(names.get(row.id) ?? "");
      const lines = this.linesOf(row.id);
      row.box.checked = session.isPicked(row.id);
      row.el.toggleClass("is-shown", row.id === this.shown);
      const said = JSON.stringify([name, lines]);
      if (said === row.said) continue;
      row.said = said;
      row.open.empty();
      row.open.createSpan({ cls: "vam-note-export-name", text: name, attr: { dir: "auto" } });
      for (const [text, kind] of lines)
        row.open.createSpan({ cls: `vam-note-export-line${kind ? ` is-${kind}` : ""}`, text, attr: { dir: "auto" } });
    }
  }
  /** Under a card's name: what it says, how it stands in that vault, and what is known to be wrong with it. */
  private linesOf(id: string): [string, "quiet" | "warn" | ""][] {
    const { session } = this;
    const card = session.tree.card(id);
    const record = session.recordOf(id);
    const state = session.state(id);
    const said = oneLine(card.summary);
    const lines: [string, "quiet" | "warn" | ""][] = [];
    if (state === "conclusion") {
      lines.push([t("ui.note_export_now_0", said), ""]);
      lines.push([t("ui.note_export_before_0", oneLine(record!.summary)), ""]);
    } else if (said) lines.push([said, ""]);
    if (state === "edited")
      lines.push([
        t(session.sameWords(id) ? "ui.note_export_edited" : "ui.note_export_edited_old"),
        session.sameWords(id) ? "quiet" : "warn"
      ]);
    if (state === "gone") lines.push([t("ui.note_export_gone"), "quiet"]);
    if (state === "same") lines.push([t("ui.note_export_same"), "quiet"]);
    if (state === "options") lines.push([t("ui.note_export_same_options"), "quiet"]);
    if (state === "below") lines.push([t("ui.note_export_below_changed"), ""]);
    if (state === "text") lines.push([t("ui.note_export_text_changed"), ""]);
    if (card.proof === "part" || card.proof === "unsourced")
      lines.push([t(card.proof === "part" ? "ui.note_export_proof_part" : "ui.note_export_proof_unsourced"), "warn"]);
    if (card.earlier) lines.push([t("ui.note_export_no_earlier"), "quiet"]);
    if (state === "new" && !session.tree.hasBody(id) && !session.isPicked(id))
      lines.push([t(session.goesAbove(id) ? "ui.note_export_no_text_above" : "ui.note_export_no_text"), "quiet"]);
    return lines;
  }

  /** The note as it will be, with the map's own pictures. */
  private async draw(): Promise<void> {
    const draw = ++this.draws;
    const id = this.shown;
    const { title, props, parts } = this.session.preview(id);
    const page = createDiv("vam-note-export-page markdown-rendered");
    await MarkdownRenderer.render(this.app, joinParts(parts), page, this.options.notePath(id), this.page);
    if (draw !== this.draws || !this.preview.isConnected) return;
    // The user is typing in the title of this very note: only the text under it is new.
    const field = this.preview.querySelector<HTMLInputElement>(".vam-note-export-title");
    if (field && field.dataset.card === id && field === field.ownerDocument.activeElement) {
      this.preview.querySelector(".vam-note-export-page")?.replaceWith(page);
      return;
    }
    const top = this.preview.dataset.card === id ? this.preview.scrollTop : 0;
    this.preview.empty();
    this.preview.dataset.card = id;
    if (id !== INDEX && this.session.state(id) === "new") this.titleField(id, title);
    else this.preview.createEl("h2", { cls: "vam-note-export-title", text: title });
    if (props.length) {
      const list = this.preview.createEl("dl", { cls: "vam-note-export-props" });
      for (const [name, value] of props) {
        list.createEl("dt", { text: name });
        list.createEl("dd", { text: value });
      }
    }
    this.preview.append(page);
    this.preview.scrollTop = top;
  }
  private titleField(id: string, title: string): void {
    const field = this.preview.createEl("input", {
      cls: "vam-note-export-title",
      value: title,
      attr: { type: "text", "aria-label": t("ui.note_export_title_field"), "data-card": id }
    });
    field.addEventListener("input", event => {
      // Half a word of an input method is no name yet.
      if ("isComposing" in event && event.isComposing) return;
      this.session.rename(id, field.value);
      this.paint();
    });
    field.addEventListener("compositionend", () => {
      this.session.rename(id, field.value);
      this.paint();
    });
    field.addEventListener("blur", () => {
      if (!fileName(field.value)) this.session.rename(id, "");
      field.value = this.session.names().get(id) ?? field.value;
      this.paint();
    });
    field.addEventListener("keydown", event => {
      if (event.key === "Enter" && !event.isComposing) field.blur();
    });
  }
  /** A link of the preview leads to that card's preview, never out of the window into the map's vault. */
  private follow(event: MouseEvent): void {
    const link = (event.target as HTMLElement | null)?.closest?.("a.internal-link");
    if (!link) return;
    event.preventDefault();
    event.stopPropagation();
    const target = link.getAttribute("data-href")?.replace(/\.md$/, "");
    const id = [...this.session.names()].find(([, name]) => name === target)?.[0];
    if (id !== undefined) this.show(id);
  }

  private async run(): Promise<void> {
    const { session, options } = this;
    const { vault } = session;
    if (this.busy || !vault || !session.count) return;
    this.busy = this.writing = true;
    this.say("");
    this.paint();
    try {
      const result = await session.run();
      this.writing = false;
      const { root } = vault.place;
      options.done(result, vault.place, session.folder, {
        options: session.options,
        noIndex: !session.withIndex,
        root,
        folders: { ...options.choice.folders, [root]: session.folder }
      });
      this.close();
    } catch (error) {
      console.error("VAM: export as notes failed", error);
      this.busy = this.writing = false;
      this.say(failureOf(error));
      this.paint();
    }
  }
  onClose(): void {
    window.clearTimeout(this.timer);
    this.draws++;
    this.page.unload();
    this.contentEl.empty();
  }
}

/** What became of an export that did not come out. */
function failureOf(error: unknown): string {
  if (!(error instanceof ExportStopped)) return t("ui.note_export_failed_none_0", reasonOf(error));
  const why = reasonOf(error.cause);
  if (error.left === "stuck") return t("ui.note_export_failed_stuck_0", why);
  return error.left ? t("ui.note_export_failed_left_0_1", error.left, why) : t("ui.note_export_failed_0", why);
}

/** Why a file could not be written, in the user's words where the system has a code for it. */
export function reasonOf(error: unknown): string {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  if (code === "ENOSPC" || code === "EDQUOT") return t("ui.note_export_disk_full");
  if (code === "EACCES" || code === "EPERM" || code === "EROFS") return t("ui.note_export_no_access");
  if (code === "ENODEV" || code === "EIO") return t("ui.note_export_vault_gone");
  if (code === "EEXIST") return t("ui.note_export_just_changed");
  return error instanceof Error ? error.message : String(error);
}

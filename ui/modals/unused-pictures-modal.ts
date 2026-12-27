import { type App, Modal, Notice, type TFile } from "obsidian";
import { unusedPictures } from "../../experiences/visual-map/unused-pictures";
import { errorNotice } from "../../experiences/visual-map/note-style-picker";
import { toTrash } from "../../experiences/visual-map/session/map-notes-trash";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import { modalActions } from "./action-bar";

const sizeText = (bytes: number): string =>
  bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

/** The pictures no note and no map uses. Nothing is ticked at first: the user picks what goes to the trash. */
export class UnusedPicturesModal extends Modal {
  private readonly picked = new Set<string>();
  constructor(
    app: App,
    private readonly files: readonly TFile[],
    private readonly remove: (paths: string[]) => void
  ) {
    super(app);
  }
  onOpen(): void {
    const { contentEl, files, picked } = this;
    this.titleEl.setText(t("ui.unused_pictures_title"));
    this.modalEl.addClass("vam-trust-modal");
    if (!files.length) {
      contentEl.createEl("p", { cls: "vam-modal-intro", text: t("ui.unused_pictures_none") });
      return;
    }
    contentEl.createEl("p", { cls: "vam-modal-intro", text: t("ui.unused_pictures_intro") });
    const every = contentEl.createDiv("vam-trust-pick-head").createEl("button", { attr: { type: "button" } });
    const list = contentEl.createDiv("vam-trust-pick");
    const boxes = files.map(file => {
      const row = list.createEl("label", { cls: "vam-trust-pick-row" });
      const box = row.createEl("input", { attr: { type: "checkbox" } });
      row.createEl("img", {
        cls: "vam-unused-picture",
        attr: { src: this.app.vault.getResourcePath(file), alt: "", loading: "lazy" }
      });
      const words = row.createSpan({ cls: "vam-trust-pick-title", text: file.name });
      words.setAttr("dir", "auto");
      row.setAttr("title", file.path);
      row.createSpan({ cls: "vam-trust-pick-own", text: sizeText(file.stat.size) });
      box.addEventListener("change", () => {
        if (box.checked) picked.add(file.path);
        else picked.delete(file.path);
        update();
      });
      return { box, path: file.path };
    });
    const actions = modalActions(this);
    const cancel = actions.createEl("button", { text: t("ui.cancel") });
    cancel.addEventListener("click", () => this.close());
    const go = actions.createEl("button", { cls: "mod-warning" });
    const update = (): void => {
      every.setText(t(picked.size === files.length ? "ui.trust_pick_clear" : "ui.trust_pick_all"));
      go.setText(picked.size ? t("ui.unused_pictures_trash_0", picked.size) : t("ui.unused_pictures_pick_first"));
      go.disabled = !picked.size;
    };
    every.addEventListener("click", () => {
      const all = picked.size < files.length;
      picked.clear();
      for (const { box, path } of boxes) {
        box.checked = all;
        if (all) picked.add(path);
      }
      update();
    });
    go.addEventListener("click", () => {
      this.close();
      this.remove([...picked]);
    });
    update();
  }
}

/** Lists the unused pictures; the ones picked go to the trash, unless something started to use one while the window was open. */
export async function openUnusedPictures(plugin: VisualAgentMapPlugin): Promise<void> {
  const files = await unusedPictures(plugin.repo);
  new UnusedPicturesModal(plugin.app, files, paths => {
    void plugin
      .mutate(async () => {
        const still = await unusedPictures(plugin.repo, new Set(paths));
        for (const file of still) await toTrash(plugin.app, file);
        const kept = paths.length - still.length;
        new Notice(
          kept
            ? t("ui.unused_pictures_done_kept_0_1", still.length, kept)
            : t("ui.unused_pictures_done_0", still.length)
        );
      })
      .catch(error => errorNotice(error));
  }).open();
}

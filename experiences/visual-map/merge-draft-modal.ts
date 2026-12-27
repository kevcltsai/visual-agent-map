import { App, Modal, Notice } from "obsidian";
import { t } from "../../i18n";
import { errorMessage } from "../../core/error-message";
import { justDoneOf, type AiDraft, type DraftPlace } from "./just-done";
import type VisualAgentMapPlugin from "../../main";
import type { UiParts } from "./ui-parts";

/** An AI text that was not written: copyable, and with `choice` it can be taken after all or thrown away. */
export class AiDraftModal extends Modal {
  constructor(
    app: App,
    private readonly draft: { title: string; findings: string; text: string },
    private readonly returnFocus: () => void,
    /** `use` closes the window itself once it is written: what stops it is said here, and the draft stays. */
    private readonly choice?: { use(): Promise<string | undefined>; drop(): void }
  ) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.setText(this.draft.title);
    const about = this.contentEl.createEl("p", { cls: "vam-modal-intro", text: this.draft.findings });
    const area = this.contentEl.createEl("textarea", {
      cls: "vam-merge-draft-text",
      attr: { readonly: "", rows: "14", "aria-label": t("ui.merge_view_draft") }
    });
    area.value = this.draft.text;
    const buttons = this.contentEl.createDiv("modal-button-container");
    const { choice } = this;
    if (choice) {
      const use = buttons.createEl("button", { text: t("ui.draft_use"), cls: "mod-cta" });
      use.addEventListener("click", () => {
        use.disabled = true;
        void choice
          .use()
          .catch(errorMessage)
          .then(why => {
            if (why === undefined) return this.close();
            use.disabled = false;
            about.setText(why);
          });
      });
      buttons.createEl("button", { text: t("ui.draft_drop") }).addEventListener("click", () => {
        choice.drop();
        this.close();
      });
    }
    buttons
      .createEl("button", { text: t("ui.merge_draft_copy"), cls: choice ? "" : "mod-cta" })
      .addEventListener("click", () => {
        // Only on the user's press does the draft go to the system clipboard.
        navigator.clipboard.writeText(this.draft.text).then(
          () => new Notice(t("ui.merge_draft_copied")),
          () => new Notice(t("ui.merge_draft_copy_failed"))
        );
      });
    if (!choice) buttons.createEl("button", { text: t("ui.close") }).addEventListener("click", () => this.close());
  }

  onClose(): void {
    this.contentEl.empty();
    this.returnFocus();
  }
}

/** Shows a draft that waits for the user: 「換成這份」 writes it, 「不要」 throws it away; closing the window keeps it. */
export function openAiDraft(
  view: { plugin: VisualAgentMapPlugin; uiParts: Pick<UiParts, "openMapModal">; place(): DraftPlace },
  mapId: string,
  draft: AiDraft
): void {
  const store = justDoneOf(view.plugin);
  view.uiParts.openMapModal(
    new AiDraftModal(
      view.plugin.app,
      { title: t("ui.draft_title_0", draft.title), findings: draft.about, text: draft.text },
      () => {},
      {
        use: async () => {
          const why = await draft.use(view.place());
          if (why === undefined) store.dropDraft(mapId, draft);
          return why;
        },
        drop: () => store.dropDraft(mapId, draft)
      }
    )
  );
}

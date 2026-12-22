import { Modal, Setting, type App } from "obsidian";
import { t } from "../../i18n";

/** "Feedback and problem reports" in the map's ⋯ menu: the two things it leads to. */
export class FeedbackHomeModal extends Modal {
  constructor(
    app: App,
    private readonly choose: { survey: () => void; report: () => void }
  ) {
    super(app);
  }
  onOpen(): void {
    this.titleEl.setText(t("ui.feedback_menu"));
    this.contentEl.createEl("p", { text: t("ui.feedback_home_intro"), cls: "vam-modal-intro" });
    const row = (name: string, note: string, press: () => void): void => {
      new Setting(this.contentEl)
        .setName(name)
        .setDesc(note)
        .addButton(button =>
          button.setButtonText(name).onClick(() => {
            this.close();
            press();
          })
        );
    };
    row(t("ui.feedback_home_report"), t("ui.feedback_home_report_note"), this.choose.report);
    row(t("ui.feedback_home_survey"), t("ui.feedback_home_survey_note"), this.choose.survey);
  }
}

import { Notice } from "obsidian";
import { t } from "../i18n";

/**
 * One persistent Notice that follows a multi-topic move: Obsidian may take a while per topic to update links (and asks
 * for each one when "Automatically update internal links" is off), so say what is being waited for.
 */
export function moveProgress(): { report: (done: number, total: number, title: string) => void; done: () => void } {
  let notice: Notice | null = null;
  return {
    report: (done, total, title) => {
      const message = t("ui.organize_progress_0_1_2", done, total, title);
      if (notice) notice.setMessage(message);
      else notice = new Notice(message, 0);
    },
    done: () => notice?.hide()
  };
}

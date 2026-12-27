import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import type { Note } from "../../repository";
import { justDoneOf } from "./just-done";
import type { OutlineWrite } from "./topic-run-ports";

/**
 * The summary and the preview of a card the user changed while the AI wrote them: they wait in 「N 件要看」. Taken, they go into the card
 * as it is then, after a backup of the whole note and with no AI call, as one undo step.
 */
export function keepOutlineDraft(
  plugin: VisualAgentMapPlugin,
  id: string,
  title: string,
  input: Omit<OutlineWrite, "signal" | "onWritten" | "backup">
): void {
  const { map: from, researched, summary, preview, language } = input;
  justDoneOf(plugin).keepDraft(from.id, {
    ids: [id],
    title,
    about: t(summary ? "ui.outline_draft_about" : "ui.outline_draft_about_preview"),
    // Only what would be written: of a card with a text of its own that is the summary.
    text: [summary, researched ? "" : preview].filter(Boolean).join("\n\n"),
    use: async ({ map, noteRecord, origin }) => {
      const path = map?.nodes.find(node => node.id === id)?.path;
      if (!map || !path) return t("ui.draft_card_gone");
      const saved: Note = await plugin.repo.readNote(path, map);
      if (saved.aiLocked) return t("ui.ai_locked_notice");
      const answer = await plugin.topicRuns.writeOutline({
        path,
        saved,
        // Researched meanwhile: its preview is that research's.
        researched: researched || (saved.status !== "idea" && saved.status !== "error"),
        summary,
        preview,
        language,
        map,
        origin,
        signal: new AbortController().signal,
        backup: () => noteRecord.texts.backup(path),
        onWritten: ({ before, after }) =>
          noteRecord.recordNoteWrite(path, before, after, t("ui.research_all_outline"), true)
      });
      if (answer === "written") return undefined;
      return t(answer === "backup_failed" ? "ui.writeback_backup_failed" : "ui.draft_not_used");
    }
  });
}

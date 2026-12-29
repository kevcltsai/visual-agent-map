import { MarkdownView, type TFile } from "obsidian";
import { sentenceLine } from "../../core/steps/research-proof/outcome";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import type { PlainNotes } from "./note-check-run";
import type { Action } from "./session/map-session";

/** The text of a note that is no card, read and written the way the AI annotations do it, so the same undo takes a change back. */
export function plainNotesOf(plugin: VisualAgentMapPlugin): PlainNotes {
  return {
    read: async path => {
      const text = await plugin.markdownAnnotations?.textOf(path);
      if (text === undefined) throw new Error(t("ui.note_check_why_gone_note"));
      return text;
    },
    locked: async (path, text) => (await plugin.markdownAnnotations?.isLocked(path, text)) ?? false,
    write: async (path, before, after) => (await plugin.markdownAnnotations?.writeText(path, before, after)) ?? "failed"
  };
}

/** What the result window of such a note needs besides: its last change, to take back there, and the way to a sentence. */
export function plainUndo(plugin: VisualAgentMapPlugin): {
  record: (path: string, before: string, after: string) => void;
  newest: () => Action | undefined;
  show: (file: TFile, sentence: string) => Promise<void>;
} {
  const steps: Action[] = [];
  const write = async (path: string, from: string, to: string, undo = false): Promise<void> => {
    if ((await plugin.markdownAnnotations?.writeText(path, from, to, undo)) !== "written")
      throw new Error(t("ui.annotation_undo_edited"));
  };
  return {
    record: (path, before, after) => {
      const step: Action = {
        undo: async () => {
          await write(path, after, before, true);
          steps.splice(steps.indexOf(step), 1);
        },
        redo: () => write(path, before, after)
      };
      steps.push(step);
    },
    newest: () => steps.at(-1),
    show: async (file, sentence) => {
      const { workspace, vault } = plugin.app;
      const line = sentenceLine(await vault.cachedRead(file), sentence);
      const open = workspace
        .getLeavesOfType("markdown")
        .find(leaf => leaf.view instanceof MarkdownView && leaf.view.file?.path === file.path);
      const leaf = open ?? workspace.getLeaf("tab");
      await leaf.openFile(file, line === undefined ? undefined : { eState: { line } });
      await workspace.revealLeaf(leaf);
    }
  };
}

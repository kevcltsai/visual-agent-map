import { Notice, type Vault } from "obsidian";
import { errorNotice } from "../experiences/visual-map/note-style-picker";
import { undoMathRepair, type MathRepairResult } from "../experiences/visual-map/math-repair";
import { t } from "../i18n";
import { backgroundResultNotice } from "./background-run";

/** Says what a repair of the formulas, or of the diagrams, did. It changed many notes at once and no map holds that step, so its Undo stays until it is clicked away. */
export function mathRepairNotice(vault: Vault, result: MathRepairResult, diagrams = false): void {
  const { changed, skipped, unsaved, written } = result;
  const said = [
    diagrams
      ? t("ui.fix_diagrams_done_0", changed) + (skipped ? t("ui.fix_diagrams_skipped_0", skipped) : "")
      : skipped
        ? t("ui.fix_math_done_0_1", changed, skipped)
        : t("ui.fix_math_done_0", changed),
    ...(unsaved ? [t("ui.fix_math_unsaved_0", unsaved)] : [])
  ].join("\n");
  if (!written.length) return void new Notice(said);
  const undo = async (): Promise<void> => {
    const { undone, kept } = await undoMathRepair(vault, written);
    new Notice(kept ? t("ui.fix_math_undone_0_1", undone, kept) : t("ui.fix_math_undone_0", undone));
  };
  backgroundResultNotice(
    said,
    { label: t("ui.undo"), open: () => void undo().catch((error: unknown) => errorNotice(error)) },
    0
  );
}

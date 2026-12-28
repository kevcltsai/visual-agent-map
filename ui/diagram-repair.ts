import { Notice } from "obsidian";
import type VisualAgentMapPlugin from "../main";
import { applyMathRepair, planMathRepair, repairNoteDiagrams } from "../experiences/visual-map/math-repair";
import { errorNotice } from "../experiences/visual-map/note-style-picker";
import { t } from "../i18n";
import { mathRepairNotice } from "./math-repair-notice";
import { ChoiceModal } from "./modals/choice-modal";
import { cardVault } from "../core/card-vault";

// A longer list would push the button off a small window.
const NAMES_SHOWN = 12;

/** Lists the card notes with diagrams that were made plain text for their colours; nothing is written until the user confirms. */
export async function offerDiagramRepair(plugin: VisualAgentMapPlugin): Promise<void> {
  if ((await plugin.mermaidSyntax("flowchart LR\n  A --> B")) !== "ok")
    return void new Notice(t("ui.fix_diagrams_unavailable"));
  const prefix = `${plugin.settings.workspaceFolder}/`;
  const files = (await plugin.repo.markedFiles("agent-map-node")).filter(file => file.path.startsWith(prefix));
  const vault = cardVault(plugin.app);
  const plan = await planMathRepair(vault, files, text => repairNoteDiagrams(text, plugin.mermaidSyntax));
  if (!plan.items.length) return void new Notice(t("ui.fix_diagrams_none"));
  const names = plan.items.map(item => item.file.basename);
  // Cut: says ui.fix_diagrams_preview_0
  const listed = [...names.slice(0, NAMES_SHOWN), ...(names.length > NAMES_SHOWN ? ["…"] : [])].join("\n");
  new ChoiceModal(
    plugin.app,
    t("ui.command_fix_diagrams"),
    `${t("ui.fix_diagrams_preview_0", names.length)}\n\n${listed}`,
    [
      {
        label: t("ui.fix_diagrams_start"),
        action: () =>
          void applyMathRepair(vault, plan, (path, content) => plugin.backupBookNote(path, content))
            .then(result => mathRepairNotice(vault, result, true))
            .catch(error => errorNotice(error))
      }
    ]
  ).open();
}

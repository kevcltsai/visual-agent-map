import type { Menu } from "obsidian";
import { t } from "../../i18n";
import type { MapActionItem } from "./header-layout";

/** What the entries of the header's "More mind map actions" do. */
export interface MapActionsMenu {
  /** A map is open: without one only the upkeep entries are there. */
  map: boolean;
  /** Null: there is nothing to present. */
  present: (() => void) | null;
  /** The AI's suggested cards of the whole map. Null: none are open. */
  suggested: (() => void) | null;
  outline: () => void;
  focus: () => void;
  analysis: () => void;
  /** The AI's waiting suggestions for the tree: the way back to them once their bar is closed. Null: none wait. */
  proposals: { count: number; open: () => void } | null;
  organize: () => void;
  /** VAM's own data about the cards: out of the notes, or back in them. Null: neither can be done with this map. */
  record: { back: boolean; open: () => void } | null;
  repair: () => void;
  shortcuts: () => void;
  /** Only without a map: on one, 「回報問題」 stands beside 說明 (map-legend.ts). Absent too where there is nowhere to send it to. */
  feedback?: () => void;
}

/** The header's "More mind map actions": an Obsidian menu under the button, each entry a verb. */
export function fillMapActions(menu: Menu, extra: readonly MapActionItem[] | undefined, run: MapActionsMenu): void {
  const add = (title: string, icon: string, action: () => void): void => {
    menu.addItem(item => item.setTitle(title).setIcon(icon).onClick(action));
  };
  // A narrow header: the tools it hid come first.
  if (extra?.length) {
    for (const entry of extra)
      menu.addItem(item => {
        item.setTitle(entry.title).setIcon(entry.icon).onClick(entry.action);
        if (entry.disabled) item.setDisabled(true);
        if (entry.checked !== undefined) item.setChecked(entry.checked);
      });
    menu.addSeparator();
  }
  // Three groups (view | AI | upkeep), a separator between them. Layout and select-several live at the bottom right of the canvas.
  if (run.map) {
    if (run.present) add(t("ui.presentation_start"), "presentation", run.present);
    if (run.suggested) add(t("ui.suggested_cards_menu"), "list-plus", run.suggested);
    add(t("ui.open_topic_outline"), "list-tree", run.outline);
    add(t("ui.focus_mode"), "maximize-2", run.focus);
    menu.addSeparator();
    add(t("ui.analysis_build_title"), "network", run.analysis);
    if (run.proposals) add(t("ui.tree_proposals_bar_0", run.proposals.count), "list-checks", run.proposals.open);
    menu.addSeparator();
    add(t("ui.organize"), "folder-tree", run.organize);
    if (run.record?.back) add(t("ui.record_back"), "undo-2", run.record.open);
    else if (run.record) add(t("ui.record_out"), "package-open", run.record.open);
  }
  add(t("ui.repair_missing_mind_map"), "wrench", run.repair);
  add(t("ui.keyboard_shortcuts"), "keyboard", run.shortcuts);
  if (!run.feedback) return;
  menu.addSeparator();
  add(t("ui.feedback_menu"), "message-square", run.feedback);
}

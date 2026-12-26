import { mapChatAutoMaxCalls } from "../../core/map-chat-chain";
import {
  expandGrowthOf,
  MAP_CHAT_EXPAND_NEW_PER_CARD,
  researchTargetsOf,
  type MapChatPlanReason
} from "../../core/map-chat-plan";
import { coverCount, coverSides } from "../../core/cover-targets";
import type { MapChatResult } from "../../core/map-chat-service";
import { researchKindOf } from "../../core/quick-research";
import type { MapChatAction } from "../../core/steps/map-chat/step";
import { t } from "../../i18n";

/** Why a reply waits for the user's yes, as the plan card says it. */
export function planReasonText(
  reason: MapChatPlanReason,
  result: Pick<MapChatResult, "actions">,
  selectedCount: number,
  /** Research targets the earlier rounds of the continuation started (the plan counts the whole chain). */
  researchSoFar = 0,
  nameHeld?: MapChatPlanReason
): string {
  if (reason === nameHeld) return t("ui.map_chat_plan_reason_name");
  switch (reason) {
    case "not_requested":
      return t("ui.map_chat_plan_reason_not_requested");
    case "many_actions":
      return t(
        "ui.map_chat_plan_reason_many_actions_0",
        result.actions.filter(action => action.kind !== "read_md_file").length
      );
    case "many_research":
      // The same count the plan was judged by: the whole continuation (earlier rounds too), and a selection made earlier in the reply.
      return t(
        researchKindOf(result.actions) === "quick"
          ? "ui.map_chat_plan_reason_many_quick_research_0"
          : "ui.map_chat_plan_reason_many_research_0",
        researchTargetsOf(result.actions, selectedCount) + researchSoFar
      );
    case "many_expand": {
      const { cards, deeper } = expandGrowthOf(result.actions, selectedCount);
      return t(
        deeper ? "ui.map_chat_plan_reason_many_expand_deeper_0" : "ui.map_chat_plan_reason_many_expand_0",
        cards * MAP_CHAT_EXPAND_NEW_PER_CARD
      );
    }
    case "many_covers": {
      const { replaced, kept, never, tab } = coverSides(result.actions);
      const found = [
        t("ui.map_chat_plan_reason_many_covers_0", coverCount(result.actions, selectedCount)),
        ...(replaced ? [t("ui.map_chat_plan_reason_covers_replaced_0", replaced)] : [])
      ];
      return [
        found.join(t("ui.model_menu_comma")),
        ...(kept ? [t("ui.map_chat_covers_kept_0", kept)] : []),
        ...(never ? [t("ui.map_chat_covers_never_0", never)] : []),
        ...(tab ? [t("ui.map_chat_covers_tab_0", tab)] : [])
      ].join(t("ui.map_chat_chain_detail_separator"));
    }
    case "new_map":
      return t("ui.map_chat_plan_reason_new_map");
    case "image_preview":
      return t("ui.map_chat_plan_reason_image_preview");
    case "image_other_actions":
      return t("ui.map_chat_plan_reason_image_other_actions");
    case "auto_round_other_actions":
      // Reachable from round 2 of a continuation.
      return t("ui.map_chat_plan_reason_auto_round_other_actions");
    case "research_text_other_actions":
      return t("ui.map_chat_plan_reason_research_text_other_actions");
    case "source_text_other_actions":
      return t("ui.map_chat_plan_reason_source_text_other_actions");
    case "call_budget":
      return t("ui.map_chat_plan_reason_call_budget_0", mapChatAutoMaxCalls());
    case "auto_apply_confirm":
      return t("ui.map_chat_plan_reason_auto_apply_confirm");
    case "book_plan_edit":
      return t("ui.map_chat_plan_reason_book_plan_edit");
    case "move_anchor_confirm":
      return t("ui.map_chat_plan_reason_move_anchor_confirm");
    case "rollup_rewrite":
      return t("ui.map_chat_plan_reason_rollup_rewrite");
  }
}

/** How many AI calls the plan comes to. A cover that is hard to find is looked for until its time is up: a "from", never an "at most". */
export function planCallsText(calls: number, actions: readonly MapChatAction[]): string {
  if (!calls) return t("ui.map_chat_plan_calls_none");
  const covers = actions.some(action => action.kind === "run_map_action" && action.action === "find_covers");
  return t(covers ? "ui.map_chat_plan_calls_covers_0" : "ui.map_chat_plan_calls_0", calls);
}

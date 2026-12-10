import { MAP_CHAT_ANCHOR_PREFIX, MAP_CHAT_NEW_PREFIX, type MapChatAction } from "../../core/steps/map-chat/step";
import { t } from "../../i18n";
import type { HypothesisLeaning, HypothesisStrength, TopicKind } from "../../note-values";
import { LEANING_LABEL, STRENGTH_LABEL } from "./hypothesis-label";
import { RELATION_NAME_KEY } from "./relation-editor";

/** What a chat action's label reads from the open map: card titles, anchor notes and the models cards run on. */
export interface ChatLabelMap {
  /** The card's (or knowledge ref's) shown title, else the id itself. */
  title(id: string): string;
  nodeCount: number;
  anchorNote(imageId: string, anchorId: string): string | undefined;
  /** The model a card runs on, if it names one. */
  modelOf(id: string): string | undefined;
  currentModel: string;
  modelLabel(model: string): string;
}

/** The titles of what a reply creates, so later actions of the same reply can name a card or anchor that does not exist yet. */
export function chatRefTitles(actions: readonly MapChatAction[]): Map<string, string> {
  const titles = new Map<string, string>();
  for (const action of actions)
    if (action.kind === "add_child" && action.ref) titles.set(`${MAP_CHAT_NEW_PREFIX}${action.ref}`, action.title);
    else if (action.kind === "add_anchor") titles.set(`${MAP_CHAT_ANCHOR_PREFIX}${action.ref}`, action.note);
  return titles;
}

/** "Hypothesis" or "Hypothesis (Strong)" in the language of the UI. */
export function chatKindText(kind: TopicKind, strength?: HypothesisStrength, leaning?: HypothesisLeaning): string {
  const name = t(`ui.topic_kind_${kind}`);
  if (kind !== "hypothesis" || (!strength && !leaning)) return name;
  // Only the values the action gives, in the card tag's order and separator: "Hypothesis (Supported · Weak)".
  const parts = [leaning ? t(LEANING_LABEL[leaning]) : "", strength ? t(STRENGTH_LABEL[strength]) : ""].filter(Boolean);
  return t("ui.map_chat_kind_with_strength_0_1", name, parts.join(t("ui.map_chat_kind_part_separator")));
}

/** The models the cards run on, each once (the current model for a card that names none, or for no cards). */
export function chatTargetModels(map: ChatLabelMap, ids: readonly string[]): string[] {
  const models = ids.map(id => map.modelOf(id) || map.currentModel);
  return [...new Set(models.length ? models : [map.currentModel])];
}

/** "（label）" after a result row: the model(s) the task really runs on. */
export function chatModelSuffix(map: ChatLabelMap, models: readonly string[]): string {
  return t(
    "ui.map_chat_model_suffix_0",
    models.map(model => map.modelLabel(model)).join(t("ui.map_chat_model_separator"))
  );
}

/**
 * The confirmation / result text of one chat action. `selection`: the cards selected when the message was sent; an action that
 * names no card is labelled with these.
 */
export function chatActionLabel(
  map: ChatLabelMap,
  action: MapChatAction,
  refTitles?: ReadonlyMap<string, string>,
  selection: readonly string[] = []
): string {
  const title = (id: string): string => refTitles?.get(id) ?? map.title(id);
  const anchorNote = (imageId: string, anchorId: string): string =>
    refTitles?.get(anchorId) || map.anchorNote(imageId, anchorId) || t("ui.map_chat_anchor_unnamed");
  /** The cards an action runs on: the ones it names, else the selection sent with the message. */
  const targets = (ids: readonly string[]): readonly string[] => (ids.length ? ids : selection);
  const models = (ids: readonly string[]): string => chatModelSuffix(map, chatTargetModels(map, targets(ids)));
  switch (action.kind) {
    case "add_child": {
      // Include the complete executable configuration in the confirmation, not merely the card title.
      const label = action.parentId
        ? t("ui.map_chat_do_add_child_0", action.title)
        : t("ui.map_chat_do_add_root_0", action.title);
      if (action.livingPrompt)
        return label + "\n" + t("ui.living_node_chat_configure_0", action.title) + "\n" + action.livingPrompt;
      return action.question ? label + "\n" + action.question : label;
    }
    case "configure_ai_card":
      return t("ui.living_node_chat_configure_0", title(action.nodeId)) + "\n" + action.content;
    case "rename_topic":
      return t("ui.map_chat_do_rename_0", action.title);
    case "update_summary":
      return t("ui.map_chat_do_summary_0", title(action.nodeId));
    case "edit_topic_note":
      return t("ui.map_chat_do_note_0", title(action.nodeId));
    case "move_topic":
      return action.beforeId
        ? t("ui.map_chat_do_move_before_0_1", title(action.nodeId), title(action.beforeId))
        : t("ui.map_chat_do_move_0_1", title(action.nodeId), title(action.newParentId));
    case "reorder_topics":
      return t("ui.map_chat_do_reorder_0_1", title(action.parentId), action.nodeIds.length);
    case "delete_topic":
      return t("ui.map_chat_do_delete_0", title(action.nodeId));
    case "edit_md_file":
      return t("ui.map_chat_do_edit_md_0", action.path);
    case "create_md_file":
      return t("ui.map_chat_do_create_md_0", action.path);
    case "read_md_file":
      return action.path;
    case "place_image":
      return t("ui.map_chat_do_place_image_0", action.direction || "…");
    case "edit_book_plan":
      return t("ui.map_chat_do_edit_book_plan_0", action.changes.length);
    case "edit_book_structure":
      return t("ui.map_chat_do_edit_book_structure_0", action.items.length);
    case "edit_book_thread":
      return t("ui.map_chat_do_edit_book_thread");
    case "select_topics":
      return t("ui.map_chat_do_select_0", action.all ? map.nodeCount : action.nodeIds.length);
    case "create_map":
      return t("ui.map_chat_do_create_map_0", action.title);
    case "open_map":
      return t("ui.map_chat_do_open_map_0", action.title);
    case "rename_map":
      return t("ui.map_chat_do_rename_map_0", action.title);
    case "collapse_topic":
      return t("ui.map_chat_do_collapse_0", title(action.nodeId));
    case "expand_topic":
      return t("ui.map_chat_do_expand_topic_0", title(action.nodeId));
    case "auto_layout":
      return t("ui.map_chat_do_auto_layout");
    case "focus_topic":
      return t("ui.map_chat_do_focus_0", title(action.nodeId));
    case "set_topic_kind": {
      const kind = chatKindText(action.topicKind, action.strength, action.leaning);
      const text =
        action.nodeIds.length === 1
          ? t("ui.map_chat_do_set_kind_0_1", title(action.nodeIds[0]), kind)
          : t("ui.map_chat_do_set_kind_many_0_1", action.nodeIds.length, kind);
      return action.question ? text + "\n" + action.question : text;
    }
    case "ask_topic_kind":
      return t("ui.map_chat_do_ask_kind_0", chatKindText(action.topicKind));
    case "add_relation":
      return t(
        "ui.map_chat_do_add_relation_0_1_2",
        title(action.fromId),
        title(action.toId),
        t(RELATION_NAME_KEY[action.relationKind])
      );
    case "remove_relation":
      return t("ui.map_chat_do_remove_relation_0_1", title(action.fromId), title(action.toId));
    case "add_anchor":
      return action.note ? t("ui.map_chat_do_add_anchor_0", action.note) : t("ui.map_chat_do_add_anchor_empty");
    case "move_anchor":
      // A move names an anchor that exists already: never one of this reply's new ones.
      return t(
        "ui.map_chat_do_move_anchor_0",
        map.anchorNote(action.imageId, action.anchorId) || t("ui.map_chat_anchor_unnamed")
      );
    case "link_anchor":
      return t(
        "ui.map_chat_do_link_anchor_0_1_2",
        anchorNote(action.imageId, action.anchorId),
        title(action.nodeId),
        t(RELATION_NAME_KEY[action.relationKind])
      );
    case "set_appearance":
      return action.nodeIds.length === 1
        ? t("ui.map_chat_do_appearance_0", title(action.nodeIds[0]))
        : t("ui.map_chat_do_appearance_many_0", action.nodeIds.length);
    case "run_map_action":
      switch (action.action) {
        case "run_living_card":
          return t("ui.living_node_run_card") + ": " + action.nodeIds.map(title).join(", ");
        case "run_living_all":
          return t("ui.ai_run_all");
        case "research_standard":
          return t("ui.map_chat_do_research") + models(action.nodeIds);
        case "expand":
          return t("ui.map_chat_do_expand_0", targets(action.nodeIds).length) + models(action.nodeIds);
        case "synthesize": {
          const ids = targets(action.nodeIds);
          const used = chatTargetModels(map, ids);
          // Several cards run on the one shared override, else the current model (see selectionModel).
          return (
            t("ui.map_chat_do_synthesize") +
            chatModelSuffix(map, ids.length > 1 && used.length > 1 ? [map.currentModel] : used)
          );
        }
        case "merge":
          return t("ui.map_chat_do_merge_0", action.title);
        case "find_images": {
          const ids = targets(action.nodeIds);
          return (
            t("ui.map_chat_do_find_images_0", ids.length === 1 ? title(ids[0]) : action.direction || "…") +
            models(action.nodeIds)
          );
        }
      }
  }
}

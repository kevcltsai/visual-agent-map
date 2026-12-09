/** Presentation of proposed and completed Map Chat actions, without view or mutation ownership. */
import { t, type TranslationKey } from "../../i18n";
import type { TopicRelationKind } from "../../map-model";
import type { HypothesisLeaning, HypothesisStrength, TopicKind } from "../../note-values";
import { MAP_CHAT_ANCHOR_PREFIX, MAP_CHAT_NEW_PREFIX, type MapChatAction } from "../../core/steps/map-chat/step";
import type { ChatOutcome } from "./chat-action-writer";
import { LEANING_LABEL, STRENGTH_LABEL } from "./hypothesis-label";
import type { MapChatImageItem, MapChatImages, MapChatLine } from "./map-chat";

export interface ChatActionLabelPorts {
  nodeCount: number;
  titleOf(id: string): string | null | undefined;
  anchorNoteOf(imageId: string, anchorId: string): string | undefined;
  modelOf(id: string): string | undefined;
  currentModelId(): string;
  modelLabel(model: string): string;
  relationName(kind: TopicRelationKind): string;
}

/** Titles the reply gave to the cards it creates, by `new:<ref>` id, so a later action can name them before they exist. */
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

/** The models the named cards (else the selection sent with the message) run on, each once, from the cards the view already holds. */
function chatTargetModels(ports: ChatActionLabelPorts, ids: string[], selection: readonly string[]): string[] {
  const list = ids.length ? ids : selection;
  const models = list.map(id => ports.modelOf(id) || ports.currentModelId());
  return [...new Set(models.length ? models : [ports.currentModelId()])];
}
/** "（label）" after a result row: the model(s) the task really runs on. */
function chatModelSuffix(ports: ChatActionLabelPorts, models: string[]): string {
  return t(
    "ui.map_chat_model_suffix_0",
    models.map(model => ports.modelLabel(model)).join(t("ui.map_chat_model_separator"))
  );
}

/** `selection`: the cards selected when the message was sent; an action that names no card is labelled with these. */
export function chatActionLabel(
  ports: ChatActionLabelPorts,
  action: MapChatAction,
  refTitles?: ReadonlyMap<string, string>,
  selection: readonly string[] = []
): string {
  const title = (id: string): string => refTitles?.get(id) ?? ports.titleOf(id) ?? id;
  const targets = (ids: string[]): number => (ids.length ? ids.length : selection.length);
  switch (action.kind) {
    case "add_child": {
      // Include the complete executable configuration in the confirmation, not merely the card title.
      const label = action.parentId
        ? t("ui.map_chat_do_add_child_0", action.title)
        : t("ui.map_chat_do_add_root_0", action.title);
      const withBrief = action.question ? label + "\n" + action.question : label;
      return action.livingPrompt
        ? label + "\n" + t("ui.living_node_chat_configure_0", action.title) + "\n" + action.livingPrompt
        : withBrief;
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
      return t("ui.map_chat_do_select_0", action.all ? ports.nodeCount : action.nodeIds.length);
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
        ports.relationName(action.relationKind)
      );
    case "remove_relation":
      return t("ui.map_chat_do_remove_relation_0_1", title(action.fromId), title(action.toId));
    case "add_anchor":
      return action.note ? t("ui.map_chat_do_add_anchor_0", action.note) : t("ui.map_chat_do_add_anchor_empty");
    case "move_anchor":
      return t(
        "ui.map_chat_do_move_anchor_0",
        ports.anchorNoteOf(action.imageId, action.anchorId) || t("ui.map_chat_anchor_unnamed")
      );
    case "link_anchor": {
      const anchorNote =
        refTitles?.get(action.anchorId) ||
        ports.anchorNoteOf(action.imageId, action.anchorId) ||
        t("ui.map_chat_anchor_unnamed");
      return t(
        "ui.map_chat_do_link_anchor_0_1_2",
        anchorNote,
        title(action.nodeId),
        ports.relationName(action.relationKind)
      );
    }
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
          return (
            t("ui.map_chat_do_research") + chatModelSuffix(ports, chatTargetModels(ports, action.nodeIds, selection))
          );
        case "expand":
          return (
            t("ui.map_chat_do_expand_0", targets(action.nodeIds)) +
            chatModelSuffix(ports, chatTargetModels(ports, action.nodeIds, selection))
          );
        case "synthesize": {
          const ids = action.nodeIds.length ? action.nodeIds : [...selection];
          const models = chatTargetModels(ports, ids, selection);
          return (
            t("ui.map_chat_do_synthesize") +
            // Several cards run on the one shared override, else the current model (see selectionModel).
            chatModelSuffix(ports, ids.length > 1 && models.length > 1 ? [ports.currentModelId()] : models)
          );
        }
        case "merge":
          return t("ui.map_chat_do_merge_0", action.title);
        case "find_images": {
          const ids = action.nodeIds.length ? action.nodeIds : [...selection];
          return (
            t("ui.map_chat_do_find_images_0", ids.length === 1 ? title(ids[0]) : action.direction || "…") +
            chatModelSuffix(ports, chatTargetModels(ports, ids, selection))
          );
        }
      }
  }
}

export function chatLine(label: string, outcome: ChatOutcome): MapChatLine {
  // The picture searches of the action: the line follows their blocks from then on (settledLine).
  if (outcome.status === "done" && outcome.images) {
    const line: MapChatLine = { status: "done", text: "", imageGroup: outcome.images };
    return { ...line, text: settledLine(line).text };
  }
  if (outcome.status === "done")
    return {
      status: "done",
      ...(outcome.basis ? { basis: outcome.basis } : {}),
      ...(outcome.loud ? { loud: true } : {}),
      text:
        t("ui.map_chat_line_done_0", outcome.label ?? label) +
        (outcome.note ?? "") +
        (outcome.skippedCards ? t("ui.map_chat_line_cards_skipped_hidden_0", outcome.skippedCards) : "")
    };
  return {
    status: outcome.status,
    ...(outcome.noticed ? { noticed: true } : {}),
    text: t(
      outcome.status === "skipped" ? "ui.map_chat_line_skipped_0_1" : "ui.map_chat_line_failed_0_1",
      label,
      outcome.reason
    )
  };
}

/** A search block that ended with a picture put into its card. */
export function placedImage(block: MapChatImages): MapChatImageItem | undefined {
  return block.state === "ready" ? block.items.find(item => item.inserted) : undefined;
}
/** A canvas picture that did not come: the search was stopped, so it says so instead of "no picture was found". */
export const canvasMissedKey = (blocks: MapChatImages[]): TranslationKey =>
  blocks.every(block => block.state === "stopped")
    ? "ui.map_chat_note_images_stopped"
    : "ui.map_chat_line_canvas_image_missed";
/** Why the picture check ended a canvas search without a picture: the words of its code (the number of pictures looked at when it is known). */
export function imageCheckWords(block: MapChatImages): string | undefined {
  if (block.code === "check-timeout") return t("ui.map_chat_images_check_timeout");
  if (block.code === "check-failed") return t("ui.map_chat_images_check_failed");
  if (block.code === "none-fits")
    return block.looked ? t("ui.map_chat_images_none_fit_0", block.looked) : t("ui.map_chat_images_none_fit");
  return undefined;
}
/** The line as it reads now: a picture-search line follows the blocks of its action (one per card); any other line is itself. */
export function settledLine(line: MapChatLine): MapChatLine {
  const blocks = line.imageGroup;
  if (!blocks) return line;
  const total = blocks.length;
  const pending = blocks.filter(block => block.state === "searching").length;
  // The model(s) the searches run on, when the blocks know them (a block saved before this was added has none: no suffix).
  const labels = [...new Set(blocks.flatMap(block => (block.modelLabel ? [block.modelLabel] : [])))];
  const model = labels.length ? t("ui.map_chat_model_suffix_0", labels.join(t("ui.map_chat_model_separator"))) : "";
  if (pending) {
    return { ...line, status: "done", text: t("ui.map_chat_line_images_progress_0_1", total - pending, total) + model };
  }
  const placed = blocks.filter(block => placedImage(block)).length;
  const missed = total - placed;
  // A place_image: one picture on the canvas, not pictures in cards.
  if (blocks.every(block => block.canvas))
    return {
      ...line,
      status: placed ? "done" : blocks.some(block => block.state === "failed") ? "failed" : "skipped",
      text:
        (placed
          ? t("ui.map_chat_line_canvas_image_done")
          : (imageCheckWords(blocks[0]) ?? t(canvasMissedKey(blocks)))) + model
    };
  return {
    ...line,
    status: placed ? "done" : blocks.some(block => block.state === "failed") ? "failed" : "skipped",
    text:
      (missed ? t("ui.map_chat_line_images_group_0_1", placed, missed) : t("ui.map_chat_line_images_group_0", placed)) +
      model
  };
}

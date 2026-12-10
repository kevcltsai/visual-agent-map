import { MAP_CHAT_NEW_PREFIX, type MapChatAction } from "../../core/steps/map-chat/step";
import type { ChatRun } from "./chat-action-writer";
import type { MapChatLine } from "./map-chat";

export function chatTargetLine(line: MapChatLine, action: MapChatAction, run: ChatRun, made: number): MapChatLine {
  let raw: string | undefined;
  if (action.kind === "add_child") raw = run.created[made];
  else if ("nodeId" in action && typeof action.nodeId === "string") raw = action.nodeId;
  else if ("nodeIds" in action && Array.isArray(action.nodeIds) && action.nodeIds.length === 1)
    raw = action.nodeIds[0];
  const id = raw?.startsWith(MAP_CHAT_NEW_PREFIX) ? run.refs.get(raw.slice(MAP_CHAT_NEW_PREFIX.length)) : raw;
  return id ? { ...line, nodeId: id } : line;
}

export function chatResolveTargets(
  action: Extract<MapChatAction, { kind: "select_topics" | "run_map_action" }>,
  run: ChatRun
): { action: Extract<MapChatAction, { kind: "select_topics" | "run_map_action" }> } | null {
  if (action.kind === "select_topics" && action.all) return { action };
  const ids = action.nodeIds
    .map(id => (id.startsWith(MAP_CHAT_NEW_PREFIX) ? run.refs.get(id.slice(MAP_CHAT_NEW_PREFIX.length)) : id))
    .filter((id): id is string => !!id);
  // A target list that lost all its entries must not turn into "the current selection".
  if (action.nodeIds.length && !ids.length) return null;
  if (action.kind === "run_map_action" && action.action === "run_living_card" && ids.length !== action.nodeIds.length)
    return null;
  return { action: { ...action, nodeIds: ids } };
}

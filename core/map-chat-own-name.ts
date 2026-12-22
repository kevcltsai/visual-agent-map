import { PLACEHOLDER_MAP_NAMES, isPlaceholderMapTitle } from "./default-names";
import type { MapChatPlan, MapChatPlanReason } from "./map-chat-plan";
import type { MapChatAction } from "./steps/map-chat/step";

const NAME_LIMIT = 40;
/** Why a name may be held back: text of other maps was read, or "apply automatically" is on, which never names a map by itself. */
const NAME_ONLY: ReadonlySet<MapChatPlanReason> = new Set(["source_text_other_actions", "auto_apply_confirm"]);

/** The user's own first words as the name of a map: the first sentence of the message, cut at a comma when it is long. "" = nothing to name it by. */
export function typedMapName(message: string): string {
  const line = message
    .split(/\r?\n/)
    .map(part => part.replace(/^\s*(?:[-*#>]+\s+|\d+[.)、](?:\s+|(?=\p{Script=Han})))/u, "").trim())
    .find(Boolean);
  if (!line || /^\S+:\/\/\S*$/.test(line)) return "";
  const sentence = (/^.+?(?=[。！？!?；]|\.\s|$)/u.exec(line)?.[0] ?? line).trim();
  const chars = [...sentence];
  if (chars.length <= NAME_LIMIT) return sentence;
  const cut = chars.slice(0, NAME_LIMIT).join("");
  const pause = Math.max(cut.lastIndexOf("，"), cut.lastIndexOf("、"), cut.lastIndexOf(","), cut.lastIndexOf(" "));
  return (pause >= NAME_LIMIT / 4 ? cut.slice(0, pause) : cut).trim();
}

/**
 * The first reply on an empty map that also names the map, where the plan rule holds all of it back only because of the name (see
 * NAME_ONLY). The rule stays as it is; the reply is taken apart instead. Its cards, which the rule lets through by
 * themselves, are made at once, the map is named by what the user typed, and the AI's name waits for the user's yes.
 * Null when the reply waits for any other reason. `mapTitle` is the name the map has now: one the user gave it stays, and nothing
 * is offered. `judge` is the plan rule for this request.
 */
export function nameApart(
  actions: readonly MapChatAction[],
  message: string,
  mapTitle: string,
  judge: (actions: readonly MapChatAction[]) => MapChatPlan | null
): { actions: MapChatAction[]; suggested: string } | null {
  const [first, ...rest] = actions;
  if (first?.kind !== "rename_map" || !rest.some(action => action.kind === "add_child")) return null;
  const reasons = judge(actions)?.reasons;
  if (reasons?.length !== 1 || !NAME_ONLY.has(reasons[0]) || judge(rest)) return null;
  if (!isPlaceholderMapTitle(mapTitle, PLACEHOLDER_MAP_NAMES)) return { actions: rest, suggested: "" };
  const typed = typedMapName(message);
  return {
    actions: typed ? [{ kind: "rename_map", title: typed, typed: true }, ...rest] : rest,
    suggested: first.title === typed ? "" : first.title
  };
}

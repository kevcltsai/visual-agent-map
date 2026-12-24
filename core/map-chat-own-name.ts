import { PLACEHOLDER_MAP_NAMES, isPlaceholderMapTitle } from "./default-names";
import type { MapChatPlan } from "./map-chat-plan";
import type { MapChatAction } from "./steps/map-chat/step";

const NAME_LIMIT = 40;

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

/** A yes to what was said before, in front of a request ("好，幫我做一張…"): not part of the name. */
const YES = /^(?:好|好的|好啊|好喔|可以|行|對|对|嗯|沒問題|没问题|ok|okay|yes|yeah|sure)\s*[，,、。.!！~]+\s*/i;
/** A message that is nothing but a yes: it names nothing. */
const ONLY_YES =
  /^(?:好|好的|可以|行|要|對|对|是|是的|嗯|沒問題|没问题|就?(?:這樣|这样)(?:做|就好)?|開始|开始|繼續|继续|做|ok|okay|yes|yeah|sure|please|go ahead|(?:please |just )?do (?:it|that|so))(?:吧|啊|喔|哦|了|, please| please)?[\s。.!！~]*$/i;

/** The words a map can be named by: the message ("" when the plugin wrote it, in an automatic round), and the conversation before it (read only when the message names nothing). */
interface MapNaming {
  message: string;
  transcript: () => readonly { role: string; text: string; auto?: unknown }[];
}
/** The name the user's own words give: this message, or the newest one before it that says more than yes. */
function ownName({ message, transcript }: MapNaming): string {
  const nameOf = (words: string): string => {
    const asked = words.trim().replace(YES, "");
    return ONLY_YES.test(asked) ? "" : typedMapName(asked);
  };
  const own = nameOf(message);
  if (own) return own;
  const earlier = transcript().filter(entry => entry.role === "user" && !entry.auto);
  return (
    earlier
      .reverse()
      .map(entry => nameOf(entry.text))
      .find(Boolean) ?? ""
  );
}

/**
 * The first reply on an empty map, or any reply on one while "apply automatically" is on, that also names the map, where the plan
 * rule holds all of it back only because of the name (its `nameHeld`). The rule stays as it is; the reply is taken apart instead. Its
 * cards, which the rule lets through by themselves, are made at once, the map is named by what the user typed, and the AI's name
 * waits for the user's yes. Null when the reply waits for any other reason. A name the user gave the map stays, and nothing is
 * offered. `judge` is the plan rule for this request.
 */
export function nameApart(
  actions: readonly MapChatAction[],
  words: MapNaming,
  map: { title: string; nodes: readonly unknown[] } | null | undefined,
  options: { firstBuild?: boolean; autoApply?: boolean },
  judge: (actions: readonly MapChatAction[]) => MapChatPlan | null
): { actions: MapChatAction[]; suggested: string } | null {
  const [first, ...rest] = actions;
  if (first?.kind !== "rename_map" || !rest.some(action => action.kind === "add_child")) return null;
  // Pictures are no cards: a map that only holds some is as empty as a new one.
  const empty = !!map && !map.nodes.length;
  if (!options.firstBuild && !(options.autoApply && empty)) return null;
  const plan = judge(actions);
  if (!plan?.nameHeld || plan.reasons.length !== 1 || judge(rest)) return null;
  if (!isPlaceholderMapTitle(map?.title ?? "", PLACEHOLDER_MAP_NAMES)) return { actions: rest, suggested: "" };
  const typed = ownName(words);
  return {
    actions: typed ? [{ kind: "rename_map", title: typed, typed: true }, ...rest] : rest,
    suggested: first.title === typed ? "" : first.title
  };
}

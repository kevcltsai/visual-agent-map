import type { ResearchKind } from "../../core/quick-research";
import type { MapChatUpgrade } from "../../core/steps/map-chat/step";
import { t } from "../../i18n";
import type { MapChatMessage } from "./map-chat-types";

/** A research that waits for a button is offered as both kinds; the one it would have run (`first`) comes first. */
export function bothResearchKinds(first: ResearchKind, label: string, message: string): MapChatUpgrade[] {
  const full = {
    label: t("ui.map_chat_full_request_0", label),
    message: t("ui.map_chat_full_request_0", message)
  };
  const quick = {
    label: t("ui.map_chat_quick_request_0", label),
    message: t("ui.map_chat_quick_request_0", message)
  };
  return first === "quick" ? [quick, full] : [full, quick];
}
/** What the reply says about it: nothing runs yet, and which buttons start it. */
export const heldResearchLine = ([first, second]: MapChatUpgrade[]): string =>
  t("ui.map_chat_research_held_0_1", first.label, second.label);
/** What the user wrote, newest first, each with its follow-ups; not the plugin's own rounds. */
export const userMessages = (transcript: readonly MapChatMessage[]): string[] =>
  transcript
    .filter(item => item.role === "user" && !item.auto)
    .map(item => [item.text, ...(item.steers ?? []).map(steer => steer.text)].join("\n\n"))
    .reverse();

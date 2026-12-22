import type VisualAgentMapPlugin from "../../main";
import type { MapChatPanel } from "./map-chat";

/** The command "ask AI about the selected card": the chat window opens (or stays open) with the keyboard in its message field, the card already being its reference chip; a blocked provider says why. */
export function askAiAboutSelectedCard(chat: MapChatPanel | null | undefined, plugin: VisualAgentMapPlugin): void {
  chat?.toggleFromCommand(true);
  void plugin.aiReadyForModel(plugin.currentModelChoice().model);
}

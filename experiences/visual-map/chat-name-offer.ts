import { t } from "../../i18n";
import { offersName } from "./chat-undone";
import type { MapChatMessage } from "./map-chat-types";

/** The map name the AI suggested, under its reply, with the one button that takes it. Leaving it alone keeps the name the map has. */
export function drawNameOffer(row: HTMLElement, message: MapChatMessage, working: boolean): void {
  const offer = message.nameOffer;
  if (!offer || !offersName(message)) return;
  const box = row.createDiv("vam-map-chat-name-offer");
  // The name is the model's: text only.
  box.createSpan({ text: t("ui.map_chat_name_offer_0", offer.title) });
  const take = box.createEl("button", { text: t("ui.map_chat_name_offer_take"), attr: { type: "button" } });
  take.disabled = working || !!message.stale;
  take.addEventListener("click", () => {
    take.disabled = true;
    offer.take();
  });
}

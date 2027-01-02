import { t } from "../../i18n";
import { offersName, takenOffer } from "./chat-undone";
import type { ChatRoundWork } from "./map-chat-chain-run";
import type { MapChatContext } from "../../core/map-chat-context";
import type { MapChatConversationPorts, PlanBaseline } from "./map-chat-conversation";
import type { MapChatLine, MapChatMessage } from "./map-chat-types";
import { errorMessage } from "../../core/error-message";

/** The map name the AI suggested, under its reply, with the one button that takes it. Leaving it alone keeps the name the map has. */
export function drawNameOffer(row: HTMLElement, message: MapChatMessage): void {
  const offer = message.nameOffer;
  if (!offer) return;
  if (!offersName(message)) {
    // Taken, and not undone: the line that offered it says so.
    if (offer.step && !offer.gone)
      row.createDiv({ cls: "vam-map-chat-name-taken", text: t("ui.map_chat_name_taken_0", offer.title) });
    return;
  }
  const box = row.createDiv("vam-map-chat-name-offer");
  // The name is the model's: text only.
  box.createSpan({ text: t("ui.map_chat_name_offer_0", offer.title) });
  const take = box.createEl("button", { text: t("ui.map_chat_name_offer_take"), attr: { type: "button" } });
  take.disabled = !!message.stale;
  take.addEventListener("click", () => {
    take.disabled = true;
    offer.take();
  });
}

/**
 * Offers the name the AI suggested under its reply. Taken, it is a small reply of its own with one undo step, also while the AI works
 * on the next message: the map it works on is still this one. A name the user gave meanwhile stays (`replaces`).
 */
export function offerMapName(
  ports: MapChatConversationPorts,
  message: MapChatMessage,
  title: string,
  baseline: PlanBaseline & Pick<MapChatContext, "basis" | "parents">,
  mapId: string | undefined,
  newWork: () => ChatRoundWork
): void {
  const replaces = ports.map()?.title;
  let taking = false;
  const take = async (): Promise<void> => {
    const chat = ports.panel();
    if (!chat || !ports.map() || message.nameOffer !== offer || taking) return;
    const anchor = { path: ports.path(), id: mapId };
    const blocked = ports.applyBlock(anchor);
    if (blocked !== null) {
      ports.notice(blocked);
      chat.setNameOffer(message, offer);
      return;
    }
    taking = true;
    let lines: MapChatLine[];
    // Read in the same step as the name is written: the reply of a running message may be applied right after it.
    let step: object | undefined;
    try {
      lines = await ports
        .applyActions(
          { reply: "", actions: [{ kind: "rename_map", title, replaces }], rejected: [], remaining: "" },
          baseline,
          () => !ports.closed(),
          anchor,
          { context: baseline, work: newWork(), continuation: false, chain: null, aside: true }
        )
        .then(done => {
          step = ports.replyEntry();
          return done;
        });
    } catch (error) {
      lines = [{ status: "failed", text: errorMessage(error) }];
    } finally {
      taking = false;
    }
    for (const line of lines) if (line.status !== "done") ports.notice(line.text);
    if (!ports.closed()) chat.setNameOffer(message, takenOffer(offer, lines, step));
  };
  const offer = { title, take: (): void => void take() };
  ports.panel()?.setNameOffer(message, offer);
}

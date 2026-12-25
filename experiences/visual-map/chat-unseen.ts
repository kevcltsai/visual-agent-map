import { t } from "../../i18n";
import type { MapChatContext } from "../../core/map-chat-context";
import type { MapChatAction } from "../../core/steps/map-chat/step";
import { standingLines } from "./chat-undone";
import type { MapChatLine, MapChatMessage } from "./map-chat-types";

/** Titles named in the line; the button picks all of the cards on the map. */
const TITLES_SHOWN = 3;

/** What the block needs from the panel. */
export interface ChatUnseenHost {
  messages(): readonly MapChatMessage[];
  topicTitle(id: string): string | null;
  /** Picks the cards on the map, as the user's own selection. */
  selectTopics(ids: string[]): void;
  /** Puts the words in the message field; never sends. */
  draft(text: string): void;
}

/** An action line of a card whose summary stayed because the AI had not been shown all of it. */
export const isUnseen = (line: MapChatLine): boolean => line.status === "skipped" && !!line.summaryCard;

/**
 * The cards of this answer whose summary stayed because the AI had not read it, and still does: one that a later answer rewrote after
 * reading it, or that is no longer on the map, is not listed, so the line goes away when there is nothing left to do.
 */
export function unseenCards(message: MapChatMessage, host: Pick<ChatUnseenHost, "messages" | "topicTitle">): string[] {
  const ids = new Set(message.lines.filter(isUnseen).map(line => line.summaryCard!));
  if (!ids.size) return [];
  const messages = host.messages();
  for (const later of messages.slice(messages.indexOf(message) + 1))
    for (const line of standingLines(later))
      if (line.status === "done" && line.summaryCard) ids.delete(line.summaryCard);
  return [...ids].filter(id => host.topicTitle(id) !== null);
}

/** One line for all of them, however many, with the one button that lets the AI read them and try again. */
export function buildUnseen(list: HTMLElement, ids: string[], host: ChatUnseenHost): void {
  if (!ids.length) return;
  const names = ids.slice(0, TITLES_SHOWN).map(id => t("ui.map_chat_unseen_title_0", host.topicTitle(id) ?? ""));
  const titles = names.join(t("ui.map_chat_count_separator"));
  const el = list.createDiv({
    cls: "vam-map-chat-line is-skipped",
    text:
      ids.length > TITLES_SHOWN
        ? t("ui.map_chat_unseen_many_0_1", titles, ids.length)
        : t("ui.map_chat_unseen_few_0", titles)
  });
  const pick = el.createEl("button", {
    cls: "vam-map-chat-line-locate",
    text: t("ui.map_chat_unseen_select"),
    attr: { type: "button" }
  });
  pick.addEventListener("click", () => {
    host.selectTopics(ids);
    host.draft(t("ui.map_chat_unseen_draft"));
  });
}

/** A plan's row: a summary that will stay says so before Apply, not only after it. */
export const plannedLabel = (
  action: MapChatAction,
  baseline: Partial<Pick<MapChatContext, "topicHashes">>,
  label: string
): string =>
  action.kind === "update_summary" && baseline.topicHashes?.[action.nodeId]?.summaryUnseen
    ? t("ui.map_chat_line_skipped_0_1", label, t("ui.map_chat_skip_summary_not_seen"))
    : label;

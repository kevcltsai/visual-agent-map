import { ChatCardHistory } from "./chat-card-history";
import { ChatCardTask, type ChatCardTaskPanel } from "./chat-card-task";
import type { MapChatHost } from "./map-chat-types";

/** What the chat window shows about the selected card: the work picked in its AI menu, and its own earlier chat to read. */
export class ChatCardBar {
  readonly task: ChatCardTask;
  readonly history: ChatCardHistory;

  constructor(panel: ChatCardTaskPanel, host: () => MapChatHost) {
    this.task = new ChatCardTask(panel, host);
    this.history = new ChatCardHistory(host);
  }

  selectionChanged(): void {
    this.task.selectionChanged();
    this.history.refresh();
  }

  /** Another map is open: the work goes, and the selection is looked at again. */
  reset(): void {
    this.task.clear();
    this.history.refresh();
  }
}

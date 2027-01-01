import { t } from "../../i18n";
import { RunClock } from "./cards-progress";
import { coverLine, coverWords, placedImage } from "./map-chat-types";
import type { MapChatCovers, MapChatImages, MapChatMessage } from "./map-chat-types";

/** What the searches of a conversation need from the panel. */
export interface ChatSearchBlocksHost {
  messages(): readonly MapChatMessage[];
  renderLog(): void;
  announce(text: string): void;
}
/** The time of the picture searches that run together under one answer; never saved with them. */
const clocks = new WeakMap<MapChatImages, RunClock>();
export const imagesClock = (block: MapChatImages): RunClock | undefined => clocks.get(block);
export type ImagePatch = Partial<Pick<MapChatImages, "state" | "reason" | "items" | "code">>;

/** Changes whenever the row of the answer has to be laid out again for its cover searches. */
export const coverSignature = (message: MapChatMessage): string =>
  (message.covers ?? [])
    .map(block => `${JSON.stringify(coverWords(block))}:${block.again ? 1 : 0}${block.stop ? 1 : 0}`)
    .join(";");

/** The picture and cover searches that run under the answers: each starts under the last one and changes in place. */
export class ChatSearchBlocks {
  constructor(private readonly host: ChatSearchBlocksHost) {}
  private lastAnswer(): MapChatMessage | null {
    const last = this.host.messages().at(-1);
    return last?.role === "assistant" ? last : null;
  }
  addImages(block: MapChatImages): void {
    const last = this.lastAnswer();
    if (!last) return;
    const together = last.images?.find(other => other.state === "searching");
    const clock = (together && clocks.get(together)) ?? new RunClock("group");
    if (together) clock.kind = "groups";
    clocks.set(block, clock);
    last.images = [...(last.images ?? []), block];
    this.host.renderLog();
  }
  /** The keyboard stays where it is, and the reader hears one sentence (after the reply that is streaming now, if one is). */
  settleImages(block: MapChatImages, patch: ImagePatch): void {
    const message = this.host.messages().find(candidate => candidate.images?.includes(block));
    if (!message) return;
    Object.assign(block, patch);
    if (block.state !== "searching") {
      block.stop = undefined;
      block.looking = undefined;
      if (block.state !== "failed") imagesClock(block)?.moved();
    }
    this.host.renderLog();
    // One sentence for the whole group, once its last search has ended (a sentence per card would flood the reader).
    const images = message.images ?? [];
    if (images.some(other => other.state === "searching")) return;
    const placed = images.filter(other => placedImage(other)).length;
    const missed = images.length - placed;
    this.host.announce(
      missed ? t("ui.map_chat_images_summary_0_1", placed, missed) : t("ui.map_chat_images_summary_0", placed)
    );
  }
  addCovers(block: MapChatCovers): void {
    const last = this.lastAnswer();
    if (!last) return;
    last.covers = [...(last.covers ?? []), block];
    this.host.renderLog();
  }
  /** A cover search moved on or ended; the reader hears only how it ended. */
  refreshCovers(block: MapChatCovers): void {
    if (!this.host.messages().some(message => message.covers?.includes(block))) return;
    this.host.renderLog();
    if (block.state !== "searching") this.host.announce(coverLine(block));
  }
}

import { t } from "../../i18n";
import { imagesClock } from "./chat-search-blocks";
import { showRunTime } from "./run-line";
import {
  placedImage,
  canvasMissedKey,
  imageCheckWords,
  type MapChatLine,
  type MapChatChoices,
  coverLiveWords,
  coverWords,
  type MapChatCovers,
  type MapChatImages,
  clip
} from "./map-chat-types";

/** What a reply's pictures and choices need from the panel. */
export interface ChatImagesHost {
  focusInput(): void;
  makeInert(control: HTMLElement): void;
  retireChoices(picked: MapChatChoices): void;
}

/** The pictures of a reply and the choices it offers. */
export class ChatImages {
  constructor(private readonly host: ChatImagesHost) {}
  buildImages(row: HTMLElement, blocks: MapChatImages[]): void {
    const live = blocks.filter(block => !block.stale);
    if (live.length) this.buildImageResult(row, live);
    const old = blocks.filter(block => block.stale);
    if (old.length) this.buildStaleImages(row, old);
  }
  /** The cover searches of a reply: how far they are, and the cards still empty with a way to look again. */
  buildCovers(row: HTMLElement, blocks: readonly MapChatCovers[]): void {
    for (const block of blocks) {
      const box = row.createDiv({
        cls: "vam-map-chat-images",
        attr: { role: "group", "aria-label": t("ui.topic_cover") }
      });
      const { head, more } = coverWords(block);
      box.createDiv({ cls: "vam-map-chat-images-status", text: head });
      this.buildCoverLive(box, block);
      for (const { text, cards } of more) {
        box.createDiv({ cls: "vam-map-chat-images-progress", text });
        if (cards) box.createDiv({ cls: "vam-map-chat-images-reason vam-map-chat-covers-cards", text: cards });
      }
      const button = (text: string, press: (() => void) | undefined): void => {
        if (!press) return;
        const el = box.createEl("button", { cls: "vam-map-chat-images-stop", text, attr: { type: "button" } });
        el.addEventListener("click", press);
      };
      button(t("ui.map_chat_covers_stop"), block.stop && (() => block.stop?.()));
      button(
        t("ui.map_chat_covers_again_0", block.missed.length + block.broken.length + block.unfinished),
        block.again && (() => block.again?.())
      );
    }
  }
  /** The line of each running search that is on screen now; a row built anew brings a new one. */
  private readonly coverLines = new Map<MapChatCovers, HTMLElement>();
  /** The line of a running search, changed in place once a second until the search ends (closing the view ends it too). */
  private buildCoverLive(box: HTMLElement, block: MapChatCovers): void {
    if (block.state !== "searching" || !block.live) return;
    const line = box.createDiv({ cls: "vam-map-chat-images-progress" });
    const paint = (): void => {
      if (block.live) this.coverLines.get(block)?.setText(coverLiveWords(block.live(), Date.now()));
    };
    const running = this.coverLines.has(block);
    this.coverLines.set(block, line);
    paint();
    if (running) return;
    const timer = window.setInterval(() => {
      if (block.state === "searching") return paint();
      window.clearInterval(timer);
      this.coverLines.delete(block);
    }, 1000);
  }
  private buildImageResult(row: HTMLElement, blocks: MapChatImages[]): void {
    const pending = blocks.filter(block => block.state === "searching");
    const box = row.createDiv({
      cls: `vam-map-chat-images ${pending.length ? "is-searching" : "is-done"}`,
      attr: { role: "group", "aria-label": t("ui.map_chat_images_label") }
    });
    const placed = blocks.filter(block => placedImage(block)).length;
    const head = box.createDiv({ cls: "vam-map-chat-images-status" });
    if (pending.length) {
      const current = pending.find(block => block.running) ?? pending[0];
      head.setText(
        current.looking
          ? t("ui.map_chat_images_looking")
          : t("ui.map_chat_images_searching_0", clip(current.nodeTitle || current.query, 80))
      );
      // "Handled" includes the ones with no picture found; those are named apart so the count is not read as pictures placed.
      const notFound = blocks.filter(block => block.state !== "searching" && !placedImage(block)).length;
      const line = box.createDiv({
        cls: "vam-map-chat-images-progress",
        text: notFound
          ? t("ui.map_chat_images_progress_missed_0_1_2", blocks.length - pending.length, blocks.length, notFound)
          : t("ui.map_chat_images_progress_0_1", blocks.length - pending.length, blocks.length)
      });
      const clock = imagesClock(pending[0]);
      if (clock) showRunTime(line, clock, true);
      const stop = box.createEl("button", {
        cls: "vam-map-chat-images-stop",
        text: t("ui.map_chat_images_stop"),
        attr: { type: "button" }
      });
      stop.addEventListener("click", () => {
        for (const block of pending) block.stop?.();
      });
    } else {
      const missed = blocks.length - placed;
      head.setText(
        blocks.every(block => block.canvas)
          ? placed
            ? t("ui.map_chat_images_canvas_done")
            : (imageCheckWords(blocks[0]) ?? t(canvasMissedKey(blocks)))
          : missed
            ? t("ui.map_chat_images_summary_0_1", placed, missed)
            : t("ui.map_chat_images_summary_0", placed)
      );
    }
    const list = box.createDiv({ cls: "vam-map-chat-images-list", attr: { role: "list" } });
    for (const block of blocks) {
      const cell = list.createDiv({ cls: "vam-map-chat-images-item", attr: { role: "listitem" } });
      const item = placedImage(block);
      if (item) {
        cell.createEl("img", {
          cls: "vam-map-chat-images-thumb",
          attr: { src: item.candidate.url, alt: "", loading: "lazy", referrerpolicy: "no-referrer" }
        });
        const text = cell.createDiv({ cls: "vam-map-chat-images-text" });
        text.createDiv({
          cls: "vam-map-chat-images-topic",
          text: clip(block.canvas ? block.query : block.nodeTitle, 80)
        });
        text.createDiv({ cls: "vam-map-chat-images-title", text: clip(item.candidate.title, 80) });
        if (item.candidate.source)
          text.createEl("a", {
            cls: "vam-map-chat-images-source",
            text: t("ui.map_chat_images_source"),
            attr: {
              href: item.candidate.source,
              target: "_blank",
              rel: "noopener noreferrer",
              "aria-label": t("ui.map_chat_images_source_0", clip(item.candidate.title))
            }
          });
        continue;
      }
      cell.addClass("is-missed");
      const text = cell.createDiv({ cls: "vam-map-chat-images-text" });
      text.createDiv({ cls: "vam-map-chat-images-topic", text: clip(block.nodeTitle || block.query, 80) });
      const why =
        block.state === "searching"
          ? block.looking
            ? t("ui.map_chat_images_looking")
            : block.running
              ? t("ui.map_chat_images_searching_0", clip(block.query, 80))
              : t("ui.map_chat_images_queued")
          : block.state === "stopped"
            ? t("ui.map_chat_images_stopped")
            : block.state === "failed"
              ? (imageCheckWords(block) ?? t("ui.map_chat_images_failed_0", clip(block.reason ?? "", 160)))
              : (block.reason ?? imageCheckWords(block) ?? t("ui.map_chat_images_none"));
      text.createDiv({ cls: "vam-map-chat-images-reason", text: why });
    }
  }
  /** Older saved records: what was listed, read-only (no link, no thumbnail, nothing to press). */
  private buildStaleImages(row: HTMLElement, blocks: MapChatImages[]): void {
    const box = row.createDiv({
      cls: "vam-map-chat-images is-stale",
      attr: { role: "group", "aria-label": t("ui.map_chat_images_label") }
    });
    box.createDiv({ cls: "vam-map-chat-stale-note", text: t("ui.map_chat_record_stale") });
    const list = box.createDiv({ cls: "vam-map-chat-images-list", attr: { role: "list" } });
    for (const block of blocks)
      for (const item of block.items) {
        const cell = list.createDiv({ cls: "vam-map-chat-images-item", attr: { role: "listitem" } });
        const text = cell.createDiv({ cls: "vam-map-chat-images-text" });
        // A saved picture's `inserted` is "topic: picture title": it is the one line (the title is not said twice).
        if (item.inserted)
          text.createDiv({
            cls: "vam-map-chat-images-state is-inserted",
            text: t("ui.map_chat_images_inserted_0", clip(item.inserted))
          });
        else text.createDiv({ cls: "vam-map-chat-images-title", text: clip(item.candidate.title, 80) });
      }
  }

  /** A result the reader still has to look at: anything not done, and a picture line where some card got no picture. */
  needsLook(line: MapChatLine): boolean {
    return line.status !== "done" || !!line.loud || !!line.imageGroup?.some(block => !placedImage(block));
  }
  buildChoices(row: HTMLElement, choices: MapChatChoices, undone = false): void {
    if (choices.upgrade && undone) return;
    const box = row.createDiv({ cls: "vam-map-chat-choices" });
    box.setAttr("role", "group");
    box.setAttr("aria-label", choices.prompt || choices.options.map(option => option.label).join(" "));
    // A lone next step has no heading: the button says it all.
    if (choices.prompt) box.createDiv({ cls: "vam-map-chat-choices-prompt", text: choices.prompt });
    if (choices.stale) {
      box.addClass("is-stale");
      box.createDiv({ cls: "vam-map-chat-stale-note", text: t("ui.map_chat_record_stale") });
      for (const option of choices.options)
        this.host.makeInert(
          box.createEl("button", { cls: "vam-map-chat-choice", text: option.label, attr: { type: "button" } })
        );
      return;
    }
    const buttons: HTMLButtonElement[] = [];
    for (const option of choices.options) {
      const button = box.createEl("button", {
        cls: "vam-map-chat-choice",
        text: option.label,
        attr: { type: "button" }
      });
      if (option.note) button.createSpan({ cls: "vam-map-chat-choice-note", text: option.note });
      button.disabled = choices.picked;
      buttons.push(button);
      button.addEventListener("click", () => {
        if (choices.picked) return;
        choices.picked = true;
        for (const other of buttons) other.disabled = true;
        // One pick ends every list of maps shown so far.
        this.host.retireChoices(choices);
        if (option.pick() === false) {
          choices.picked = false;
          for (const other of buttons) other.disabled = false;
        }
        this.host.focusInput();
      });
    }
  }
}

/**
 * The one next-step button under the last answer ("Grow each branch of X one more level"): no heading; a click sends its sentence
 * as the user's own words, like an upgrade offer. The offer stands until the next message is sent, whatever it says.
 */
export class NextStep {
  private current: { message: string; parentId: string } | null = null;
  constructor(
    private readonly panel: { showChoices(choices: MapChatChoices): void },
    private readonly send: (message: string) => void
  ) {}
  /** Shows the button; `parentId` is the card whose branch ends the sentence grows. `own`: the reply itself grew it, so the button goes when that is undone. */
  offer(message: string, parentId: string, own = false): void {
    this.current = { message, parentId };
    this.panel.showChoices({
      prompt: "",
      options: [{ label: message, pick: () => this.send(message) }],
      picked: false,
      ...(own ? { upgrade: true as const } : {})
    });
  }
  /** A message is being sent: the card of the offer when it is the offer's own sentence. The offer ends either way. */
  take(message: string): { parentId: string } | null {
    const offer = this.current;
    this.current = null;
    return offer && offer.message === message.trim() ? { parentId: offer.parentId } : null;
  }
}

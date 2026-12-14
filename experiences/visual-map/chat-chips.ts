import { setIcon } from "obsidian";
import { t } from "../../i18n";
import { type MapChatChip, type MapChatHost, clip, baseName, droppedLinkTarget } from "./map-chat-types";

const CHIPS_SHOWN = 2;

/** What the reference chips of the message box need from the panel. */
export interface ChatChipsHost {
  built(): boolean;
  inputEl(): HTMLTextAreaElement;
  sendEl(): HTMLButtonElement;
  setOpen(open: boolean): void;
  setDropHighlight(on: boolean): void;
  renderPlaceholder(): void;
  renderImageMode(): void;
  /** Why the selected picture cannot go along, or null. */
  imageNotice(): string | null;
  image(): ReturnType<NonNullable<MapChatHost["image"]>> | null;
  selectedIds(): readonly string[];
  topicTitle(id: string): string | null;
  /** The host's "deselect", or undefined when this host cannot. */
  deselector(): MapChatHost["deselectTopic"];
  visibleNotePath(): string | null;
  activeNotePath(): string | null;
  resolveLink(target: string): string | null;
}

/** The references that go with the next message: cards, the visible note, what was dragged in. */
export class ChatChips {
  constructor(private readonly host: ChatChipsHost) {}

  addTopicReference(id: string): void {
    this.addChip({ kind: "topic", id });
  }
  addSnippet(text: string, path: string, pathGuessed: boolean): void {
    if (!text.trim()) return;
    this.addChip({ kind: "snippet", path, text, pathGuessed });
  }
  addFile(path: string): void {
    this.addChip({ kind: "file", path });
  }
  private addChip(chip: MapChatChip): void {
    const same = (other: MapChatChip): boolean =>
      other.kind === chip.kind &&
      (chip.kind === "topic"
        ? other.kind === "topic" && other.id === chip.id
        : chip.kind === "file"
          ? other.kind === "file" && other.path === chip.path
          : other.kind === "snippet" && other.text === chip.text && other.path === chip.path);
    if (!this.chips.some(same)) this.chips.push(chip);
    this.host.setOpen(true);
    this.renderChips();
  }
  removeChip(chip: MapChatChip): void {
    const index = this.chips.indexOf(chip);
    // Where its × sits among all the chip buttons (selected cards and the note come first now).
    const at =
      index < 0 || !this.host.built()
        ? -1
        : this.removeButtons().indexOf(this.chipsEl.querySelectorAll<HTMLElement>(".vam-map-chat-chip-remove")[index]);
    this.chips = this.chips.filter(other => other !== chip);
    this.renderChips();
    if (index < 0 || !this.host.built()) return;
    if (at < 0) {
      this.host.inputEl().focus();
      return;
    }
    // The removed chip took the keyboard focus with it: hand it to the next chip, else the previous one, else the field.
    this.refocusRemove(at);
  }
  /** The selection changed: repaint the reference chips. */
  refreshSelection(): void {
    this.renderChips();
  }

  renderChips(): void {
    if (!this.host.built()) return;
    this.chipsEl.empty();
    this.moreEl = null;
    const dragged = new Set(this.chips.filter(chip => chip.kind === "topic").map(chip => (chip as { id: string }).id));
    const picture = this.host.image() ?? null;
    if (picture) {
      // The note is the user's or the AI's text: only setText ever shows it. No ×: the chip follows the selection on the canvas.
      const name = picture.note.trim() || picture.name;
      const chip = this.chipsEl.createDiv({ cls: "vam-map-chat-chip is-auto is-image" });
      const pin = chip.createSpan("vam-map-chat-chip-icon");
      pin.setAttr("aria-hidden", "true");
      setIcon(pin, "map-pin");
      chip.createSpan({
        cls: "vam-map-chat-chip-label",
        text: t(
          picture.kind === "annotated" ? "ui.map_chat_ref_image_annotated_0" : "ui.map_chat_ref_image_plain_0",
          clip(picture.kind === "annotated" ? name : picture.name)
        )
      });
      // Only an annotated picture goes along; an ordinary one is never sent, nor one the model cannot read (the notice says so).
      if (picture.kind === "annotated" && !this.host.imageNotice())
        chip.createSpan({ cls: "vam-map-chat-chip-sent", text: t("ui.map_chat_image_sent") });
    }
    const unreadable = this.host.imageNotice();
    if (unreadable)
      this.chipsEl.createEl("p", { cls: "vam-map-chat-image-notice", text: unreadable, attr: { role: "status" } });
    this.host.sendEl().disabled = !!unreadable;
    this.host.sendEl().toggleClass("is-disabled", !!unreadable);
    // One list, in the original order: selected cards (by id, never by title), the note, then what was dragged in.
    const items: Array<{ full: string; draw: (parent: HTMLElement) => void }> = [];
    const selectedIds = this.host.selectedIds();
    for (const id of new Set(selectedIds)) {
      if (dragged.has(id)) continue;
      const title = this.host.topicTitle(id);
      if (title === null) continue;
      items.push({
        full: title,
        draw: parent => {
          const chip = parent.createDiv({ cls: "vam-map-chat-chip is-auto", attr: { "data-topic-id": id } });
          // The chip says the card's title; "Selected:" stays in the accessible name of its remove key.
          const label = t("ui.map_chat_ref_selected_0", clip(title));
          chip.createSpan({ cls: "vam-map-chat-chip-label", text: clip(title), attr: { title } });
          const deselect = this.host.deselector();
          if (!deselect) return;
          const remove = chip.createEl("button", {
            cls: "vam-map-chat-selected-remove",
            text: "×",
            attr: { "aria-label": t("ui.map_chat_remove_ref_0", label), type: "button" }
          });
          remove.addEventListener("click", () => {
            const at = this.removeButtons().indexOf(remove);
            deselect(id);
            this.renderChips();
            this.refocusRemove(at);
          });
        }
      });
    }
    if (this.noteChip) {
      const note = this.noteChip;
      items.push({
        full: baseName(note),
        draw: parent => {
          const label = t("ui.map_chat_ref_note_0", clip(baseName(note)));
          const chip = parent.createDiv({ cls: "vam-map-chat-chip is-note" });
          chip.createSpan({ cls: "vam-map-chat-chip-label", text: label, attr: { title: baseName(note) } });
          const remove = chip.createEl("button", {
            cls: "vam-map-chat-note-remove",
            text: "×",
            attr: { "aria-label": t("ui.map_chat_remove_ref_0", label), type: "button" }
          });
          remove.addEventListener("click", () => {
            this.dismissedNote = note;
            this.refreshNote();
            this.host.inputEl().focus();
          });
        }
      });
    }
    for (const entry of this.chips) {
      // The full name for the tooltip and the "＋N" list: the card's title, the file's path, the dropped text.
      const full =
        entry.kind === "topic"
          ? (this.host.topicTitle(entry.id) ?? this.chipLabel(entry))
          : entry.kind === "file"
            ? entry.path
            : entry.text;
      items.push({
        full,
        draw: parent => {
          const label = this.chipLabel(entry);
          const chip = parent.createDiv({ cls: `vam-map-chat-chip is-${entry.kind}` });
          chip.createSpan({ cls: "vam-map-chat-chip-label", text: label, attr: { title: full } });
          const remove = chip.createEl("button", {
            cls: "vam-map-chat-chip-remove",
            text: "×",
            attr: { "aria-label": t("ui.map_chat_remove_ref_0", label), type: "button" }
          });
          // A card that is attached and also selected is one chip; its × ends both paths. It stays away until the selection changes or the card is attached again.
          remove.addEventListener("click", () => {
            if (entry.kind === "topic" && selectedIds.includes(entry.id)) this.host.deselector()?.(entry.id);
            this.removeChip(entry);
          });
        }
      });
    }
    this.hasContext = !!picture || items.length > 0;
    if (items.length <= CHIPS_SHOWN) this.refsExpanded = false;
    for (const item of items.slice(0, CHIPS_SHOWN)) item.draw(this.chipsEl);
    if (items.length > CHIPS_SHOWN) {
      const rest = items.slice(CHIPS_SHOWN);
      const more = (this.moreEl = this.chipsEl.createEl("button", {
        cls: "vam-map-chat-chips-more",
        text: t("ui.map_chat_refs_more_0", String(rest.length)),
        attr: {
          type: "button",
          "aria-expanded": String(this.refsExpanded),
          title: rest.map(item => item.full).join("、")
        }
      }));
      more.addEventListener("click", () => {
        this.refsExpanded = !this.refsExpanded;
        this.renderChips();
        this.moreEl?.focus();
      });
      if (this.refsExpanded) for (const item of rest) item.draw(this.chipsEl);
    }
    // No context, no row: the field alone, with the short ask.
    this.chipsEl.hidden = this.chipsEl.children.length === 0;
    this.host.renderPlaceholder();
  }
  private removeButtons(): HTMLElement[] {
    return Array.from<HTMLElement>(this.chipsEl.querySelectorAll("button")).filter(button => button !== this.moreEl);
  }
  /** A removed chip took the focus with it: the button now at its place, else the one before, else the field. */
  private refocusRemove(at: number): void {
    const buttons = this.removeButtons();
    const target = buttons[at] ?? buttons[at - 1];
    if (target) target.focus();
    else this.host.inputEl().focus();
  }

  private chipLabel(chip: MapChatChip): string {
    if (chip.kind === "topic") {
      const title = this.host.topicTitle(chip.id);
      return t("ui.map_chat_ref_topic_0", title === null ? t("ui.map_chat_ref_gone") : clip(title));
    }
    if (chip.kind === "file") return t("ui.map_chat_ref_file_0", clip(baseName(chip.path)));
    return chip.path ? t("ui.map_chat_ref_snippet_0", clip(baseName(chip.path))) : t("ui.map_chat_ref_text");
  }

  /** The picture selection changed: the chip and the switch follow. */
  refreshImage(): void {
    this.renderChips();
    this.host.renderImageMode();
  }

  onDragOver(event: DragEvent): void {
    if (!event.dataTransfer) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    this.host.setDropHighlight(true);
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    this.host.setDropHighlight(false);
    const text = event.dataTransfer?.getData("text/plain") ?? "";
    if (!text.trim()) return;
    const lines = text.split(/\r?\n/).filter(line => line.trim());
    const links = lines.map(line => droppedLinkTarget(line));
    if (links.length && links.every(Boolean)) {
      const paths = links.map(link => this.host.resolveLink(link!));
      if (paths.every(Boolean)) {
        for (const path of paths) this.addFile(path!);
        return;
      }
    }
    const source = this.host.activeNotePath();
    this.addSnippet(text, source ?? "", true);
  }
  attachments(): MapChatChip[] {
    return this.chips.map(chip => ({ ...chip }));
  }
  chips: MapChatChip[] = [];
  chipsEl!: HTMLElement;
  noteChip: string | null = null;
  /** The visible note the user took off the chip; it stays off until another note is visible. */
  dismissedNote: string | null = null;
  /** The visible note may have changed: update which note the chip names and repaint the chips. */
  refreshNote(): void {
    const visible = this.host.visibleNotePath();
    if (visible && visible !== this.dismissedNote) this.dismissedNote = null;
    this.noteChip = visible && visible !== this.dismissedNote ? visible : null;
    this.renderChips();
  }
  /** Path of the visible note the next message goes with (the chip's note), or null. */
  currentNote(): string | null {
    this.refreshNote();
    return this.noteChip;
  }
  /** The "＋N 張" button of the chips, while there are more than two; the list it opens is kept open only while it is still needed. */
  private moreEl: HTMLElement | null = null;
  private refsExpanded = false;
  /** Something is selected, attached or read: the field asks how to continue instead of what to do. */
  hasContext = false;
  /** The note the user took off may come back on the chip. */
  showNoteAgain(): void {
    this.dismissedNote = null;
  }
  /** A new conversation: no references, and the visible note counts again. */
  reset(): void {
    this.chips = [];
    this.dismissedNote = null;
    this.noteChip = null;
  }
  /** The row of references, inside the message box. */
  build(box: HTMLElement): void {
    this.chipsEl = box.createDiv({
      cls: "vam-map-chat-chips",
      attr: { role: "group", "aria-label": t("ui.map_chat_references") }
    });
    this.chipsEl.hidden = true;
  }
}

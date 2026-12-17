import { type MapSession, type Action } from "./session/map-session";
import { type TopicSelection } from "./topic-selection";
import { type CardRuns } from "./card-runs";
import { type CardMarks } from "./card-marks";
import { type MapQueue } from "./map-queue";
import { type MapWrite } from "./map-write";
import { type UiParts } from "./ui-parts";
import { type MapDocument, type MapNode, clone } from "../../map-model";
import { type History } from "../../map-history";
import { type Note } from "../../repository";
import { t } from "../../i18n";
import { frontmatter, setFrontmatterKeys } from "../../core/repository-frontmatter";
import { summaryOwner, summaryTextHash } from "../../core/detail-ai-hash";
import { setIcon } from "obsidian";

/** The AI lock button of each locked card, so a repaint replaces it instead of adding a second. */
const cardAiLockButtons = new WeakMap<HTMLElement, HTMLButtonElement>();

export interface AiLockControlHost {
  session(): MapSession;
  cardRuns(): CardRuns;
  cardMarks(): CardMarks;
  selection(): TopicSelection;
  mapQueue(): MapQueue;
  mapWrite(): MapWrite;
  uiParts(): UiParts;
}

/** The AI lock of a topic: locking stops its runs and is one undo step; the card's lock button and the panel's switch. */
export class AiLockControl {
  constructor(private readonly host: AiLockControlHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get path(): string {
    return this.host.session().path;
  }
  private get notes(): Map<string, Note> {
    return this.host.session().notes;
  }
  private get history(): History<Action> {
    return this.host.session().history;
  }
  private get cardRuns(): CardRuns {
    return this.host.cardRuns();
  }
  private get cardMarks(): CardMarks {
    return this.host.cardMarks();
  }
  private get selection(): TopicSelection {
    return this.host.selection();
  }
  private get mapQueue(): MapQueue {
    return this.host.mapQueue();
  }
  private get mapWrite(): MapWrite {
    return this.host.mapWrite();
  }
  private get uiParts(): UiParts {
    return this.host.uiParts();
  }
  /**
   * Locks or unlocks the topics for AI (`ai-locked`) in one undoable step: the notes and Map.md (viewport only).
   * Locking first stops the AI runs on them; their late results are fenced at write time. Not on AIM maps.
   */
  async setAiLock(nodes: readonly MapNode[], locked: boolean): Promise<void> {
    if (!this.map) return;
    const targets = nodes.filter(
      node => !!this.notes.get(node.id) && (this.notes.get(node.id)?.aiLocked === true) !== locked
    );
    if (!targets.length) return;
    if (locked) for (const node of targets) this.cardRuns.stop(node.path);
    const viewport = clone(this.map.viewport);
    let transaction = this.mapWrite.beginMapTransaction();
    for (const target of targets)
      transaction = transaction.rewriteNote(target.path, (path, _attachment, scoped) =>
        scoped.writeAiLocked(path, locked)
      );
    const entry = await transaction
      .editMap(this.path, map => {
        map.viewport = clone(viewport);
      })
      .commit({ deferRebuild: true, label: t("ui.ai_lock") });
    this.history.push(entry);
    await this.mapWrite.refreshAfterSavedChange();
  }
  /**
   * Removes the 「初步」 mark of the topics that have it, in one undoable step. The summary stays; one the AI wrote gets its
   * `summary-text-hash` so the next 深摘要 still replaces it. Locked cards too: this is the user's own action.
   */
  async clearResearchOutline(nodes: readonly MapNode[]): Promise<void> {
    if (!this.map) return;
    const targets = nodes.filter(node => this.notes.get(node.id)?.researchOutline === true);
    if (!targets.length) return;
    const viewport = clone(this.map.viewport);
    let transaction = this.mapWrite.beginMapTransaction();
    for (const target of targets) {
      const note = this.notes.get(target.id);
      const owner = note ? summaryOwner(note) : "none";
      const hash = note && (owner === "unknown" || owner === "ai") ? summaryTextHash(note.summary) : null;
      transaction = transaction.rewriteNote(target.path, async (path, _attachment, scoped) => {
        await scoped.app.vault.process(scoped.file(path), content =>
          frontmatter(content)["research-outline"] !== true
            ? content
            : setFrontmatterKeys(content, { "research-outline": null, ...(hash ? { "summary-text-hash": hash } : {}) })
        );
      });
    }
    const entry = await transaction
      .editMap(this.path, map => {
        map.viewport = clone(viewport);
      })
      .commit({ deferRebuild: true, label: t("ui.research_outline_remove") });
    this.history.push(entry);
    await this.mapWrite.refreshAfterSavedChange();
  }
  /** The AI lock switch of the topic panel: one `aria-pressed` button, pressed while the topic is locked. */
  /**
   * The AI lock of the card settings: a locked card says so in a pill beside the title (`heading`) with Unlock next to it;
   * an unlocked card offers Lock inside "More" (`panel`).
   */
  renderAiLockSection(panel: HTMLElement, node: MapNode, heading: HTMLElement): void {
    if (!this.map || this.selection.state.multiSelectMode) return;
    const pill = heading.createSpan({ cls: "vam-card-lock-pill", attr: { role: "status", "aria-live": "polite" } });
    const section = panel.createDiv("vam-inspector-section vam-ai-lock-section");
    // The metadata cache may lag behind the write, so the state after a click is tracked here.
    let locked = this.notes.get(node.id)?.aiLocked === true;
    const toggle = (): void => {
      this.mapQueue.enqueue(async () => {
        await this.setAiLock([node], !locked);
        locked = !locked;
        paint(true);
      });
    };
    const paint = (focus = false): void => {
      pill.empty();
      section.empty();
      pill.hidden = !locked;
      section.hidden = locked;
      if (locked) {
        pill.createSpan({ text: t("ui.card_settings_locked") });
        const unlock = pill.createEl("button", { text: t("ui.card_settings_unlock"), cls: "vam-card-lock-unlock" });
        unlock.type = "button";
        unlock.addEventListener("click", toggle);
        if (focus) unlock.focus();
        return;
      }
      section.createEl("strong", { text: t("ui.ai_lock"), cls: "vam-topic-tree-heading vam-section-heading" });
      const lock = this.uiParts.button(section, t("ui.ai_lock_toggle"), toggle);
      lock.addClass("vam-card-lock-button");
      section.createEl("p", { cls: "vam-hint vam-ai-lock-hint", text: t("ui.ai_lock_hint") });
      if (focus) lock.focus();
    };
    paint();
  }
  /**
   * A locked card shows a lock button in its header (a click unlocks) and says "locked" in its accessible name. Safe to
   * call again on the same card: the old button goes first.
   */
  paintAiLock(card: HTMLElement, header: HTMLElement, node: MapNode): void {
    const old = cardAiLockButtons.get(card);
    if (old) {
      old.remove();
      cardAiLockButtons.delete(card);
      delete card.dataset.aiLocked;
    }
    const locked = this.notes.get(node.id)?.aiLocked === true;
    // The lock button shows only while the card is locked.
    if (!this.map || !locked) return;
    card.dataset.aiLocked = "true";
    const button = header.createEl("button", { cls: "vam-card-ai-lock" });
    cardAiLockButtons.set(card, button);
    button.type = "button";
    setIcon(button, "lock");
    // Locked says so in words next to the icon, never by a dimmed card alone (V3.3 P1.2).
    button.createSpan({ cls: "vam-card-ai-lock-label", text: t("ui.card_state_locked") });
    button.tabIndex = -1;
    const name = t("ui.ai_unlock_card");
    button.setAttr("aria-label", name);
    button.setAttr("title", name);
    button.setAttr("aria-pressed", "true");
    button.addEventListener("pointerdown", event => event.stopPropagation());
    button.addEventListener("dblclick", event => event.stopPropagation());
    button.addEventListener("click", event => {
      event.stopPropagation();
      event.preventDefault();
      this.mapQueue.enqueue(() => this.setAiLock([node], false));
    });
    const named = this.cardMarks.cardName(card);
    if (named && !named.includes(t("ui.ai_locked_state")))
      this.cardMarks.labelCard(card, t("ui.topic_card_label_0_1", named, t("ui.ai_locked_state")));
  }
}

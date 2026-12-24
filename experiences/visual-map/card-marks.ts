import { Menu, setIcon } from "obsidian";
import type VisualAgentMapPlugin from "../../main";
import { t } from "../../i18n";
import { type MapDocument, type MapNode } from "../../map-model";
import { markerLabelKey, readTopicMarkers, markerSymbol, type TopicMarker } from "../../topic-markers";
import { TOPIC_COLORS, TOPIC_STYLES, colorLabelKey, styleLabelKey, type TopicStyle } from "../../topic-colors";
import { type Note } from "../../repository";
import { anchorRelationsForTopic } from "./canvas-items";
import { type CardTaskContext } from "./card-task-context";
import { sessionFor } from "./clipboard-session";
import { type MapCanvas } from "./map-canvas";
import { type MapSession } from "./session/map-session";
import { PROOF_TAGS, type ManualReason, type TreeProofControl } from "./tree-proof-control";
import { type ChangeWhy } from "./tree-changes";
import { type ClosedHintsStore, closeHints, hintKey, hintsClosed, reopenHints } from "../../core/closed-hints";
import { shownUnsourced, unsourcedHash } from "../../core/research-unsourced";
import { paintCardDepth } from "./card-depth";
import { paintCardTrust } from "./card-trust";
import { justDoneOf } from "./just-done";
import { openTagMenu, pressable, type TagStep } from "./tag-menu";
import { type AiLockControl } from "./ai-lock-control";
import { type CardAi } from "./card-ai";
import { type ResearchBar } from "./research-bar";
import { type CardRuns } from "./card-runs";
import { type TreeAlignment } from "./tree-alignment";
/** Why a card the proofread keeps as it is is marked "needs you" (or "locked" for an AI-locked note). */
const MANUAL_WHY = {
  locked: "ui.tree_change_manual_why_locked",
  calc: "ui.tree_change_manual_why_calc",
  source: "ui.tree_change_manual_why_source",
  refused: "ui.tree_change_manual_why_refused",
  own: "ui.tree_change_manual_why_own"
} as const;
/** What to do about a tag 全部校對 leaves on a card. */
const PROOF_NEXT = { answer: "ui.tree_proof_next_answer", outdated: "ui.tree_proof_next_outdated" } as const;
/** Unique ids for the hidden card labels; any view may render a card. */
let cardLabelSequence = 0;
const cardLabels = new WeakMap<HTMLElement, HTMLElement>();
/** The extra accessible-name part of a card that is waiting to be moved by a paste ("cut"). */
const cardCutLabels = new WeakMap<HTMLElement, HTMLElement>();
/** The toolbar's closing cell (link count, model name), made on first use; its place is kept by the caller. */
export const toolsMetaCells = new WeakMap<HTMLElement, HTMLElement>();
export function toolsMeta(tools: HTMLElement): HTMLElement {
  let meta = toolsMetaCells.get(tools);
  if (!meta) {
    meta = tools.createDiv("vam-node-tools-meta");
    toolsMetaCells.set(tools, meta);
  }
  return meta;
}
/** The marker row drawn in each card header, so a refresh can replace it. */
const cardMarkerRows = new WeakMap<HTMLElement, HTMLElement>();
/** The image-relations mark of a card, kept by reference so a repaint removes it without querying the card's DOM. */
const cardImageRelationMarks = new WeakMap<HTMLElement, HTMLElement>();
/** The key of a card's 查不到來源 tag: it comes back when a new text is marked. */
const unsourcedKey = (id: string, note: Note | undefined): string =>
  hintKey("unsourced", id, note ? unsourcedHash(note) : "");
/** How many claims have no source, or undefined: no mark, or its tag was put away. */
export function unsourcedOnCard(plugin: ClosedHintsStore, id: string, note: Note | undefined): number | undefined {
  const count = shownUnsourced(note);
  return count === undefined || hintsClosed(plugin, [unsourcedKey(id, note)]) ? undefined : count;
}
/** 格式未達要求: the parts the note style asks for that the text does not have. Put away, it comes back with another text or another lack. */
const formatKey = (id: string, note: Note): string =>
  hintKey("format", id, note.summary, note.detail, ...(note.detailFormatIssues ?? []));
/** A tag that can be put away, as it stands on one card. */
type AwayMark = "affected" | "changed" | "answer" | "outdated" | "unsourced" | "format";
const whyUnsourced = (count: number): string =>
  count ? t("ui.proof_unverified_0", count) : t("ui.unsourced_no_sources");
/** What a press on a mark above a card opens, for the views that draw that mark again (逐層看). */
const tagMenus = new WeakMap<Element, (at: HTMLElement) => void>();
export const pressTag = (tag: Element): ((at: HTMLElement) => void) | undefined => tagMenus.get(tag);
/** What the card marks need from the map view. */
interface ShownChanges {
  changed: Set<string>;
  affected: Set<string>;
  why?: ReadonlyMap<string, ChangeWhy>;
}
export interface CardMarksHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  cardContext(): CardTaskContext;
  treeProof(): TreeProofControl;
  mapCanvas(): MapCanvas;
  /** The controls the map already has for what the menu of a tag offers. */
  view(): {
    render(): void;
    openDetails(node: MapNode): void;
    readonly treeAlignment: TreeAlignment;
    readonly edgeLayer: { shownChanges(): ShownChanges };
    /** `openPicker` opens 完整研究 with these cards ticked; nothing runs before the user starts it there. */
    readonly researchStatus: { readonly trust: { openPicker(ids: readonly string[]): unknown } };
    readonly topicChatWindows: { readonly cardAi: CardAi };
    readonly aiLockControl: AiLockControl;
    readonly cardRuns: CardRuns;
    readonly researchBar: ResearchBar;
  };
}

/** The marks a card carries beside its title, and the parts they add to its accessible name. */
export class CardMarks {
  constructor(private readonly host: CardMarksHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get path(): string {
    return this.host.session().path;
  }
  private get notes(): Map<string, Note> {
    return this.host.session().notes;
  }
  private get treeProof(): TreeProofControl {
    return this.host.treeProof();
  }
  /** The markers to show for a topic: only whitelisted ids, in the fixed order (an AIM card shows them too). */
  markersOf(id: string): TopicMarker[] {
    const raw = this.notes.get(id)?.markers;
    return raw ? readTopicMarkers({ "topic-markers": raw }) : [];
  }
  /** "Markers: Done, Star" in the language of the UI, or "" when the topic has none. */
  private markersText(markers: readonly TopicMarker[]): string {
    return markers.length
      ? t("share.viewer_markers_0", markers.map(id => t(markerLabelKey(id))).join(t("ui.list_separator")))
      : "";
  }
  /** The marks of the paint pass that is running (read once for all its cards), or null outside one. */
  private paintMarks: ShownChanges | null = null;
  /** Runs a loop that paints cards with the marks read once: each card would otherwise rebuild the basis and the key to read them. */
  withPaintMarks(paint: () => void): void {
    this.paintMarks = this.host.view().edgeLayer.shownChanges();
    try {
      paint();
    } finally {
      this.paintMarks = null;
    }
    this.paintJustDone();
  }
  /** The glow of the cards a research has just written, on all the cards drawn now. */
  paintJustDone(): void {
    const { map, notes } = this.host.session();
    if (map) justDoneOf(this.host.plugin()).paint(map.id, map.nodes, notes, this.host.mapCanvas().cardEls);
  }
  /**
   * Draws the marker symbols in the card header (aria-hidden: decoration) and adds their names to the card's accessible
   * name. Safe to call again: the old symbols and the old name part are replaced.
   */
  /**
   * "N image relations" at the foot of a topic card: a map-pin icon and muted text, only when an anchor of some annotated
   * image is related to the topic (and never on an AIM map). The text is a count, so it is plain text and nothing else.
   */
  paintCardImageRelations(card: HTMLElement, id: string): void {
    cardImageRelationMarks.get(card)?.remove();
    cardImageRelationMarks.delete(card);
    if (!this.map || !this.host.cardContext().relationsEnabled()) return;
    const count = anchorRelationsForTopic(this.map.canvasItems ?? [], id).length;
    if (!count) return;
    const text = t("ui.card_image_relations_0", count),
      mark = card.createDiv({ cls: "vam-image-relations-mark" });
    cardImageRelationMarks.set(card, mark);
    mark.setAttr("aria-label", text);
    const icon = mark.createSpan({ cls: "vam-image-relations-mark-icon" });
    icon.setAttr("aria-hidden", "true");
    setIcon(icon, "map-pin");
    mark.createSpan({ cls: "vam-image-relations-mark-text", text });
  }
  paintCardMarkers(card: HTMLElement, header: HTMLElement, id: string): void {
    const old = cardMarkerRows.get(card);
    cardMarkerRows.delete(card);
    const markers = this.markersOf(id),
      text = this.markersText(markers),
      previous = card.dataset.markerText ?? "";
    let named = cardLabels.get(card)?.textContent;
    if (named && previous && named.includes(previous)) {
      const stripped = named.replace(t("ui.topic_card_label_0_1", "", previous), "");
      named = stripped === named ? named.replace(previous, "") : stripped;
    }
    if (markers.length) {
      // After the type tag on a first draw; a redraw puts the new row where the old one was.
      const kindTag = old ? null : header.querySelector(".vam-hypothesis-tag");
      const row = header.createSpan("vam-card-markers vam-hypothesis-tag");
      if (old) old.replaceWith(row);
      else if (kindTag) kindTag.after(row);
      row.setAttr("aria-hidden", "true");
      cardMarkerRows.set(card, row);
      for (const marker of markers) {
        const mark = row.createSpan({ cls: "vam-marker", text: markerSymbol(marker) });
        mark.dataset.marker = marker;
      }
      card.dataset.markerText = text;
    } else {
      old?.remove();
      delete card.dataset.markerText;
    }
    if (named) this.labelCard(card, text ? t("ui.topic_card_label_0_1", named, text) : named);
  }
  /**
   * 受影響 (and why a card is left as it is): a pill above the card (aria-hidden); 有變動 draws nothing. Why, and what to do, is `data-change-why`: the preview beside the card says it. The same words are in the card's accessible name, replaced in place on a
   * redraw. An affected card also gets the yellow look through `data-tree-change`. Nothing shows while a whole-map run goes.
   * Later tags (校對中, 已校對, 答案已改變, 可能過時) are added to `tags` here.
   */
  paintTreeTag(card: HTMLElement, id: string): void {
    // 可信度: kept as `data-trust` for the card's frame; set here because every card paint, first or in place, comes through this call.
    paintCardTrust(card, this.notes.get(id));
    paintCardDepth(card, this.notes.get(id));
    card.querySelector(":scope > .vam-change-tag")?.remove();
    delete card.dataset.changeWhy;
    const previous = card.dataset.treeChangeText ?? "";
    let named = cardLabels.get(card)?.textContent;
    if (named && previous && named.includes(previous)) {
      const stripped = named.replace(t("ui.topic_card_label_0_1", "", previous), "");
      named = stripped === named ? named.replace(previous, "") : stripped;
    }
    card.querySelector(":scope > .vam-proof-tag")?.remove();
    const proofMark = this.proofMarkOf(id);
    const tab = this.host.view().cardRuns.tabState(id);
    if (proofMark === "answer" || proofMark === "outdated") {
      const why = t(PROOF_NEXT[proofMark]);
      this.pressTag(card, `vam-proof-tag is-${proofMark}`, t(PROOF_TAGS[proofMark]), why, () => [
        ...this.proofSteps(id, proofMark === "outdated"),
        ...this.putAway(id, proofMark, t(PROOF_TAGS[proofMark]))
      ]);
    } else if (proofMark)
      card.createSpan({
        cls: `vam-proof-tag is-${proofMark}`,
        text: t(PROOF_TAGS[proofMark])
      });
    // 全部研究大綱: the cards it writes now.
    else if (tab === "writing")
      card.createSpan({
        cls: "vam-proof-tag is-checking",
        text: t(this.treeProof.levels.plainRunning ? "ui.plain_tag_writing" : "ui.research_outline_tag_writing")
      });
    else if (tab === "queued") card.createSpan({ cls: "vam-proof-tag", text: t("ui.research_outline_tag_queued") });
    // 查不到來源: a press says why and what to do, or puts the tag away (可信度 stays 低). While the text is what the proofread of its 完整研究 judged.
    const unsourced = proofMark || tab ? undefined : this.unsourcedOf(id);
    const unsourcedWhy = unsourced === undefined ? "" : whyUnsourced(unsourced);
    const unsourcedText = unsourcedWhy && `${t("ui.unsourced_tag")}：${unsourcedWhy}`;
    if (unsourcedWhy) {
      const tag = card.createEl("button", {
        cls: "vam-proof-tag is-unsourced",
        text: t("ui.unsourced_tag"),
        attr: { type: "button", "aria-haspopup": "menu", "aria-label": unsourcedText }
      });
      pressable(tag, at => this.openUnsourced(id, at, unsourcedWhy));
      tagMenus.set(tag, at => this.openUnsourced(id, at, unsourcedWhy));
    }
    // 答案已改變 / 可能過時: the preview says what to do about it, as 有變動 does.
    const proofNext = proofMark === "answer" || proofMark === "outdated" ? t(PROOF_NEXT[proofMark]) : "";
    const { changed, affected, why } = this.paintMarks ?? this.host.view().edgeLayer.shownChanges();
    const kind = changed.has(id) ? "changed" : affected.has(id) ? "affected" : null;
    if (kind) {
      // A card the proofread keeps as it is every time says so instead: nothing it does would clear "changed" or "affected".
      const manual = this.manualReasonOf(id);
      const label = t(this.changeLabel(id, kind));
      const reason = manual || !why?.get(id) ? null : this.changeReason(why.get(id) as ChangeWhy);
      const lines = manual
        ? [t(MANUAL_WHY[manual]), t(manual === "locked" ? "ui.tree_change_next_unlock" : "ui.tree_change_next_edit")]
        : reason
          ? [reason.why, reason.next]
          : proofNext
            ? [proofNext]
            : [];
      const text = [lines.length ? `${label}：${lines.join("。")}` : label, unsourcedText]
        .filter(Boolean)
        .join(t("ui.list_separator"));
      card.dataset.treeChange = kind;
      card.dataset.treeChangeText = text;
      // 有變動 alone draws no pill (owner 2026-12-23: too loud): the preview, by mouse or keyboard, says why.
      if (manual || kind === "affected")
        this.pressTag(card, `vam-change-tag is-${kind}`, label, lines[0] ?? label, () => [
          ...(manual ? this.proofSteps(id, false) : this.changeSteps(id, reason?.target)),
          ...this.putAway(id, kind, label)
        ]);
      if (lines.length) card.dataset.changeWhy = lines.join("\n");
      if (named) this.labelCard(card, t("ui.topic_card_label_0_1", named, text));
    } else {
      delete card.dataset.treeChange;
      const text = proofMark && proofNext ? `${t(PROOF_TAGS[proofMark])}：${proofNext}` : unsourcedText;
      if (proofNext) card.dataset.changeWhy = proofNext;
      if (text) card.dataset.treeChangeText = text;
      else delete card.dataset.treeChangeText;
      if (named) this.labelCard(card, text ? t("ui.topic_card_label_0_1", named, text) : named);
    }
    this.paintFormat(card, id);
  }
  /** What the tag of a changed or affected card says. */
  private changeLabel(id: string, kind: "changed" | "affected") {
    const manual = this.manualReasonOf(id);
    if (manual) return manual === "locked" ? "ui.tree_change_locked" : "ui.tree_change_manual";
    return kind === "changed" ? "ui.tree_change_changed" : "ui.tree_change_affected";
  }
  /** 格式未達要求, where no other tag stands: what is missing, and what to do. It tells something about the text, so it does not look like a failure. */
  private paintFormat(card: HTMLElement, id: string): void {
    const lacks = this.formatOf(id);
    if (!lacks || card.querySelector(":scope > :is(.vam-change-tag, .vam-proof-tag)")) return;
    const label = t("ui.detail_format_unmet");
    this.pressTag(card, "vam-proof-tag is-format", label, lacks.join(t("ui.list_separator")), () => [
      { title: t("ui.card_menu_open_note"), icon: "file-text", run: () => this.openCard(id) },
      ...this.researchSteps("format", id, `${t("ui.run_left_again")}…`),
      ...this.putAway(id, "format", label)
    ]);
  }
  private formatOf(id: string): string[] | undefined {
    const note = this.notes.get(id);
    if (!note?.detailFormatIssues?.length) return undefined;
    return hintsClosed(this.host.plugin(), [formatKey(id, note)]) ? undefined : note.detailFormatIssues;
  }
  private unsourcedOf(id: string): number | undefined {
    return unsourcedOnCard(this.host.plugin(), id, this.notes.get(id));
  }
  /** The rows of a card's menu that name its tags that were put away; a press shows the tag again. */
  addPutAwayTag(menu: Menu, id: string): void {
    const node = this.nodeOf(id);
    if (node) this.treeProof.refit.addOfferRow(menu, node);
    const alignment = this.host.view().treeAlignment;
    const { changed, affected } = alignment.treeChanges();
    const mark = this.map ? this.treeProof.tagOf(id) : undefined;
    const note = this.notes.get(id);
    const count = shownUnsourced(note);
    const marks: Array<[AwayMark, string]> = [
      ...(mark === "answer" || mark === "outdated" ? [[mark, t(PROOF_TAGS[mark])] as [AwayMark, string]] : []),
      ...(affected.has(id) ? [["affected", t("ui.tree_change_affected")] as [AwayMark, string]] : []),
      ...(changed.has(id) ? [["changed", t("ui.tree_change_changed")] as [AwayMark, string]] : []),
      ...(count !== undefined ? [["unsourced", t("ui.unsourced_tag")] as [AwayMark, string]] : []),
      ...(note?.detailFormatIssues?.length ? [["format", t("ui.detail_format_unmet")] as [AwayMark, string]] : [])
    ];
    const again = (title: string, hints: readonly string[]): void =>
      void menu.addItem(item =>
        item
          .setTitle(title)
          .setIcon("tag")
          .onClick(() => {
            reopenHints(this.host.plugin(), hints);
            this.host.view().render();
          })
      );
    for (const [key, title] of marks) {
      const hint = this.hintOf(id, key);
      if (!hintsClosed(this.host.plugin(), [hint])) continue;
      again(key === "unsourced" ? `${title}：${whyUnsourced(count ?? 0)}` : title, [hint]);
      const away = this.awayOf(key);
      if (away.length > 1) again(t("ui.tag_show_all_0_1", away.length, title), away);
    }
  }
  /** Names a tag by what it says, so one that was put away comes back when that changes. */
  private hintOf(id: string, mark: AwayMark): string {
    const note = this.notes.get(id);
    if (mark === "unsourced") return unsourcedKey(id, note);
    if (mark === "format") return note ? formatKey(id, note) : "";
    return this.host.view().treeAlignment.changeHint(id, mark);
  }
  /** The hints of all tags of this kind on the map that were put away. */
  private awayOf(mark: AwayMark): string[] {
    const { changed, affected } = this.host.view().treeAlignment.treeChanges();
    const has = (id: string): boolean => {
      if (mark === "changed") return changed.has(id);
      if (mark === "affected") return affected.has(id);
      if (mark === "unsourced") return shownUnsourced(this.notes.get(id)) !== undefined;
      if (mark === "format") return !!this.notes.get(id)?.detailFormatIssues?.length;
      return this.treeProof.tagOf(id) === mark;
    };
    return (this.map?.nodes ?? [])
      .filter(({ id }) => has(id))
      .map(({ id }) => this.hintOf(id, mark))
      .filter(hint => hintsClosed(this.host.plugin(), [hint]));
  }
  /** Every card of the map that shows this tag now, those in folded branches too. `label` tells 受影響 from 需人工, which stand in the same place. */
  private sameTags(mark: AwayMark, label: string): Array<[string, AwayMark]> {
    const { changed, affected } = this.host.view().edgeLayer.shownChanges();
    return (this.map?.nodes ?? []).flatMap(({ id }): Array<[string, AwayMark]> => {
      if (mark === "unsourced") return this.unsourcedOf(id) === undefined ? [] : [[id, mark]];
      if (mark === "format") return this.formatOf(id) ? [[id, mark]] : [];
      if (mark === "answer" || mark === "outdated") return this.proofMarkOf(id) === mark ? [[id, mark]] : [];
      const kind = changed.has(id) ? "changed" : affected.has(id) ? "affected" : null;
      return kind && t(this.changeLabel(id, kind)) === label ? [[id, kind]] : [];
    });
  }
  /** 完整研究 with this card ticked, and with all cards that have the same tag: its window says what it takes before anything runs. */
  private researchSteps(mark: "unsourced" | "format", id: string, title: string): TagStep[] {
    const { trust } = this.host.view().researchStatus;
    const all = this.sameTags(mark, "").map(([other]) => other);
    const step = (text: string, ids: readonly string[]): TagStep => ({
      title: text,
      icon: "search",
      run: () => void trust.openPicker(ids)
    });
    return [step(title, [id]), ...(all.length > 1 ? [step(t("ui.tag_again_all_0", all.length), all)] : [])];
  }
  private openUnsourced(id: string, at: HTMLElement, why: string): void {
    openTagMenu(at, why, [
      ...this.researchSteps("unsourced", id, t("ui.unsourced_again")),
      ...this.putAway(id, "unsourced", t("ui.unsourced_tag"))
    ]);
  }
  /** Draws a tag above the card that opens its menu, here and where 逐層看 draws it again. */
  private pressTag(card: HTMLElement, cls: string, text: string, why: string, steps: () => TagStep[]): void {
    const attr = { type: "button", "aria-haspopup": "menu", "aria-label": why === text ? text : `${text}：${why}` };
    const tag = card.createEl("button", { cls, text, attr });
    const open = (at: HTMLElement): void => openTagMenu(at, why, steps());
    pressable(tag, open);
    tagMenus.set(tag, open);
  }
  /** The proofread's mark of a card, unless it was put away. */
  private proofMarkOf(id: string): keyof typeof PROOF_TAGS | undefined {
    const mark = this.treeProof.tagOf(id);
    if (mark !== "answer" && mark !== "outdated") return mark;
    return hintsClosed(this.host.plugin(), [this.host.view().treeAlignment.changeHint(id, mark)]) ? undefined : mark;
  }
  private nodeOf(id: string): MapNode | undefined {
    return this.map?.nodes.find(item => item.id === id);
  }
  private openCard(id: string): void {
    const node = this.nodeOf(id);
    if (node) this.host.view().openDetails(node);
  }
  /** A card to look at yourself: open it, or let AI change it again. */
  private proofSteps(id: string, again: boolean): TagStep[] {
    const view = this.host.view();
    const node = this.nodeOf(id);
    const locked = !!node && this.notes.get(id)?.aiLocked === true;
    return [
      { title: t("ui.card_menu_open_note"), icon: "file-text", run: () => this.openCard(id) },
      ...(locked
        ? [
            {
              title: t("ui.ai_unlock_selected"),
              icon: "lock-open",
              run: () => void view.aiLockControl.setAiLock([node], false)
            }
          ]
        : []),
      ...(again && !locked ? this.proofAll() : [])
    ];
  }
  /** A card whose basis changed: integrate the card that has not seen it, or proofread the tree. */
  private changeSteps(id: string, target = id): TagStep[] {
    const view = this.host.view();
    const node = this.nodeOf(target);
    const integrate = node && view.topicChatWindows.cardAi.integrateStep(node);
    const name = target === id ? "" : `：${this.titleOf(target)}`;
    return [
      ...(integrate ? [{ ...integrate, title: `${integrate.title}${name}` }] : []),
      ...this.proofAll(),
      { title: t("ui.card_menu_open_note"), icon: "file-text", run: () => this.openCard(id) }
    ];
  }
  /** 全部校對: opens its choice of trees; nothing runs before the user starts it there. */
  private proofAll(): TagStep[] {
    const bar = this.host.view().researchBar;
    if (!bar.proofOffered()) return [];
    return [{ title: `${t("ui.tree_proof_all")}…`, icon: "check-check", run: () => bar.chooseProof() }];
  }
  /** Puts a tag away until the card, or what it is built on, changes again: this one, or all that say the same. No AI. */
  private putAway(id: string, mark: AwayMark, label: string): TagStep[] {
    const step = (title: string, icon: string, tags: ReadonlyArray<[string, AwayMark]>): TagStep => ({
      title,
      icon,
      run: () => {
        closeHints(
          this.host.plugin(),
          tags.map(([card, kind]) => this.hintOf(card, kind))
        );
        this.host.view().render();
      }
    });
    const all = this.sameTags(mark, label);
    return [
      step(t("ui.unsourced_close"), "x", [[id, mark]]),
      ...(all.length > 1 ? [step(t("ui.tag_close_all_0_1", all.length, label), "list-x", all)] : [])
    ];
  }
  /** The 深摘要 run: the research paint reads how far it is. */
  get outlineLevels(): Pick<TreeProofControl["levels"], "outlineProgress"> {
    return this.treeProof.levels;
  }
  /** "locked" for an AI-locked note; otherwise the reason the last 全部校對 on this map left the card as it is, or null. */
  private manualReasonOf(id: string): "locked" | ManualReason | null {
    if (this.notes.get(id)?.aiLocked) return "locked";
    return this.treeProof.manualReasonOf(id);
  }
  /** The title a change reason names a card by; a card with no title is left out. */
  private titleOf(id: string): string {
    return (this.notes.get(id)?.title ?? "").trim();
  }
  /** Why a card is marked and what to do about it, in two short sentences. */
  private changeReason(why: ChangeWhy): { why: string; next: string; target?: string } {
    const names = (ids: readonly string[]): string[] => ids.map(id => this.titleOf(id)).filter(Boolean);
    const list = (
      ids: readonly string[],
      one: (name: string) => string,
      more: (name: string, count: number) => string
    ): string => {
      const [first] = names(ids);
      return !first ? "" : ids.length > 1 ? more(first, ids.length) : one(first);
    };
    const proof = t("ui.tree_change_next_proof");
    if (why.kind === "changed") {
      const [user] = names(why.unseenBy);
      const reason = why.own
        ? t("ui.tree_change_why_own")
        : list(
            why.unseenBy,
            name => t("ui.tree_change_why_unseen_0", name),
            (name, count) => t("ui.tree_change_why_unseen_0_1", name, count)
          );
      const target = why.unseenBy.find(id => this.titleOf(id));
      return {
        why: reason,
        next: user ? t("ui.tree_change_next_synthesize_0", user) : proof,
        ...(target && { target })
      };
    }
    const [below] = names(why.below);
    const reason = list(
      why.below,
      name => t("ui.tree_change_why_below_0", name),
      (name, count) => t("ui.tree_change_why_below_0_1", name, count)
    );
    const target = why.viaChanged ? undefined : why.below.find(id => this.titleOf(id));
    return {
      ...(target && { target }),
      why: reason || t("ui.tree_change_why_basis"),
      next: why.viaChanged || !below ? t("ui.tree_change_next_self") : t("ui.tree_change_next_below_0", below)
    };
  }
  /**
   * Sets `data-topic-color` (only a whitelisted id; the value is never copied from the note as it is) and adds "Color: Red"
   * to the card's accessible name, like the marker and model parts: the old part is taken out first, so a redraw replaces
   * it in place and never doubles it. An AIM card has its own look and shows no topic colour. Safe to call again.
   */
  paintCardColor(card: HTMLElement, note: Note | undefined): void {
    const previous = card.dataset.colorText ?? "";
    let named = cardLabels.get(card)?.textContent;
    if (named && previous && named.includes(previous)) {
      const stripped = named.replace(t("ui.topic_card_label_0_1", "", previous), "");
      named = stripped === named ? named.replace(previous, "") : stripped;
    }
    const id = TOPIC_COLORS.find(color => color === note?.color);
    if (id) {
      const text = t("share.viewer_color_0", t(colorLabelKey(id)));
      card.dataset.topicColor = id;
      card.dataset.colorText = text;
      if (named) this.labelCard(card, t("ui.topic_card_label_0_1", named, text));
    } else {
      delete card.dataset.topicColor;
      delete card.dataset.colorText;
      if (named) this.labelCard(card, named);
    }
  }
  /**
   * Sets the whitelisted `data-topic-style-*` attributes (bold, size small or large, border thick) and adds "Style: Bold, ..."
   * to the card's accessible name, replacing the old part in place so a redraw never doubles it. Only whitelisted tokens
   * are written, never the note's own text. An AIM card shows no topic style. Safe to call again.
   */
  paintCardStyle(card: HTMLElement, note: Note | undefined): void {
    const previous = card.dataset.styleText ?? "";
    let named = cardLabels.get(card)?.textContent;
    if (named && previous && named.includes(previous)) {
      const stripped = named.replace(t("ui.topic_card_label_0_1", "", previous), "");
      named = stripped === named ? named.replace(previous, "") : stripped;
    }
    const ids = TOPIC_STYLES.filter(id => note?.style?.includes(id));
    const flag = (name: "topicStyleBold" | "topicStyleBorder", value: string | undefined): void => {
      if (value) card.dataset[name] = value;
      else delete card.dataset[name];
    };
    flag("topicStyleBold", ids.includes("bold") ? "true" : undefined);
    flag("topicStyleBorder", ids.includes("border-thick") ? "thick" : undefined);
    const size = ids.includes("text-small") ? "small" : ids.includes("text-large") ? "large" : undefined;
    if (size) card.dataset.topicStyleSize = size;
    else delete card.dataset.topicStyleSize;
    if (ids.length) {
      const text = t("ui.topic_style_aria_0", ids.map(id => t(styleLabelKey(id))).join(", "));
      card.dataset.styleText = text;
      if (named) this.labelCard(card, t("ui.topic_card_label_0_1", named, text));
    } else {
      delete card.dataset.styleText;
      if (named) this.labelCard(card, named);
    }
  }
  /** Names a card for assistive tech without Obsidian showing `aria-label` as a hover tooltip beside the preview. */
  labelCard(card: HTMLElement, text: string): void {
    let label = cardLabels.get(card);
    if (!label) {
      label = card.createSpan({ cls: "vam-card-label" });
      label.id = `vam-card-label-${++cardLabelSequence}`;
      cardLabels.set(card, label);
    }
    label.textContent = text;
    const cut = cardCutLabels.get(card);
    card.setAttr("aria-labelledby", cut ? `${label.id} ${cut.id}` : label.id);
  }
  /** The accessible name a card has now (without the cut part), or undefined before its first label. */
  cardName(card: HTMLElement): string | undefined {
    return cardLabels.get(card)?.textContent ?? undefined;
  }
  /** Marks or unmarks a card as cut: a dashed outline and a hidden "Cut" part of its accessible name. */
  paintCut(card: HTMLElement, id: string, cut = this.cutIds().has(id)): void {
    const existing = cardCutLabels.get(card);
    if (cut && !existing) {
      card.addClass("is-cut");
      const part = card.createSpan({ cls: "vam-card-label", text: t("ui.clipboard_cut_mark") });
      part.id = `vam-card-cut-${++cardLabelSequence}`;
      cardCutLabels.set(card, part);
      const label = cardLabels.get(card);
      if (label) card.setAttr("aria-labelledby", `${label.id} ${part.id}`);
    } else if (!cut && existing) {
      card.removeClass("is-cut");
      existing.remove();
      cardCutLabels.delete(card);
      const label = cardLabels.get(card);
      if (label) card.setAttr("aria-labelledby", label.id);
    }
  }
  /** The topics of a pending cut that belongs to this map. */
  cutIds(): Set<string> {
    const record = sessionFor(this.host.plugin()).get();
    return record?.mode === "cut" && record.sourceMapPath === this.path ? new Set(record.nodeIds) : new Set();
  }
  paintCutMarks(): void {
    const cut = this.cutIds();
    for (const [id, card] of this.host.mapCanvas().cardEls) this.paintCut(card, id, cut.has(id));
  }
  /** The styles a topic note shows now (whitelisted tokens only). */
  styleOf(id: string): TopicStyle[] {
    return TOPIC_STYLES.filter(style => this.notes.get(id)?.style?.includes(style));
  }
}

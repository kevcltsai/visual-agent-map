import { Modal, Notice, type App } from "obsidian";
import type { ReferenceGroup } from "../../ai/reference-materials";
import { withoutBookTrees } from "../../core/book-tree";
import { trustLevel, type TrustLevel } from "../../core/card-trust";
import { isPureAiDetail, summaryOwner } from "../../core/detail-ai-hash";
import type { OpenReason, ResearchProofOutcome } from "../../core/steps/research-proof/outcome";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import type { MapDocument, MapNode } from "../../map-model";
import type { Note } from "../../repository";
import { actionStatus, modalActions } from "../../ui/modals/action-bar";
import { errorNotice } from "./note-style-picker";
import { bookTokensNumber } from "./book-tokens-text";
import { TrustInfoModal, trustSample } from "./card-trust";
import type { CardTaskContext } from "./card-task-context";
import type { ChatWorkTopic } from "./map-chat-chain-run";
import type { MultiResearch } from "./multi-research";
import type { NoteLoading } from "./note-loading";
import type { RunAvailability } from "./run-availability";
import type { MapSession } from "./session/map-session";
import type { TopicSelection } from "./topic-selection";
import type { UiParts } from "./ui-parts";
import { backgroundResultNotice } from "../../ui/background-run";

/**
 * Tokens one card's 完整研究 takes, input (cached input included) and output: a range that holds every live run measured so far
 * (vam-ai-team): 78k to 141k a card (assets/leon/2026-12-22-number-coverage-live), 100k to 158k (assets/felix/
 * 2026-12-21-token-usage-ranking.md) and 775k for three cards, 258k each (assets/leon/2026-12-20-mindmap-trial-report; the record
 * has no breakdown by call, so why it took more is not known). Those runs counted the main model only, so the range is theirs
 * (75k to 260k) x `ALL_MODELS_FACTOR`, rounded. An estimate, and called one on the screen.
 */
export const FULL_RESEARCH_TOKENS = { low: 140_000, high: 480_000 } as const;

/** One card the user can pick for 完整研究. `own`: its text is or may be the user's, which the research would replace, so 全選 leaves it. */
export interface TrustCandidate {
  id: string;
  title: string;
  level: TrustLevel;
  own: boolean;
  /** The last 完整研究 found nothing in it to compare with a source: another run gains nothing, so 全選 leaves it too. */
  nothing?: boolean;
}

/** Some of the card's text is the user's, or the records cannot tell who wrote it (an older note): not to be replaced unasked. */
export function ownText(note: Note): boolean {
  const owner = summaryOwner(note);
  return owner === "user" || owner === "unknown" || !isPureAiDetail(note);
}

/** The cards below 高 that a research may write, in the map's order; not the cards of a picture book, a final question or a locked card. */
export function trustCandidates(
  map: Pick<MapDocument, "nodes">,
  notes: ReadonlyMap<string, Note>,
  barred: (id: string) => boolean
): TrustCandidate[] {
  return withoutBookTrees(map.nodes).flatMap((node: MapNode) => {
    const note = notes.get(node.id);
    const level = trustLevel(note);
    if (!note || !level || level === 3 || node.aimKind || barred(node.id)) return [];
    return [{ id: node.id, title: note.title, level, own: ownText(note) }];
  });
}

/** Why a card is not 高 after a 完整研究. Each reason has a line that says it and one that says what to do. */
export type TrustGap = "unfinished" | "offline" | "below" | "check" | "pages" | "numbers" | "nothing" | "changed";

export function trustGap(topic: Pick<ChatWorkTopic, "status" | "proof">, web = true): TrustGap {
  if (topic.status !== "succeeded") return "unfinished";
  if (!web) return "offline"; // nothing was looked up, so nothing could be compared
  const { proof } = topic;
  if (!proof) return "below"; // put together from the cards below it, never looked up itself
  if (proof.skipped) return "check";
  if (proof.compared !== undefined) {
    if (!proof.open?.length || !proof.openNumbers) return proof.compared > 0 ? "changed" : "nothing";
    return proof.openFrom?.every(item => item.read === false) ? "pages" : "numbers";
  }
  if (proof.noSources || proof.unreadable > 0) return "pages";
  if (gapNumbers(proof) > 0) return "numbers";
  return (proof.claimsChecked ?? 0) > 0 ? "changed" : "nothing";
}
const gapNumbers = (proof: ResearchProofOutcome): number =>
  proof.unverified + proof.unchanged + (proof.uncovered ?? 0) + (proof.undated ?? 0);

/** The open sentences with their reasons; one without a record is only known to be unconfirmed. */
const openSentencesOf = (proof: ResearchProofOutcome | undefined): readonly OpenReason[] | undefined =>
  proof?.openFrom ?? proof?.open?.map(said => ({ said, group: "unconfirmed" as const }));

const GAP_WHY = {
  unfinished: "ui.trust_gap_unfinished",
  offline: "ui.trust_gap_offline",
  below: "ui.trust_gap_below",
  check: "ui.trust_gap_check",
  pages: "ui.trust_gap_pages",
  numbers: "ui.trust_gap_numbers",
  nothing: "ui.trust_gap_nothing",
  changed: "ui.trust_gap_changed"
} as const;
const GAP_NEXT = {
  unfinished: "ui.trust_next_again",
  offline: "ui.trust_next_offline",
  below: "ui.trust_next_below",
  check: "ui.trust_next_again",
  pages: "ui.trust_next_pages",
  numbers: "ui.trust_next_numbers",
  nothing: "ui.trust_next_nothing",
  changed: "ui.trust_next_again"
} as const;

/** A card that did not reach 高, and why. */
export interface TrustShortfall {
  id: string;
  title: string;
  level: TrustLevel;
  gap: TrustGap;
  /** The card's note file. */
  path: string;
  /** The sentences not found to say what their page says, with the kind and the page of each, so the user knows which ones to look at. */
  sentences?: readonly OpenReason[];
}

/** The kinds of open sentences, in the order shown: each has its own next step, said once under it. */
const OPEN_KINDS = [
  { group: "unconfirmed", title: "ui.trust_open_unconfirmed", next: "ui.trust_open_unconfirmed_next" },
  { group: "found_after_all", title: "ui.trust_open_found", next: "ui.trust_open_found_next" },
  { group: "no_source", title: "ui.trust_open_no_source", next: "ui.trust_next_sentences" }
] as const;

const onMap = (name: string, title: string): string => (name ? t("ui.trust_on_map_0_1", name, title) : title);

/** Which cards to research: a list to pick from, about how many tokens it takes, and the start. */
export class TrustResearchModal extends Modal {
  private readonly picked: Set<string>;
  private submitted = false;
  constructor(
    app: App,
    private readonly cards: readonly TrustCandidate[],
    picked: Iterable<string>,
    private readonly web: boolean,
    private readonly start: (ids: string[]) => void,
    private readonly openSettings: () => void,
    /** The map the cards are on, named when it is not the one on the screen. */
    private readonly mapName = ""
  ) {
    super(app);
    const known = new Set(cards.map(card => card.id));
    this.picked = new Set([...picked].filter(id => known.has(id)));
  }
  onOpen(): void {
    const { contentEl } = this;
    this.titleEl.setText(onMap(this.mapName, t("ui.research_all_notes")));
    this.modalEl.addClass("vam-trust-modal");
    if (!this.cards.length) {
      contentEl.createEl("p", { cls: "vam-modal-intro", text: t("ui.trust_pick_none") });
      return;
    }
    contentEl.createEl("p", { cls: "vam-modal-intro", text: t("ui.trust_pick_intro") });
    const boxes: Array<{ card: TrustCandidate; box: HTMLInputElement }> = [];
    const head = contentEl.createDiv("vam-trust-pick-head");
    const every = head.createEl("button", { attr: { type: "button" } });
    const list = contentEl.createDiv("vam-trust-pick");
    for (const card of this.cards) {
      const row = list.createEl("label", { cls: "vam-trust-pick-row" });
      const box = row.createEl("input", { attr: { type: "checkbox" } });
      box.checked = this.picked.has(card.id);
      trustSample(row, card.level);
      const words = row.createSpan({ cls: "vam-trust-pick-title", text: card.title });
      words.setAttr("dir", "auto");
      const why = card.own ? "ui.trust_pick_own" : card.nothing ? "ui.trust_pick_nothing" : undefined;
      if (why) row.createSpan({ cls: "vam-trust-pick-own", text: t(why) });
      box.addEventListener("change", () => {
        if (box.checked) this.picked.add(card.id);
        else this.picked.delete(card.id);
        update();
      });
      boxes.push({ card, box });
    }
    contentEl.createEl("p", { cls: "vam-trust-note", text: t("ui.trust_pick_result") });
    const actions = modalActions(this);
    const status = actionStatus(actions);
    if (!this.web) {
      const settings = actions.createEl("button", { text: t("ui.research_settings_open") });
      settings.addEventListener("click", () => {
        this.close();
        this.openSettings();
      });
    }
    const go = actions.createEl("button", { cls: "mod-cta" });
    // 全選 leaves the user's own cards and the ones with nothing to check: they are picked one by one.
    const wanted = boxes.filter(item => !item.card.own && !item.card.nothing);
    const update = (): void => {
      const count = this.picked.size;
      const all = wanted.length > 0 && wanted.every(item => this.picked.has(item.card.id));
      every.setText(
        t(
          all ? "ui.trust_pick_clear" : boxes.some(item => item.card.own) ? "ui.trust_pick_all_ai" : "ui.trust_pick_all"
        )
      );
      go.setText(count ? t("ui.trust_pick_start_0", count) : t("ui.trust_pick_first"));
      go.disabled = !count || !this.web;
      status.setText(
        !this.web
          ? t("ui.trust_pick_offline")
          : count
            ? t(
                "ui.trust_pick_tokens_0_1",
                bookTokensNumber(count * FULL_RESEARCH_TOKENS.low),
                bookTokensNumber(count * FULL_RESEARCH_TOKENS.high)
              )
            : ""
      );
    };
    every.disabled = !wanted.length;
    every.addEventListener("click", () => {
      const all = wanted.every(item => this.picked.has(item.card.id));
      for (const { card, box } of all ? boxes : wanted) {
        box.checked = !all;
        if (all) this.picked.delete(card.id);
        else this.picked.add(card.id);
      }
      update();
    });
    go.addEventListener("click", () => {
      if (this.submitted || go.disabled) return;
      this.submitted = true;
      this.close();
      this.start(this.cards.filter(card => this.picked.has(card.id)).map(card => card.id));
    });
    update();
  }
  onClose(): void {
    this.contentEl.empty();
  }
}

/** The cards a 完整研究 left below 高: why each, what to do, and the way to do it again. */
export class TrustShortfallModal extends Modal {
  constructor(
    app: App,
    private readonly cards: readonly TrustShortfall[],
    /** Undefined: another map is open now, so the window says where to go instead of offering a run it cannot start. */
    private readonly again: ((ids: string[]) => void) | undefined,
    /** Opens the card's note at the sentence. */
    private readonly show: (card: TrustShortfall, sentence: string) => void,
    /** The map the cards are on, named when it is not the one on the screen. */
    private readonly mapName = ""
  ) {
    super(app);
  }
  onOpen(): void {
    const { contentEl } = this;
    this.titleEl.setText(onMap(this.mapName, t("ui.trust_left_title_0", this.cards.length)));
    this.modalEl.addClass("vam-trust-modal");
    const list = contentEl.createDiv("vam-trust-left");
    const open = this.cards.filter(card => card.sentences?.length);
    const rest = this.cards.filter(card => !card.sentences?.length);
    const alone = this.cards.length === 1;
    if (open.length) list.createEl("p", { cls: "vam-trust-left-why", text: t("ui.trust_open_why") });
    // One card: its name once, then the kinds. More: the kinds first, so each next step is said once for all the cards.
    if (alone && open.length) this.name(list, open[0]);
    let onlyCompare = open.length > 0 && !rest.length;
    for (const kind of OPEN_KINDS) {
      const cards = open.flatMap(card => {
        // First the ones whose page nobody read: they are what keeps the card below 高.
        const all = card.sentences!.filter(item => item.group === kind.group);
        const some = [...all.filter(item => item.read === false), ...all.filter(item => item.read !== false)];
        return some.length ? [{ card, some }] : [];
      });
      if (!cards.length) continue;
      // No page to open for any of them: comparing is not a step the user can take, so it is another run.
      const compare = kind.group === "unconfirmed" && cards.some(({ some }) => some.some(item => item.url));
      if (!compare) onlyCompare = false;
      const group = list.createDiv("vam-trust-left-group");
      group.createEl("h3", { cls: "vam-trust-left-kind", text: t(kind.title) });
      for (const { card, some } of cards) {
        const row = group.createDiv("vam-trust-left-row");
        if (!alone) this.name(row, card);
        this.sentences(row, card, some);
      }
      group.createDiv({
        cls: "vam-trust-left-next",
        text: t(kind.group === "unconfirmed" && !compare ? "ui.trust_next_sentences" : kind.next)
      });
    }
    // Said once for all the cards it is the next step of: above the button when it is the same for every card.
    const byNext = new Map<string, TrustShortfall[]>();
    for (const card of rest) {
      const next = t(GAP_NEXT[card.gap]);
      byNext.set(next, [...(byNext.get(next) ?? []), card]);
    }
    for (const [next, cards] of byNext) {
      const group = list.createDiv("vam-trust-left-group");
      for (const card of cards) {
        const row = group.createDiv("vam-trust-left-row");
        this.name(row, card);
        row.createDiv({ text: t(GAP_WHY[card.gap]) });
      }
      (byNext.size > 1 || open.length ? group : contentEl).createDiv({ cls: "vam-trust-left-next", text: next });
    }
    // Nothing to gain from another run on a card with nothing to check; one put together from the cards below it has to run alone.
    const ids = this.cards
      .filter(card => card.gap !== "nothing" && (alone || card.gap !== "below"))
      .map(card => card.id);
    if (!ids.length) return;
    const start = this.again;
    if (!start) return void contentEl.createEl("p", { cls: "vam-trust-note", text: t("ui.trust_again_elsewhere") });
    const again = modalActions(this).createEl("button", {
      ...(onlyCompare ? {} : { cls: "mod-cta" }), // comparing them oneself comes first then
      text: t("ui.trust_again")
    });
    again.addEventListener("click", () => {
      this.close();
      start(ids);
    });
  }
  private name(parent: HTMLElement, card: TrustShortfall): void {
    const name = parent.createDiv("vam-trust-left-name");
    trustSample(name, card.level);
    name.createEl("strong", { text: card.title, attr: { dir: "auto" } });
  }
  /** The first few in sight, the rest one click away, so the next step stays near. A click goes to the sentence in the note, 來源 to its page. */
  private sentences(row: HTMLElement, card: TrustShortfall, all: readonly OpenReason[]): void {
    const list = (parent: HTMLElement, some: readonly OpenReason[]): void => {
      const which = parent.createEl("ul", { cls: "vam-trust-left-which" });
      for (const { said, text, url } of some) {
        const item = which.createEl("li");
        const go = item.createEl("button", {
          text: text ?? said,
          attr: { type: "button", dir: "auto", title: t("ui.trust_left_show") }
        });
        go.addEventListener("click", () => {
          this.close();
          this.show(card, said);
        });
        if (url && /^https?:\/\//i.test(url))
          item.createEl("a", {
            cls: "vam-trust-left-source",
            text: t("ui.trust_open_source"),
            attr: { href: url, target: "_blank", rel: "noopener noreferrer" }
          });
      }
    };
    const shown = this.cards.length > 1 ? 3 : 5;
    list(row, all.slice(0, shown));
    if (all.length <= shown) return;
    const more = row.createEl("details", { cls: "vam-trust-left-more" });
    more.createEl("summary", { text: t("ui.trust_left_more_0", all.length - shown) });
    list(more, all.slice(shown));
  }
  onClose(): void {
    this.contentEl.empty();
  }
}

export interface TrustResearchHost {
  session(): MapSession;
  selection(): TopicSelection;
  plugin(): VisualAgentMapPlugin;
  runAvailability(): RunAvailability;
  cardContext(): CardTaskContext;
  multiResearch(): MultiResearch;
  uiParts(): UiParts;
  noteLoading(): NoteLoading;
  closed(): boolean;
}

/** What the last 完整研究 started here left below 高, by map file; kept until the next one or a reload of Obsidian. */
const LEFT = new WeakMap<VisualAgentMapPlugin, Map<string, TrustShortfall[]>>();

/** From the legend's ⓘ to a 完整研究 of the cards the user picks, and what came of it. */
export class TrustResearch {
  constructor(private readonly host: TrustResearchHost) {}
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  /** The left-over cards that are still on the map and still below 高 (a later research or edit may have changed them). */
  private leftNow(): TrustShortfall[] {
    const { notes, path } = this.host.session();
    return (LEFT.get(this.plugin)?.get(path) ?? []).flatMap(card => {
      const level = trustLevel(notes.get(card.id));
      return level && level < 3 ? [{ ...card, level }] : [];
    });
  }
  openInfo(): void {
    this.host.uiParts().openMapModal(
      new TrustInfoModal(this.plugin.app, {
        research: () => this.openPicker(),
        leftBelow: () => {
          const left = this.leftNow();
          return left.length ? { count: left.length, open: () => this.openShortfall() } : undefined;
        }
      })
    );
  }
  /** This map is the only one on the screen: its windows need no name. */
  private alone(): boolean {
    const shown = this.plugin.views().filter(view => view.containerEl.isShown());
    return shown.length > 0 && shown.every(view => view.mapPath === this.host.session().path);
  }
  private readonly showSentence = (card: TrustShortfall, sentence: string): void => {
    try {
      void this.plugin
        .openDetails(this.plugin.repo.file(card.path), "user", undefined, sentence)
        .catch(error => errorNotice(error));
    } catch (error) {
      errorNotice(error); // the note was moved or deleted since the run
    }
  };
  private openShortfall(mapName = ""): void {
    const left = this.leftNow();
    if (left.length)
      this.host
        .uiParts()
        .openMapModal(
          new TrustShortfallModal(
            this.plugin.app,
            left,
            ids => this.openPicker(ids, mapName),
            this.showSentence,
            mapName
          )
        );
  }
  /** `picked`: the cards ticked at first; else the ones selected on the map. None selected: none ticked, so no run is large by accident. */
  openPicker(picked?: readonly string[], mapName = ""): void {
    const { map, notes } = this.host.session();
    if (!map || this.host.noteLoading().notesLoading() || this.plugin.bookAiBlocked?.()) return;
    const runs = this.host.runAvailability();
    if (runs.bookLock().ai) return void new Notice(t("ui.card_action_off_book_lock"));
    if (this.plugin.expansionCoordinator.isRunning(runs.multiResearchKey()))
      return void new Notice(t("ui.multi_research_already_running"));
    const nothing = new Set(this.leftNow().flatMap(card => (card.gap === "nothing" ? [card.id] : [])));
    const cards = trustCandidates(
      map,
      notes,
      id => this.host.cardContext().isFinalQuestionId(id) || !!runs.aiLockReason("write", [id])
    ).map(card => (nothing.has(card.id) ? { ...card, nothing: true } : card));
    const { selected, multiSelected } = this.host.selection().state;
    this.host.uiParts().openMapModal(
      new TrustResearchModal(
        this.plugin.app,
        cards,
        picked ?? (multiSelected.size ? multiSelected : selected ? [selected] : []),
        this.plugin.settings.webResearch !== false,
        ids => void this.run(ids),
        () => this.plugin.openSettingsTab(),
        mapName
      )
    );
  }
  private async run(ids: readonly string[]): Promise<void> {
    const { map, path } = this.host.session();
    if (!map) return;
    const paths = new Map(map.nodes.map(node => [node.id, node.path]));
    let referenceGroups: ReferenceGroup[] = [];
    let sourcesRead = false;
    try {
      referenceGroups = await this.host.cardContext().readMapSourceGroups(new AbortController().signal);
      sourcesRead = true;
    } catch {
      // No sources: the research runs on the cards alone.
    }
    const topics = new Map<string, ChatWorkTopic>();
    await this.host.multiResearch().startMultiResearch(
      // The text is written anew (the old one is backed up first), so no unchecked sentence stays beside the checked ones.
      { requirements: "", rewrite: true, ...(referenceGroups.length ? { referenceGroups } : {}) },
      undefined,
      undefined,
      outcome => {
        if (outcome.kind !== "settled") return;
        for (const topic of outcome.topics) topics.set(topic.id, topic);
        void this.reportRun(path, [...topics.values()], paths);
      },
      undefined,
      undefined,
      ids,
      undefined,
      { sourcesRead }
    );
  }
  /**
   * Reads the cards as they were saved, keeps the ones below 高, and says so with the way to them. `lead`: the report of the
   * toolbar's 完整研究, which this goes under, so one run posts one notice. `web`: whether the run could look things up.
   */
  async reportRun(
    path: string,
    topics: readonly ChatWorkTopic[],
    paths: ReadonlyMap<string, string>,
    lead = "",
    web = true
  ): Promise<void> {
    const left: TrustShortfall[] = [];
    let high = 0;
    for (const topic of topics) {
      const file = paths.get(topic.id);
      const note = file ? await this.plugin.repo.readNote(file).catch(() => undefined) : undefined;
      const level = trustLevel(note);
      if (!level) continue;
      if (level === 3) high++;
      else {
        const gap = trustGap(topic, web);
        const sentences = gap === "numbers" || gap === "pages" ? openSentencesOf(topic.proof) : undefined;
        left.push({
          id: topic.id,
          title: topic.title,
          level,
          path: file!,
          gap,
          ...(sentences?.length ? { sentences } : {})
        });
      }
    }
    const kept = LEFT.get(this.plugin) ?? new Map<string, TrustShortfall[]>();
    LEFT.set(this.plugin, kept.set(path, left));
    if (!left.length) {
      const all = high ? t(lead ? "ui.trust_run_all_0" : "ui.trust_done_all_0", high) : "";
      // The end of a 全部研究 waits for the user, however well it went.
      if (lead || all) backgroundResultNotice([lead, all].filter(Boolean).join(" "), undefined, lead ? 0 : undefined);
      return;
    }
    const { map, path: open } = this.host.session();
    const mapName = (open === path && map?.title) || path.split("/").pop()!.replace(/\.md$/, "");
    // It stays until the user closes it: tokens were spent and the colour alone does not say why it did not change.
    const notice = backgroundResultNotice(
      [lead, t(lead ? "ui.trust_run_0_1" : "ui.trust_done_0_1", high, left.length)].filter(Boolean).join(" "),
      undefined,
      0
    );
    const button = (notice as { messageEl?: HTMLElement }).messageEl?.createEl("button", {
      cls: "vam-plain-notice-undo",
      text: t("ui.trust_done_why"),
      attr: { type: "button" }
    });
    button?.addEventListener("click", () => {
      notice.hide?.();
      // The notice outlives the tab: a closed one, or one that shows another map now, cannot start a run on these cards.
      if (!this.host.closed() && this.host.session().path === path) this.openShortfall(this.alone() ? "" : mapName);
      else new TrustShortfallModal(this.plugin.app, left, undefined, this.showSentence, mapName).open();
    });
  }
}

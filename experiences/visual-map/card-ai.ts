import { type TagStep } from "./tag-menu";
import { Notice, type Menu } from "obsidian";
import { t } from "../../i18n";
import type { MapNode } from "../../map-model";
import { shortcutLabel } from "../../ui/modals/keyboard-shortcuts-modal";
import { researchDepthHints } from "./ai-mode";
import { CARD_ACTION_REASONS } from "./card-actions";
import type { ChatTurns } from "./chat-turns";
import type { MapChatPanel, MapChatSteer, MapChatTurnHandle } from "./map-chat";
import { INTEGRATION_DEPTHS, integrationCalls, subtreeStats, type IntegrationDepth } from "./subtree-plan";
import { keepsFullResearch } from "../../core/card-depth";
import { asksForCheck } from "../../core/quick-research";
import { oneTimeMediaFrom } from "../../core/one-time-media";
import { topicChatSuggestion, type TopicChatButtonKind } from "./topic-chat";
import { minutesText, type ResearchDepth } from "./research-pick";
import type { TopicChatEntry } from "./topic-chat-run";
import type { TopicSteerEntry } from "./topic-chat-steer";
import type { TopicChatWindowHost } from "./topic-chat-window";
import type { HoverCard } from "./hover-card";
import type { UiParts } from "./ui-parts";
import { checkWords, type NoteCheckHere } from "./note-check-view";
import type { StageWords } from "./chat-live-stage";
import type { ResearchStageClock } from "./research-stage-clock";

/** What the card's AI menu and its work need beyond the topic chat's own host. */
export interface CardAiHost extends TopicChatWindowHost {
  chat(): MapChatPanel | null;
  chatTurns(): Pick<ChatTurns, "applying" | "takeOver">;
  uiParts(): UiParts;
  hoverPreview(): Pick<HoverCard, "close">;
  noteCheck(): Pick<NoteCheckHere, "off" | "last" | "start" | "open" | "unchecked">;
  researchStageClock(): Pick<ResearchStageClock, "cardStage">;
}

/** Starts one card's work (TopicChatWindows.submitTopicChatNow): true when it started. */
type SubmitCardWork = (
  entry: TopicChatEntry,
  node: MapNode,
  kind: TopicChatButtonKind,
  text: string,
  depth?: IntegrationDepth
) => Promise<boolean>;

interface CardAiRow {
  title: string;
  note: string;
  icon: string;
  /** Why it cannot be picked now (shown in place of the note), or null. */
  off: string | null;
  kind?: TopicChatButtonKind;
  /** 快速研究, not 完整研究. */
  quick?: true;
  /** What it does instead of a card's work in the chat window. */
  run?: () => void;
}

/**
 * The AI button of a selected card: its menu says what AI can do with the card, and a pick (for 完整研究, sending its sentence)
 * runs that one piece of work on this card and the cards below it. The program picks what runs, never the model's
 * reply, so nothing outside the branch can be changed. The conversation and its result are shown in the chat window.
 */
export class CardAi {
  /** The card work the chat window shows: its state, the turn it is drawn in and its follow-ups' rows. */
  private work: {
    kind: TopicChatButtonKind;
    /** Started by a button under a reply, not from the field: what is in the field meanwhile is something else and stays. */
    keepsField: boolean;
    entry: TopicChatEntry;
    chat: MapChatPanel;
    turn: MapChatTurnHandle | null;
    told: number;
    rows: Map<TopicSteerEntry, MapChatSteer>;
  } | null = null;
  /** A send is between its checks and its start. */
  private starting = false;

  constructor(
    private readonly host: CardAiHost,
    private readonly submit: SubmitCardWork
  ) {}

  // ---- the menu on the card -------------------------------------------------------------------------------------

  /** What AI can do with one card, in the menu's order. */
  rows(node: MapNode): CardAiRow[] {
    const context = this.host.cardContext();
    const note = this.host.session().notes.get(node.id);
    const busy = note?.aiLocked
      ? t(CARD_ACTION_REASONS.aiLock)
      : this.host.chat()?.isBusy
        ? t("ui.ai_running_ai")
        : null;
    const final = context.isFinalQuestionId(node.id) ? t("ui.topic_chat_final_question_no_research") : null;
    const { settings } = this.host.plugin();
    const hints = researchDepthHints(settings);
    // The minutes were measured with the web on; without it nothing is known.
    const takes = (depth: ResearchDepth) =>
      settings.webResearch === false ? "" : ` · ${minutesText(depth, 1, settings)}`;
    // What becomes of the text a card has already, said before the press: written again, or kept with the new one added.
    const after = note && context.textAfterResearch(note);
    const rewrites = after ? ` · ${t(after === "kept" ? "ui.card_ai_keeps" : "ui.card_ai_rewrites")}` : "";
    return [
      {
        kind: "expand",
        title: t("ui.topic_chat_expand"),
        note: t("ui.card_ai_expand_note"),
        icon: "git-branch-plus",
        off: busy
      },
      {
        kind: "research",
        quick: true,
        title: t("ui.card_menu_brief_research"),
        note: hints.quick + takes("quick") + rewrites,
        icon: "scan-text",
        // The rule of the right-click's 快速研究: a short note never replaces a full research.
        off: final ?? (keepsFullResearch(note) ? t("ui.card_action_off_deeper") : busy)
      },
      {
        kind: "research",
        title: t("ui.research_all_notes"),
        note: hints.full + takes("full") + rewrites,
        icon: "flask-conical",
        off: final ?? busy
      },
      {
        kind: "synthesize",
        title: t("ui.topic_chat_synthesize"),
        note: t("ui.card_ai_synthesize_note"),
        icon: "combine",
        off: context.basisNodes(node.id).length ? busy : t("ui.card_ai_no_children")
      },
      // Merging needs two cards: the row says how to pick them, and the selection bar has the button.
      { title: t("ui.card_ai_merge"), note: "", icon: "merge", off: t("ui.card_ai_merge_note_0", shortcutLabel("Mod")) }
    ];
  }

  /** 核對, and the result of the last one while there is one: neither writes the card, so they do not wait for the chat. */
  private checkRows(node: MapNode): CardAiRow[] {
    const check = this.host.noteCheck();
    const last = check.last(node.id);
    const rows: CardAiRow[] = [
      {
        title: t("ui.note_check"),
        note: t("ui.note_check_note"),
        icon: "list-checks",
        off: check.off(node),
        run: () => check.start(node.id)
      }
    ];
    if (last && !last.running && last.items.length)
      rows.push({
        title: t("ui.note_check_last"),
        note: checkWords(last),
        icon: "clipboard-check",
        off: null,
        run: () => check.open(node.id)
      });
    return rows;
  }

  /** Integrate as a step of another menu: the same row, with the same reason when it cannot run. */
  integrateStep(node: MapNode): TagStep {
    const row = this.rows(node).find(item => item.kind === "synthesize")!;
    return { title: row.title, icon: row.icon, off: row.off, run: () => this.pick(node, "synthesize") };
  }

  openMenu(node: MapNode, opener?: HTMLElement): void {
    // The preview beside the card would stand behind the menu.
    this.host.hoverPreview().close();
    const parts = this.host.uiParts();
    const menu: Menu = parts.newMenu(node.id);
    parts.drawInDom(menu);
    for (const row of [...this.rows(node), ...this.checkRows(node)])
      menu.addItem(item => {
        item.setTitle(row.title).setIcon(row.icon);
        (item as unknown as { dom?: HTMLElement }).dom?.addClass("vam-menu-has-reason");
        parts.menuHint(item, row.off ?? row.note, "vam-menu-reason");
        const { kind, run } = row;
        if (row.off !== null || !(kind || run)) item.setDisabled(true);
        else if (run) item.onClick(run);
        else item.onClick(() => this.pick(node, kind!, row.quick));
      });
    const box = opener?.getBoundingClientRect();
    menu.showAtPosition({ x: box?.left ?? 0, y: box?.bottom ?? 0 });
  }

  /**
   * One row was picked. Expand, 快速研究 and an integration start at once (owner 2026-12-23); 完整研究, the long one, waits as a
   * sentence in the chat window's field until it is sent.
   */
  private pick(node: MapNode, kind: TopicChatButtonKind, quick = false): void {
    const chat = this.host.chat();
    if (!chat) return;
    if (kind === "research" && !quick) return chat.cardBar.task.start({ kind, nodeId: node.id });
    if (this.starting || chat.isBusy || this.host.chatTurns().applying || this.refused(node)) return;
    const text = topicChatSuggestion(kind);
    // Its progress and its Stop are in the chat window.
    chat.toggleFromCommand(true);
    if (kind === "synthesize" && this.askDepth(chat, node, text)) return;
    void this.start(chat, node, kind, text, { quick, keepsField: true });
  }
  // ---- the chat window's Send, Enter and Stop ---------------------------------------------------------------------

  /** The turn that runs in the chat window is a card's work. */
  private get running(): boolean {
    const { work } = this;
    const chat = this.host.chat();
    return !!work?.turn && work.chat === chat && work.entry.session.running && chat.isBusy && chat.hasTurn(work.turn);
  }

  /** Send was pressed: true when the field held a card's work (which is then started or refused here), false for an ordinary message. */
  send(): boolean {
    const chat = this.host.chat();
    const task = chat?.cardBar.task.current;
    if (!chat || (!task && !this.starting)) return false;
    if (!task) return true;
    const text = chat.draft.trim();
    if (!text || this.starting || chat.isBusy || this.host.chatTurns().applying) return true;
    const node = this.nodeOf(task.nodeId);
    if (!node) {
      chat.cardBar.task.clear();
      new Notice(t("ui.card_task_gone"));
      return true;
    }
    // The sentence stays in the field.
    if (this.refused(node)) return true;
    // The sentence nobody changed only tells the user what will be done: it is no request beside the card's own question.
    const asked = chat.cardBar.task.untouched(text) ? topicChatSuggestion(task.kind) : text;
    void this.start(chat, node, task.kind, asked, {});
    return true;
  }

  /** The card's work cannot start now, and the user was told why (or the setup card has opened). */
  private refused(node: MapNode): boolean {
    if (this.host.plugin().bookAiBlocked()) return true;
    if (!this.host.runAvailability().bookLock([node.id]).ai) return false;
    new Notice(t(CARD_ACTION_REASONS.bookLock));
    return true;
  }

  /** An addition typed while a card's work runs: true when it was taken here. */
  steer(): boolean {
    const chat = this.host.chat();
    if (!chat) return false;
    const { work } = this;
    if (!work || !this.running) {
      // A sentence for a card is not an addition to another run: it stays in the field.
      if (!chat.cardBar.task.current || !chat.isBusy) return false;
      new Notice(t("ui.ai_running_ai"));
      return true;
    }
    const text = chat.draft.trim();
    const { steers } = work.entry;
    if (!text || !steers) return true;
    const row = chat.addSteer(text, steers.waits ? "queued" : "live");
    if (row) work.rows.set(steers.add(text), row);
    return true;
  }

  /** Stop was pressed: true when a card's work runs (what was written stays). */
  stop(): boolean {
    if (!this.work || !this.running) return false;
    const { entry } = this.work;
    if (!entry.steerEnd) entry.controller?.abort();
    return true;
  }

  // ---- running it ---------------------------------------------------------------------------------------------------

  private nodeOf(id: string): MapNode | undefined {
    return this.host.session().map?.nodes.find(item => item.id === id);
  }

  private spoken(node: MapNode, kind: TopicChatButtonKind, text: string, quick = false): string {
    const title = this.host.session().notes.get(node.id)?.title ?? node.path;
    const name =
      kind === "research"
        ? t(quick ? "ui.card_menu_brief_research" : "ui.research_all_notes")
        : t(`ui.topic_chat_${kind}`);
    // The program's own sentence says nothing the name of the work does not.
    if (text === topicChatSuggestion(kind)) return t("ui.card_task_title_0_1", name, title);
    return t("ui.card_task_sent_0_1_2", name, title, text);
  }

  /** The user speaks: a waiting plan and a continuation of the conversation end, as with any new message. */
  private takeOver(): void {
    this.host.chatTurns().takeOver();
  }

  /**
   * Asks before an integration that costs or rewrites more than this card: how deep over more than one level, and whether to
   * research first when subcards were never researched. Each choice says what it rewrites and the most AI calls it can make.
   * No AI, no write. False: nothing to ask.
   */
  private askDepth(chat: MapChatPanel, node: MapNode, text: string): boolean {
    const nodes = this.host.cardContext().subtreePlanNodes();
    const stats = subtreeStats(nodes, node.id);
    const deep = stats.levels > 1;
    if (!deep && !stats.directUnresearchedLeaves) return false;
    const basis = this.host
      .runAvailability()
      .researchCallBasis({ ...oneTimeMediaFrom(text), check: asksForCheck(text) });
    const children = nodes.filter(item => item.parentId === node.id).length;
    const leaves = stats.directUnresearchedLeaves;
    const calls = (depth: IntegrationDepth): number => integrationCalls(stats, depth, basis);
    // Every card with subcards on the way is rewritten, and so is every card that is researched.
    const quickNotes = stats.directParents + leaves + 1;
    const texts: Record<IntegrationDepth, [string, string]> = {
      quick: [
        t("ui.topic_chat_choice_quick"),
        // The research of its cards is why it can cost more calls than the next choice.
        leaves
          ? t("ui.card_depth_quick_research_0_1_2_3", children, leaves, quickNotes, calls("quick"))
          : t("ui.card_depth_quick_0_1_2", children, quickNotes, calls("quick"))
      ],
      "bottom-up": [
        deep ? t("ui.topic_chat_choice_bottom_up") : t("ui.card_depth_as_is"),
        deep
          ? t("ui.card_depth_bottom_up_0_1", stats.parents, calls("bottom-up"))
          : t("ui.card_depth_one_as_is_0", calls("bottom-up"))
      ],
      "research-first": [
        t("ui.topic_chat_choice_research_first"),
        t(
          deep ? "ui.card_depth_research_first_0_1_2" : "ui.card_depth_one_research_0_1_2",
          stats.unresearchedLeaves,
          stats.unresearchedLeaves + stats.parents,
          calls("research-first")
        )
      ]
    };
    const offered: readonly IntegrationDepth[] = deep ? INTEGRATION_DEPTHS : ["research-first", "bottom-up"];
    this.takeOver();
    // Words waiting in the field are not part of this question: they stay.
    const kept = chat.draft;
    chat.begin(this.spoken(node, "synthesize", text), undefined, false, "preparing");
    if (kept.trim()) chat.restoreDraft([kept]);
    chat.finish(
      deep
        ? t("ui.card_depth_message_0_1_2", stats.levels, stats.topics, stats.researched)
        : t("ui.card_depth_message_one_0_1", children, leaves),
      []
    );
    chat.showChoices({
      prompt: "",
      picked: false,
      options: [
        ...offered.map(depth => ({
          label: texts[depth][0],
          note: texts[depth][1],
          pick: () => {
            const now = this.nodeOf(node.id);
            if (!now) new Notice(t("ui.card_task_gone"));
            else void this.start(chat, now, "synthesize", text, { depth, label: texts[depth][0] });
          }
        })),
        {
          label: t("ui.topic_chat_choice_cancel"),
          pick: () => chat.appendLines([{ status: "skipped", text: t("ui.topic_chat_choice_cancelled") }])
        }
      ]
    });
    return true;
  }

  private async start(
    chat: MapChatPanel,
    node: MapNode,
    kind: TopicChatButtonKind,
    text: string,
    how: { quick?: boolean; depth?: IntegrationDepth; label?: string; again?: true; keepsField?: true }
  ): Promise<void> {
    if (this.starting || chat !== this.host.chat() || chat.isBusy) return;
    this.starting = true;
    const entry = this.host.topicChatRequest().newEntry(node);
    entry.briefResearch = kind === "research" && how.quick === true;
    entry.chat = {
      shown: () => chat === this.host.chat() && chat.isOpen,
      setInputText: draft => {
        chat.takeQueued();
        chat.restoreDraft([draft]);
      },
      ended: () => this.ended(work, before, () => void this.start(chat, node, kind, text, { ...how, again: true }))
    };
    const before = this.host.session().history.undoEntry;
    const work = {
      kind,
      keepsField: !!(how.depth || how.again || how.keepsField),
      entry,
      chat,
      turn: null,
      told: 0,
      rows: new Map<TopicSteerEntry, MapChatSteer>()
    };
    this.work = work;
    entry.watchers.add(() => this.show(work, this.spoken(node, kind, how.label ?? text, how.quick)));
    try {
      await this.submit(entry, node, kind, text, how.depth);
    } catch (error) {
      new Notice(this.host.plugin().recordFailure(t(`ui.topic_chat_${kind}`), error));
    } finally {
      this.starting = false;
    }
  }

  /**
   * The work is over: a reply that wrote something carries its Undo (and says so once it is undone). One that stopped or failed
   * says what is left of it and offers the same work again.
   */
  private ended(work: NonNullable<CardAi["work"]>, before: object | undefined, again: () => void): void {
    const { entry, chat, turn } = work;
    if (this.work !== work || chat !== this.host.chat() || !turn || !chat.hasTurn(turn)) return;
    const step = this.host.session().history.undoEntry;
    const status = entry.steerEnd?.status;
    const unfinished = status === "stopped" || status === "failed";
    const wrote = step !== undefined && step !== before;
    // An integration keeps what it had written when it ends early; an expansion writes all its cards or none. A research is more
    // than one step (its pictures and diagrams have their own), so its reply carries no Undo.
    const own =
      wrote &&
      (work.kind === "synthesize"
        ? step.label === t("ui.synthesize_subtopics")
        : work.kind === "expand" && !unfinished);
    if (own) chat.markTurn({ replyUndo: { token: step } });
    if (!unfinished) {
      // The card is open beside this reply, so the count of cards just done does not offer it.
      if (work.kind === "research" && this.host.noteCheck().unchecked([entry.nodeId]).length)
        // A press that cannot start yet (its diagrams are being drawn) says why and leaves the button.
        chat.showChoices({
          prompt: "",
          picked: false,
          options: [{ label: t("ui.note_check"), pick: () => this.host.noteCheck().start(entry.nodeId) }]
        });
      return;
    }
    if (own || work.kind !== "research" || !wrote)
      chat.appendLines([
        { status: "skipped", text: t(own ? "ui.card_task_partly_changed" : "ui.card_task_nothing_changed") }
      ]);
    chat.showChoices({ prompt: "", picked: false, options: [{ label: t("ui.card_task_again"), pick: again }] });
  }

  /**
   * What the card says it is doing, said by the chat window too. A research always has the card's words (between two of its calls
   * the card only says that AI works on it); null: the chat window's own stage stands.
   */
  private stageWords({ kind, entry }: NonNullable<CardAi["work"]>): StageWords | null {
    const step = entry.session.step;
    const stage = this.host.researchStageClock().cardStage(step?.id ?? entry.nodeId);
    if (stage) return stage;
    return (step?.kind ?? kind) === "research" ? { text: t("ui.ai_running") } : null;
  }

  /** The work's state changed: draws it as the newest turn of the chat window. A window that moved on (another map) is left alone. */
  private show(work: NonNullable<CardAi["work"]>, asked: string): void {
    const { entry, chat } = work;
    const { session } = entry;
    if (this.work !== work || chat !== this.host.chat()) return;
    if (!work.turn) {
      // Not started yet, or another turn got in first: that one is drawn to its end before this one is.
      if (chat.isBusy || !(session.running || session.turns.length)) return;
      this.takeOver();
      // Clears the field and the strip above it: the work has started.
      const kept = work.keepsField ? { text: chat.draft, task: chat.cardBar.task.current } : null;
      work.turn = chat.begin(asked, undefined, false, "preparing");
      if (kept?.task) chat.cardBar.task.start(kept.task, kept.text);
      else if (kept?.text.trim()) chat.restoreDraft([kept.text]);
      chat.sayStage(() => this.stageWords(work));
      chat.setStage("waiting");
    }
    if (!chat.hasTurn(work.turn)) return;
    for (const [steer, row] of work.rows) if (steer.state === "queued") chat.setSteerState(row, "queued");
    const replies = session.turns.filter(turn => turn.role === "ai");
    if (replies.length > work.told) {
      work.told = replies.length;
      const reply = replies[replies.length - 1];
      if (reply.failed) chat.fail(reply.text);
      else chat.finish(reply.text, []);
      chat.cardBar.history.refresh();
    } else if (session.running && session.progress && chat.isBusy) chat.streamReply(session.progress);
    if (session.nextStep) {
      const { label, parentId } = session.nextStep;
      session.nextStep = null;
      chat.nextStep.offer(label, parentId);
    }
  }
}

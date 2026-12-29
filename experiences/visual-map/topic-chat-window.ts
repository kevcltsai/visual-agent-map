import { asksForCheck } from "../../core/quick-research";
import { oneTimeMediaFrom } from "../../core/one-time-media";
import type { CardTaskContext } from "./card-task-context";
import type { MapCanvas } from "./map-canvas";
import type { TopicChatTurns } from "./topic-chat-turn";
import type { TopicChatRequest } from "./topic-chat-request";
import type { RunAvailability } from "./run-availability";
import type { CardRuns } from "./card-runs";
import type VisualAgentMapPlugin from "../../main";
import { t } from "../../i18n";
import { Notice } from "obsidian";
import type { MapSourcesControl } from "./map-sources-control";
import type { MapSession } from "./session/map-session";
import type { MapDocument, MapNode } from "../../map-model";
import type { Note } from "../../repository";
import { INTEGRATION_DEPTHS, integrationCalls, subtreeStats, type IntegrationDepth } from "./subtree-plan";
import {
  TopicChatWindow,
  type TopicChatChoice,
  type TopicChatHost,
  type TopicChatKind,
  type TopicChatTurn
} from "./topic-chat";
import { TopicChatSteers } from "./topic-chat-steer";
import type { TopicChatEntry } from "./topic-chat-run";
import { modelMenuSource } from "./model-menu";
import { CardAi, type CardAiHost } from "./card-ai";

/** What the topic chat window of a map needs from the view that shows it. */
export interface TopicChatWindowHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  topicChatRequest(): TopicChatRequest;
  topicChatTurns(): TopicChatTurns;
  runAvailability(): RunAvailability;
  cardContext(): CardTaskContext;
  cardRuns(): CardRuns;
  mapCanvas(): MapCanvas;
  mapSourcesControl(): MapSourcesControl | undefined;
  closed(): boolean;
  notesLoading(): boolean;
  presentation(): boolean;
  contentEl(): HTMLElement;
}

/** The topic chat window of one view and what its controls send. */
export class TopicChatWindows {
  /** The AI button of a selected card; its work runs through {@link submitTopicChatNow} and shows in the chat window. */
  readonly cardAi: CardAi;
  constructor(private readonly host: CardAiHost) {
    this.cardAi = new CardAi(host, (entry, node, kind, text, depth) =>
      this.submitTopicChatNow(entry, node, kind, text, undefined, depth)
    );
  }
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get notes(): Map<string, Note> {
    return this.host.session().notes;
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get topicChatRequest(): TopicChatRequest {
    return this.host.topicChatRequest();
  }
  private get topicChatTurns(): TopicChatTurns {
    return this.host.topicChatTurns();
  }
  private get runAvailability(): RunAvailability {
    return this.host.runAvailability();
  }
  private get cardContext(): CardTaskContext {
    return this.host.cardContext();
  }
  private get cardRuns(): CardRuns {
    return this.host.cardRuns();
  }
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get mapSourcesControl(): MapSourcesControl | undefined {
    return this.host.mapSourcesControl();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  private get presentation(): boolean {
    return this.host.presentation();
  }
  private get contentEl(): HTMLElement {
    return this.host.contentEl();
  }
  private notesLoading(): boolean {
    return this.host.notesLoading();
  }
  /** A plain click on another card moves the open chat window to it (the old topic's task and draft stay with its entry). True when it moved. */
  switchTopicChat(node: MapNode, target: EventTarget | null): boolean {
    // A click inside an editing field only moves its caret: no switch, no blur.
    if ((target as Element | null)?.closest?.("input, textarea, button")) return false;
    const open = this.topicChatRequest.topicChatOpen;
    if (!open || !this.map || open.entry.mapId !== this.map.id || open.entry.nodeId === node.id) return false;
    if (this.runAvailability.aiLockReason("write", [node.id])) return false;
    this.openTopicChat(node);
    return this.topicChatRequest.topicChatOpen?.entry.nodeId === node.id;
  }
  /** Opens the topic's chat next to its card; one window at a time (opening another closes this one, its task goes on). */
  // A blocked provider says why on every entry (the palette command too), not only when a message is sent.
  openTopicChatWithReadiness(card: MapNode, opener?: { focus(): void; isConnected?: boolean } | null): void {
    this.openTopicChat(card, opener);
    if (this.topicChatRequest.topicChatOpen?.entry.nodeId === card.id)
      void this.plugin.aiReadyForModel(this.plugin.currentModelChoice().model);
  }

  openTopicChat(node: MapNode, opener?: { focus(): void; isConnected?: boolean } | null): void {
    if (
      this.closed ||
      !this.map ||
      this.notesLoading() ||
      this.presentation ||
      this.runAvailability.bookLock([node.id]).ai
    )
      return;
    if (this.runAvailability.aiLockReason("write", [node.id])) {
      new Notice(t("ui.ai_locked_notice"));
      return;
    }
    if (
      this.topicChatRequest.topicChatOpen?.entry.nodeId === node.id &&
      this.topicChatRequest.topicChatOpen.entry.mapId === this.map.id
    )
      return;
    const overlay = this.contentEl?.querySelector?.<HTMLElement>(".vam-canvas-overlay");
    if (!overlay) return;
    this.closeTopicChatWindow();
    const entry = this.topicChatRequest.topicChatEntry(node);
    // Closing gives the focus back to the control that opened the chat; when it is gone (a menu or command has none, a repaint
    // replaced the card) the card of the topic takes it, so the focus never falls to the page body.
    const focusBack = {
      focus: (): void => {
        if (opener && opener.isConnected !== false) opener.focus();
        else this.mapCanvas.cardEls.get(node.id)?.focus?.({ preventScroll: true });
      }
    };
    const win = new TopicChatWindow(this.topicChatHost(entry), focusBack, overlay);
    this.topicChatRequest.topicChatOpen = { entry, win };
    win.mount(overlay);
  }

  closeTopicChatWindow(): void {
    const open = this.topicChatRequest.topicChatOpen;
    this.topicChatRequest.topicChatOpen = null;
    open?.win.destroy();
  }
  /** Before a repaint: takes the window out of the page; true when it held the focus. */
  detachTopicChat(): boolean {
    const open = this.topicChatRequest.topicChatOpen;
    if (!open) return false;
    const active = this.contentEl?.ownerDocument?.activeElement ?? null;
    const held = !!active && !!open.win.el.contains?.(active);
    open.win.el.remove();
    return held;
  }
  /** After a repaint: puts the window back next to its card, or closes it when its card or map is gone or its card stands on a tab (`onTab`: no research there; its draft and task stay with the entry). */
  remountTopicChat(held: boolean, onTab: (id: string) => boolean = () => false): void {
    const open = this.topicChatRequest.topicChatOpen;
    if (!open) return;
    const map = this.map;
    if (
      !map ||
      map.id !== open.entry.mapId ||
      onTab(open.entry.nodeId) ||
      !map.nodes.some(n => n.id === open.entry.nodeId)
    ) {
      this.closeTopicChatWindow();
      return;
    }
    const overlay = this.contentEl?.querySelector?.<HTMLElement>(".vam-canvas-overlay");
    if (overlay) open.win.mount(overlay, held);
  }
  private topicChatHost(entry: TopicChatEntry): TopicChatHost {
    const node = (): MapNode | undefined => this.map?.nodes.find(item => item.id === entry.nodeId);
    return {
      topicTitle: () => this.notes.get(entry.nodeId)?.title ?? node()?.path ?? "",
      mapSourceCount: () => this.mapSourcesControl?.sourceCount ?? 0,
      anchor: () => {
        const card = this.mapCanvas.cardEls.get(entry.nodeId);
        const overlay = this.contentEl?.querySelector?.<HTMLElement>(".vam-canvas-overlay");
        if (!card?.getBoundingClientRect || !overlay?.getBoundingClientRect) return null;
        const controls =
          this.contentEl?.querySelector?.<HTMLElement>(".vam-zoom-controls")?.getBoundingClientRect?.() ?? null;
        // The open AI card editor sits in the same overlay: the chat keeps clear of where it really is.
        return { card: card.getBoundingClientRect(), area: overlay.getBoundingClientRect(), controls };
      },
      session: () => entry.session,
      models: modelMenuSource(this.plugin),
      runningModel: () => (entry.session.running ? (entry.runModel ?? null) : null),
      subscribe: changed => {
        entry.watchers.add(changed);
        return () => {
          entry.watchers.delete(changed);
        };
      },
      setDraft: (kind, text) => {
        entry.session.draftKind = kind;
        entry.session.draftText = text;
      },
      submit: (kind, text) => {
        const target = node();
        return target ? this.submitTopicChat(entry, target, kind, text) : Promise.resolve(false);
      },
      steer: text => {
        // Only while this entry's task runs (the window asks only then). In the gap after the reply the steers are closed: queued.
        if (!entry.session.running || !entry.steers) return false;
        entry.steers.add(text);
        return true;
      },
      canStop: () => entry.session.running && !!entry.controller && !entry.controller.signal.aborted && !entry.steerEnd,
      stop: () => {
        if (entry.session.running && !entry.steerEnd) entry.controller?.abort();
      },
      close: () => {
        if (this.topicChatRequest.topicChatOpen?.entry === entry) this.closeTopicChatWindow();
      },
      chooseDepth: depth => {
        const choice = entry.session.choice;
        if (!choice || !INTEGRATION_DEPTHS.includes(depth)) return;
        choice.selected = depth;
        this.topicChatRequest.notifyTopicChat(entry);
      },
      confirmChoice: () => {
        const target = node();
        const choice = entry.session.choice;
        if (!target || !choice || entry.submitting) return Promise.resolve(false);
        entry.submitting = true;
        return this.submitTopicChatNow(entry, target, "synthesize", choice.text, undefined, choice.selected).finally(
          () => {
            entry.submitting = false;
          }
        );
      },
      cancelChoice: () => {
        if (!entry.session.choice) return;
        // Nothing ran and nothing was written (no record line): the card goes and one sentence says so.
        entry.session.choice = null;
        entry.session.turns.push({ role: "ai", text: t("ui.topic_chat_choice_cancelled") });
        this.topicChatRequest.notifyTopicChat(entry);
      },
      runNextStep: () => {
        const target = node();
        const next = entry.session.nextStep;
        if (!target || !next || entry.session.running || entry.session.choice) return;
        entry.eachOf = next.parentId;
        void this.submitTopicChat(entry, target, "expand", next.label).then(went => {
          if (!went) entry.eachOf = null;
        });
      },
      showOtherWays: () => {
        const other = entry.session.otherWays;
        if (!other || entry.session.running || entry.session.choice) return;
        // The quick way already ran: the card opens on the next way. Its asking line is a new one (not yet in the log).
        entry.session.otherWays = null;
        entry.session.choice = {
          ...other,
          selected: "bottom-up",
          turn: { role: "user", kind: "synthesize", text: other.text }
        };
        this.topicChatRequest.notifyTopicChat(entry);
      }
    };
  }
  /**
   * Sends one button's request. Resolves true when it started (the window clears its input), false when it was declined
   * (busy, locked, usage not confirmed: nothing started and the input stays). The task itself is not awaited here.
   */
  private async submitTopicChat(
    entry: TopicChatEntry,
    node: MapNode,
    kind: TopicChatKind,
    text: string
  ): Promise<boolean> {
    if (entry.submitting) return false;
    entry.submitting = true;
    try {
      return await this.submitTopicChatNow(entry, node, kind, text);
    } finally {
      entry.submitting = false;
    }
  }
  /**
   * `followUp`: the additions that waited for the reply to end go out as one new question. The entry is still `running`
   * (it stayed so over the gap), so that guard is skipped; every other guard is as for a typed send. The text is taken from
   * `followUp` only once the usage question is confirmed, so an addition typed while it was open rides along.
   */
  async submitTopicChatNow(
    entry: TopicChatEntry,
    node: MapNode,
    kind: TopicChatKind,
    text: string,
    followUp?: TopicChatSteers,
    depth?: IntegrationDepth
  ): Promise<boolean> {
    const map = this.map;
    if (this.closed || !map || map.id !== entry.mapId || this.presentation) return false;
    // What waited in the chat window goes back into its field: a message of its own would not be held to this card.
    if (followUp && entry.chat) return false;
    if ((!followUp && entry.session.running) || this.cardRuns.holds(node, "chat")) {
      new Notice(t("ui.ai_running_ai"));
      return false;
    }
    const note = await this.plugin.repo.readNote(node.path, map);
    if (this.runAvailability.aiLockReason("write", [node.id], new Map([[node.id, note]]))) {
      new Notice(t("ui.ai_locked_notice"));
      return false;
    }
    const userTurn: TopicChatTurn = { role: "user", kind, text };
    // The final question is worked out from what the research finds (the program integrates it last), never researched itself.
    const noResearch = kind === "research" && this.cardContext.isFinalQuestionId(node.id);
    const noChildren = kind === "synthesize" && !this.cardContext.basisNodes(node.id).length;
    if (noResearch || noChildren) {
      const reply = t(noResearch ? "ui.topic_chat_final_question_no_research" : "ui.topic_chat_no_children");
      entry.session.turns.push(userTurn, { role: "ai", text: reply });
      const quickId = this.topicChatTurns.newTopicTurnId();
      const quickAt = new Date().toISOString();
      this.topicChatRequest.writeTopicChatLine(entry, {
        type: "turn",
        id: quickId,
        at: quickAt,
        kind,
        mode: entry.session.mode,
        message: text
      });
      this.topicChatRequest.writeTopicChatLine(entry, {
        type: "result",
        id: quickId,
        at: quickAt,
        status: "done",
        text: reply
      });
      this.topicChatRequest.notifyTopicChat(entry);
      return true;
    }
    let otherWays: (TopicChatChoice & { text: string }) | null = null;
    if (kind === "synthesize" && depth === undefined && !followUp) {
      // Deeper than one level: the quick way runs at once and says what it covered; the other ways wait under
      // "Other ways to integrate" (their depth card writes no record and calls no AI until confirmed).
      const nodes = this.cardContext.subtreePlanNodes();
      const stats = subtreeStats(nodes, node.id);
      if (stats.levels > 1) {
        const basis = this.runAvailability.researchCallBasis({
          ...oneTimeMediaFrom(text),
          check: asksForCheck(text)
        });
        depth = "quick";
        otherWays = {
          levels: stats.levels,
          topics: stats.topics,
          researched: stats.researched,
          leaves: stats.unresearchedLeaves,
          children: nodes.filter(item => item.parentId === node.id).length,
          calls: {
            quick: integrationCalls(stats, "quick", basis),
            "bottom-up": integrationCalls(stats, "bottom-up", basis),
            "research-first": integrationCalls(stats, "research-first", basis)
          },
          selected: "quick",
          text
        };
      }
    }
    const controller = new AbortController();
    let started = false;
    const went = await this.plugin.confirmAiUsage(this.plugin.currentModelChoice().model, async () => {
      if (followUp) {
        text = followUp.takeQueued().join("\n\n");
        if (!text) return;
        userTurn.text = text;
      }
      started = true;
      // A card that was answered (or left for a new question) goes; its asking line is replaced by this run's own.
      const pending = entry.session.choice;
      if (pending) {
        const at = entry.session.turns.indexOf(pending.turn);
        if (depth !== undefined && at >= 0) entry.session.turns.splice(at, 1);
        entry.session.choice = null;
      }
      entry.session.turns.push(userTurn);
      entry.session.otherWays = otherWays;
      entry.session.nextStep = null;
      if (otherWays)
        entry.session.turns.push({ role: "ai", text: t("ui.topic_chat_quick_scope_0", otherWays.children) });
      entry.session.running = true;
      entry.runModel = this.runAvailability.runChoice();
      entry.runningTurnId = this.topicChatTurns.newTopicTurnId();
      // The owner of this run's additions, made in the same tick as `running = true`.
      const folded: string[] = [];
      const steers = new TopicChatSteers({
        onChange: () => {
          this.topicChatTurns.syncTopicSteerTurn(userTurn, folded, steers);
          this.topicChatRequest.notifyTopicChat(entry);
        },
        alive: () => !this.closed && this.map?.id === entry.mapId
      });
      entry.steers = steers;
      entry.steerFolded = folded;
      entry.steerEnd = null;
      entry.controller = controller;
      this.topicChatRequest.writeTopicChatLine(entry, {
        type: "turn",
        id: entry.runningTurnId,
        at: new Date().toISOString(),
        kind,
        mode: entry.session.mode,
        message: text
      });
      this.topicChatRequest.notifyTopicChat(entry);
      void this.topicChatTurns
        .runTopicChatTask(entry, node, note, kind, text, controller, steers, userTurn, depth)
        .then(() => entry.chat?.ended());
    });
    return went !== false && started;
  }
}

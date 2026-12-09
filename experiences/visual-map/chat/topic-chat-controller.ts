import { oneTimeMediaFrom } from "../../../core/one-time-media";
import { errorMessage } from "../../../core/error-message";
import {
  defaultOutputLanguage,
  existingNoteLanguage,
  mapChatLanguageSources,
  outputLanguageForMap
} from "../../../core/content-language";
import { type ChatOutcome } from "../chat-action-writer";
import { t, type ContentLanguage } from "../../../i18n";
import { Notice } from "obsidian";
import { type MapNode } from "../../../map-model";
import { researchTopicTask } from "../steps/fragments";
import { isManagedMapPath, normalizeReasoningLevel, type Note } from "../../../repository";
import {
  INTEGRATION_DEPTHS,
  integrationCalls,
  subtreeStats,
  unresearchedList,
  type IntegrationDepth
} from "../subtree-plan";
import type { AiResult } from "../../../ai/types";
import { buildMapChatContext, type MapChatOutlineNode, type MapChatTurn } from "../../../core/map-chat-context";
import type { MapChatRequest } from "../../../core/map-chat-service";
import { type MapChatAction } from "../../../core/steps/map-chat/step";
import { type ChatExpandOutcome } from "../map-chat-chain-run";
import { TopicChatRecordWriter } from "../topic-chat-record-writer";
import { topicSubtreeIds } from "../topic-chat-scope";
import {
  restoreTopicChat,
  topicChatReadsSources,
  isSafeTopicNodeId,
  type TopicChatLineInput
} from "../../../core/topic-chat-records";
import {
  TopicChatWindow,
  type TopicChatChoice,
  type TopicChatHost,
  type TopicChatKind,
  type TopicChatTurn
} from "../topic-chat";
import type { ResearchSteer } from "../../../ai/research-observer";
import { TopicChatSteers } from "../topic-chat-steer";
import { TopicChatRun, type TopicChatEntry, type TopicChatRunPorts } from "../topic-chat-run";
import { researchImageLine, researchProofLine } from "../research-proof-lines";
import { TaskOptions } from "../modals";
import { chatSynthesisOptions, nextMapChatTaskSequence } from "../view-shared";
import { researchWebLines, ResearchWebTally } from "../view-shared";
import { tallyResearch, SubtreeChainOutcome, researchMediaLine } from "../view-shared";
import type { VisualAgentMapView } from "../view";

/** Topic chat: the chat window on one topic card. Moved out of view.ts (PR #276). */
export class TopicChatController {
  constructor(private readonly view: VisualAgentMapView) {}

  readonly topicChatRun = new TopicChatRun(this.topicChatRunPorts());
  // ---- Topic chat (the small window next to a card) ------------------------------------------------------------
  topicChatEntry(node: MapNode): TopicChatEntry {
    const map = this.view.map;
    const existing = this.view.topicChatSessions.get(node.id);
    if (existing && existing.mapId === map?.id) return existing;
    const entry: TopicChatEntry = {
      nodeId: node.id,
      mapId: map?.id ?? "",
      mapPath: this.view.path,
      session: { turns: [], mode: "standard", running: false, draftKind: null, draftText: "" },
      watchers: new Set(),
      runningTurnId: null
    };
    this.view.topicChatSessions.set(node.id, entry);
    void this.restoreTopicChat(entry);
    return entry;
  }
  /** The managed folder the topic chat records of this map live in (null: kept in memory only). */
  topicChatRoot(entry: TopicChatEntry): string | null {
    // The map's current path (a rename or Organize moves it); the path from creation is only the fallback for a map that is no longer open.
    const mapPath = this.view.map?.id === entry.mapId ? this.view.path : entry.mapPath;
    return isManagedMapPath(this.view.plugin.settings, mapPath) ? this.view.plugin.repo.topicRoot(mapPath) : null;
  }
  topicChatWriter(): TopicChatRecordWriter | null {
    if (this.view.closed) return null;
    if (!this.view.topicChatRecords)
      this.view.topicChatRecords = new TopicChatRecordWriter({
        app: this.view.plugin.repo.app,
        log: (level, message) => this.view.plugin.logs.appendLog(level, message),
        disposed: () => this.view.plugin.repo.isDisposed(),
        onFailure: () => {
          new Notice(t("ui.topic_chat_record_failed"));
        },
        configDir: this.view.app.vault.configDir
      });
    return this.view.topicChatRecords;
  }
  /** Reads the saved conversation of a topic back in front of what this session already has. A turn without a result says so. */
  async restoreTopicChat(entry: TopicChatEntry): Promise<void> {
    const writer = this.topicChatWriter();
    if (!writer || !isSafeTopicNodeId(entry.nodeId)) return;
    const parsed = await writer.read(this.topicChatRoot(entry), entry.nodeId);
    if (!parsed || this.view.closed || this.view.topicChatSessions.get(entry.nodeId) !== entry) return;
    // A turn of the saved conversation sent the sources: its later writes stay behind the plan (before anything of it is used).
    if (topicChatReadsSources(parsed.lines)) entry.readsSources = true;
    const restored: TopicChatTurn[] = [];
    for (const turn of restoreTopicChat(parsed.lines)) {
      if (turn.id === entry.runningTurnId) continue;
      restored.push({
        role: "user",
        kind: turn.kind,
        text: turn.message,
        ...(turn.steers.length ? { steers: turn.steers.map(text => ({ text, state: "live" as const })) } : {})
      });
      restored.push({
        role: "ai",
        text: turn.result ? turn.result.text : t("ui.topic_chat_result_unknown"),
        ...(turn.kind === "ask" ? { markdown: true } : {})
      });
    }
    if (!restored.length) return;
    entry.session.turns.splice(0, 0, ...restored);
    this.notifyTopicChat(entry);
  }
  writeTopicChatLine(entry: TopicChatEntry, line: TopicChatLineInput): void {
    this.topicChatWriter()?.write(this.topicChatRoot(entry), entry.nodeId, line);
  }
  notifyTopicChat(entry: TopicChatEntry): void {
    for (const watcher of [...entry.watchers]) watcher();
  }
  /** A plain click on another card moves the open chat window to it (the old topic's task and draft stay with its entry). True when it moved. */
  switchTopicChat(node: MapNode, target: EventTarget | null): boolean {
    // A click inside an editing field only moves its caret: no switch, no blur.
    if ((target as Element | null)?.closest?.("input, textarea, button")) return false;
    const open = this.view.topicChatOpen;
    if (!open || !this.view.map || open.entry.mapId !== this.view.map.id || open.entry.nodeId === node.id) return false;
    if (this.view.aiLockReason("write", [node.id])) return false;
    this.openTopicChat(node);
    return this.view.topicChatOpen?.entry.nodeId === node.id;
  }
  /** Opens the topic's chat next to its card; one window at a time (opening another closes this one, its task goes on). */
  // A blocked provider says why on every entry (the palette command too), not only when a message is sent.
  // It checks the card's own model (its pin or an ancestor's), the one a sent message runs, not only the default.
  openTopicChatWithReadiness(card: MapNode, opener?: { focus(): void; isConnected?: boolean } | null): void {
    this.openTopicChat(card, opener);
    if (this.view.topicChatOpen?.entry.nodeId === card.id)
      void this.view.plugin.repo
        .readNote(card.path, this.view.map ?? undefined)
        .then(note => this.view.plugin.aiReadyForModel(note.model));
  }

  openTopicChat(node: MapNode, opener?: { focus(): void; isConnected?: boolean } | null): void {
    if (
      this.view.closed ||
      !this.view.map ||
      this.view.notesLoading() ||
      this.view.presentation ||
      this.view.bookCtl.bookLock().ai
    )
      return;
    if (this.view.aiLockReason("write", [node.id])) {
      new Notice(t("ui.ai_locked_notice"));
      return;
    }
    if (this.view.topicChatOpen?.entry.nodeId === node.id && this.view.topicChatOpen.entry.mapId === this.view.map.id)
      return;
    const overlay = this.view.contentEl?.querySelector?.<HTMLElement>(".vam-canvas-overlay");
    if (!overlay) return;
    this.closeTopicChatWindow();
    const entry = this.topicChatEntry(node);
    // Closing gives the focus back to the control that opened the chat; when it is gone (a menu or command has none, a repaint
    // replaced the card) the card of the topic takes it, so the focus never falls to the page body.
    const focusBack = {
      focus: (): void => {
        if (opener && opener.isConnected !== false) opener.focus();
        else this.view.cardEls.get(node.id)?.focus?.({ preventScroll: true });
      }
    };
    const win = new TopicChatWindow(this.topicChatHost(entry), focusBack, overlay);
    this.view.topicChatOpen = { entry, win };
    win.mount(overlay);
  }
  closeTopicChatWindow(): void {
    const open = this.view.topicChatOpen;
    this.view.topicChatOpen = null;
    open?.win.destroy();
  }
  /** Before a repaint: takes the window out of the page; true when it held the focus. */
  detachTopicChat(): boolean {
    const open = this.view.topicChatOpen;
    if (!open) return false;
    const active = this.view.contentEl?.ownerDocument?.activeElement ?? null;
    const held = !!active && !!open.win.el.contains?.(active);
    open.win.el.remove();
    return held;
  }
  /** After a repaint: puts the window back next to its card, or closes it when its card or map is gone. */
  remountTopicChat(held: boolean): void {
    const open = this.view.topicChatOpen;
    if (!open) return;
    const map = this.view.map;
    if (!map || map.id !== open.entry.mapId || !map.nodes.some(n => n.id === open.entry.nodeId)) {
      this.closeTopicChatWindow();
      return;
    }
    const overlay = this.view.contentEl?.querySelector?.<HTMLElement>(".vam-canvas-overlay");
    if (overlay) open.win.mount(overlay, held);
  }
  topicChatHost(entry: TopicChatEntry): TopicChatHost {
    const node = (): MapNode | undefined => this.view.map?.nodes.find(item => item.id === entry.nodeId);
    return {
      topicTitle: () => this.view.notes.get(entry.nodeId)?.title ?? node()?.path ?? "",
      mapSourceCount: () => this.view.mapSourcesControl?.sourceCount ?? 0,
      anchor: () => {
        const card = this.view.cardEls.get(entry.nodeId);
        const overlay = this.view.contentEl?.querySelector?.<HTMLElement>(".vam-canvas-overlay");
        if (!card?.getBoundingClientRect || !overlay?.getBoundingClientRect) return null;
        const controls =
          this.view.contentEl?.querySelector?.<HTMLElement>(".vam-zoom-controls")?.getBoundingClientRect?.() ?? null;
        // The open AI card editor sits in the same overlay: the chat keeps clear of where it really is.
        const avoid = this.view.aiCardOpen?.win.el.getBoundingClientRect?.() ?? null;
        return { card: card.getBoundingClientRect(), area: overlay.getBoundingClientRect(), controls, avoid };
      },
      session: () => entry.session,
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
        if (this.view.topicChatOpen?.entry === entry) this.closeTopicChatWindow();
      },
      chooseDepth: depth => {
        const choice = entry.session.choice;
        if (!choice || !INTEGRATION_DEPTHS.includes(depth)) return;
        choice.selected = depth;
        this.notifyTopicChat(entry);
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
        this.notifyTopicChat(entry);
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
        this.notifyTopicChat(entry);
      }
    };
  }
  topicChatBusy(node: MapNode): boolean {
    const path = node.path;
    return (
      this.view.plugin.topicRuns.isBusy(path) ||
      this.view.plugin.quickExpandPending.has(path) ||
      this.view.startingTasks.has(path) ||
      this.view.plugin.topicRuns.syntheses(this.view).topics.get(path)?.state === "running"
    );
  }
  /**
   * Sends one button's request. Resolves true when it started (the window clears its input), false when it was declined
   * (busy, locked, usage not confirmed: nothing started and the input stays). The task itself is not awaited here.
   */
  async submitTopicChat(entry: TopicChatEntry, node: MapNode, kind: TopicChatKind, text: string): Promise<boolean> {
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
    const map = this.view.map;
    if (this.view.closed || !map || map.id !== entry.mapId || this.view.presentation) return false;
    if ((!followUp && entry.session.running) || this.topicChatBusy(node)) {
      new Notice(t("ui.ai_running_ai"));
      return false;
    }
    const note = await this.view.plugin.repo.readNote(node.path, map);
    if (this.view.aiLockReason("write", [node.id], new Map([[node.id, note]]))) {
      new Notice(t("ui.ai_locked_notice"));
      return false;
    }
    const userTurn: TopicChatTurn = { role: "user", kind, text };
    if (kind === "synthesize" && !this.view.basisNodes(node.id).length) {
      entry.session.turns.push(userTurn, { role: "ai", text: t("ui.topic_chat_no_children") });
      const quickId = this.view.newTopicTurnId();
      const quickAt = new Date().toISOString();
      this.writeTopicChatLine(entry, {
        type: "turn",
        id: quickId,
        at: quickAt,
        kind,
        mode: entry.session.mode,
        message: text
      });
      this.writeTopicChatLine(entry, {
        type: "result",
        id: quickId,
        at: quickAt,
        status: "done",
        text: t("ui.topic_chat_no_children")
      });
      this.notifyTopicChat(entry);
      return true;
    }
    let otherWays: (TopicChatChoice & { text: string }) | null = null;
    if (kind === "synthesize" && depth === undefined && !followUp) {
      // Deeper than one level: the quick way runs at once and says what it covered; the other ways wait under
      // "Other ways to integrate" (their depth card writes no record and calls no AI until confirmed).
      const nodes = this.view.subtreePlanNodes();
      const stats = subtreeStats(nodes, node.id);
      if (stats.levels > 1) {
        const basis = this.view.researchCtl.researchCallBasis(oneTimeMediaFrom(text));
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
    // A question runs on the content model; an expansion draws the tree.
    const went = await this.view.plugin.confirmAiUsage(
      kind === "expand" ? this.view.treeModelIdFor(note) : note.model,
      async () => {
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
        if (otherWays)
          entry.session.turns.push({ role: "ai", text: t("ui.topic_chat_quick_scope_0", otherWays.children) });
        entry.session.running = true;
        entry.runningTurnId = this.view.newTopicTurnId();
        // The owner of this run's additions, made in the same tick as `running = true`.
        const folded: string[] = [];
        const steers = new TopicChatSteers({
          onChange: () => {
            this.view.syncTopicSteerTurn(userTurn, folded, steers);
            this.notifyTopicChat(entry);
          },
          alive: () => !this.view.closed && this.view.map?.id === entry.mapId
        });
        entry.steers = steers;
        entry.steerFolded = folded;
        entry.steerEnd = null;
        entry.controller = controller;
        this.writeTopicChatLine(entry, {
          type: "turn",
          id: entry.runningTurnId,
          at: new Date().toISOString(),
          kind,
          mode: entry.session.mode,
          message: text
        });
        this.notifyTopicChat(entry);
        void this.runTopicChatTask(entry, node, note, kind, text, controller, steers, userTurn, depth);
      }
    );
    return went !== false && started;
  }
  /** Runs one request to its end, then tells the result in one sentence (window open) or by Notice (window closed). */
  async runTopicChatTask(
    entry: TopicChatEntry,
    node: MapNode,
    note: Note,
    kind: TopicChatKind,
    text: string,
    controller: AbortController,
    steers: TopicChatSteers,
    userTurn: TopicChatTurn,
    depth?: IntegrationDepth
  ): Promise<void> {
    const turnId = entry.runningTurnId;
    const live = (): boolean => !this.view.closed && this.view.map?.id === entry.mapId;
    try {
      await this.runTopicChatBody(entry, node, note, kind, text, controller, steers, userTurn, depth);
    } finally {
      // No additions: `settleTopicChat` already freed the entry, exactly as before.
      if (entry.steers === steers && (steers.entries.length || entry.steerFolded?.length) && entry.session.running)
        await this.topicChatRun.endSteers(entry, steers, turnId, live);
    }
  }
  async runTopicChatBody(
    entry: TopicChatEntry,
    node: MapNode,
    note: Note,
    kind: TopicChatKind,
    text: string,
    controller: AbortController,
    steers: TopicChatSteers,
    userTurn: TopicChatTurn,
    depth?: IntegrationDepth
  ): Promise<void> {
    const mapId = entry.mapId;
    // The map id, not its path: a rename or Organize meanwhile moves the file but the result still belongs here.
    const live = (): boolean => !this.view.closed && this.view.map?.id === mapId;
    const hooks = this.view.backgroundHooks(node.path, node);
    let began = false;
    const endHooks = (): void => {
      if (!began) return;
      began = false;
      hooks.end();
    };
    try {
      const language = defaultOutputLanguage(
        this.view.plugin.settings.language,
        note.title,
        existingNoteLanguage(note),
        this.view.outputLanguageMemory().outputLanguage,
        this.view.map?.title
      );
      if (kind === "ask") {
        await this.topicChatRun.ask(entry, node, note, text, controller, language, live, hooks, steers);
        return;
      }
      if (kind === "expand") {
        const outcome = await this.view.chatMapActions.chatExpand(node, text, controller.signal, steers);
        // A failure was already told by chatExpand's own Notice; a success with the window closed is told here.
        if (outcome.status === "succeeded")
          this.settleTopicChat(
            entry,
            t("ui.topic_chat_expand_done_0_1", outcome.titles.length, outcome.titles.join(t("ui.list_separator"))),
            live,
            true,
            "done"
          );
        else if (outcome.status === "stopped")
          this.settleTopicChat(entry, t("ui.topic_chat_stopped"), live, false, "stopped");
        else this.settleTopicChat(entry, t("ui.topic_chat_failed_0", outcome.reason), live, false, "failed");
        return;
      }
      began = true;
      hooks.begin(controller, kind === "research" ? "research" : undefined);
      if (kind === "research") {
        const { result, failure, media } = await this.runTopicChatResearch(
          node,
          note,
          language,
          text,
          controller.signal,
          endHooks,
          endHooks,
          steers,
          true,
          oneTimeMediaFrom(text)
        );
        endHooks();
        const stopped =
          controller.signal.aborted ||
          failure === t("ui.research_stopped_existing_content_was_preserved") ||
          failure === t("ui.ai_task_cancelled");
        if (result) {
          // The window is closed: the usual Notice tells it.
          if (!this.topicChatOpenFor(entry)) hooks.completed?.("research");
          this.settleTopicChat(
            entry,
            [
              `${t("ui.topic_chat_research_done")} ${media ?? researchMediaLine(this.view.modeOptions(), { images: false, videos: false })}`,
              researchProofLine(result.proof ? [result.proof] : []),
              researchImageLine(result.image ? [result.image] : [])
            ]
              .filter(Boolean)
              .join(" "),
            live,
            false,
            "done"
          );
        } else if (stopped) this.settleTopicChat(entry, t("ui.topic_chat_stopped"), live, false, "stopped");
        else if (failure) this.settleTopicChat(entry, t("ui.topic_chat_failed_0", failure), live, true, "failed");
        else this.settleTopicChat(entry, t("ui.topic_chat_result_unknown"), live, true, "failed");
        return;
      }
      // synthesize: subtopics that were never researched are researched first (same mode), then everything is integrated.
      const children = this.view.map?.nodes.filter(item => item.parentId === node.id).length ?? 0;
      // A chosen depth over a deeper subtree: the subtopics below are handled first, one step after the other, then the root.
      let chain: SubtreeChainOutcome | null = null;
      if (depth !== undefined && subtreeStats(this.view.subtreePlanNodes(), node.id).levels > 1) {
        chain = await this.view.runSubtreeChain(
          entry,
          node,
          language,
          controller,
          steers,
          depth,
          live,
          oneTimeMediaFrom(text)
        );
        if (chain.halt) {
          endHooks();
          if (chain.halt === "failed")
            this.settleTopicChat(
              entry,
              t("ui.topic_chat_failed_0", t("ui.topic_chat_failed_subtree")),
              live,
              true,
              "failed"
            );
          else
            this.settleTopicChat(
              entry,
              [t("ui.topic_chat_subtree_stopped_0_1", chain.done, chain.total), chain.reason].filter(Boolean).join(" "),
              live,
              false,
              "stopped"
            );
          return;
        }
      }
      const toResearch = (chain ? [] : (this.view.map?.nodes ?? [])).filter(item => {
        if (item.parentId !== node.id) return false;
        const status = this.view.notes.get(item.id)?.status;
        return (status === "idea" || status === "error") && !this.topicChatBusy(item);
      });
      let researchedFirst = 0;
      const web: ResearchWebTally = chain?.web ?? { searches: 0 };
      if (toResearch.length) {
        // The subtopic researches take no additions (they are not this request): what is typed meanwhile waits, and goes
        // into the integration's text below, once.
        steers.live(false);
        for (const child of toResearch) {
          if (controller.signal.aborted || !live()) break;
          const childNote = await this.view.plugin.repo.readNote(child.path, this.view.map ?? undefined);
          const done = await this.runTopicChatResearch(
            child,
            childNote,
            language,
            "",
            controller.signal,
            undefined,
            undefined,
            undefined,
            true,
            oneTimeMediaFrom(text)
          );
          if (done.result) researchedFirst++;
          tallyResearch(web, done.result);
        }
        if (controller.signal.aborted) {
          endHooks();
          this.settleTopicChat(entry, t("ui.topic_chat_stopped"), live, false, "stopped");
          return;
        }
        if (!researchedFirst) {
          endHooks();
          this.settleTopicChat(
            entry,
            t("ui.topic_chat_failed_0", t("ui.topic_chat_failed_children")),
            live,
            true,
            "failed"
          );
          return;
        }
        await this.view.hydrate();
      }
      let direction = text;
      if (toResearch.length || chain) {
        const early = steers.takeQueued();
        steers.live(true);
        if (early.length) {
          entry.steerFolded?.push(...early);
          this.view.syncTopicSteerTurn(userTurn, entry.steerFolded ?? [], steers);
          this.notifyTopicChat(entry);
          direction = [text, ...early].join("\n\n");
        }
      }
      let written = false;
      let failure: string | undefined;
      await this.view.synthesisCtl.startSynthesis(
        node,
        {
          ...chatSynthesisOptions({
            outputLanguage: language,
            referenceGroups: await this.view.readMapSourceGroups(controller.signal)
          }),
          // Only a chosen depth over a deeper subtree (the chain) sends the outline; a plain integration keeps its old form.
          ...(depth !== undefined ? { subtreeIntegration: true } : {}),
          signal: controller.signal,
          onProgress: () => {},
          steer: steers
        },
        direction,
        message => {
          failure = message;
          endHooks();
        },
        endHooks,
        {
          isOpen: () => false,
          accepted: cancel => controller.signal.addEventListener("abort", cancel, { once: true }),
          onWritten: () => {
            written = true;
          }
        }
      );
      endHooks();
      const webText = researchWebLines(web).map(line => line.text);
      if (written && chain) {
        const finished = unresearchedList(this.view.subtreePlanNodes(), node.id);
        this.settleTopicChat(
          entry,
          [t("ui.topic_chat_subtree_done_0_1_2", chain.read, finished.total, chain.rewritten + 1), ...webText].join(
            " "
          ),
          live,
          false,
          "done"
        );
      } else if (written)
        this.settleTopicChat(
          entry,
          [
            researchedFirst
              ? t("ui.topic_chat_synthesis_researched_first_0_1", researchedFirst, children)
              : t("ui.topic_chat_synthesis_done_0", children),
            ...webText
          ].join(" "),
          live,
          false,
          "done"
        );
      else if (controller.signal.aborted || failure === t("ui.ai_task_cancelled"))
        this.settleTopicChat(
          entry,
          chain ? t("ui.topic_chat_subtree_stopped_0_1", chain.done, chain.total) : t("ui.topic_chat_stopped"),
          live,
          false,
          "stopped"
        );
      else
        this.settleTopicChat(
          entry,
          t("ui.topic_chat_failed_0", failure ?? t("ui.ai_task_cancelled")),
          live,
          true,
          "failed"
        );
    } catch (error) {
      endHooks();
      const stopped = controller.signal.aborted;
      this.settleTopicChat(
        entry,
        stopped ? t("ui.topic_chat_stopped") : t("ui.topic_chat_failed_0", errorMessage(error)),
        live,
        !stopped,
        stopped ? "stopped" : "failed"
      );
    }
  }
  /** One research run for the topic chat (own task, no selection and no side-panel state); resolves when it has ended. */
  async runTopicChatResearch(
    node: MapNode,
    note: Note,
    language: ContentLanguage,
    text: string,
    signal: AbortSignal,
    accepted?: () => void,
    launched?: () => void,
    steer?: ResearchSteer,
    charts = true,
    /** The chat's "this time" words for images and videos: they win over the settings for this run only and are never saved. */
    once: Partial<Pick<TaskOptions, "visualMode" | "videoMode">> = {}
  ): Promise<{ result?: AiResult; failure?: string; media: string }> {
    let result: AiResult | undefined;
    let failure: string | undefined;
    const media = researchMediaLine(
      { ...this.view.modeOptions(), ...once },
      { images: once.visualMode !== undefined, videos: once.videoMode !== undefined }
    );
    const referenceGroups = await this.view.readMapSourceGroups(signal);
    // A card researched alone follows the plan stored in its notes; two plan blocks stop it before any AI call.
    const twoBlocks = await this.view.twoBlocksStop([node.id], signal);
    if (twoBlocks)
      return {
        failure: t("ui.research_plan_two_blocks_0", this.view.describeForReview(twoBlocks)?.title ?? twoBlocks),
        media
      };
    const stored = (await this.view.storedBriefsFor([node], async () => language, signal)).get(node.id);
    const runStyle = await this.view.detailTemplateFor(node, undefined, undefined, language);
    const handle = await this.view.runAgent(
      node,
      done => {
        result = done;
      },
      message => {
        failure = message;
      },
      {
        runStyle,
        task: [note.prompt || researchTopicTask(language, note.title), text].filter(Boolean).join("\n\n"),
        referenceGroups,
        // Within one request the map's sources go in as written; larger ones are still extracted first.
        referenceDelivery: "direct",
        signal,
        outputLanguage: language,
        rules: "",
        ...this.view.modeOptions(),
        ...once,
        // Depth "fast" adds no charts; "normal" and "deep" follow the diagrams setting (chartEligible).
        addCharts: charts && this.view.modeOptions().researchDepth !== "fast",
        ...(stored ? { planBrief: stored.text } : {}),
        ...(stored?.figureNames.length ? { planFigureNames: [...stored.figureNames] } : {})
      },
      accepted,
      undefined,
      steer
    );
    launched?.();
    if (handle) await handle.finished;
    return { result, failure, media };
  }
  /** The request of a free question: the context holds this topic and what is under it, nothing else of the map. */
  async buildTopicChatRequest(
    entry: TopicChatEntry,
    node: MapNode,
    note: Note,
    message: string,
    signal: AbortSignal
  ): Promise<MapChatRequest> {
    const map = this.view.map!;
    const settings = this.view.plugin.settings;
    const scope = topicSubtreeIds(map.nodes, node.id);
    const byId = new Map(map.nodes.map(item => [item.id, item]));
    const summaryOf = (id: string): string => this.view.chatMapActions.chatTopicState(id)?.summary ?? "";
    const titleOf = (item: MapNode): string => this.view.chatMapActions.chatTopicState(item.id)?.title ?? item.path;
    const depthOf = (item: MapNode): number => {
      let depth = 0;
      for (let at: MapNode | undefined = item; at && at.id !== node.id && depth < 200; depth++)
        at = at.parentId ? byId.get(at.parentId) : undefined;
      return depth;
    };
    const outline: MapChatOutlineNode[] = this.view
      .onScreenSiblingOrder(map)
      .filter(item => scope.has(item.id))
      .map(item => {
        const strength = this.view.hypothesisStrengthOf(item.id),
          leaning = this.view.hypothesisLeaningOf(item.id);
        return {
          id: item.id,
          title: titleOf(item),
          summary: summaryOf(item.id),
          // The topic is the root of what the model sees: its own parent is outside and is not named.
          parentId: item.id === node.id ? null : item.parentId,
          depth: depthOf(item),
          kind: this.view.topicKindOf(item.id),
          ...(leaning ? { leaning } : {}),
          ...(strength ? { strength } : {}),
          ...(this.view.notes.get(item.id)?.aiLocked ? { aiLocked: true } : {})
        };
      });
    const history: MapChatTurn[] = [];
    const turns = entry.session.turns;
    for (let i = 0; i + 1 < turns.length; i++)
      if (turns[i].role === "user" && turns[i].kind === "ask" && turns[i + 1].role === "ai")
        history.push(
          {
            role: "user",
            // What the task took in while it ran is part of what was asked.
            text: [
              turns[i].text,
              ...(turns[i].steers ?? []).filter(item => item.state === "live").map(item => item.text)
            ].join("\n\n")
          },
          { role: "assistant", text: turns[i + 1].text }
        );
    // The condensing is an AI call on this model: it waits for this model's usage notice (the question's own notice may be the
    // topic's model, another provider).
    const choice = this.view.plugin.currentModelChoice();
    if (
      this.view.plugin.usageNoticePending?.(choice.model) &&
      !(await this.view.plugin.confirmAiUsage(choice.model, async () => {}))
    )
      throw new Error(t("ui.ai_task_cancelled"));
    if (signal.aborted) throw new Error(t("ui.ai_task_cancelled"));
    const mapSources = await this.view.chatMapActions.chatMapSources(signal, choice);
    const context = buildMapChatContext({
      mapTitle: map.title,
      mapFolder: this.view.plugin.repo.topicRoot(this.view.path),
      mapTitles: [],
      noEditableMap: !isManagedMapPath(settings, this.view.path),
      outline,
      selected: [
        {
          id: node.id,
          title: titleOf(node),
          summary: summaryOf(node.id),
          detail: note.detail,
          path: node.path
        }
      ],
      references: [],
      snippets: [],
      files: [],
      aim: !this.view.relationsEnabled(),
      relations: this.view.relationsEnabled()
        ? (map.topicRelations ?? []).filter(relation => scope.has(relation.from) && scope.has(relation.to))
        : [],
      activeFile: null,
      history,
      ...(mapSources ? { mapSources } : {})
    });
    // Sent once, untrusted for every later turn of this topic's conversation.
    if (context.mapSourcesSent) {
      entry.readsSources = true;
      if (entry.runningTurnId)
        this.writeTopicChatLine(entry, { type: "sources", id: entry.runningTurnId, at: new Date().toISOString() });
    }
    // The prompt hides the topic's parent (outline parentId null), but the stale check compares against the real one:
    // keep the baseline true so a topic that is not the map root is not judged moved. `topicHashes` is never sent to the model.
    if (context.topicHashes[node.id])
      context.topicHashes[node.id] = { ...context.topicHashes[node.id], parentId: node.parentId };
    return {
      message,
      context,
      language: settings.language,
      contentLanguage: outputLanguageForMap(map, settings.language, ...mapChatLanguageSources(message)),
      model: settings.cliModel,
      reasoning: normalizeReasoningLevel(settings.cliReasoning),
      ...this.view.usageMapField()
    };
  }
  /** Carries out a research, expansion or integration a free question asked for, on the topics it names (all inside the subtree). */
  async runTopicChatAction(
    action: Extract<MapChatAction, { kind: "run_map_action" }>,
    targets: string[],
    language: ContentLanguage,
    signal: AbortSignal
  ): Promise<ChatOutcome> {
    let done = 0;
    let reason = t("ui.map_chat_skip_unavailable");
    // True while `reason` is one chatExpand already told by a Notice.
    let noticed = false;
    const web: ResearchWebTally = { searches: 0 };
    for (const id of targets) {
      if (signal.aborted) break;
      const target = this.view.map?.nodes.find(item => item.id === id);
      if (!target) continue;
      if (this.topicChatBusy(target)) {
        reason = t("ui.ai_running_ai");
        noticed = false;
        continue;
      }
      const note = await this.view.plugin.repo.readNote(target.path, this.view.map ?? undefined);
      if (this.view.aiLockReason("write", [id], new Map([[id, note]]))) {
        reason = t("ui.ai_locked_notice");
        noticed = false;
        continue;
      }
      if (action.action === "research_standard") {
        const run = await this.runTopicChatResearch(
          target,
          note,
          language,
          action.direction,
          signal,
          undefined,
          undefined,
          undefined,
          true,
          {
            ...(action.images ? { visualMode: "on" as const } : action.imagesOff ? { visualMode: "off" as const } : {}),
            ...(action.videos ? { videoMode: "on" as const } : action.videosOff ? { videoMode: "off" as const } : {})
          }
        );
        if (run.result) done++;
        else if (run.failure) {
          reason = run.failure;
          noticed = false;
        }
        tallyResearch(web, run.result);
      } else if (action.action === "expand") {
        // The reply came from the content model; the expansion is its own call on the tree model, which asks for its usage notice.
        const expanded: { outcome?: ChatExpandOutcome } = {};
        await this.view.plugin.confirmAiUsage(this.view.treeModelIdFor(note), async () => {
          expanded.outcome = await this.view.chatMapActions.chatExpand(target, action.direction, signal);
        });
        const { outcome } = expanded;
        if (!outcome) {
          reason = t("ui.map_chat_skip_unavailable");
          noticed = false;
        } else if (outcome.status === "succeeded") done++;
        else if (outcome.status === "failed") {
          reason = outcome.reason;
          noticed = true;
        }
      } else if (action.action === "synthesize") {
        let written = false;
        await this.view.synthesisCtl.startSynthesis(
          target,
          {
            ...chatSynthesisOptions({
              outputLanguage: language,
              referenceGroups: await this.view.readMapSourceGroups(signal)
            }),
            signal,
            onProgress: () => {}
          },
          action.direction,
          message => {
            reason = message;
            noticed = false;
          },
          () => {},
          {
            isOpen: () => false,
            onWritten: () => {
              written = true;
            }
          }
        );
        if (written) done++;
      }
    }
    const lines = researchWebLines(web).map(line => line.text);
    return done
      ? { status: "done", ...(lines.length ? { web: lines } : {}) }
      : { status: "failed", reason, ...(noticed ? { noticed } : {}) };
  }
  topicChatOpenFor(entry: TopicChatEntry): boolean {
    return this.view.topicChatOpen?.entry === entry;
  }
  settleTopicChat(...args: Parameters<TopicChatRun["settle"]>): void {
    this.topicChatRun.settle(...args);
  }
  /** What the topic chat run needs of this view; every port reads the view when called (tests patch it). */
  topicChatRunPorts(): TopicChatRunPorts {
    return {
      closed: () => this.view.closed,
      path: () => this.view.path,
      map: () => this.view.map,
      taskKey: () => `topic-chat-ask:${nextMapChatTaskSequence()}`,
      registerTask: (key, controller) => this.view.plugin.activeTasks?.set(key, controller),
      unregisterTask: key => this.view.plugin.activeTasks?.delete(key),
      requestChat: (...a) => this.view.plugin.mapChat.chat(...a),
      buildRequest: (e, n, no, m, s) => this.buildTopicChatRequest(e, n, no, m, s),
      applyActions: (...a) => this.view.chatApply.applyMapChatActions(...a),
      runAction: (...a) => this.runTopicChatAction(...a),
      errorText: e => this.view.chatSend.chatErrorText(e),
      notice: t => {
        new Notice(t);
      },
      researchBasis: () => this.view.researchCtl.researchCallBasis(),
      window: e => (this.view.topicChatOpen?.entry === e ? this.view.topicChatOpen.win : null),
      notify: e => this.notifyTopicChat(e),
      writeLine: (e, l) => this.writeTopicChatLine(e, l),
      followUp: (e, n, s) => this.submitTopicChatNow(e, n, "ask", "", s)
    };
  }
}

import type { ChatView } from "./chat-view";
import { findAnnotatedImage } from "./canvas-items";
import {
  ChatActionWriter,
  chatAppearanceChange,
  chatTouchesTab,
  skipped,
  type ChatOutcome,
  type ChatRun,
  chatFailureReason
} from "./chat-action-writer";
import { t, type TranslationKey } from "../../i18n";
import { chatActionLabel, chatKindText, type ChatLabelMap } from "./chat-action-label";
import { type MapDocument } from "../../map-model";
import { type Note, type TopicAppearanceChange } from "../../repository";
import { type TopicKind } from "../../note-values";
import { type MapChatLine, type MapChatOrigin, settledLine } from "./map-chat";
import { mediaModelFor } from "./model-choices";
import { newChatImageBatch } from "./chat-image-finder";
import { chatBasisFor, createdParentsOf } from "../../core/map-chat-basis";
import type { MapChatResult } from "../../core/map-chat-service";
import { MAP_CHAT_NEW_PREFIX, type MapChatAction } from "../../core/steps/map-chat/step";
import type { CardTaskContext } from "./card-task-context";
import type { ChatActionStart } from "./chat-action-start";
import type { ChatRequest } from "./chat-request";
import type { RunAvailability } from "./run-availability";
import type { ChatMapSwitch } from "./chat-map-switch";
import type { MapSession } from "./session/map-session";
import type VisualAgentMapPlugin from "../../main";
import { startedWork } from "./chat-undone";
import type { ChatReply } from "./chat-reply-batch";
import type { ChatApplyOptions } from "./chat-reply-loop";

export function chatLine(label: string, outcome: ChatOutcome): MapChatLine {
  // The picture searches of the action: the line follows their blocks from then on (settledLine).
  if (outcome.status === "done" && outcome.images) {
    const line: MapChatLine = { status: "done", text: "", imageGroup: outcome.images };
    return { ...line, text: settledLine(line).text };
  }
  if (outcome.status === "done" && outcome.covers) {
    const line: MapChatLine = { status: "done", text: "", covers: outcome.covers };
    return { ...line, text: settledLine(line).text };
  }
  if (outcome.status === "done")
    return {
      status: "done",
      ...(outcome.basis ? { basis: outcome.basis } : {}),
      ...(outcome.loud ? { loud: true } : {}),
      ...(outcome.summaryCard ? { summaryCard: outcome.summaryCard } : {}),
      ...(outcome.kept
        ? { kept: { ...outcome.kept, plain: t("ui.map_chat_line_done_0", outcome.label ?? label) } }
        : {}),
      text:
        t("ui.map_chat_line_done_0", outcome.label ?? label) +
        (outcome.note ?? "") +
        (outcome.skippedCards ? t("ui.map_chat_line_cards_skipped_hidden_0", outcome.skippedCards) : "")
    };
  return {
    status: outcome.status,
    ...(outcome.noticed ? { noticed: true } : {}),
    ...(outcome.summaryCard ? { summaryCard: outcome.summaryCard } : {}),
    ...(outcome.kept ? { kept: { ...outcome.kept, plain: t("ui.map_chat_line_done_0", label) } } : {}),
    text: t(
      outcome.status === "skipped" ? "ui.map_chat_line_skipped_0_1" : "ui.map_chat_line_failed_0_1",
      label,
      outcome.reason
    )
  };
}
/**
 * Swaps `new:<ref>` target ids for the cards they became; null when every target was a card that was never created.
 */
export function chatResolveTargets(
  action: Extract<MapChatAction, { kind: "select_topics" | "run_map_action" }>,
  run: ChatRun
): { action: Extract<MapChatAction, { kind: "select_topics" | "run_map_action" }> } | null {
  if (action.kind === "select_topics" && action.all) return { action };
  const ids = action.nodeIds
    .map(id => (id.startsWith(MAP_CHAT_NEW_PREFIX) ? run.refs.get(id.slice(MAP_CHAT_NEW_PREFIX.length)) : id))
    .filter((id): id is string => !!id);
  // A target list that lost all its entries must not turn into "the current selection".
  if (action.nodeIds.length && !ids.length) return null;
  return { action: { ...action, nodeIds: ids } };
}
/**
 * The line with the one card it is about (P2.4a), so the panel can offer "Locate": the card an add_child made (the first the run
 * gained from `made` on), else the action's nodeId or its only nodeIds entry, a `new:` ref resolved to the card this reply made.
 * Kept in memory only: the record does not save it.
 */
export function chatTargetLine(line: MapChatLine, action: MapChatAction, run: ChatRun, made: number): MapChatLine {
  let raw: string | undefined;
  if (action.kind === "add_child") raw = run.created[made];
  else if ("nodeId" in action && typeof action.nodeId === "string") raw = action.nodeId;
  else if ("nodeIds" in action && Array.isArray(action.nodeIds) && action.nodeIds.length === 1) raw = action.nodeIds[0];
  const id = raw?.startsWith(MAP_CHAT_NEW_PREFIX) ? run.refs.get(raw.slice(MAP_CHAT_NEW_PREFIX.length)) : raw;
  return id ? { ...line, nodeId: id } : line;
}

/** What finishing a chat reply needs from the map view. */
export interface ChatReplyLaterHost {
  plugin(): Pick<VisualAgentMapPlugin, "modelLabel" | "mutate">;
  session(): MapSession;
  cardContext(): Pick<CardTaskContext, "relationsEnabled">;
  mapSwitch(): Pick<ChatMapSwitch, "open">;
  chatActions(): Pick<ChatActionStart, "runChatSelection">;
  chatWriter(): ChatActionWriter;
  chat(): Pick<ChatView, "isBusy" | "showChoices"> | null;
  chatRequest(): Pick<ChatRequest, "chatTopicState">;
  runAvailability(): Pick<RunAvailability, "chatChoice">;
  closed(): boolean;
  chatApplying(): boolean;
  sendMapChat(again: MapChatOrigin): Promise<void>;
  chatPickKind(ids: string[], kind: TopicKind): Promise<void>;
  knowledgeRefLabel(id: string): string | null;
}

/** The actions of a reply that run after its writes, the reply's lines, and the labels they carry. */
export class ChatReplyLater {
  constructor(private readonly host: ChatReplyLaterHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get notes(): Map<string, Note> {
    return this.host.session().notes;
  }
  private get history(): MapSession["history"] {
    return this.host.session().history;
  }
  private get plugin(): ReturnType<ChatReplyLaterHost["plugin"]> {
    return this.host.plugin();
  }
  private get mapSwitch(): ReturnType<ChatReplyLaterHost["mapSwitch"]> {
    return this.host.mapSwitch();
  }
  private get cardContext(): ReturnType<ChatReplyLaterHost["cardContext"]> {
    return this.host.cardContext();
  }
  private get chatActions(): ReturnType<ChatReplyLaterHost["chatActions"]> {
    return this.host.chatActions();
  }
  private get chatWriter(): ChatActionWriter {
    return this.host.chatWriter();
  }
  private get chat(): ReturnType<ChatReplyLaterHost["chat"]> {
    return this.host.chat();
  }
  private get chatRequest(): ReturnType<ChatReplyLaterHost["chatRequest"]> {
    return this.host.chatRequest();
  }
  private get runAvailability(): ReturnType<ChatReplyLaterHost["runAvailability"]> {
    return this.host.runAvailability();
  }
  /** The actions that run once the writes are done, then the reply's lines. */
  async finishReply(
    reply: ChatReply,
    result: Pick<MapChatResult, "actions" | "rejected"> & { message?: string },
    options: ChatApplyOptions,
    later: readonly number[],
    hidden: ReadonlySet<number>,
    refTitles: ReadonlyMap<string, string>,
    selection: { ids: string[] }
  ): Promise<MapChatLine[]> {
    /** The research count lines the topic chat's actions ran (they follow the action lines). */
    const webLines: MapChatLine[] = [];
    // The cards this reply has already started a picture search for (a card is searched once per reply).
    const laterBatch = newChatImageBatch();
    const scope = options.topicScope;
    const { anchor, same, lost, lines, run, touched } = reply;
    for (const index of later) {
      const action = result.actions[index];
      const label = this.chatActionLabel(action, refTitles, selection.ids);
      let outcome: ChatOutcome;
      const before = startedWork(options.work);
      if (!same()) outcome = lost();
      else if (reply.noNewMap) outcome = skipped(reply.noNewMapReason);
      else if (chatTouchesTab(action, run, this.map?.nodes ?? [])) outcome = skipped("ui.map_chat_skip_plain_tab");
      else {
        try {
          if (scope && action.kind === "run_map_action") {
            // `new:<ref>` names a card this reply made: swap in its real id (a card that was never made is skipped).
            const resolved = chatResolveTargets(action, run);
            const ids = resolved?.action.nodeIds ?? [];
            const targets = ids.length ? ids : [scope.rootId];
            outcome = !resolved
              ? skipped("ui.map_chat_skip_parent_missing")
              : scope.run
                ? await scope.run(action, targets)
                : skipped("ui.map_chat_skip_unavailable");
          } else if (action.kind === "open_map") {
            outcome = await this.mapSwitch.open(action.title, anchor, same);
            if (outcome.status === "done") touched.add(anchor.path);
          } else if (action.kind === "ask_topic_kind") {
            // Cards this reply made are named by their real ids; one that was never made is left out.
            const ids = action.nodeIds
              .map(id => (id.startsWith(MAP_CHAT_NEW_PREFIX) ? run.refs.get(id.slice(MAP_CHAT_NEW_PREFIX.length)) : id))
              .filter((id): id is string => !!id && !!this.map?.nodes.some(node => node.id === id));
            if (!ids.length) outcome = skipped("ui.map_chat_skip_topic_gone");
            else if (!this.cardContext.relationsEnabled()) outcome = skipped("ui.map_chat_skip_unavailable");
            else {
              this.offerChatKindChoices(ids, action.topicKind);
              outcome = { status: "done" };
            }
          } else {
            const resolved = chatResolveTargets(
              action as Extract<MapChatAction, { kind: "select_topics" | "run_map_action" }>,
              run
            );
            const mergeIds =
              resolved?.action.kind === "run_map_action" && resolved.action.action === "merge"
                ? new Set(resolved.action.nodeIds)
                : undefined;
            const mine = mergeIds ? (run.held ?? []).filter(entry => entry.ids.some(id => mergeIds.has(id))) : [];
            let asked: TopicAppearanceChange | undefined;
            for (const entry of mine) {
              const change = chatAppearanceChange(entry.action);
              asked = {
                ...asked,
                ...change,
                addMarkers: [...(asked?.addMarkers ?? []), ...(change.addMarkers ?? [])],
                removeMarkers: [...(asked?.removeMarkers ?? []), ...(change.removeMarkers ?? [])],
                addStyles: [...(asked?.addStyles ?? []), ...(change.addStyles ?? [])],
                removeStyles: [...(asked?.removeStyles ?? []), ...(change.removeStyles ?? [])]
              };
            }
            outcome = resolved
              ? await this.chatActions.runChatSelection(
                  resolved.action,
                  result.message ?? "",
                  laterBatch,
                  asked,
                  options.work,
                  Boolean(options.continuation),
                  selection
                )
              : skipped("ui.map_chat_skip_parent_missing");
            if (
              options.work &&
              outcome.status === "done" &&
              !outcome.rollup &&
              resolved?.action.kind === "run_map_action" &&
              ["synthesize", "merge"].includes(resolved.action.action)
            )
              options.work.otherBackground = true;
            // A merge that did not happen leaves the cards where they are: they get the colour after all.
            if (outcome.status !== "done" && mine.length && same()) {
              const merged = new Set(mine.flatMap(entry => entry.ids));
              run.mergeSourceIds = new Set([...(run.mergeSourceIds ?? [])].filter(id => !merged.has(id)));
              for (const entry of mine) {
                const keep = entry.ids;
                await this.plugin.mutate(async () => {
                  await this.history.ownWrites(() =>
                    this.chatWriter.chatSetAppearance({ ...entry.action, nodeIds: keep }, id => id, run)
                  );
                });
              }
            }
          }
        } catch (error) {
          outcome = { status: "failed", reason: chatFailureReason(error) };
        }
      }
      const line = chatTargetLine(chatLine(label, outcome), action, run, run.created.length);
      lines[index] =
        action.kind === "run_map_action"
          ? { ...line, work: startedWork(options.work).filter(key => !before.includes(key)) }
          : line;
      if (outcome.status === "done" && outcome.web)
        webLines.push(...outcome.web.map(text => ({ status: "done" as const, text, tally: true })));
    }
    // What each new card was built from, judged from what this round was shown (never asked of the model).
    if (options.context) {
      const created = createdParentsOf(result.actions);
      for (const [index, action] of result.actions.entries()) {
        const line = lines[index];
        if (action.kind === "add_child" && line?.status === "done")
          line.basis = chatBasisFor(options.context.basis, action.parentId || null, options.context.parents, created);
      }
    }
    // One line per action (a continuation reads them by position); the chat window says the picture searches of the reply once.
    const all = [...lines].filter((_, index) => !hidden.has(index));
    all.push(...webLines);
    // A book code is said in words (once each); the others stay a count.
    const bookWhy = {
      book_busy: "ui.map_chat_rejected_book_busy",
      book_reorder: "ui.map_chat_rejected_book_reorder",
      book_duplicate: "ui.map_chat_rejected_book_duplicate"
    } as const;
    const worded = [
      ...new Set(result.rejected.map(r => r.code).filter(code => code in bookWhy))
    ] as (keyof typeof bookWhy)[];
    for (const code of worded) all.push({ status: "skipped", text: t(bookWhy[code]) });
    const counted = result.rejected.filter(r => !(r.code in bookWhy)).length;
    if (counted) all.push({ status: "skipped", text: t("ui.map_chat_rejected_0", counted) });
    // Undo takes the reply's writes back; the AI work it started records its own steps, so only then is anything said.
    // A reply that only started AI work has no write to take back.
    const wrote = lines.some(
      (line, index) => line?.status === "done" && result.actions[index]?.kind !== "run_map_action"
    );
    if (
      wrote &&
      later.some(index => result.actions[index].kind === "run_map_action" && lines[index]?.status === "done")
    )
      all.push({ status: "done", text: t("ui.map_chat_not_undoable") });
    return all;
  }
  /** What a chat action's label reads from the open map (see chat-action-label.ts). */
  private get chatLabelMap(): ChatLabelMap {
    return {
      title: id =>
        this.notes.get(id)?.title ??
        this.map?.nodes.find(node => node.id === id)?.path ??
        this.host.knowledgeRefLabel(id) ??
        id,
      nodeCount: this.map?.nodes.length ?? 0,
      anchorNote: (imageId, anchorId) =>
        findAnnotatedImage(this.map?.canvasItems ?? [], imageId)?.anchors.find(anchor => anchor.id === anchorId)?.note,
      currentModel: this.runAvailability.chatChoice().model,
      imageModel: mediaModelFor("image", this.runAvailability.chatChoice()),
      modelLabel: model => this.plugin.modelLabel(model)
    };
  }
  chatActionLabel(
    action: MapChatAction,
    refTitles?: ReadonlyMap<string, string>,
    selection: readonly string[] = []
  ): string {
    return chatActionLabel(this.chatLabelMap, action, refTitles, selection);
  }
  /**
   * An ask_topic_kind of a reply: the three ways to read it are offered under the answer and nothing happens until one is
   * picked. "Only the type" applies a set_topic_kind; the other two send the user's choice to the chat as a new message, with
   * the cards selected so their notes are in it.
   */
  private offerChatKindChoices(ids: string[], kind: TopicKind): void {
    const chat = this.chat;
    if (!chat || !ids.length) return;
    const kindText = chatKindText(kind);
    const titles = (): string =>
      ids
        .map(id => `“${this.chatRequest.chatTopicState(id)?.title ?? id}”`)
        .join(t("ui.map_chat_kind_choice_topics_separator"));
    const follow = (key: TranslationKey): void => {
      if (!this.chat || this.chat !== chat || chat.isBusy || this.host.chatApplying() || this.host.closed()) return;
      const known = ids.filter(id => this.map?.nodes.some(node => node.id === id));
      void this.host.sendMapChat({ text: t(key, titles(), kindText), chips: [], selectedIds: known, button: true });
    };
    chat.showChoices({
      prompt: t("ui.map_chat_kind_choice_prompt_0", kindText),
      options: [
        { label: t("ui.map_chat_kind_choice_type_only"), pick: () => void this.host.chatPickKind(ids, kind) },
        {
          label: t("ui.map_chat_kind_choice_split"),
          pick: () => follow("ui.map_chat_kind_choice_split_message_0_1")
        },
        {
          label: t("ui.map_chat_kind_choice_rewrite"),
          pick: () => follow("ui.map_chat_kind_choice_rewrite_message_0_1")
        }
      ],
      picked: false
    });
  }
}

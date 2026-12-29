import { noWebSource } from "../../core/card-trust";
import type { ChatView } from "./chat-view";
import { landed, noteStand } from "./chat-undone";
import { withoutLogSections } from "../../core/steps/task/merge-check";
import { errorMessage } from "../../core/error-message";
import { skipped, type ChatOutcome } from "./chat-action-writer";
import { t } from "../../i18n";
import { Notice } from "obsidian";
import { type MapDocument } from "../../map-model";
import { isPlaceholder, type Note } from "../../repository";
import { summaryOwner } from "../../core/detail-ai-hash";
import { clip } from "../../core/clip";
import { errorNotice } from "./note-style-picker";
import { quickOptions } from "./ai-mode";
import type { PlanNode } from "./subtree-plan";
import { type MapChatLine, type MapChatHost, type MapChatMessage } from "./map-chat";
import type { LandedWork } from "./map-chat-types";
import { type MapChatAction } from "../../core/steps/map-chat/step";
import { type ChatResearchOutcome, type ChatRoundWork, type ChatWorkTopic } from "./map-chat-chain-run";
import {
  answeringCards,
  CHAT_OPEN_KEPT,
  stillSaid,
  leftInFinding,
  lookOutcome,
  CHAT_ANSWER_CHARS,
  markChatBatchTopic,
  openInFinding,
  setChatBatchAnswer,
  summarizeChatBatch,
  type ChatBatch,
  type ChatBatchAnswer,
  type ChatBatchRequest,
  type ChatLookOutcome
} from "../../core/map-chat-batch";
import { providerReason } from "../../ai/plain-error";
import { researchImageLine, researchProofLine } from "./research-proof-lines";
import type { ResearchImageOutcome } from "../../core/steps/research-image/outcome";
import { openSentences, type ResearchProofOutcome } from "../../core/steps/research-proof/outcome";
import { chatResearchRequest } from "../../core/map-chat-plan";
import type { RecordEventKind } from "../../core/map-chat-records";
import type VisualAgentMapPlugin from "../../main";
import type { MapSession } from "./session/map-session";
import type { CardTaskContext } from "./card-task-context";
import type { RunAvailability } from "./run-availability";
import type { ChatTurnState } from "./chat-turn-state";
import type { ChatRecords } from "./chat-records";
import type { ChatHighlight } from "./chat-highlight";
import type { ChatUndo } from "./chat-undo";
import type { TopicSelection } from "./topic-selection";
import type { AiResult } from "../../ai/types";
import type { ResearchRequestWithReferences } from "./chat-research-sources";
import type { ResearchBatch, ResearchBatchResult } from "./multi-research";
import type { NoteCheckHere } from "./note-check-view";
import { type Asked, ResearchQueue } from "./research-queue";

/** Web activity of the topics a research batch finished: the searches made. */
export interface ResearchWebTally {
  searches: number;
  /** The pages opened, told beside the searches. */
  opened?: number;
  /** The one line that says whether the run looked for images and videos, and why (settings or this chat request). */
  media?: string;
  /** What the proofread of each Standard or In-depth card came to; nothing for a card that was never proofread. */
  proof?: ResearchProofOutcome[];
  /** What the picture search of each researched card without a picture came to; nothing for a card that was not searched or allowed a search. */
  image?: ResearchImageOutcome[];
  /** Cards whose summary was replaced although nobody knows who wrote it: the note as it was is in the backups. */
  unsure?: number;
  /** The proofread between the cards did not happen, or left something they disagree on. */
  crossLeft?: boolean;
  /** A card was written: the chat's record says how to take it back. */
  written?: boolean;
}

/** Adds what the proofread and the picture search of one researched card came to (nothing for a card that was not written). */
export function tallyResearch(web: ResearchWebTally, result: Pick<AiResult, "proof" | "image"> | undefined): void {
  if (result?.proof) (web.proof ??= []).push(result.proof);
  if (result?.image) (web.image ??= []).push(result.image);
}

/** What is left for the user after a research; each line says what to do. */
const leftLines = (web: ResearchWebTally): MapChatLine[] => [
  ...(web.crossLeft ? [{ status: "done" as const, text: t("ui.research_cross_left") }] : []),
  ...(web.unsure ? [{ status: "done" as const, text: t("ui.summary_unsure_backed_up_0", web.unsure) }] : [])
];

/**
 * What the folded record of a finished research batch keeps: its searches, proofread and picture search. The notice does not tell
 * them (owner 2026-12-22: a message without a next step is no message); what is left for the user stands under the finding.
 */
export function researchWebLines(web: ResearchWebTally): MapChatLine[] {
  const proof = researchProofLine(web.proof ?? []);
  const image = researchImageLine(web.image ?? []);
  return [
    ...(web.opened
      ? [{ status: "done" as const, text: t("ui.multi_research_searches_0_pages_1", web.searches, web.opened) }]
      : web.searches
        ? [{ status: "done" as const, text: t("ui.multi_research_searches_0", web.searches) }]
        : []),
    ...(web.media ? [{ status: "done" as const, text: web.media }] : []),
    ...(proof ? [{ status: "done" as const, text: proof }] : []),
    ...(image ? [{ status: "done" as const, text: image }] : []),
    ...leftLines(web)
  ];
}

/** What a notice at the end of a research says beside its counts: only what the user may have to act on. */
export const researchWebText = (web: ResearchWebTally): string =>
  leftLines(web)
    .map(({ text }) => (/[.。]$/.test(text) ? text : `${text}${t("ui.sentence_end")}`))
    .join(" ");

const answerRecord = ({
  id,
  text,
  open,
  again,
  unproved,
  now
}: ChatBatchAnswer): Pick<ChatBatchAnswer, "id" | "text" | "open" | "again" | "unproved" | "now"> => ({
  id,
  text,
  ...(open ? { open } : {}),
  ...(again ? { again } : {}),
  ...(unproved ? { unproved } : {}),
  ...(now ? { now } : {})
});

/** `more` added to the batch a reply already has: its cards, and what the user asked of them (for the cards left to run again). */
function joinedBatch(batch: ChatBatch, more: ChatBatch): ChatBatch {
  const known = new Set(batch.topics.map(topic => topic.id));
  batch.topics = [...batch.topics, ...more.topics.filter(topic => !known.has(topic.id))];
  const words = [...new Set([batch.request.requirements, more.request.requirements].filter(Boolean))];
  batch.request = { ...batch.request, requirements: words.join("\n\n") };
  batch.ended = false;
  return batch;
}

/** What the chat's research batches need from the map view. */
export interface ChatResearchHost {
  plugin(): Pick<VisualAgentMapPlugin, "expansionCoordinator" | "logs" | "repo" | "settings" | "topicRuns">;
  session(): MapSession;
  chatTurn(): ChatTurnState;
  runAvailability(): Pick<RunAvailability, "chatChoice" | "modeOptions" | "multiResearchKey" | "otherProviderTarget">;
  cards(): Pick<CardTaskContext, "isFinalQuestionId" | "hasFullResearch" | "readMapSourceGroups" | "subtreePlanNodes">;
  chatLog(): Pick<ChatRecords, "markResearchRecorded" | "session">;
  chatHighlight(): Pick<ChatHighlight, "chatSelect" | "chatTargetIds">;
  chatUndo(): Pick<ChatUndo, "chatFileText">;
  selection(): Pick<TopicSelection, "chatSelect" | "state">;
  chat(): ChatView | null;
  noteCheck(): Pick<NoteCheckHere, "start" | "ofAnswer" | "hasRest">;
  closed(): boolean;
  startMultiResearch(batch: ResearchBatch): Promise<ResearchBatchResult>;
}

/** Starts and reruns the research batches the map chat asks for, and keeps their task line in the chat up to date. */
export class ChatResearchRun {
  constructor(private readonly host: ChatResearchHost) {}
  /** One batch runs at a time on a map: the next one waits for its turn here. */
  private readonly queue = new ResearchQueue(() => this.plugin.expansionCoordinator);
  /** The runs of a batch that have not come out yet: several research actions of one reply share its batch. */
  private readonly unsettled = new WeakMap<ChatBatch, number>();
  /** The reply that got a batch last. */
  private lastHolder: MapChatMessage | null = null;
  /** What the buttons under a research in the chat do. */
  batchActions(): Required<
    Pick<MapChatHost, "rerunBatch" | "skipOpen" | "lookUpAgain" | "checkSources" | "sourceCheck">
  > {
    return {
      rerunBatch: message => void this.rerunChatBatch(message).catch(error => errorNotice(error)),
      skipOpen: (message, id) => this.skipOpen(message, id),
      lookUpAgain: (message, id) => void this.lookUpAgain(message, id).catch(error => errorNotice(error)),
      checkSources: (message, id) => this.checkSources(message, id),
      sourceCheck: answer => this.host.noteCheck().ofAnswer(answer)
    };
  }
  /** 「核對來源」: only compares the card with web pages. What it comes to stands under the answer (`sourceCheck`). */
  private checkSources(message: MapChatMessage, id: string): void {
    if (this.map?.nodes.some(node => node.id === id)) {
      const check = this.host.noteCheck();
      return void check.start(id, check.hasRest(id));
    }
    this.goneCard(message, id);
  }
  private goneCard(message: MapChatMessage, id: string): void {
    const title = message.batch?.answers?.find(item => item.id === id)?.title ?? "";
    new Notice(t("ui.map_chat_unproved_gone_0", title));
    this.dropOpen(message, id, true);
  }
  /** "Skip" on the sentences without a source under a finding: they leave the chat for good. */
  skipOpen(message: MapChatMessage, id: string): void {
    this.dropOpen(message, id);
  }
  /** `gone`: the card was deleted, so its sources cannot be checked any more either. */
  private dropOpen(message: MapChatMessage, id: string, gone = false): void {
    const batch = message.batch;
    const answer = batch?.answers?.find(item => item.id === id);
    if (!batch || !answer || !(answer.open?.length || (gone && answer.unproved)) || answer.looking) return;
    const { open: _open, again: _again, outcome: _outcome, unproved, ...kept } = answer;
    this.keepAnswer(batch, { ...kept, ...(unproved && !gone ? { unproved } : {}) });
    this.host.chat()?.refreshBatch(message);
  }
  /** An answer changed outside its own run: in the chat, and in the record so a reload shows it too. */
  private keepAnswer(batch: ChatBatch, answer: ChatBatchAnswer): void {
    setChatBatchAnswer(batch, answer);
    const writer = this.chatLog.session?.writer;
    if (writer && this.plugin.settings.mapChatRecords === true && batch.turn > 0)
      try {
        writer.write({ type: "event", turn: batch.turn, kind: "research_batch_answer", ...answerRecord(answer) });
      } catch (error) {
        this.plugin.logs.appendLog("error", `Map chat record: ${errorMessage(error)}`);
      }
  }
  /**
   * A research batch of this map ended (every way to research a card but its own chat). An answer the map chat gave earlier about one
   * of its cards is no longer the latest: the later result is told with it, and its open sentences, warning and buttons are those of
   * the new research. Called before the outcome is told, so the chat's own run is still running (or has no answers yet): it tells its own.
   */
  cardsResearched(topics: readonly ChatWorkTopic[], quick: boolean, offline: boolean): void {
    void this.renewAnswers(topics, quick, offline).catch((error: unknown) =>
      this.plugin.logs.appendLog("warn", `Map chat answer: ${errorMessage(error)}`)
    );
  }
  private async renewAnswers(topics: readonly ChatWorkTopic[], quick: boolean, offline: boolean): Promise<void> {
    const chat = this.host.chat();
    const conversation = this.chatTurn.chatConversation;
    // Picked before anything is awaited: the chat's own run stops being "running" right after this call.
    const older = (chat?.transcript() ?? []).flatMap(message => {
      const { batch } = message;
      const again = topics.filter(
        topic => topic.status === "succeeded" && batch?.answers?.some(answer => answer.id === topic.id)
      );
      return batch && !batch.running && again.length ? [{ message, batch, again }] : [];
    });
    for (const { message, batch, again } of older) {
      const old = new Map(batch.answers!.map(answer => [answer.id, answer.text]));
      await this.tellAnswers(batch, again, { offline, quick, renew: true }, answer => {
        if (conversation !== this.chatTurn.chatConversation || batch.running) return;
        const text = old.get(answer.id) ?? answer.text;
        this.keepAnswer(batch, { ...answer, text, ...(text === answer.text ? {} : { now: answer.text }) });
      });
      if (conversation === this.chatTurn.chatConversation) chat!.refreshBatch(message);
    }
  }
  /**
   * "Look it up again": the user's own press researches that card once more, at once. It never goes through the chat's AI, whose
   * proposals wait for a confirmation once web text was read. The sentences stay until a new finding takes their place, so a run
   * that fails, is stopped or never starts leaves the choice as it was.
   */
  async lookUpAgain(message: MapChatMessage, id: string): Promise<void> {
    const batch = message.batch;
    const chat = this.host.chat();
    const answer = batch?.answers?.find(item => item.id === id);
    const node = this.map?.nodes.find(item => item.id === id);
    if (!batch || !chat || !answer || !answer.open?.length || batch.running) return;
    if (this.researchRunning()) return;
    if (!node) return this.goneCard(message, id);
    // Without the web it would only be answered again from memory, over what a search may have found.
    if (this.plugin.settings.webResearch === false) {
      new Notice(t("ui.research_needs_web"));
      return;
    }
    const { open } = answer;
    const ask = t("ui.map_chat_open_message_0_1", answer.title, open.map(sentence => `- ${sentence}`).join("\n"));
    answer.looking = true;
    delete answer.outcome;
    // Only what was asked is looked up: a first request to rewrite the whole note must not replace what the user wrote since.
    const { rewrite: _rewrite, model: _model, ...request } = batch.request;
    // The model chosen now: the first one may be what failed (its usage limit), and the user has changed it since.
    const { model: batchModel, reasoning: batchReasoning } = this.runAvailability.chatChoice();
    let ran = false;
    try {
      ran = await this.runAgain(chat, message, batch, [{ id, title: answer.title }], {
        ...request,
        batchModel,
        batchReasoning,
        // Checking sources is what a full research does, also after a quick one.
        researchDepth: this.runAvailability.modeOptions().researchDepth,
        // What was asked first still stands, so the new finding answers it too.
        requirements: [request.requirements, ask].filter(Boolean).join("\n\n"),
        superseded: open,
        ...(request.requirements?.trim() ? {} : { noOwnRequest: true as const })
      });
    } finally {
      // The sources could not be read, or another run took the batch meanwhile: no outcome comes.
      if (!ran && answer.looking && !batch.running) this.stopLooking(message, batch);
    }
  }
  private stopLooking(
    message: MapChatMessage,
    batch: ChatBatch,
    kind: "failed" | "unchecked" = "failed",
    error = ""
  ): void {
    const reason = kind === "failed" ? providerReason(error) : "";
    for (const answer of batch.answers ?? [])
      if (answer.looking) {
        delete answer.looking;
        answer.outcome = reason ? { kind: "failed", reason } : { kind };
      }
    this.host.chat()?.refreshBatch(message);
  }
  private researchRunning(): boolean {
    if (!this.queue.busy(this.runAvailability.multiResearchKey())) return false;
    new Notice(t("ui.multi_research_already_running"));
    return true;
  }
  private get plugin(): ReturnType<ChatResearchHost["plugin"]> {
    return this.host.plugin();
  }
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get notes(): Map<string, Note> {
    return this.host.session().notes;
  }
  private get chatTurn(): ChatTurnState {
    return this.host.chatTurn();
  }
  private get runAvailability(): ReturnType<ChatResearchHost["runAvailability"]> {
    return this.host.runAvailability();
  }
  private get cardContext(): ReturnType<ChatResearchHost["cards"]> {
    return this.host.cards();
  }
  private get chatLog(): ReturnType<ChatResearchHost["chatLog"]> {
    return this.host.chatLog();
  }
  private get chatHighlight(): ReturnType<ChatResearchHost["chatHighlight"]> {
    return this.host.chatHighlight();
  }
  private get chatUndo(): ReturnType<ChatResearchHost["chatUndo"]> {
    return this.host.chatUndo();
  }
  private get selection(): ReturnType<ChatResearchHost["selection"]> {
    return this.host.selection();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  /** The user asked for images: the researched topics whose note still has no image, named in one line (failed ones are in the batch box). */
  private async chatNoImageLine(topics: ChatWorkTopic[]): Promise<MapChatLine | null> {
    const missing: string[] = [];
    for (const topic of topics) {
      if (topic.status !== "succeeded") continue;
      const path = this.map?.nodes.find(node => node.id === topic.id)?.path;
      const text = path ? await this.chatUndo.chatFileText(path) : null;
      if (text !== null && !/!\[\[[^\]]+\]\]|!\[[^\]]*\]\([^)]+\)/.test(text)) missing.push(topic.title);
    }
    if (!missing.length) return null;
    return {
      status: "skipped",
      text: t("ui.map_chat_no_images_0_1", missing.length, missing.map(title => `「${title}」`).join(""))
    };
  }
  /**
   * Follows a research batch the chat started (or runs again): the conversation's last answer carries it, the record keeps it
   * (so a reload can still tell it was cut), and the panel tells how it ended. Nothing is shown or written for a conversation
   * that is gone. `rerun`: the batch was already told once, so a start that never happened only ends the rerun.
   */
  private watchChatBatch(
    chat: ChatView | null,
    message: MapChatMessage | null,
    batch: NonNullable<MapChatMessage["batch"]>,
    conversation: number,
    rerun: boolean,
    /** The cards this run covers (the record's `research_batch` line lists them; a rerun covers only the ones still to do). */
    listed: ChatBatch["topics"] = batch.topics,
    /** What this run asks for when it joined the batch of another one; absent: what the batch asks for. */
    joined?: ChatBatchRequest
  ): { onTopic: (topic: ChatWorkTopic) => void; settled: (result: ChatResearchOutcome) => void } {
    const writer = this.chatLog.session?.writer ?? null;
    const recordId = writer?.conversationId;
    const record = (
      kind: RecordEventKind,
      extra: {
        topics?: { id: string; title: string }[];
        request?: Record<string, unknown>;
        id?: string;
        status?: string;
        text?: string;
        open?: string[];
        again?: true;
        unproved?: ChatBatchAnswer["unproved"];
        now?: string;
      } = {}
    ): void => {
      const live = this.chatLog.session?.writer ?? null;
      if (!live || live.conversationId !== recordId || this.plugin.settings.mapChatRecords !== true || batch.turn <= 0)
        return;
      try {
        live.write({ type: "event", turn: batch.turn, kind, ...extra });
      } catch (error) {
        this.plugin.logs.appendLog("error", `Map chat record: ${errorMessage(error)}`);
      }
    };
    const current = (): boolean => conversation === this.chatTurn.chatConversation;
    const show = (): void => {
      if (chat && message && current()) chat.refreshBatch(message);
    };
    if (current()) record("research_batch", { topics: listed, request: { ...batch.request } });
    let finished = false;
    this.unsettled.set(batch, (this.unsettled.get(batch) ?? 0) + 1);
    // As the run starts: switching it while the cards are researched does not change what was looked up.
    const offline = this.plugin.settings.webResearch === false;
    const marks = new Map<string, LandedWork>();
    const tellStanding = (topics: readonly ChatWorkTopic[]): Promise<boolean> =>
      this.tellAnswers(
        batch,
        topics,
        { offline, quick: (joined ?? batch.request).researchDepth === "fast" },
        answer => {
          if (!current() || marks.get(answer.id)?.gone) return;
          setChatBatchAnswer(batch, answer);
          const mark = marks.get(answer.id);
          if (mark) mark.told = true;
          record("research_batch_answer", answerRecord(answer));
        }
      );
    let proofed: readonly ChatWorkTopic[] = [];
    /** An undo or a redo moved the finding of this card. One that comes back and was never told is told now. */
    const moved = ({ id }: ChatWorkTopic): void => {
      const undone = batch.undone?.includes(id) === true;
      record("research_batch_topic", { id, status: undone ? "undone" : "redone" });
      if (undone) return;
      const answer = batch.answers?.find(item => item.id === id);
      if (answer) record("research_batch_answer", answerRecord(answer));
      else
        void tellStanding(proofed.filter(topic => topic.id === id)).then(
          told => told && show(),
          (error: unknown) => this.plugin.logs.appendLog("warn", `Map chat answer: ${errorMessage(error)}`)
        );
    };
    return {
      onTopic: topic => {
        if (!current()) return;
        markChatBatchTopic(batch, topic.id, topic.status);
        // Card by card, not at the end of the batch: findings from before an undo went with it.
        if (topic.status === "succeeded" && message) {
          const mark: LandedWork = {
            of: topic.id,
            step: topic.step,
            ...(topic.undone ? { gone: true } : {}),
            moved: () => moved(topic)
          };
          marks.set(topic.id, mark);
          landed(message, mark);
        }
        // "succeeded" brings an undone reply back when it is read again, so a finding that came out undone is told as that only.
        if (topic.status !== "stopped")
          record("research_batch_topic", { id: topic.id, status: topic.undone ? "undone" : topic.status });
        // A first run repaints too, so the chat's task line counts each card as it finishes, like the map banner.
        if (batch.running || !batch.ended) show();
      },
      settled: result => {
        if (finished) return;
        finished = true;
        const others = (this.unsettled.get(batch) ?? 1) - 1;
        this.unsettled.set(batch, others);
        if (!current()) return;
        // The batch has ended when its last run has.
        const end = (): void => {
          if (others) return;
          batch.running = false;
          batch.ended = true;
          record("research_batch_end");
        };
        if (result.kind === "settled") {
          for (const topic of result.topics) markChatBatchTopic(batch, topic.id, topic.status);
          end();
          if (message) noteStand(message);
          proofed = result.topics;
          // A finding that was undone before it was told is not on the card any more.
          void tellStanding(result.topics.filter(topic => !marks.get(topic.id)?.gone))
            .then(told => {
              if (told) show();
              if (message && batch.answers?.some(answer => answer.looking))
                this.stopLooking(message, batch, "failed", result.topics.find(topic => topic.error)?.error);
            })
            .catch((error: unknown) => {
              this.plugin.logs.appendLog("warn", `Map chat answer: ${errorMessage(error)}`);
              if (message) this.stopLooking(message, batch, "unchecked");
            });
        } else if (rerun || others) {
          end();
          if (message) this.stopLooking(message, batch);
        } else {
          batch.running = false;
          // Nothing started: no batch to tell about, and a restore drops it too.
          if (message) delete message.batch;
          record("research_batch_end", { status: "not_started" });
        }
        show();
      }
    };
  }
  /**
   * The user asked something, so the chat tells what was found, not only that the work is done. It is read from the saved note
   * (the proofread may have corrected what the AI first wrote) and costs no AI call. True when anything was told.
   */
  private async tellAnswers(
    batch: ChatBatch,
    topics: readonly ChatWorkTopic[],
    /** `renew`: the cards were researched again outside this batch's own run; its answers about them are told anew. */
    { offline, quick, renew }: { offline: boolean; quick: boolean; renew?: true },
    tell: (answer: ChatBatchAnswer) => void
  ): Promise<boolean> {
    const map = this.map;
    if (!map) return false;
    const cards = new Map(map.nodes.map(node => [node.id, node]));
    const proofs = new Map(topics.map(topic => [topic.id, topic.proof]));
    const answers = new Map(topics.map(topic => [topic.id, topic.answer]));
    // In batch order: a rerun of the cards left over keeps its place among those done before. An undone card still counts when it is
    // decided who speaks, so a redo card by card does not make a card below it speak too.
    const written = batch.topics.filter(topic => batch.succeeded.includes(topic.id) && cards.has(topic.id));
    const speaking = new Set(
      answeringCards(
        written.map(topic => topic.id),
        id => cards.get(id)?.parentId
      )
    );
    if (!renew) batch.answers = batch.answers?.filter(answer => speaking.has(answer.id));
    const ran = new Set(topics.filter(topic => topic.status === "succeeded").map(topic => topic.id));
    let told = false;
    for (const { id, title } of written) {
      const earlier = batch.answers?.find(answer => answer.id === id);
      if (!(renew ? earlier : speaking.has(id)) || !ran.has(id) || batch.undone?.includes(id)) continue;
      const note = await this.plugin.repo.readNote(cards.get(id)!.path, map);
      // A summary the user wrote stays on the card; what the research found is then in the preview.
      const summary = summaryOwner(note) === "user" ? note.preview : note.summary;
      // Asked to check the cards: the answer, not the conclusion the card keeps.
      const finding = answers.get(id) ?? (isPlaceholder(summary ?? "") ? "" : summary);
      if (!finding?.trim()) continue;
      const text = clip(finding.trim(), CHAT_ANSWER_CHARS);
      // What the proofread left open is looked for in the conclusion the card keeps too.
      const stated = answers.get(id) ? `${text}\n${summary ?? ""}` : text;
      const looked = earlier?.looking ? earlier : undefined;
      // What an answer already said about its sources stands until a proofread says otherwise.
      const prior = renew ? earlier : looked;
      // The words the user pressed the button under.
      const said = looked?.now ?? looked?.text ?? text;
      const proof = proofs.get(id);
      const detail = withoutLogSections(note.detail ?? "");
      const before = prior?.open ?? [];
      // Not proofread, or no source could be read: the new text proves nothing about the sentences that were open.
      // A correction that could not be written (`fix`) is still a proofread. A card written from the ones below it was checked as they were.
      const under = (child: string | null | undefined): boolean =>
        !!child && (child === id || under(cards.get(child)?.parentId));
      const proofed = proof
        ? [proof]
        : topics.flatMap(topic => (topic.proof && topic.id !== id && under(topic.id) ? [topic.proof] : []));
      const unproofed = !proofed.length || proofed.some(item => item.skipped?.phase === "proof" || item.noSources);
      const unchecked = !!prior && unproofed;
      const standing = unchecked
        ? before.filter(
            sentence => openSentences([sentence], `${text}\n${detail}`).length || stillSaid([sentence], detail)
          )
        : [];
      const left = leftInFinding(stated, [...(proof?.gone ?? []), ...before], detail);
      const found = [
        ...new Set([...openInFinding(stated, proof?.open ?? [], detail, [...standing, ...left]), ...standing, ...left])
      ].slice(0, CHAT_OPEN_KEPT);
      // Another answer nobody checked: none of the old sentences may be left, yet the user still has something to decide.
      const unsourced = unchecked && !found.length && looked && said !== text ? [text] : found;
      const again = unchecked ? renew && prior?.again : !!looked;
      const outcome: ChatLookOutcome | undefined = !looked
        ? undefined
        : unchecked
          ? { ...lookOutcome(said, text), kind: "unchecked" }
          : !unsourced.length
            ? lookOutcome(said, text, before.length ? stillSaid(before, detail) : !!looked.unproved)
            : undefined;
      // A check that came to nothing leaves the answer as unchecked as it was.
      const unproved = offline
        ? "offline"
        : looked
          ? unchecked && !unsourced.length
            ? "unchecked"
            : undefined
          : !proofed.length
            ? quick
              ? "quick"
              : noWebSource(note)
                ? undefined // nothing from the web stands in it: there is nothing to compare
                : "full"
            : proofed.length && unproofed
              ? "unchecked"
              : unchecked
                ? prior.unproved
                : undefined;
      tell({
        id,
        title: note.title || title,
        text,
        ...(unsourced.length ? { open: unsourced, ...(again ? { again: true as const } : {}) } : {}),
        ...(outcome ? { outcome } : {}),
        ...(unproved ? { unproved } : {})
      });
      told = true;
    }
    return told;
  }
  /** What the user wrote in this conversation (messages and follow-ups, not the plugin's own rounds): the words a research plan may rely on. */
  private chatUserWords(): string[] {
    return (this.host.chat()?.transcript() ?? [])
      .filter(item => item.role === "user" && !item.auto)
      .flatMap(item => [item.text, ...(item.steers ?? []).map(steer => steer.text)]);
  }
  /** "Run the ones not done again" on a chat batch that stopped: only the cards still on the map, with the request the batch had. */
  async rerunChatBatch(message: MapChatMessage): Promise<void> {
    const batch = message.batch;
    const chat = this.host.chat();
    if (!batch || !chat || !this.map || batch.running) return;
    if (this.researchRunning()) return;
    const summary = summarizeChatBatch(batch, batch.restored === true);
    if (!summary) return;
    const total = batch.topics.length;
    // A card deleted since is not part of the batch any more.
    const onMap = new Set(this.map.nodes.map(node => node.id));
    batch.topics = batch.topics.filter(topic => onMap.has(topic.id) || batch.succeeded.includes(topic.id));
    const left = summary.pending.filter(topic => onMap.has(topic.id));
    // A card the user gave a full research meanwhile needs the quick one no more.
    const pending = left.filter(topic => !this.keepsFull(topic.id, batch.request));
    if (pending.length < left.length)
      batch.topics = batch.topics.filter(topic => !left.includes(topic) || pending.includes(topic));
    if (!pending.length) {
      chat.refreshBatch(message);
      return;
    }
    await this.runAgain(chat, message, batch, pending, {
      ...batch.request,
      // The cards left over do what the whole batch did, also when only one is left.
      ...(total >= 2 && batch.request.researchDepth !== "fast" ? { rewrite: true } : {})
    });
  }
  /** 快速研究 never replaces a full research, as on the card menu, unless the user asked for the note to be rewritten. */
  private keepsFull(id: string, request: Pick<ChatBatchRequest, "researchDepth" | "rewrite">): boolean {
    return request.researchDepth === "fast" && request.rewrite !== true && this.cardContext.hasFullResearch(id);
  }
  /** The options of 快速研究, the same as when it is started on a card; nothing for a full research. */
  private quickOptions(request: ChatBatchRequest): Pick<ResearchRequestWithReferences, "settled" | "rewrite"> {
    if (request.researchDepth !== "fast") return {};
    return {
      settled: quickOptions(this.plugin.settings, request.imagesOff),
      // A card that holds the user's own text keeps it, unless they asked for a rewrite.
      rewrite: request.rewrite === true
    };
  }
  /**
   * 快速研究 makes no research plan: each card gets its place in the tree instead, as on the card menu. A parent researched with
   * the cards below it is still written from them, as after a full research: a bare 「研究」 used to be one.
   */
  private quickPlan(request: ChatBatchRequest): { outline?: PlanNode[]; parentsFromBelow?: true } {
    return request.researchDepth === "fast"
      ? { outline: this.cardContext.subtreePlanNodes(), parentsFromBelow: true }
      : {};
  }
  /** Researches some cards of a batch the chat already told about, with `request`; false: it was not asked for at all. */
  private async runAgain(
    chat: ChatView,
    message: MapChatMessage,
    batch: NonNullable<MapChatMessage["batch"]>,
    pending: ChatBatch["topics"],
    request: ChatBatchRequest & Pick<ResearchRequestWithReferences, "superseded" | "noOwnRequest">
  ): Promise<boolean> {
    const conversation = this.chatTurn.chatConversation;
    const sourceGroups = await this.cardContext.readMapSourceGroups(new AbortController().signal, {
      each: pending.map(topic => topic.id),
      ...(request.noSources ? { ownNotes: false } : {})
    });
    if (conversation !== this.chatTurn.chatConversation || batch.running) return false;
    this.chatHighlight.chatSelect(pending.map(topic => topic.id));
    batch.running = true;
    batch.ended = false;
    batch.restored = false;
    const watch = this.watchChatBatch(chat, message, batch, conversation, true, pending);
    chat.refreshBatch(message);
    const result = await this.host.startMultiResearch({
      request: {
        ...request,
        ...this.quickOptions(request),
        imagesRequired: request.imageSearch,
        ...(sourceGroups.length ? { referenceGroups: sourceGroups } : {})
      },
      ...(request.noSources ? { sourcesRead: true } : {}),
      onCard: watch.onTopic,
      userWords: this.chatUserWords(),
      ...this.quickPlan(request)
    });
    if (result.kind === "settled" && conversation === this.chatTurn.chatConversation) {
      // The record above is of the first run: what this one came to is told after it, as its own.
      if (request.superseded)
        message.lines = [
          ...message.lines,
          ...researchWebLines(result.web).map(line => ({ ...line, text: t("ui.map_chat_record_again_0", line.text) }))
        ];
      this.chatTurn.rememberChatResearched(result.topics);
    }
    watch.settled(result);
    return true;
  }
  /** The chat's "research" action: one research batch over the reply's cards (or the chat's), told in the chat as it runs. */
  async research(
    action: Extract<MapChatAction, { kind: "run_map_action" }>,
    targets: string[],
    /** The cards selected when the message was sent. */
    selection: { ids: string[] },
    message: string,
    work: ChatRoundWork | undefined,
    continuation: boolean
  ): Promise<ChatOutcome> {
    // The final question is worked out from what the research finds, never looked up itself (the program integrates it last).
    const asked = (targets.length ? targets : this.chatHighlight.chatTargetIds(selection.ids)).filter(
      id => !this.cardContext.isFinalQuestionId(id)
    );
    if (!asked.length) return skipped("ui.map_chat_skip_unavailable");
    const kind = {
      researchDepth: action.quick ? ("fast" as const) : this.runAvailability.modeOptions().researchDepth,
      rewrite: action.rewrite
    };
    const lacking = asked.filter(id => !this.keepsFull(id, kind));
    const kept = asked.length - lacking.length;
    if (!lacking.length) return skipped("ui.map_chat_skip_full_kept");
    const key = this.runAvailability.multiResearchKey();
    const wish: Asked = {
      quick: kind.researchDepth === "fast",
      words: action.direction.trim(),
      images: action.images === true,
      videos: action.videos === true,
      round: work,
      message
    };
    // A card that is being looked up is not looked up twice; the continuation waits for the batch that does it.
    const covered = this.queue.covered(key, action.rewrite ? [] : lacking, wish);
    if (work && covered.ids.length) {
      work.research.push(...covered.outcomes);
      work.researchTargets += covered.ids.length;
      work.researchIds = [...(work.researchIds ?? []), ...covered.ids];
    }
    const researchTargets = lacking.filter(id => !covered.ids.includes(id));
    // 快速研究 started elsewhere (a card's menu, 全部研究) is no batch of the chat: nothing would start, and "done" would be untrue.
    const running = (id: string): boolean => {
      const path = this.map?.nodes.find(node => node.id === id)?.path;
      return !!path && this.plugin.topicRuns.noteRuns.holds(path, "research");
    };
    if (!researchTargets.length || (wish.quick && !this.queue.busy(key) && researchTargets.every(running)))
      return skipped("ui.map_chat_skip_research_running");
    this.chatHighlight.chatSelect(researchTargets);
    if (!this.selection.state.multiSelected.size) return skipped("ui.map_chat_skip_unavailable");
    // The search count comes when the batch ends, long after this turn: it joins this answer's lines if no newer turn began.
    const chat = this.host.chat();
    const turns = chat?.transcript().length ?? 0;
    // otherProvider counts only when every target offers the same other-provider model; otherwise it is ignored (D15).
    const retryModel = action.otherProvider
      ? this.runAvailability.otherProviderTarget(
          [...this.selection.state.multiSelected].flatMap(id => this.map?.nodes.filter(node => node.id === id) ?? [])
        )
      : null;
    const researchIds = [...this.selection.state.multiSelected];
    const conversation = this.chatTurn.chatConversation;
    // The map's own source files (as a single research gets them) plus what this turn attached; read before the batch starts.
    const noSources = this.chatTurn.notesRefused;
    const mapSourceGroups = await this.cardContext.readMapSourceGroups(
      work?.controller.signal ?? new AbortController().signal,
      { each: researchIds, ...(noSources ? { ownNotes: false } : {}) }
    );
    const referenceGroups = [...mapSourceGroups, ...this.chatTurn.chatTurnReferences];
    // The user may have clicked a card while the sources were read: the batch runs on the cards this action took.
    if (!this.selection.state.multiSelectMode) this.selection.chatSelect(researchIds);
    // From here on any turn of this conversation may read web text (decision #17): set before the first card is written, and
    // kept in the record so a reopened conversation keeps it.
    this.chatTurn.chatStartedResearch = true;
    this.chatLog.markResearchRecorded(this.chatTurn.chatLastRecord);
    // Told once (see startMultiResearch), whichever way the batch ends or never starts; the conversation remembers what
    // it researched, and the continuation (if any) waits on the same promise.
    // The cards run on the model and level that are set now, in every rerun too (kept in the record).
    const { model: batchModel, reasoning: batchReasoning } = this.runAvailability.chatChoice();
    const request: ChatBatchRequest = {
      ...chatResearchRequest(action, () => this.runAvailability.modeOptions()),
      ...(action.quick ? { researchDepth: "fast" as const } : {}),
      ...(retryModel ? { model: retryModel } : {}),
      ...(noSources ? { noSources } : {}),
      batchModel,
      batchReasoning
    };
    // The cards the chat asked for: a batch that stops is told in the chat.
    const waits = this.queue.busy(key);
    const watch = researchIds.length
      ? (() => {
          const batch: ChatBatch = {
            turn: this.chatTurn.chatLastRecord?.turn ?? 0,
            topics: researchIds.map(id => ({ id, title: this.notes.get(id)?.title ?? id })),
            succeeded: [],
            failed: [],
            ended: false,
            request
          };
          const held = this.lastHolder?.batch;
          const message = chat?.attachBatch(batch) ?? null;
          // Another research of the same reply: one batch tells them all, so nothing of the first is lost.
          const whole = message && held && message === this.lastHolder ? joinedBatch(held, batch) : batch;
          if (message) message.batch = whole;
          this.lastHolder = message;
          return this.watchChatBatch(
            chat,
            message,
            whole,
            conversation,
            waits || whole !== batch,
            batch.topics,
            whole !== batch ? request : undefined
          );
        })()
      : null;
    const userWords = [...(continuation ? [] : [message]), ...this.chatUserWords()].filter(Boolean);
    const sameAnswer = (): boolean =>
      !!chat && this.host.chat() === chat && !this.closed && chat.transcript().length === turns;
    const start = (): Promise<ResearchBatchResult> => {
      // Stop reaches it from now on. Not earlier: until its turn comes the key belongs to a batch the user may have started.
      work?.researchKeys.add(key);
      const run = this.host.startMultiResearch({
        // By the time its turn comes the user may have selected other cards.
        ...(waits ? { ids: researchIds } : {}),
        request: {
          ...request,
          ...this.quickOptions(request),
          // The chat sets imageSearch only when the user asked for images: they are required.
          imagesRequired: request.imageSearch,
          ...(referenceGroups.length ? { referenceGroups } : {})
        },
        signal: work?.controller.signal,
        ...(noSources ? { sourcesRead: true } : {}),
        onCard: topic => {
          watch?.onTopic(topic);
          if (watch) work?.onResearchCard?.();
        },
        userWords,
        ...this.quickPlan(request)
      });
      // Nor later: the next batch under this key may be the user's.
      const over = (): void => void work?.researchKeys.delete(key);
      run.then(over, over);
      return run;
    };
    const map = this.map?.id;
    const outcome = this.queue
      .enter(
        key,
        { ...wish, ids: researchIds },
        start,
        () =>
          !this.closed &&
          !work?.controller.signal.aborted &&
          this.map?.id === map &&
          this.runAvailability.multiResearchKey() === key &&
          conversation === this.chatTurn.chatConversation
      )
      .then(result => {
        if (result.kind === "settled") {
          const { web, topics } = result;
          const lines = [
            ...researchWebLines(web),
            ...(web.written ? [{ status: "done" as const, text: t("ui.map_chat_research_undo") }] : [])
          ].map((line: MapChatLine) => (line.status === "done" ? { ...line, work: researchIds } : line));
          if (lines.length && sameAnswer()) chat!.appendLines(lines);
          if (conversation === this.chatTurn.chatConversation) this.chatTurn.rememberChatResearched(topics);
          if (request.imageSearch)
            void this.chatNoImageLine(topics)
              .then(line => {
                if (line && sameAnswer()) chat!.appendLines([line]);
              })
              .catch((error: unknown) =>
                this.plugin.logs.appendLog("warn", `Map chat image check: ${errorMessage(error)}`)
              );
        }
        watch?.settled(result);
        return result;
      })
      .catch((error: unknown): ResearchBatchResult => {
        errorNotice(error);
        return { kind: "not_started" };
      });
    if (work) {
      work.research.push(outcome);
      work.researchTargets += researchIds.length;
      work.researchIds = [...(work.researchIds ?? []), ...researchIds];
    }
    return kept ? { status: "done", note: t("ui.map_chat_full_kept_0", kept) } : { status: "done" };
  }
}

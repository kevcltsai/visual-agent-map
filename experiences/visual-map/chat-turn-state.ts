import type { CorpusCard } from "./cross-map-corpus";
import { ChatRecords } from "./chat-records";
import { type ChatReplyStep } from "./merge-drafts";
import { type ReferenceGroup } from "../../ai/reference-materials";
import { type ModelChoice } from "../../ai/model-resolution";
import { type MapChatSourceCache } from "../../core/map-chat-sources";
import { MapChatFiles } from "../../core/map-chat-files";
import { type ChatWorkTopic } from "./map-chat-chain-run";
import type { MapChatTurnRecord } from "./map-chat-turn-record";

/** The notes one message got from the map's data sources. */
export interface NotesMissing {
  /** Nothing there; nothing that fits; the message names no subject; a place could not be opened. */
  why: "none" | "unrelated" | "topic" | "unreadable";
  /** How many notes were looked through. */
  searched: number;
}
export interface SourcesRead {
  notes: { path: string; outside: boolean }[];
  /** They were asked for and none was picked: why. */
  missing?: NotesMissing;
}

/** What the chat's turn state needs from the map view. */
export interface ChatTurnStateHost {
  chatLog(): Pick<ChatRecords, "session" | "sourcesMarkedIn">;
  chatFiles(): MapChatFiles;
}

/** See {@link ChatTurnState.handOver}. */
export interface TurnHandOver {
  references: ReferenceGroup[];
  notesRefused: boolean;
  readsSources: boolean;
  startedResearch: boolean;
}

/** What the map chat remembers across a conversation and its current turn. A new conversation goes through resetChatResearch. */
export class ChatTurnState {
  /** The attachments of the latest chat turn, as reference documents for a research the chat starts. */
  chatTurnReferences: ReferenceGroup[] = [];
  /** "Apply this whole conversation automatically" is on: the next chain the user starts (or resumes) is an auto-apply chain. */
  chatAutoApply = false;
  /** Cards this conversation researched (a `research_standard` that really started) and how each came out; reset with the conversation. */
  chatResearched = new Map<string, { title: string; status: "succeeded" | "failed" | "stopped" }>();
  /**
   * This conversation has started web research (a `research_standard` that really began, the first card of a batch included);
   * only a new conversation clears it, and a restored record sets it again. Any turn of it may read web text (decision #17).
   */
  chatStartedResearch = false;
  /** The conversation has sent the map's data sources in this turn or an earlier one: they and the turns after them are untrusted, so the research allow-list applies. */
  chatReadsSources = false;
  /** What the user sent from the chat's field in this conversation (messages and follow-ups). A button's sentence, which the model may have written, is not here. */
  typedWords = new Set<string>();
  /** The findings of the last condensing of oversized sources (map chat and topic chat share it); cleared with the conversation and on close. */
  chatSourceCache: MapChatSourceCache | null = null;
  /** The files dragged in as chips of the message a context was built for: an old plan's apply uses its own round's value, not the latest message's. */
  chatChipPaths = new WeakMap<object, Set<string>>();
  /** The contexts built for a request that may apply a model-written brief without a plan (see `planFor`'s `briefMayApply`). */
  chatBriefMayApply = new WeakSet<object>();
  /** The contexts of a first message on an empty map: its reply may add any number of cards without a plan (see `planFor`'s `firstBuild`). */
  chatFirstBuild = new WeakSet<object>();
  /** What `planFor` is told about the request this context was built for. */
  firstTurn(context: object): { briefMayApply: boolean; firstBuild: boolean } {
    return { briefMayApply: this.chatBriefMayApply.has(context), firstBuild: this.chatFirstBuild.has(context) };
  }
  /** The typed message a final-question card made without a brief takes as its brief (set only for a round that answers the user's own words). */
  chatBriefFallback = new WeakMap<object, string>();
  /** Research notes an earlier round already sent whole (they go last when the budget is short). */
  chatResearchSent = new Set<string>();
  /** Counts conversations: the result of research another conversation started is not recorded in this one. */
  chatConversation = 0;
  /** The step of the reply that is applying or just applied; the chat's merge hands it to its task. */
  chatReplyStep: ChatReplyStep | undefined;
  /** Cards of other maps the user added to the next chat message: only the identity is kept; the text is read again when it is sent. */
  chatOtherCards = new Map<string, { mapId: string; nodeId: string; mapPath: string }>();
  /** The model choice of the map chat turn being built (set by `buildChatRequest`): the past-card ranking uses it. */
  chatTurnChoice: ModelChoice | undefined;
  /** Set by the last `findPastCards`: there were more candidates than the chat takes and they stayed in the order of their words. */
  foundByWords = false;
  /** Requests this turn already spent from the call budget (the source condensing, at its worst case); reset by `chatMapSources`. */
  chatTurnCalls = 0;
  /** What the last `takeOtherMapCards` found by itself and sent; read at once by the request builder. */
  foundSent: { cards: CorpusCard[]; cut: boolean; byWords: boolean } = {
    cards: [],
    cut: false,
    byWords: false
  };
  /** The user's last message says not to use their notes: what it starts goes without the map's sources too. */
  notesRefused = false;
  /** What was read for a built request, told to the user once its turn went through. */
  chatSourcesRead = new WeakMap<object, SourcesRead>();
  /** The found cards of a built request, told to the user once its turn went through (and written to the record when it was sent). */
  chatFound = new WeakMap<object, { cards: CorpusCard[]; cut: boolean; byWords: boolean }>();
  /** The cards the AI picked last: an action with no cards named works on these, not on what the user clicked meanwhile. */
  aiTargets: string[] | null = null;
  constructor(private readonly host: ChatTurnStateHost) {}
  private get chatLog(): ReturnType<ChatTurnStateHost["chatLog"]> {
    return this.host.chatLog();
  }
  private get chatFiles(): MapChatFiles {
    return this.host.chatFiles();
  }
  /** What this turn gives the tab its reply goes on in: the attachments, "not my notes", and that it read text from outside. */
  handOver(): TurnHandOver {
    return {
      references: this.chatTurnReferences,
      notesRefused: this.notesRefused,
      readsSources: this.chatReadsSources,
      startedResearch: this.chatStartedResearch
    };
  }
  /** The other end of {@link handOver}. */
  takeOver(turn: TurnHandOver): void {
    this.chatTurnReferences = turn.references;
    this.notesRefused = turn.notesRefused;
    this.chatReadsSources ||= turn.readsSources;
    this.chatStartedResearch ||= turn.startedResearch;
  }
  get chatLastRecord(): MapChatTurnRecord | null {
    return this.chatLog.session?.last ?? null;
  }
  set chatLastRecord(record: MapChatTurnRecord | null) {
    this.chatLog.session.last = record;
  }
  /** Turns "apply this whole conversation automatically" on or off for the chains that start (or resume) from now on. */
  setChatAutoApply(on: boolean): void {
    this.chatAutoApply = on;
  }
  /** A new conversation (another map, "New conversation"): the research of the old one is no longer this one's, and results still to come are not recorded. */
  resetChatResearch(): void {
    this.chatConversation++;
    // "Apply this conversation automatically" belongs to the conversation: a new one starts with it off.
    this.chatAutoApply = false;
    this.chatResearched.clear();
    this.chatResearchSent.clear();
    this.chatOtherCards.clear();
    this.chatStartedResearch = false;
    this.chatReadsSources = false;
    this.typedWords.clear();
    this.chatLog.sourcesMarkedIn = null;
    this.chatSourceCache = null;
    this.chatFiles.reset();
  }
  /** The user sends what the field holds (or a restored conversation says they did). */
  typed(text: string | undefined): void {
    const own = text?.trim();
    if (own) this.typedWords.add(own);
  }
  /** The parts of a turn's message (its text and follow-ups, a blank line between them) that the user typed; "" for a button's sentence. */
  ownWords(message: string): string {
    let rest = `\n\n${message}\n\n`;
    const own: string[] = [];
    for (const text of [...this.typedWords].sort((a, b) => b.length - a.length)) {
      const part = `\n\n${text}\n\n`;
      const at = rest.indexOf(part);
      if (at < 0) continue;
      own.push(text);
      rest = `${rest.slice(0, at)}\n\n\n\n${rest.slice(at + part.length)}`;
    }
    return own.sort((a, b) => message.indexOf(a) - message.indexOf(b)).join("\n\n");
  }
  rememberChatResearched(topics: ChatWorkTopic[]): void {
    for (const topic of topics) {
      if (topic.status !== "succeeded" && this.chatResearched.get(topic.id)?.status === "succeeded") continue;
      this.chatResearched.delete(topic.id);
      this.chatResearched.set(topic.id, { title: topic.title, status: topic.status });
    }
  }
}

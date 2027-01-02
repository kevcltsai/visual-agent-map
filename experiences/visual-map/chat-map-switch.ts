import { movedPaths } from "../../core/moved-paths";
import type { ChatView } from "./chat-view";
import { PLACEHOLDER_MAP_NAMES, isPlaceholderMapTitle, uniqueDefaultName } from "../../core/default-names";
import { mapChoiceParts, matchMapTitle } from "../../core/map-chat-plan";
import type { MapChatAction } from "../../core/steps/map-chat/step";
import { sanitizeModelTitle } from "../../core/title-safety";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import { errorMessage } from "../../core/error-message";
import { chatFailureReason, skipped, type ChatOutcome } from "./chat-action-writer";
import type { MapChatRecordTarget, MapChatRecordWriter } from "./map-chat-record-writer";
import type { ChatReplyLoop } from "./chat-reply-loop";
import type { TurnHandOver } from "./chat-turn-state";
import type { MapSource } from "./map-sources";
import type { MapSession } from "./session/map-session";

export interface ChatMapSwitchHost {
  plugin: Pick<VisualAgentMapPlugin, "mutate" | "openMapInNewTab" | "repo" | "settings">;
  session: MapSession;
  closed(): boolean;
  chat(): ChatView | null;
  /** True while a plan or a pick of the chat is being applied. */
  applying(): boolean;
  setApplying(on: boolean): void;
  /** AI work on this map other than the chat turn itself: switching this tab's map would stop it. */
  runningWorkBesideTurn(): boolean;
  openMapInMutation(path: string): Promise<void>;
  renameMapTo(title: string): Promise<void>;
  /** The conversation's record, and where it belongs for the open map. */
  records(): MapChatRecordWriter | null;
  recordTarget(): MapChatRecordTarget;
  flushSteers(send: boolean): void;
}

/** Writes a reply's actions on the map of another tab. */
export type BuildInTab = ChatReplyLoop["applyMapChatActions"];

/**
 * The maps a chat conversation creates, renames and opens (create_map, rename_map, open_map and the pick of several maps). It
 * holds which map the conversation belongs to, and whether the conversation itself is switching maps right now.
 */
export class ChatMapSwitch {
  /** The map the conversation belongs to; opening another map starts a new conversation. */
  mapId = "";
  private carryOver = false;

  constructor(private readonly host: ChatMapSwitchHost) {}

  /** True while the conversation itself switches maps (create_map, open_map): it goes along instead of restarting. */
  get carrying(): boolean {
    return this.carryOver;
  }

  /** create_map: makes the map, opens it (the conversation goes along) and moves the anchor to it. */
  async create(
    title: string,
    anchor: { path: string; id: string | undefined },
    same: () => boolean
  ): Promise<ChatOutcome> {
    const name = sanitizeModelTitle(title).trim();
    if (!name) return skipped("ui.map_chat_skip_unavailable");
    let opened = "";
    const made = { created: false };
    try {
      await this.host.plugin.mutate(async () => {
        if (!same()) return;
        const mapPath = await this.host.plugin.repo.createMap(name);
        made.created = true;
        await this.carryOwnNotes(this.host.session.path, mapPath);
        opened = await this.switchTo(mapPath, anchor);
      });
    } catch (error) {
      return { status: "failed", reason: chatFailureReason(error), created: made.created };
    }
    if (opened) return { status: "done" };
    // A map that was made but is not open is not "the map was changed": say what happened.
    return made.created
      ? { status: "skipped", reason: t("ui.map_chat_skip_map_not_opened"), created: true }
      : skipped("ui.map_chat_skip_map_changed");
  }
  /** Other AI work runs on this map: opening another map here would stop it, so a new map gets a tab of its own. */
  get mapStays(): boolean {
    return this.host.runningWorkBesideTurn();
  }
  /**
   * create_map while other AI work runs on this map: like 「新增心智圖」 at the top, the map opens in a new tab and this one goes
   * on. `build` writes the rest of the reply there. Never called inside mutate (the new tab opens its map through it).
   */
  async createInNewTab(
    title: string,
    same: () => boolean,
    turn: TurnHandOver
  ): Promise<{ outcome: ChatOutcome; build: BuildInTab | null; created: boolean }> {
    const name = sanitizeModelTitle(title).trim();
    if (!name) return { outcome: skipped("ui.map_chat_skip_unavailable"), build: null, created: false };
    let mapPath = "";
    try {
      await this.host.plugin.mutate(async () => {
        if (!same()) return;
        mapPath = await this.host.plugin.repo.createMap(name);
        await this.carryOwnNotes(this.host.session.path, mapPath);
      });
      if (!mapPath) return { outcome: skipped("ui.map_chat_skip_map_changed"), build: null, created: false };
      const view = await this.host.plugin.openMapInNewTab(mapPath);
      if (!view)
        return {
          outcome: { status: "skipped", reason: t("ui.map_chat_skip_map_not_opened"), created: true },
          build: null,
          created: true
        };
      return {
        outcome: { status: "done", label: t("ui.map_chat_open_map_new_tab_0", name) },
        build: (...args) => view.chatTurns.applyFrom(turn, ...args),
        created: true
      };
    } catch (error) {
      const created = !!mapPath;
      return { outcome: { status: "failed", reason: chatFailureReason(error), created }, build: null, created };
    }
  }
  /** The message that asked for the user's own notes may ask for another map too: that map goes on reading them. */
  private async carryOwnNotes(from: string, to: string): Promise<void> {
    const { repo } = this.host.plugin;
    const sources = await repo.readMapSources(from).catch((): MapSource[] => []);
    const own = sources.filter(source => source.kind === "vault");
    if (own.length) await repo.writeMapSources(to, own);
  }
  /** rename_map: names the open map (only while it still has its placeholder name) and moves the anchor to the renamed folder. */
  async rename(
    action: Extract<MapChatAction, { kind: "rename_map" }>,
    anchor: { path: string; id: string | undefined },
    same: () => boolean
  ): Promise<ChatOutcome> {
    const name = sanitizeModelTitle(action.title).trim();
    if (!name) return skipped("ui.map_chat_skip_unavailable");
    let outcome: ChatOutcome = { status: "done" };
    try {
      await this.host.plugin.mutate(async () => {
        if (!same() || !this.host.session.map) {
          outcome = skipped("ui.map_chat_skip_map_changed");
          return;
        }
        // A name the user chose stays; only the placeholder is replaced, or the name the suggestion was offered against.
        const now = this.host.session.map.title;
        if (now !== action.replaces && !isPlaceholderMapTitle(now, PLACEHOLDER_MAP_NAMES)) {
          outcome = skipped("ui.map_chat_skip_map_named");
          return;
        }
        const free = action.typed
          ? uniqueDefaultName(
              name,
              (await this.host.plugin.repo.topics()).map(topic => topic.title)
            )
          : name;
        await this.host.session.history.ownWrites(() => this.host.renameMapTo(free));
        anchor.path = this.host.session.path;
      });
    } catch (error) {
      return { status: "failed", reason: chatFailureReason(error) };
    }
    return outcome;
  }
  /** open_map: the view names the map, not the model. One match opens it; several are listed to pick from; none is a skip. */
  async open(
    title: string,
    anchor: { path: string; id: string | undefined },
    same: () => boolean
  ): Promise<ChatOutcome> {
    const topics = await this.host.plugin.repo.topics();
    const match = matchMapTitle(title, topics);
    if (match.kind === "none") return skipped("ui.map_chat_skip_map_not_found");
    if (match.kind === "many") {
      const parts = mapChoiceParts(match.maps);
      this.host.chat()?.showChoices({
        prompt: t("ui.map_chat_choose_map"),
        options: match.maps.map((topic, index) => {
          const part = parts[index];
          const label = part.seq
            ? t("ui.map_chat_choose_label_0_1_2", part.title, part.folder ?? "", part.seq)
            : part.folder
              ? t("ui.map_chat_choose_label_0_1", part.title, part.folder)
              : part.title;
          return { label, pick: () => void this.pick(topic) };
        }),
        picked: false
      });
      return skipped("ui.map_chat_skip_map_choose");
    }
    if (!movedPaths.same(match.map.mapPath, this.host.session.path) && this.host.runningWorkBesideTurn()) {
      if (!same()) return skipped("ui.map_chat_skip_map_changed");
      return this.openInNewTab(match.map);
    }
    let opened = "";
    await this.host.plugin.mutate(async () => {
      if (!same()) return;
      opened = await this.switchTo(match.map.mapPath, anchor);
    });
    return opened ? { status: "done" } : skipped("ui.map_chat_skip_map_changed");
  }
  /**
   * open_map while other AI work runs on this map: the map opens in a new tab and the conversation stays here. Never called
   * inside mutate (the new tab opens its map through it).
   */
  private async openInNewTab(topic: { title: string; mapPath: string }): Promise<ChatOutcome> {
    const view = await this.host.plugin.openMapInNewTab(topic.mapPath);
    return view
      ? { status: "done", label: t("ui.map_chat_open_map_new_tab_0", topic.title) }
      : skipped("ui.map_chat_skip_map_changed");
  }
  /** The user picked one of several maps the reply named. */
  private async pick(topic: { title: string; mapPath: string }): Promise<void> {
    const chat = this.host.chat();
    if (!chat || this.host.closed() || chat.isBusy || this.host.applying()) return;
    this.host.setApplying(true);
    try {
      // While other AI work runs on this map the picked map opens in a new tab and the conversation stays here.
      const newTab = !movedPaths.same(topic.mapPath, this.host.session.path) && this.host.runningWorkBesideTurn();
      let opened = "";
      if (newTab) opened = (await this.host.plugin.openMapInNewTab(topic.mapPath)) ? topic.mapPath : "";
      else
        await this.host.plugin.mutate(async () => {
          if (!this.host.closed())
            opened = await this.switchTo(topic.mapPath, {
              path: this.host.session.path,
              id: this.host.session.map?.id
            });
        });
      this.host.chat()?.appendLines([
        opened
          ? {
              status: "done",
              text: t(newTab ? "ui.map_chat_open_map_new_tab_0" : "ui.map_chat_choose_opened_0", topic.title)
            }
          : { status: "skipped", text: t("ui.map_chat_skip_map_changed") }
      ]);
    } catch (error) {
      this.host.chat()?.appendLines([{ status: "failed", text: errorMessage(error) }]);
    } finally {
      this.host.setApplying(false);
    }
    if (!this.host.closed()) this.host.flushSteers(true);
  }
  /**
   * Opens a map for the conversation (inside a mutate) and moves `anchor`, the map the turn belongs to, along with it; returns
   * the path, or "" when the map did not end up open. The anchor moves even when the open fails late, once the view is on it.
   */
  async switchTo(mapPath: string, anchor: { path: string; id: string | undefined }): Promise<string> {
    this.carryOver = true;
    try {
      await this.host.openMapInMutation(mapPath);
      const records = this.host.records();
      // The conversation's record goes along. Still inside the mutate: the writer only uses the Vault API and never takes the
      // map transaction, so waiting for it cannot deadlock. A move that fails leaves the file where it was (the writer reports it).
      if (
        !this.host.closed() &&
        movedPaths.same(this.host.session.path, mapPath) &&
        this.host.session.map &&
        records &&
        this.host.plugin.settings.mapChatRecords === true
      )
        await records.moveTo(this.host.recordTarget());
    } finally {
      this.carryOver = false;
      if (!this.host.closed() && movedPaths.same(this.host.session.path, mapPath) && this.host.session.map) {
        anchor.path = mapPath;
        anchor.id = this.host.session.map.id;
        this.mapId = this.host.session.map.id;
      }
    }
    return !this.host.closed() && movedPaths.same(this.host.session.path, mapPath) && this.host.session.map
      ? mapPath
      : "";
  }
}

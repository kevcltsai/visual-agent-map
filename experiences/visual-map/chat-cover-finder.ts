import { TFile } from "obsidian";
import { readCardCover } from "../../core/card-cover-note";
import { huntCovers, type CommonsAnswer, type CoverCandidate, type CoverCard } from "../../core/cover-hunt";
import { coverTargets, type CoverStand, type RunMapAction } from "../../core/cover-targets";
import { abortableSleep, untilAborted } from "../../core/abort";
import { clip } from "../../core/clip";
import { errorMessage } from "../../core/error-message";
import type { ImageCandidate } from "../../core/image-candidates";
import { mapPool, NOTE_READS } from "../../core/map-pool";
import type { MapChatAction } from "../../core/steps/map-chat/step";
import type { CoverAnswer, CoverAskRequest } from "../../core/steps/cover-search/step";
import type { MapDocument, MapNode } from "../../map-model";
import { COVER_KEY, COVER_SOURCE_KEY } from "./card-cover";
import { skipped, type ChatOutcome } from "./chat-action-writer";
import { cleanImageQuery } from "./chat-image-finder";
import type { ChatCoverWrites, CoverFile, CoverStep } from "./chat-cover-writes";
import type { ChatView } from "./chat-view";
import { acceptImage, imageSize } from "./image-input";
import type { MapChatCovers } from "./map-chat-types";
import type { MapSession } from "./session/map-session";
import type { ModelChoice } from "../../ai/model-resolution";

/** The longer side, in pixels, a picture from the open web must have to stand on a card. */
const WEB_MIN_EDGE = 400;
const WEB_PICKS = 3;
/** The most of the user's wish that goes into the instructions. */
const WISH_MAX = 200;

/** The picture sources of a cover search (production: main.ts). */
export interface CoverSources {
  ask(request: CoverAskRequest, signal: AbortSignal): Promise<Map<string, CoverAnswer>>;
  commons(phrase: string, skip: (url: string) => boolean, signal: AbortSignal): Promise<CommonsAnswer & { ms: number }>;
  /** A Wikimedia file by its checked address; null when it cannot be had, undefined when the address is not one of Wikimedia's. */
  commonsFile(url: string, signal: AbortSignal): Promise<ArrayBuffer | null> | undefined;
}
export interface ChatCoverHost {
  session(): MapSession;
  closed(): boolean;
  chat(): ChatView | null;
  sources(): CoverSources;
  writes(): Pick<ChatCoverWrites, "begin" | "place" | "existing">;
  frontmatterOf(path: string): Record<string, unknown> | null | undefined;
  resolveLink(link: string, from: string): TFile | null;
  locked(id: string): boolean;
  onTab(id: string): boolean;
  /** The chat's model, and the model of the picture search (null: web research is off, so nothing may go online). */
  models(): { choice: ModelChoice; search: string | null };
  modelLabel(model: string): string;
  confirmUsage(model: string): Promise<boolean>;
  searchImages(words: string, model: string, signal: AbortSignal, request: string): Promise<ImageCandidate[]>;
  download(url: string, signal: AbortSignal): Promise<ArrayBuffer>;
  readNote(path: string, map: MapDocument): Promise<{ title: string; summary: string }>;
  usageMapField(): { usageMapPath?: string };
  /** The block is shown under the answer (and recorded), and again each time it changed. */
  added(chat: ChatView, block: MapChatCovers): void;
  changed(chat: ChatView, block: MapChatCovers): void;
}

interface Run {
  controller: AbortController;
  block: MapChatCovers;
  chat: ChatView;
  /** The cards without an outcome yet, by id, with their titles. */
  left: Map<string, string>;
  /** Cards of the block whose cover an undo took off again; shared by every run of the block. */
  off: Set<string>;
  wish: string;
  rewrite: boolean;
  map: MapDocument;
}

/**
 * find_covers: finds the cover of each card it is asked for and puts it on the card, with no research and no word of the note's text
 * changed. The search itself is core/cover-hunt.ts. One finder per view: closing the view, leaving the map or a new conversation
 * stops it; the covers found so far stay, and asking again looks only for the ones still missing.
 */
export class ChatCoverFinder {
  constructor(private readonly host: ChatCoverHost) {}
  private readonly runs = new Set<Run>();
  /** Runs go one after another: Commons is asked one thing at a time anyway. */
  private tail: Promise<void> = Promise.resolve();

  isRunning(): boolean {
    return this.runs.size > 0;
  }
  /** Every search stops; what is on the cards stays. */
  stopAll(): void {
    for (const run of [...this.runs]) this.stop(run);
  }

  private standOf(node: MapNode): CoverStand {
    if (this.host.onTab(node.id) || this.host.locked(node.id)) return "never";
    const declared = this.host.frontmatterOf(node.path)?.[COVER_KEY];
    if (declared === undefined || declared === null || declared === "") return "open";
    return typeof declared === "string" && declared.trim().toLowerCase() === "none" ? "never" : "has";
  }
  private targets(action: RunMapAction, selected: readonly string[]): { ids: string[]; kept: number } {
    const nodes = this.host.session().map?.nodes ?? [];
    const byId = new Map(nodes.map(node => [node.id, node]));
    return coverTargets(nodes, action, selected, id => {
      const node = byId.get(id);
      return node ? this.standOf(node) : "open";
    });
  }
  /** Writes into each find_covers how many cards it comes to, so the plan and the labels say it before anything starts. */
  counted(actions: readonly MapChatAction[], selected: readonly string[]): MapChatAction[] {
    return actions.map(action =>
      action.kind === "run_map_action" && action.action === "find_covers"
        ? { ...action, covers: this.targets(action, selected) }
        : action
    );
  }

  /** `readsResearch`: the chat reads researched web text, so the model's words about the look of the covers are not used. */
  async start(action: RunMapAction, selected: readonly string[], readsResearch: boolean): Promise<ChatOutcome> {
    const chat = this.host.chat();
    const { map } = this.host.session();
    if (!map || !chat) return skipped("ui.map_chat_skip_map_changed");
    if (!this.host.models().search) return skipped("ui.research_needs_web");
    if (!action.all && !action.nodeIds.length && !selected.length) return skipped("ui.map_chat_skip_images_one_card");
    const { ids: open, kept } = this.targets(action, selected);
    if (!open.length) return skipped("ui.map_chat_skip_covers_none");
    const searched = new Set([...this.runs].flatMap(run => [...run.left.keys()]));
    const ids = open.filter(id => !searched.has(id));
    if (!ids.length) return skipped("ui.map_chat_skip_images_dup");
    const refused = await this.confirm();
    if (refused) return refused;
    if (this.host.closed() || this.host.chat() !== chat || this.host.session().map?.id !== map.id)
      return skipped("ui.map_chat_skip_map_changed");
    const { search, choice } = this.host.models();
    const labels = new Set([choice.model, search ?? choice.model].map(model => this.host.modelLabel(model)));
    const block: MapChatCovers = {
      total: ids.length,
      kept,
      placed: 0,
      missed: [],
      unfinished: ids.length,
      state: "searching",
      modelLabel: [...labels].join(" + ")
    };
    this.host.added(chat, block);
    const wish = readsResearch ? "" : cleanImageQuery(action.direction, WISH_MAX);
    this.begin({ chat, map, block, wish, rewrite: !!action.rewrite, off: new Set() }, ids);
    return { status: "done", covers: block };
  }
  private async confirm(): Promise<ChatOutcome | null> {
    const { choice, search } = this.host.models();
    try {
      for (const model of new Set([choice.model, search ?? choice.model]))
        if (!(await this.host.confirmUsage(model))) return skipped("ui.map_chat_skip_not_started");
    } catch (error) {
      return { status: "failed", reason: errorMessage(error) };
    }
    return null;
  }

  private begin(of: Omit<Run, "controller" | "left">, ids: string[]): void {
    const { chat, block } = of;
    const controller = new AbortController();
    const titles = this.host.session().notes;
    const left = new Map(ids.map(id => [id, titles.get(id)?.title ?? id]));
    const run: Run = { ...of, controller, left };
    this.runs.add(run);
    block.again = undefined;
    block.stop = () => this.stop(run);
    this.host.changed(chat, block);
    const step = this.host.writes().begin({
      undoing: () => this.stop(run),
      taken: (cards, off) => this.taken(run, cards, off)
    });
    const work = async (): Promise<void> => {
      let end: Awaited<ReturnType<typeof huntCovers>>;
      try {
        end = await this.hunt(run, step);
      } catch (error) {
        end = { kind: "failed", error };
      }
      if (!this.runs.delete(run)) return;
      if (end.kind === "failed") block.reason = errorMessage(end.error);
      this.settle(run, end.kind === "done" ? "done" : end.kind, () => void this.again(run));
    };
    this.tail = this.tail.then(work, work);
  }
  private stop(run: Run): void {
    run.controller.abort();
    if (this.runs.delete(run)) this.settle(run, "stopped", () => void this.again(run));
  }
  private settle(run: Run, state: MapChatCovers["state"], again: () => void): void {
    const { block } = run;
    block.state = state === "done" && block.unfinished ? "stopped" : state;
    block.stop = undefined;
    if (block.missed.length || block.unfinished) block.again = again;
    this.host.changed(run.chat, block);
  }
  /** Undo or redo of the covers: the block counts what is on the cards now, and "look again" includes what was taken off. */
  private taken(run: Run, ids: readonly string[], off: boolean): void {
    const { block, chat } = run;
    const cards = ids.filter(id => run.off.has(id) !== off);
    for (const id of cards)
      if (off) run.off.add(id);
      else run.off.delete(id);
    const moved = off ? cards.length : -cards.length;
    block.placed -= moved;
    block.unfinished += moved;
    if (block.state === "searching") return this.host.changed(chat, block);
    if (block.state !== "failed") block.state = block.unfinished ? "stopped" : "done";
    block.again = block.unfinished || block.missed.length ? () => void this.again(run) : undefined;
    this.host.changed(chat, block);
  }
  /** "Look again": the cards of the block still without a cover, in the same block. */
  private async again(run: Run): Promise<void> {
    const { block, chat, map, off } = run;
    const here = this.host.session().map;
    if (!here || here.id !== map.id || this.host.closed() || this.host.chat() !== chat || block.state === "searching")
      return;
    const ids = [...new Set([...block.missed.map(card => card.id), ...run.left.keys(), ...run.off])].filter(id =>
      here.nodes.some(node => node.id === id)
    );
    block.state = "searching";
    if (!this.host.models().search || (await this.confirm())) {
      block.state = "stopped";
      return this.host.changed(chat, block);
    }
    block.missed = [];
    off.clear();
    block.reason = undefined;
    block.unfinished = ids.length;
    block.total = block.placed + ids.length;
    this.begin({ ...run, map: here }, ids);
  }

  private async hunt(run: Run, step: CoverStep): ReturnType<typeof huntCovers> {
    const { host } = this;
    const { signal } = run.controller;
    const { block, map, wish, rewrite } = run;
    if (signal.aborted) return { kind: "stopped" };
    const nodes = new Map(map.nodes.map(node => [node.id, node]));
    const notes = new Map(host.session().notes);
    const read = async (id: string | null): Promise<{ title: string; summary: string }> => {
      const node = id ? nodes.get(id) : undefined;
      const known = node && notes.get(node.id);
      return (
        known ?? (node ? await host.readNote(node.path, map).catch(() => null) : null) ?? { title: "", summary: "" }
      );
    };
    const settled = (card: { id: string; title: string }, outcome: "placed" | "left" | "timeout"): void => {
      if (!run.left.delete(card.id)) return;
      block.unfinished--;
      if (outcome === "placed") block.placed++;
      else if (outcome === "timeout") block.missed.push({ id: card.id, title: card.title });
      else {
        block.total--;
        block.kept++;
      }
      if (this.runs.has(run) || outcome === "placed") host.changed(run.chat, block);
    };
    const cards: CoverCard[] = [];
    await mapPool([...run.left.keys()], NOTE_READS, async id => {
      const node = nodes.get(id);
      if (!node) return settled({ id, title: id }, "left");
      const [own, above] = await Promise.all([read(id), read(node.parentId)]);
      const card = { id, title: own.title, parent: above.title, summary: own.summary };
      // 全部研究 found a picture for this very card, shown in its preview only: it is the cover, and nothing is searched.
      const found = rewrite ? null : this.earlierCover(node);
      if (!found || signal.aborted) return void cards.push(card);
      const outcome = await host.writes().existing(step, id, found, { rewrite, signal });
      settled(card, outcome);
    });
    const order = new Map([...run.left.keys()].map((id, at) => [id, at]));
    cards.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
    const shown = new Set(
      map.nodes.flatMap(node => {
        const source = host.frontmatterOf(node.path)?.[COVER_SOURCE_KEY];
        return typeof source === "string" ? [source] : [];
      })
    );
    const { choice, search } = host.models();
    const file = async (candidate: CoverCandidate): Promise<CoverFile | null> => {
      const wikimedia = host.sources().commonsFile(candidate.url, signal);
      const data = await (wikimedia ?? host.download(candidate.url, signal));
      const accepted = data && acceptImage({ mime: "image/*", size: data.byteLength, bytes: data });
      if (!data || !accepted || !accepted.ok) return null;
      const size = imageSize(data);
      if (!wikimedia && (!size || Math.max(size.width, size.height) < WEB_MIN_EDGE)) return null;
      return { data, mime: accepted.mime };
    };
    return huntCovers<CoverFile>(cards, {
      signal,
      now: () => Date.now(),
      sleep: ms => abortableSleep(ms, signal),
      ask: group =>
        untilAborted(signal, host.sources().ask({ ...host.usageMapField(), wish, cards: group, ...choice }, signal)),
      commons: async (phrase, skip) => {
        const answer = await untilAborted(signal, host.sources().commons(phrase, skip, signal));
        return "found" in answer ? { ...answer, found: answer.found.filter(item => !shown.has(item.source)) } : answer;
      },
      web: async words => {
        if (!search) return [];
        const query = cleanImageQuery(words);
        if (!query) return [];
        const request = clip(
          ["A cover picture that stands for this topic at a glance.", wish].filter(Boolean).join(" "),
          300
        );
        const found = await untilAborted(signal, host.searchImages(query, search, signal, request));
        return found
          .filter(item => item.matches && item.url.startsWith("https://") && !shown.has(item.source))
          .slice(0, WEB_PICKS)
          .map(item => ({ title: item.title, url: item.url, source: item.source, about: "", credit: "" }));
      },
      download: file,
      place: (card, candidate, picture) => host.writes().place(step, card, candidate, picture, { rewrite, signal }),
      settled
    });
  }
  private earlierCover(node: MapNode): { path: string; source: string; credit: string } | null {
    const cover = readCardCover(this.host.frontmatterOf(node.path));
    const link = typeof cover?.link === "string" ? /^\s*!?\[\[([^\]|#]+)/.exec(cover.link)?.[1].trim() : undefined;
    const file = link ? this.host.resolveLink(link, node.path) : null;
    return cover?.source && file && /^(?:png|jpe?g|gif|webp)$/i.test(file.extension)
      ? { path: file.path, source: cover.source, credit: cover.credit }
      : null;
  }
}

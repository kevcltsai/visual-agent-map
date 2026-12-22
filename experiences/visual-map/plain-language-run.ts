import { Notice, TFile, parseYaml } from "obsidian";
import { noteTextAiLocked } from "../../note-values";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import { joinCardUndo, type CardUndoItem } from "../../map-history";
import type { MapDocument } from "../../map-model";
import { isPlaceholder } from "../../repository";
import { splitOpenItems } from "../../core/repository-note-body";
import {
  plainDetailEdited,
  plainDetailHash,
  plainDetailSafe,
  plainEdited,
  plainSourceHash,
  plainStoredText,
  plainTextHash,
  putPlainTabBack,
  readPlain,
  readPlainDetail,
  removePlainTab,
  writeOwnPlainSummary,
  writePlain,
  writePlainDetail
} from "../../core/plain-language/note-store";
import { linkSites, withoutPictures } from "../../core/plain-language/links";
import { readPlainTabs, type PlainTab } from "../../core/plain-language/tabs";
import { runPlainLanguage } from "../../core/plain-language-service";
import {
  plainLanguageBatches,
  type PlainLanguageReply,
  type PlainLanguageRequest,
  type PlainLanguageText
} from "../../core/steps/plain-language/step";
import { mapPool, NOTE_READS } from "../../core/map-pool";
import { MAX_BATCH_CONCURRENCY } from "./expansion-batch";
import { withoutSourceQuotes } from "../../core/source-quotes";
import { errorNotice } from "./note-style-picker";
import { runReport, type SkipReason } from "./research-report";
import type { PlanNode } from "./subtree-plan";
import type { TreeProofControlHost } from "./tree-proof-control";

/** Which tab each tree is written for; `redo`: also the cards that are up to date (全部重新改寫). */
export interface PlainOrder {
  tabs: ReadonlyMap<string, PlainTab>;
  redo: boolean;
}
interface PlainRunContext {
  map: MapDocument;
  path: string;
  signal: AbortSignal;
  live: () => boolean;
  /** How far the run is: the cards its calls write now, those that wait, and the count of the written ones. */
  progress: (state: PlainProgress) => void;
}
export interface PlainProgress {
  writing: ReadonlySet<string>;
  queued: ReadonlySet<string>;
  done: number;
  total: number;
}
/** The order both write a tree in: the root and the cards right below it first, then branch after branch (as `cards` stand). */
export function topFirst(cards: ReadonlyArray<{ id: string; parentId: string | null }>): {
  order: string[];
  top: Set<string>;
} {
  const root = cards[0].id;
  const top = new Set(cards.filter(card => card.id === root || card.parentId === root).map(card => card.id));
  return { order: [...top, ...cards.map(card => card.id).filter(id => !top.has(id))], top };
}
/**
 * The cards a 重新改寫 has still to write (stopped, or failed), by tab and note, with the instruction of the tab: they look up to
 * date, so only this says that 改寫這頁 takes them. A first or outdated rewrite needs no memory. Kept while Obsidian runs.
 */
const UNFINISHED = new WeakMap<VisualAgentMapPlugin, Map<string, string>>();
const LACKING_NOTICE_MS = 30000;
/** A card the check stopped, with each thing that stopped it (the step's reasons, said for the user). */
const refusedCard = (title: string, why: string): string => {
  const said = why.split("; ").map(reason => {
    const [, kind, what] = /^(numbers|links) (.*)$/.exec(reason) ?? [];
    const sites = kind === "links" ? linkSites(what).join(t("ui.list_separator")) : "";
    return kind === "numbers"
      ? t("ui.plain_refused_numbers_0", what)
      : kind === "links"
        ? sites
          ? t("ui.plain_refused_links_0", sites)
          : t("ui.plain_refused_links")
        : t("ui.plain_refused_other");
  });
  return t("ui.plain_refused_card_0_1", title, [...new Set(said)].join(t("ui.list_separator")));
};
interface PlainTree {
  cards: PlanNode[];
  write: string[];
  leave: SkipReason[];
}
/** A card to write: the texts of its original that the tab still needs ("" = not this one). */
interface PlainCard extends PlainLanguageText {
  id: string;
  title: string;
  path: string;
  whole: string;
}

/** The content of a card without the open-items marker and the source quotes; a content that is only pictures has nothing to rewrite. */
const originalContent = (detail: string): string => {
  // The program's source quotes belong to the original note: a tab neither rewrites nor shows them.
  const text = withoutSourceQuotes(splitOpenItems(detail).text).trim();
  return withoutPictures(text) ? text : "";
};
/** What the stored text was made from: a picture added to or taken from the original changes no word of it. */
const contentSource = (content: string): string => plainDetailHash(withoutPictures(content));
/** The texts of a card's original that a tab rewrites; "" = the card has none. */
const originalOf = (note: { summary: string; previewSection?: string; detail: string }) => ({
  summary: isPlaceholder(note.summary) ? "" : note.summary.trim(),
  preview: (note.previewSection ?? "").trim(),
  content: originalContent(note.detail)
});
/** Which parts of a tab were not written from the original as it is now. */
const changedSince = (
  { summary, preview, content }: ReturnType<typeof originalOf>,
  face: ReturnType<typeof readPlain>,
  body: ReturnType<typeof readPlainDetail>
) => ({
  face: face?.source !== plainSourceHash(summary, preview),
  body: body?.source !== contentSource(content)
});

/** What a rewrite of `tab` writes of a card, from its note as it is now; or why nothing of it is written. */
const partsToWrite = (
  note: Parameters<typeof originalOf>[0] & { aiLocked?: boolean },
  raw: string,
  tab: string,
  redo: boolean
) => {
  if (note.aiLocked) return "locked";
  const original = originalOf(note);
  const { summary, preview, content } = original;
  if (!summary && !preview && !content) return "empty";
  const face = readPlain(raw, tab);
  const body = readPlainDetail(raw, tab);
  const faceEdited = plainEdited(face);
  const bodyEdited = plainDetailEdited(body);
  const changed = changedSince(original, face, body);
  const faceFresh =
    !redo &&
    !changed.face &&
    // A tab has both, whichever of the two the original has.
    !!face?.summary.trim() &&
    !!face.preview;
  const bodyFresh = !redo && !changed.body;
  const writeFace = !!(summary || preview) && !faceEdited && !faceFresh;
  const writeBody = !!content && !bodyEdited && !bodyFresh;
  if (!writeFace && !writeBody) return faceEdited || bodyEdited ? "edited" : "same";
  return { original, writeFace, writeBody };
};

/** What the tabs still need of one card: what {@link PlainLanguageRun.pending} counts, per tab id. */
export interface PlainCardState {
  /** A rewrite writes the card: no text yet, or its original changed. */
  write: string[];
  /** It also writes it when a run still owes it (see {@link PlainLanguageRun.owes}). */
  redo: string[];
  /** The note holds a text of the tab. */
  written: string[];
}

/**
 * 全部改寫 of a tab: every text the cards of the tree already have (summary, preview, content) rewritten in the tone of the tab,
 * beside the original in each card's own note (core/plain-language/note-store.ts). It writes the cards that have no such text yet
 * or whose original changed; what the user edited stays, an earlier text is backed up first, and a run is one undo step.
 */
export class PlainLanguageRun {
  /** One AI call of a few cards; a test replaces it. */
  call = (request: PlainLanguageRequest, signal: AbortSignal): Promise<PlainLanguageReply> =>
    runPlainLanguage(this.plugin.aiCalls, request, signal);
  constructor(private readonly host: TreeProofControlHost) {}
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get unfinished(): Map<string, string> {
    let cards = UNFINISHED.get(this.plugin);
    if (!cards) UNFINISHED.set(this.plugin, (cards = new Map<string, string>()));
    return cards;
  }
  private owedKey(id: string, map: MapDocument, tab: PlainTab): string {
    return `${tab.id}\n${map.nodes.find(node => node.id === id)?.path}`;
  }
  private owed(id: string, map: MapDocument, tab: PlainTab): boolean {
    return this.owes(map.nodes.find(node => node.id === id)?.path ?? "", tab);
  }
  /** A 重新改寫 that was stopped or failed has this note still to write. */
  owes(path: string, tab: PlainTab): boolean {
    return this.unfinished.get(`${tab.id}\n${path}`) === tab.instruction;
  }
  /** Part of the run's undo step: undone or redone, the cards still to write are those of that moment again. */
  private owedStep(name: string, keys: readonly string[], before: ReadonlyMap<string, string>): CardUndoItem {
    const memory = this.unfinished;
    const taken = (): Map<string, string> =>
      new Map(keys.flatMap(key => (memory.has(key) ? [[key, memory.get(key)!] as const] : [])));
    const put = (cards: ReadonlyMap<string, string>): void => {
      for (const key of keys) memory.delete(key);
      for (const [key, instruction] of cards) memory.set(key, instruction);
    };
    const after = taken();
    return { name, quiet: true, undo: async () => put(before), redo: async () => put(after) };
  }

  async run(trees: readonly PlainTree[], run: PlainRunContext, { tabs, redo }: PlainOrder): Promise<void> {
    const { model, reasoning } = this.host.runAvailability().runChoice();
    const confirmed = await this.plugin.confirmAiUsage(model, async () => {
      const { map, signal } = run;
      const context = this.host.cardContext();
      const base = context.planRequestBase(model, context.batchLanguageSource(), reasoning);
      const failedTitles: string[] = [];
      const lackingTitles: string[] = [];
      const refused: string[] = [];
      const undo: CardUndoItem[] = [];
      let done = 0;
      let failure: unknown;
      const memory = this.unfinished;
      const chosen = trees.flatMap(tree => {
        const tab = tabs.get(tree.cards[0].id);
        return tab ? [{ tree, tab }] : [];
      });
      const keys = chosen.flatMap(({ tree, tab }) => tree.write.map(id => this.owedKey(id, map, tab)));
      const before = new Map(keys.flatMap(key => (memory.has(key) ? [[key, memory.get(key)!] as const] : [])));
      const reasons: SkipReason[] = trees.flatMap(tree => tree.leave);
      const groups: Array<{ tree: PlainTree; tab: PlainTab; cards: PlainCard[] }> = [];
      let owing = false;
      for (const { tree, tab } of chosen) {
        const cards: PlainCard[] = [];
        const ids = topFirst(tree.cards).order.filter(id => tree.write.includes(id));
        const found = await mapPool(ids, NOTE_READS, async id => {
          const owed = !redo && this.owed(id, map, tab);
          return { owed, card: await this.readCard(id, map, tab, redo || owed) };
        });
        for (const { owed, card } of found) {
          if (typeof card === "string") reasons.push(card);
          else {
            cards.push(card);
            owing ||= owed;
          }
        }
        groups.push({ tree, tab, cards });
      }
      if (redo)
        for (const { tab, cards } of groups)
          for (const card of cards) memory.set(this.owedKey(card.id, map, tab), tab.instruction);
      const total = groups.reduce((sum, group) => sum + group.cards.length, 0);
      const queued = new Set(groups.flatMap(group => group.cards.map(card => card.id)));
      const writing = new Set<string>();
      const show = (): void => run.progress({ writing, queued, done, total });
      // The calls of all trees share one limit.
      const queue: Array<{ top: boolean; run: () => Promise<void> }> = [];
      for (const { tree, tab, cards } of groups) {
        const { top } = topFirst(tree.cards);
        for (const batch of plainLanguageBatches(cards))
          queue.push({
            top: top.has(batch[0].id),
            run: async () => {
              const failed = new Set(batch);
              for (const { id } of batch) {
                queued.delete(id);
                writing.add(id);
              }
              show();
              try {
                const reply = await this.call(
                  {
                    ...(base.usageMapPath ? { usageMapPath: base.usageMapPath } : {}),
                    language: base.contentLanguage ?? base.language,
                    model: base.model,
                    reasoning: base.reasoning,
                    title: map.title,
                    style: tab.instruction,
                    outline: tree.cards.map(({ id, title, parentId }) => ({ id, title, parentId })),
                    cards: batch,
                    ...(map.nodes.find(node => node.id === tree.cards[0].id)?.treeKind === "analysis"
                      ? { question: true }
                      : {})
                  },
                  signal
                );
                // A reply that came back is written even when a stop was pressed meanwhile.
                // One write for the batch, so the open maps read its notes back once. What goes wrong is told below, not by the queue.
                const broken: unknown[] = [];
                await this.plugin.mutate(async () => {
                  try {
                    for (const card of batch) {
                      const text = reply.texts.get(card.id);
                      if (reply.lacking.has(card.id)) {
                        failed.delete(card);
                        reasons.push("lacking");
                        lackingTitles.push(card.title);
                        continue;
                      }
                      const why = reply.rejected.get(card.id);
                      if (!text || why)
                        this.plugin.logs.appendLog(
                          "warn",
                          `plain-language card not written whole: ${why ?? "no text"}`
                        );
                      const wrote = text
                        ? await this.writeCard(card, text, tab, undo, () =>
                            this.tabGone(map.id, tree.cards[0].id, tab.id)
                          )
                        : "failed";
                      if (why) {
                        failed.delete(card);
                        refused.push(refusedCard(card.title, why));
                        continue;
                      }
                      if (wrote === "failed") continue;
                      failed.delete(card);
                      if (wrote === "written") {
                        done++;
                        memory.delete(this.owedKey(card.id, map, tab));
                      } else reasons.push(wrote);
                    }
                  } catch (error) {
                    broken.push(error);
                  }
                });
                if (broken.length) throw broken[0];
              } catch (error) {
                // The cards of a call the stop button ended are the ones not written yet.
                if (signal.aborted) return;
                failure ??= error;
              } finally {
                for (const { id } of batch) writing.delete(id);
                show();
                if (!signal.aborted) failedTitles.push(...[...failed].map(card => card.title));
              }
            }
          });
      }
      // Stable: within that, each tree keeps its branch after branch order.
      queue.sort((a, b) => Number(b.top) - Number(a.top));
      show();
      if (total && !signal.aborted)
        new Notice(t(owing ? "ui.plain_start_rest_0" : redo ? "ui.plain_start_all_0" : "ui.plain_start_0", total));
      const worker = async (): Promise<void> => {
        for (let next = queue.shift(); next && !signal.aborted; next = queue.shift()) await next.run();
      };
      await Promise.all(Array.from({ length: Math.min(MAX_BATCH_CONCURRENCY, queue.length) }, worker));
      // A clean run owes nothing: what it left (the user's own text, a locked card) is not waited for.
      if (!signal.aborted && !failedTitles.length && !refused.length) for (const key of keys) memory.delete(key);
      if (failure !== undefined) errorNotice(failure);
      const name = t("ui.plain_rewrite_all");
      const report = runReport({
        name,
        stopped: signal.aborted,
        total: trees.flatMap(tree => tree.cards).length,
        done,
        failed: failedTitles.length + refused.length,
        failedTitles,
        again: t("ui.plain_next_rest"),
        reasons
      });
      // Cards stopped by the check or short of facts are named, and the message stays long enough to be read.
      const named = [
        refused.length ? t("ui.plain_refused_0", refused.join(t("ui.list_separator"))) : "",
        lackingTitles.length ? t("ui.plain_lacking_0", lackingTitles.join(t("ui.list_separator"))) : ""
      ].filter(Boolean);
      if (named.length) new Notice([report, ...named].join(" "), LACKING_NOTICE_MS);
      else new Notice(report);
      if (!run.live()) return;
      if (undo.length) undo.push(this.owedStep(name, keys, before));
      this.pushUndo(undo, name);
    });
    if (!confirmed) new Notice(t("ui.plain_not_started"));
  }

  /** How many cards of these trees a rewrite of `tab` would write now (no text yet, or its original changed): what 改寫這頁 counts. */
  async pending(trees: readonly PlainTree[], map: MapDocument, tab: PlainTab): Promise<number> {
    let count = 0;
    for (const id of trees.flatMap(tree => tree.write))
      if (typeof (await this.readCard(id, map, tab, this.owed(id, map, tab))) !== "string") count++;
    return count;
  }

  /** What the tab still needs of this card, read from its note as it is now; or why nothing of it is written. */
  private async readCard(id: string, map: MapDocument, tab: PlainTab, redo: boolean): Promise<PlainCard | SkipReason> {
    const path = map.nodes.find(node => node.id === id)?.path ?? "";
    const read = await this.plugin.repo.readNoteSnapshot(path, map).catch(() => null);
    if (!read) return "left";
    const { note, content: raw } = read;
    const parts = partsToWrite(note, raw, tab.id, redo);
    if (typeof parts === "string") return parts;
    const { summary, preview, content } = parts.original;
    return {
      id,
      path,
      title: note.title,
      summary: parts.writeFace ? summary : "",
      preview: parts.writeFace ? preview : "",
      content: parts.writeBody ? content : "",
      whole: [summary, preview, content].join("\n")
    };
  }

  /** What the tabs among `tabIds` still need of this card, from one reading of its note: the number on their bookmarks. */
  async cardState(path: string, map: MapDocument, tabIds: readonly string[]): Promise<PlainCardState> {
    const read = await this.plugin.repo.readNoteSnapshot(path, map).catch(() => null);
    if (!read) return { write: [], redo: [], written: [] };
    const { note, content: raw } = read;
    const needs = (redo: boolean): string[] =>
      tabIds.filter(tab => typeof partsToWrite(note, raw, tab, redo) !== "string");
    return {
      write: needs(false),
      redo: needs(true),
      written: tabIds.filter(tab => readPlain(raw, tab) || readPlainDetail(raw, tab))
    };
  }

  /** The texts of one card into its note as it is now: only this tab's keys and sections change. */
  private async writeCard(
    card: PlainCard,
    text: PlainLanguageText,
    tab: PlainTab,
    undo: CardUndoItem[],
    gone: () => boolean
  ): Promise<"written" | "failed" | SkipReason> {
    let skipped: SkipReason | undefined;
    const item = await this.change(
      card.path,
      card.title,
      raw => {
        skipped = undefined;
        if (gone()) {
          skipped = "left";
          return raw;
        }
        if (noteTextAiLocked(raw, parseYaml)) {
          skipped = "locked";
          return raw;
        }
        let next = raw;
        if ((text.summary || text.preview) && !plainEdited(readPlain(raw, tab.id)))
          next = writePlain(
            next,
            tab.id,
            {
              summary: text.summary,
              preview: text.preview,
              source: plainSourceHash(card.summary, card.preview),
              hash: plainTextHash(plainStoredText(text))
            },
            t("ui.plain_heading_0", tab.name)
          );
        if (text.content && !plainDetailEdited(readPlainDetail(raw, tab.id)))
          next = writePlainDetail(
            next,
            tab.id,
            {
              text: text.content,
              source: contentSource(card.content),
              hash: plainDetailHash(plainDetailSafe(text.content))
            },
            t("ui.plain_detail_heading_0", tab.name)
          );
        if (next === raw) skipped = "edited";
        return next;
      },
      tab.id,
      gone
    );
    if (item) undo.push(item);
    return item ? "written" : (skipped ?? "failed");
  }

  /** The user typed the summary of a card in a tab: it is theirs from now on, and one undo step. */
  async ownSummary(card: { path: string; title: string }, tab: PlainTab, summary: string): Promise<void> {
    const heading = t("ui.plain_heading_0", tab.name);
    const item = await this.change(
      card.path,
      card.title,
      raw => writeOwnPlainSummary(raw, tab.id, summary, heading),
      tab.id
    );
    if (!item) return void new Notice(t("ui.plain_summary_not_saved"));
    this.pushUndo([item], t("ui.card_edit_summary_label"));
    await this.host.mapWrite().hydrate();
  }

  /** The tab was deleted while it was being written: nothing more of it goes into the notes. */
  private tabGone(mapId: string, rootId: string, tabId: string): boolean {
    const map = this.host.session().map;
    return map?.id === mapId && !readPlainTabs(map.plainTabs, rootId).some(tab => tab.id === tabId);
  }

  /**
   * Takes everything of a deleted tab out of these notes, each backed up first. `restore` puts it back, also in a note that was
   * edited since, and names the cards it could not. Undefined `restore`: one note could not be backed up or written, so nothing is
   * taken out; `left` names the cards whose text could not be put back after that.
   */
  async removeTab(
    cards: ReadonlyArray<{ path: string; title: string }>,
    tabId: string
  ): Promise<{ restore?: () => Promise<string[]>; left: string[] }> {
    const vault = this.host.noteRecord().vault();
    // The files, not their paths: a map that was renamed since took its notes along.
    const taken: Array<{ file: TFile; title: string; before: string }> = [];
    const restore = async (): Promise<string[]> => {
      const left: string[] = [];
      for (const { file, title, before } of taken) {
        try {
          if (!vault.getAbstractFileByPath(file.path)) throw new Error(file.path);
          await vault.process(file, raw => putPlainTabBack(raw, before, tabId));
        } catch {
          left.push(title);
        }
      }
      return left;
    };
    try {
      for (const { path, title } of cards) {
        const file = vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile)) continue;
        let before = await vault.read(file);
        if (removePlainTab(before, tabId) === before) continue;
        if (!(await this.change(path, title, raw => removePlainTab((before = raw), tabId), tabId)))
          throw new Error(path);
        taken.push({ file, title, before });
      }
    } catch {
      return { left: await restore() };
    }
    return { restore, left: [] };
  }

  private pushUndo(items: readonly CardUndoItem[], label: string): void {
    if (!items.length) return;
    this.host.session().history.pushSolo(joinCardUndo(items, label), []);
    this.host.updateHistoryButtons();
  }

  /**
   * Changes a note to `build(raw)`, reading it again when it changed meanwhile; a text of this tab that is there is backed up first.
   * Returns the way back, or undefined when nothing was written.
   */
  private async change(
    path: string,
    name: string,
    build: (raw: string) => string,
    tabId: string,
    stop: () => boolean = () => false
  ): Promise<CardUndoItem | undefined> {
    const vault = this.host.noteRecord().vault();
    for (let attempt = 0; attempt < 3; attempt++) {
      const file = vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) return undefined;
      const raw = await vault.read(file);
      const next = build(raw);
      if (next === raw) return undefined;
      if (removePlainTab(raw, tabId) !== raw && !(await this.backup(path, raw))) return undefined;
      if (await this.swap(path, raw, next, stop))
        return {
          name,
          undo: async () => this.swapBack(path, next, raw, tabId),
          redo: async () => this.swapBack(path, raw, next, tabId)
        };
    }
    return undefined;
  }
  /** Puts `to` in the note, only while it still holds `from` and `stop` does not say otherwise at the write. */
  private async swap(path: string, from: string, to: string, stop: () => boolean = () => false): Promise<boolean> {
    const vault = this.host.noteRecord().vault();
    const file = vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return false;
    let swapped = false;
    await vault.process(file, current => {
      if (current !== from || stop()) return current;
      swapped = true;
      return to;
    });
    return swapped;
  }
  private async swapBack(path: string, from: string, to: string, tabId: string): Promise<void> {
    if (!(await this.swap(path, from, to)) && !(await this.swapTab(path, from, to, tabId))) throw new Error(path);
  }
  /**
   * A note written again since by something else (its links rebuilt, its frontmatter written anew, the original edited) is not
   * `from` byte for byte. While this tab's own texts in it are still those of `from`, only the tab goes to what `to` held of it,
   * and every other part of the note stays as it is now. A tab text changed since (the user's) leaves the note alone.
   */
  private async swapTab(path: string, from: string, to: string, tabId: string): Promise<boolean> {
    const vault = this.host.noteRecord().vault();
    const file = vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return false;
    const tabOf = (raw: string): string =>
      JSON.stringify([readPlain(raw, tabId) ?? null, readPlainDetail(raw, tabId) ?? null]);
    let swapped = false;
    await vault.process(file, current => {
      if (tabOf(current) !== tabOf(from)) return current;
      swapped = true;
      return putPlainTabBack(removePlainTab(current, tabId), to, tabId);
    });
    return swapped;
  }
  private async backup(path: string, raw: string): Promise<boolean> {
    try {
      return (await this.host.noteRecord().bookBackupNote(path, raw)).ok;
    } catch {
      return false;
    }
  }
}

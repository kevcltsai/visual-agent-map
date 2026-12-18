import type { ModelChoice } from "../../ai/model-resolution";
import { Modal, Notice, Setting, TFile, parseYaml, type App } from "obsidian";
import { noteTextAiLocked } from "../../note-values";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import { joinCardUndo, type CardUndoItem } from "../../map-history";
import type { MapDocument } from "../../map-model";
import { isPlaceholder } from "../../repository";
import {
  plainSourceHash,
  plainTextHash,
  readPlain,
  writePlain,
  type PlainStored
} from "../../core/plain-language/note-store";
import { defaultPlainTab, readPlainTabs, withPlainTabs, type PlainTab } from "../../core/plain-language/tabs";
import { runPlainLanguage } from "../../core/plain-language-service";
import {
  PLAIN_LANGUAGE_CARDS,
  type PlainLanguageReply,
  type PlainLanguageRequest,
  type PlainLanguageText
} from "../../core/steps/plain-language/step";
import { MAX_BATCH_CONCURRENCY } from "./expansion-batch";
import { errorNotice } from "./note-style-picker";
import type { PlanNode } from "./subtree-plan";
import type { TreeProofControlHost } from "./tree-proof-control";

/** The calls a tree of `cards` cards takes (one call is up to {@link PLAIN_LANGUAGE_CARDS} cards). */
export const plainCalls = (cards: number): number => Math.ceil(cards / PLAIN_LANGUAGE_CARDS);

class PlainConfirm extends Modal {
  private settled = false;
  constructor(
    app: App,
    private readonly text: { title: string; body: string },
    private readonly resolve: (ok: boolean) => void
  ) {
    super(app);
  }
  onOpen(): void {
    this.titleEl.setText(t("ui.plain_confirm_title"));
    this.contentEl.createEl("p", { text: this.text.body, cls: "vam-modal-intro" });
    const finish = (ok: boolean): void => {
      this.settled = true;
      this.close();
      this.resolve(ok);
    };
    new Setting(this.contentEl)
      .addButton(button => button.setButtonText(t("ui.cancel")).onClick(() => finish(false)))
      .addButton(button =>
        button
          .setButtonText(t("ui.plain_confirm_start"))
          .setCta()
          .onClick(() => finish(true))
      );
  }
  onClose(): void {
    this.contentEl.empty();
    if (!this.settled) this.resolve(false);
  }
}

interface PlainRun {
  map: MapDocument;
  path: string;
  signal: AbortSignal;
  live: () => boolean;
}
interface PlainTree {
  cards: PlanNode[];
  write: string[];
}
type PlainWhy = "numbers" | "missing" | "changed" | "write" | "error";
interface PlainTally {
  done: number;
  kept: number;
  failed: number;
  /** How many cards failed for each reason, to tell the user why and what to do. */
  why: Partial<Record<PlainWhy, number>>;
}

/**
 * 白話版 of a knowledge tree: the summary and preview of every card rewritten in the style of the tree's first tab, stored in each
 * card's own note beside the original (core/plain-language/note-store.ts). Nothing the AI flows read changes. A card whose plain
 * version the user edited stays; an older plain version is backed up before it is replaced, and the run is one undo step.
 */
export class PlainLanguageRun {
  /** Asks whether to start; a test replaces it. */
  /** One AI call of a few cards; a test replaces it. */
  call = (request: PlainLanguageRequest, signal: AbortSignal): Promise<PlainLanguageReply> =>
    runPlainLanguage(this.plugin.aiCalls, request, signal);
  confirm: (text: { title: string; body: string }) => Promise<boolean> = text =>
    new Promise<boolean>(resolve => new PlainConfirm(this.plugin.app, text, resolve).open());
  constructor(private readonly host: TreeProofControlHost) {}
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }

  /** The tab a run writes: the tree's first, or the default one (saved with the map only once the run is confirmed). */
  private tabFor(map: MapDocument, rootId: string): { tab: PlainTab; saved: boolean } {
    const tab = readPlainTabs(map.plainTabs, rootId)[0];
    return tab
      ? { tab, saved: true }
      : { tab: defaultPlainTab(t("ui.plain_default_tab_name"), t("ui.plain_default_instruction")), saved: false };
  }

  async run(trees: readonly PlainTree[], run: PlainRun): Promise<void> {
    const { model, reasoning } = this.host.runAvailability().runChoice();
    for (const tree of trees) {
      if (run.signal.aborted) return;
      if (!tree.write.length) {
        new Notice(t("ui.plain_nothing"));
        continue;
      }
      const root = tree.cards[0];
      const { tab, saved } = this.tabFor(run.map, root.id);
      const ok = await this.confirm({
        title: t("ui.plain_confirm_title"),
        body: t("ui.plain_confirm_body_0_1_2", root.title, tree.write.length, plainCalls(tree.write.length))
      });
      if (!ok) continue;
      const confirmed = await this.plugin.confirmAiUsage(model, async () => {
        if (!saved && run.live()) {
          await this.host.mapWrite().mapChange(map => {
            map.plainTabs = withPlainTabs(map.plainTabs, root.id, [tab]);
          }, false);
        }
        await this.writeTree(tree, tab, run, { model, reasoning });
      });
      if (!confirmed) new Notice(t("ui.research_all_not_started"));
    }
  }

  private async writeTree(
    tree: PlainTree,
    tab: PlainTab,
    { map, signal, live }: PlainRun,
    { model, reasoning }: ModelChoice
  ): Promise<void> {
    const context = this.host.cardContext();
    const base = context.planRequestBase(model, context.batchLanguageSource(), reasoning);
    const language = base.contentLanguage ?? base.language;
    const pathOf = new Map(map.nodes.map(node => [node.id, node.path]));
    const vault = this.host.noteRecord().vault();
    const tally: PlainTally = { done: 0, kept: 0, failed: 0, why: {} };
    const fail = (why: PlainWhy, count = 1): void => {
      tally.failed += count;
      tally.why[why] = (tally.why[why] ?? 0) + count;
    };
    const undo: CardUndoItem[] = [];
    const heading = t("ui.plain_heading_0", tab.name);
    const total = tree.write.length;
    const progress = new Notice(t("ui.plain_progress_0_1", 0, total), 0);
    const tick = (): void => {
      progress.setMessage?.(t("ui.plain_progress_0_1", tally.done + tally.kept + tally.failed, total));
    };
    // What each call reads: the note as it is now; the write is refused when the file changed meanwhile.
    const read = new Map<string, { raw: string; title: string; summary: string; preview: string }>();
    for (const id of tree.write) {
      const path = pathOf.get(id);
      const file = path ? vault.getAbstractFileByPath(path) : null;
      if (!(file instanceof TFile)) {
        fail("write");
        continue;
      }
      const note = await this.plugin.repo.readNote(file.path, map).catch(() => null);
      const raw = await vault.read(file);
      if (!note || note.aiLocked || !note.summary.trim() || isPlaceholder(note.summary)) {
        tally.kept++;
        continue;
      }
      const old = readPlain(raw, tab.id);
      // Q5: a plain version the user changed is theirs and stays.
      if (old && old.hash && old.hash !== plainTextHash(old)) {
        tally.kept++;
        continue;
      }
      read.set(id, { raw, title: note.title, summary: note.summary, preview: note.previewSection ?? "" });
    }
    const ids = [...read.keys()];
    const queue: Array<() => Promise<void>> = [];
    for (let from = 0; from < ids.length; from += PLAIN_LANGUAGE_CARDS) {
      const batch = ids.slice(from, from + PLAIN_LANGUAGE_CARDS);
      queue.push(async () => {
        try {
          const reply = await this.call(
            {
              ...(base.usageMapPath ? { usageMapPath: base.usageMapPath } : {}),
              language,
              model: base.model,
              reasoning: base.reasoning,
              title: map.title,
              style: tab.instruction,
              rewritePreview: tab.preview,
              cards: tree.cards
                .filter(card => batch.includes(card.id))
                .map(card => ({
                  id: card.id,
                  title: read.get(card.id)!.title,
                  parentId: card.parentId,
                  summary: read.get(card.id)!.summary,
                  preview: read.get(card.id)!.preview
                }))
            },
            signal
          );
          // A reply that came back is written even when a stop was pressed meanwhile: its call is paid for and the write is local.
          for (const id of batch) {
            const text = reply.texts.get(id);
            if (!text) {
              fail(reply.rejected.get(id) === "numbers" ? "numbers" : "missing");
              continue;
            }
            await this.writeCard(text, read.get(id)!, pathOf.get(id)!, tab, heading, tally, fail, undo);
          }
        } catch (error) {
          // A call stopped by the stop button is not a failure: its cards are the ones not written yet.
          if (!signal.aborted && (error as { name?: string })?.name !== "AbortError") {
            errorNotice(error);
            fail("error", batch.length);
          }
        } finally {
          tick();
        }
      });
    }
    const worker = async (): Promise<void> => {
      for (let next = queue.shift(); next && !signal.aborted; next = queue.shift()) await next();
    };
    await Promise.all(Array.from({ length: Math.min(MAX_BATCH_CONCURRENCY, queue.length) }, worker));
    progress.hide?.();
    const counts = [total, tally.done, tally.kept, tally.failed] as const;
    const unfinished = signal.aborted ? Math.max(0, total - tally.done - tally.kept - tally.failed) : 0;
    new Notice(
      t(signal.aborted ? "ui.plain_stopped_0_1_2_3" : "ui.plain_finished_0_1_2_3", ...counts) +
        this.whyText(tally, unfinished)
    );
    if (undo.length && live()) {
      const step = joinCardUndo(undo, t("ui.research_all_plain"));
      this.host.session().history.pushSolo(step, []);
      this.host.updateHistoryButtons();
    }
    if (live()) await this.host.mapWrite().hydrate();
  }

  /**
   * One card's plain version into its note. The note is read again when it changed since the run began (only this tab's keys and
   * section are touched, so the rest of the new text stays); a plain version the user edited is kept; an earlier one is backed up first.
   */
  private async writeCard(
    text: PlainLanguageText,
    source: { raw: string; title: string; summary: string; preview: string },
    path: string,
    tab: PlainTab,
    heading: string,
    tally: PlainTally,
    fail: (why: PlainWhy) => void,
    undo: CardUndoItem[]
  ): Promise<void> {
    const vault = this.host.noteRecord().vault();
    const stored: PlainStored = {
      ...text,
      source: plainSourceHash(source.summary, source.preview),
      hash: plainTextHash(text)
    };
    for (let attempt = 0; attempt < 3; attempt++) {
      const file = vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) return fail("write");
      const raw = attempt === 0 ? source.raw : await vault.read(file);
      // A note locked against the AI while the call ran stays as it is.
      if (noteTextAiLocked(raw, parseYaml)) {
        tally.kept++;
        return;
      }
      const old = readPlain(raw, tab.id);
      if (old && old.hash && old.hash !== plainTextHash(old)) {
        tally.kept++;
        return;
      }
      // An earlier plain version is replaced only after the note is backed up.
      if (old && !(await this.backup(path))) return fail("write");
      const next = writePlain(raw, tab.id, stored, heading);
      let wrote = false;
      await vault.process(file, current => {
        if (current !== raw) return current;
        wrote = true;
        return next;
      });
      if (!wrote) continue;
      tally.done++;
      undo.push({
        name: source.title,
        undo: async () => this.swap(path, next, raw),
        redo: async () => this.swap(path, raw, next)
      });
      return;
    }
    fail("changed");
  }

  /** The reasons cards were not written, and that running the version again retries them; empty when every card was written or kept. */
  private whyText(tally: PlainTally, unfinished: number): string {
    const parts = (Object.entries(tally.why) as Array<[PlainWhy, number]>).map(([why, count]) =>
      t(`ui.plain_why_${why}_0` as const, count)
    );
    if (unfinished) parts.push(t("ui.plain_why_unfinished_0", unfinished));
    return parts.length ? ` ${t("ui.plain_why_0", parts.join("；"))}` : "";
  }

  /** Puts `to` in the note, only while it still holds `from` (the text a step wrote); otherwise the note changed since and stays. */
  private async swap(path: string, from: string, to: string): Promise<void> {
    const vault = this.host.noteRecord().vault();
    const file = vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) throw new Error(path);
    let swapped = false;
    await vault.process(file, current => {
      if (current !== from) return current;
      swapped = true;
      return to;
    });
    if (!swapped) throw new Error(path);
  }

  private async backup(path: string): Promise<boolean> {
    try {
      const record = this.host.noteRecord();
      return (await record.bookBackupNote(path, await record.writebackHooks().readRaw!(path))).ok;
    } catch {
      return false;
    }
  }
}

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
  plainStoredText,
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
import { modelLabel } from "./model-choices";
import { errorNotice } from "./note-style-picker";
import type { PlanNode } from "./subtree-plan";
import type { TreeProofControlHost } from "./tree-proof-control";

/** The calls a tree of `cards` cards takes (one call is up to {@link PLAIN_LANGUAGE_CARDS} cards). */
export const plainCalls = (cards: number): number => Math.ceil(cards / PLAIN_LANGUAGE_CARDS);

export type PlainMode = "missing" | "all";
export interface PlainAsk {
  title: string;
  body: string;
  /** Cards without an up-to-date plain version (or whose last try failed), and every card the run may write. */
  missing: number;
  all: number;
  /** More lines under the body: the model and the calls, and the usage notice when it still has to be read (one box asks for both). */
  lines?: string[];
  /** The usage notice's text while it has not been read yet; the start button then says that it also agrees. */
  consent?: string;
}

/** The lines every plain run's confirmation adds: the model it will use, and (once per provider) the usage notice that used to be a second box. */
export function plainAskExtras(
  plugin: VisualAgentMapPlugin,
  model: string,
  retry = true
): Pick<PlainAsk, "lines" | "consent"> {
  const lines = [
    retry ? t("ui.plain_confirm_model_0_1", modelLabel(model), 1) : t("ui.plain_confirm_model_0", modelLabel(model))
  ];
  if (!plugin.usageNoticePending?.(model)) return { lines };
  const claude = plugin.aiRuntime.runtimeFor(model).capabilities.id === "claude";
  return {
    lines,
    // The very text of the global AI usage notice (AiUsageModal): only a box that showed it may mark it as read.
    consent: t(
      claude
        ? "ui.vam_runs_ai_tasks_through_your_claude_code_account_and_uses"
        : "ui.vam_runs_ai_tasks_through_your_signed_in_codex_account_and_u"
    )
  };
}

/** After the user agreed in a box built with {@link plainAskExtras}: the usage notice counts as read only when that box showed it, for that model. */
export async function plainConsentGiven(
  plugin: VisualAgentMapPlugin,
  ask: Pick<PlainAsk, "consent">,
  model: string
): Promise<void> {
  if (ask.consent) await plugin.setUsageNoticeSeen(model);
}

export class PlainConfirm extends Modal {
  private settled = false;
  constructor(
    app: App,
    private readonly text: PlainAsk,
    private readonly resolve: (mode: PlainMode | null) => void
  ) {
    super(app);
  }
  onOpen(): void {
    this.titleEl.setText(this.text.title);
    this.contentEl.createEl("p", { text: this.text.body, cls: "vam-modal-intro" });
    for (const line of this.text.lines ?? []) this.contentEl.createEl("p", { text: line, cls: "vam-modal-intro" });
    if (this.text.consent) this.contentEl.createEl("p", { text: this.text.consent, cls: "vam-modal-intro" });
    const finish = (mode: PlainMode | null): void => {
      this.settled = true;
      this.close();
      this.resolve(mode);
    };
    const setting = new Setting(this.contentEl).addButton(button =>
      button.setButtonText(t("ui.cancel")).onClick(() => finish(null))
    );
    // With nothing to keep there is one way to start; otherwise "fill in what is missing" leads and "redo all" backs the old ones up.
    if (this.text.missing === this.text.all)
      setting.addButton(button =>
        button
          .setButtonText(t(this.text.consent ? "ui.plain_confirm_start_consent" : "ui.plain_confirm_start"))
          .setCta()
          .onClick(() => finish("all"))
      );
    else {
      setting.addButton(button => button.setButtonText(t("ui.plain_confirm_all")).onClick(() => finish("all")));
      if (this.text.missing)
        setting.addButton(button =>
          button
            .setButtonText(t("ui.plain_confirm_missing_0", this.text.missing))
            .setCta()
            .onClick(() => finish("missing"))
        );
    }
  }
  onClose(): void {
    this.contentEl.empty();
    if (!this.settled) this.resolve(null);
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
export type PlainWhy = "numbers" | "links" | "missing" | "changed" | "write" | "error";
interface PlainCard {
  raw: string;
  title: string;
  summary: string;
  preview: string;
  /** Its plain version is there and was written for this very original. */
  fresh: boolean;
}
interface PlainRead {
  read: Map<string, PlainCard>;
  kept: number;
  missingFiles: number;
}
interface PlainTally {
  done: number;
  kept: number;
  failed: number;
  /** Cards written again with the same text the earlier version had. */
  same: number;
  /** How many cards failed for each reason, to tell the user why and what to do. */
  why: Partial<Record<PlainWhy, number>>;
  /** Which numbers stopped which cards, for the notice. */
  detail: string[];
  /** AI calls made, and how many of them were the one retry of cards that failed the first time. */
  calls: number;
  retried: number;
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
  confirm: (text: PlainAsk) => Promise<PlainMode | null> = text =>
    new Promise<PlainMode | null>(resolve => new PlainConfirm(this.plugin.app, text, resolve).open());
  /** Why a card has no plain version after the last run (the one retry included); the card says it and offers to try again. */
  readonly failures = new Map<string, PlainWhy>();
  constructor(private readonly host: TreeProofControlHost) {}
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }

  /** The tab a run writes: the tree's first, or the default one (saved with the map only once the run is confirmed). */
  private tabFor(map: MapDocument, rootId: string, tabId?: string): { tab: PlainTab; saved: boolean } {
    const tabs = readPlainTabs(map.plainTabs, rootId);
    const tab = tabId ? tabs.find(item => item.id === tabId) : tabs[0];
    // "plain" is the id of the default tab, which is saved with the map only when its first run is confirmed.
    if (tabId && !tab && tabId !== "plain") throw new Error("Unknown plain tab");
    return tab
      ? { tab, saved: true }
      : { tab: defaultPlainTab(t("ui.plain_default_tab_name"), t("ui.plain_default_instruction")), saved: false };
  }

  /** `only`: write this tab (else the tree's first); `redo`: write every card again (the settings of the tab changed). */
  async run(
    trees: readonly PlainTree[],
    run: PlainRun,
    only?: { tabId: string; redo?: boolean; draft?: Omit<PlainTab, "id">; cards?: readonly string[] }
  ): Promise<void> {
    const { model, reasoning } = this.host.runAvailability().runChoice();
    for (const whole of trees) {
      // One card (the "write this one" button of a card) is a run over a tree that writes only that card.
      const tree = only?.cards ? { ...whole, write: whole.write.filter(id => only.cards!.includes(id)) } : whole;
      if (run.signal.aborted) return;
      if (!tree.write.length) {
        new Notice(t("ui.plain_nothing"));
        continue;
      }
      const root = tree.cards[0];
      const found = this.tabFor(run.map, root.id, only?.tabId);
      // New settings of a tab are used for this run and saved with it, only once the user has confirmed.
      const tab = only?.draft ? { ...found.tab, ...only.draft } : found.tab;
      const saved = found.saved && !only?.draft;
      const prepared = await this.readCards(tree, tab, run.map);
      const all = prepared.read.size;
      const missing = [...prepared.read.values()].filter(card => !card.fresh).length;
      if (only?.cards && !all) {
        new Notice(t("ui.plain_card_kept"));
        continue;
      }
      // The count the user sees is the tree's: cards that stay as they are (edited, locked, no summary) are counted and named.
      const shown = all + prepared.kept;
      const keptText = prepared.kept ? t("ui.plain_confirm_kept_0", prepared.kept) : "";
      const ask: PlainAsk = {
        title: t("ui.plain_confirm_title"),
        body: only?.cards
          ? all === 1
            ? t("ui.plain_card_confirm_0", [...prepared.read.values()][0].title)
            : t("ui.plain_cards_confirm_0_1", all, plainCalls(all))
          : (missing === all || only?.redo
              ? t("ui.plain_confirm_body_0_1_2", root.title, shown, plainCalls(all))
              : t(
                  "ui.plain_confirm_again_0_1_2_3_4_5",
                  root.title,
                  shown,
                  all - missing,
                  missing,
                  plainCalls(missing),
                  plainCalls(all)
                )) + keptText,
        missing: only?.redo ? all : missing,
        all,
        ...plainAskExtras(this.plugin, model)
      };
      const mode = await this.confirm(ask);
      if (!mode) continue;
      // The usage notice was part of the box the user just agreed to (the box showed its full text): it is not asked again.
      await plainConsentGiven(this.plugin, ask, model);
      const confirmed = await this.plugin.confirmAiUsage(model, async () => {
        if (!saved && run.live()) {
          await this.host.mapWrite().mapChange(map => {
            const tabs = readPlainTabs(map.plainTabs, root.id);
            map.plainTabs = withPlainTabs(
              map.plainTabs,
              root.id,
              tabs.some(item => item.id === tab.id) ? tabs.map(item => (item.id === tab.id ? tab : item)) : [tab]
            );
          }, false);
        }
        await this.writeTree(tree, tab, run, { model, reasoning }, prepared, mode);
      });
      if (!confirmed) new Notice(t("ui.research_all_not_started"));
    }
  }

  /** What each call reads: the note as it is now (the write is refused when the file changed meanwhile), and which cards are already up to date. */
  private async readCards(tree: PlainTree, tab: PlainTab, map: MapDocument): Promise<PlainRead> {
    const pathOf = new Map(map.nodes.map(node => [node.id, node.path]));
    const vault = this.host.noteRecord().vault();
    const result: PlainRead = { read: new Map(), kept: 0, missingFiles: 0 };
    for (const id of tree.write) {
      const path = pathOf.get(id);
      const file = path ? vault.getAbstractFileByPath(path) : null;
      if (!(file instanceof TFile)) {
        result.missingFiles++;
        continue;
      }
      const note = await this.plugin.repo.readNote(file.path, map).catch(() => null);
      const raw = await vault.read(file);
      if (!note || note.aiLocked || !note.summary.trim() || isPlaceholder(note.summary)) {
        result.kept++;
        continue;
      }
      const old = readPlain(raw, tab.id);
      // Q5: a plain version the user changed is theirs and stays.
      if (old && old.hash && old.hash !== plainTextHash(old)) {
        result.kept++;
        continue;
      }
      const preview = note.previewSection ?? "";
      result.read.set(id, {
        raw,
        title: note.title,
        summary: note.summary,
        preview,
        fresh: !!old && old.source === plainSourceHash(note.summary, preview)
      });
    }
    return result;
  }

  private async writeTree(
    tree: PlainTree,
    tab: PlainTab,
    { map, signal, live }: PlainRun,
    { model, reasoning }: ModelChoice,
    prepared: PlainRead,
    mode: PlainMode
  ): Promise<void> {
    const context = this.host.cardContext();
    const base = context.planRequestBase(model, context.batchLanguageSource(), reasoning);
    const language = base.contentLanguage ?? base.language;
    const pathOf = new Map(map.nodes.map(node => [node.id, node.path]));
    const tally: PlainTally = {
      done: 0,
      kept: prepared.kept,
      failed: 0,
      same: 0,
      why: {},
      detail: [],
      calls: 0,
      retried: 0
    };
    const fail = (why: PlainWhy, count = 1): void => {
      tally.failed += count;
      tally.why[why] = (tally.why[why] ?? 0) + count;
    };
    const undo: CardUndoItem[] = [];
    const heading = t("ui.plain_heading_0", tab.name);
    const read = new Map([...prepared.read].filter(([, card]) => mode === "all" || !card.fresh));
    // A card whose plain version is up to date is left out of the count when only the missing ones are written.
    const total = tree.write.length - (prepared.read.size - read.size);
    if (prepared.missingFiles) fail("write", prepared.missingFiles);
    const progress = new Notice(t("ui.plain_progress_0_1", 0, total), 0);
    const tick = (): void => {
      progress.setMessage?.(t("ui.plain_progress_0_1", tally.done + tally.kept + tally.failed, total));
    };
    const ids = [...read.keys()];
    /** A card that failed the first time, with why: it gets one more try (once per card, A3), and is counted as failed only after it. */
    const again = new Map<string, { why: PlainWhy; detail?: string }>();
    const pass = async (cardIds: string[], final: boolean): Promise<void> => {
      const queue: Array<() => Promise<void>> = [];
      const miss = (id: string, why: PlainWhy, detail?: string): void => {
        if (!final) return void again.set(id, { why, ...(detail ? { detail } : {}) });
        fail(why);
        if (detail) tally.detail.push(detail);
        this.failures.set(id, why);
      };
      for (let from = 0; from < cardIds.length; from += PLAIN_LANGUAGE_CARDS) {
        const batch = cardIds.slice(from, from + PLAIN_LANGUAGE_CARDS);
        queue.push(async () => {
          try {
            tally.calls++;
            if (final) tally.retried++;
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
                const why = reply.rejected.get(id);
                if (why === "numbers" || why === "links")
                  miss(id, why, `${read.get(id)!.title}：${(reply.blocked?.get(id) ?? []).join("、")}`);
                else miss(id, "missing");
                continue;
              }
              this.failures.delete(id);
              await this.writeCard(text, read.get(id)!, pathOf.get(id)!, tab, heading, tally, fail, undo);
            }
          } catch (error) {
            // A call stopped by the stop button is not a failure: its cards are the ones not written yet.
            if (!signal.aborted && (error as { name?: string })?.name !== "AbortError") {
              if (final) errorNotice(error);
              for (const id of batch) miss(id, "error");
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
    };
    await pass(ids, false);
    if (again.size && !signal.aborted) {
      const retry = new Map(again);
      again.clear();
      await pass([...retry.keys()], true);
    }
    progress.hide?.();
    const counts = [total, tally.done, tally.kept, tally.failed] as const;
    const unfinished = signal.aborted ? Math.max(0, total - tally.done - tally.kept - tally.failed) : 0;
    new Notice(
      t(signal.aborted ? "ui.plain_stopped_0_1_2_3" : "ui.plain_finished_0_1_2_3", ...counts) +
        t("ui.plain_calls_0_1", tally.calls, tally.retried) +
        this.whyText(tally, unfinished) +
        (tally.same ? ` ${t("ui.plain_same_0", tally.same)}` : "")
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
      hash: plainTextHash(plainStoredText(text))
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
      if (old && old.summary === text.summary && old.preview === text.preview) tally.same++;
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
    const parts = (Object.entries(tally.why) as Array<[PlainWhy, number]>).map(
      ([why, count]) =>
        t(`ui.plain_why_${why}_0` as const, count) +
        (why === (tally.why.numbers ? "numbers" : "links") && tally.detail.length
          ? `（${tally.detail.slice(0, 4).join("；")}）`
          : "")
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

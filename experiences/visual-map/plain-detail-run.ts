import { Notice, TFile, parseYaml } from "obsidian";
import { noteTextAiLocked } from "../../note-values";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import type { UiLanguage } from "../../i18n";
import type { RunAvailability } from "./run-availability";
import { joinCardUndo } from "../../map-history";
import { splitOpenItems } from "../../core/repository-note-body";
import {
  plainDetailHash,
  plainDetailSafe,
  readPlainDetail,
  writePlainDetail,
  type PlainDetailStored
} from "../../core/plain-language/note-store";
import { nonWebDestinations } from "../../core/plain-language/links";
import { defaultPlainTab, readPlainTabs } from "../../core/plain-language/tabs";
import { retryOverloaded } from "../../core/overload-retry";
import type { AiResult, TaskContext } from "../../ai/types";
import { neutralizeAiMarkdown } from "../../ai/markdown-neutralize";
import { aiModeOptions, researchContext } from "./ai-mode";
import { lookupRequest } from "./card-lookup";
import { mediaModelFor } from "./model-choices";
import { researchTopicTask } from "./steps/fragments";
import { errorNotice } from "./note-style-picker";
import { offerPlainUndo } from "./plain-view";
import { PlainConfirm, plainAskExtras, plainConsentGiven, type PlainAsk, type PlainMode } from "./plain-language-run";
import type { TreeProofControlHost } from "./tree-proof-control";

const refuse = (message: string): false => {
  new Notice(message);
  return false;
};

/** Picture lines are not part of a tab card's content (the research of a tab card makes no pictures). */
const withoutPictures = (text: string): string =>
  text
    .split("\n")
    .filter(line => !/^\s*!\[[^\]]*\]\([^)]*\)\s*$|^\s*!\[\[[^\]]*\]\]\s*$/.test(line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
/** What the original Detail of a card is for the tab's content: the text without its picture lines and its open-items marker. */
export const originalDetailOf = (detail: string): string => withoutPictures(splitOpenItems(detail).text);

/** What one tab-card research is given; a test replaces the call that answers it. */
export interface PlainResearchJob {
  context: TaskContext;
  model: string;
  reasoning: ReturnType<RunAvailability["runChoice"]>["reasoning"];
  language: UiLanguage;
  web: boolean;
}

/**
 * The research of ONE card of a tab (Z2): "look up, then write", the two calls of the brief research (the existing look-up call and
 * the existing writing call, called here, not copied), with the tab's 語氣 added. The text is stored beside the original Detail
 * (core/plain-language/note-store.ts) as this tab's own content of the card; the original note is only read, never written. There is
 * no outline, picture, chart or cover step. The user's own text stays, an earlier version is backed up first, and the write is one
 * undo step.
 */
export class PlainDetailRun {
  /** The look-up and writing calls; a test replaces it. Returns the written text. */
  call = async (job: PlainResearchJob, signal: AbortSignal): Promise<AiResult> => {
    const { aiTasks } = this.plugin;
    let lookup: TaskContext["lookup"];
    if (job.web) {
      const found = await retryOverloaded(signal, () =>
        aiTasks.lookUp(
          lookupRequest(job.context, { scope: "", known: "" }, job.language),
          mediaModelFor("research", { model: job.model }),
          job.reasoning,
          signal
        )
      );
      lookup = found;
    }
    return retryOverloaded(signal, () =>
      aiTasks.askModel({ ...job.context, ...(lookup ? { lookup } : {}) }, job.model, job.reasoning, signal)
    );
  };
  /** Asks whether to start; a test replaces it. */
  confirm: (ask: PlainAsk) => Promise<PlainMode | null> = ask =>
    new Promise<PlainMode | null>(resolve => new PlainConfirm(this.plugin.app, ask, resolve).open());
  private readonly busy = new Set<string>();
  constructor(private readonly host: TreeProofControlHost) {}
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  isBusy(id: string): boolean {
    return this.busy.has(id);
  }

  /** True when this card's content of the tab was written. */
  async run(rootId: string, tabId: string, cardId: string): Promise<boolean> {
    const session = this.host.session();
    const map = session.map;
    const node = map?.nodes.find(item => item.id === cardId);
    if (!map || !node || this.host.closed() || this.busy.has(cardId)) return false;
    const tab =
      readPlainTabs(map.plainTabs, rootId).find(item => item.id === tabId) ??
      (tabId === "plain"
        ? defaultPlainTab(t("ui.plain_default_tab_name"), t("ui.plain_default_instruction"))
        : undefined);
    if (!tab) return false;
    const vault = this.host.noteRecord().vault();
    const file = vault.getAbstractFileByPath(node.path);
    if (!(file instanceof TFile)) return refuse(t("ui.plain_detail_gone"));
    const note = await this.plugin.repo.readNote(node.path, map).catch(() => null);
    const raw = await vault.read(file);
    if (!note || note.aiLocked || noteTextAiLocked(raw, parseYaml)) return refuse(t("ui.plain_detail_locked"));
    const detail = originalDetailOf(note.detail);
    const old = readPlainDetail(raw, tab.id);
    // Q5: a content the user changed is theirs and stays.
    if (old && old.hash && old.hash !== plainDetailHash(old.text)) return refuse(t("ui.plain_detail_kept"));
    const settings = this.plugin.settings;
    const web = settings.webResearch !== false;
    // One read: the model the box names is the model that is called.
    const { model, reasoning } = this.host.runAvailability().runChoice();
    const ask: PlainAsk = {
      title: t("ui.plain_confirm_title"),
      body: t(web ? "ui.plain_research_confirm_web_0" : "ui.plain_research_confirm_0", note.title),
      missing: 1,
      all: 1,
      ...plainAskExtras(this.plugin, model, false)
    };
    const mode = await this.confirm(ask);
    if (!mode) return false;
    await plainConsentGiven(this.plugin, ask, model);
    const live = (): boolean => !this.host.closed() && this.host.session().map?.id === map.id;
    this.busy.add(cardId);
    this.host.render();
    let wrote = false;
    try {
      const confirmed = await this.plugin.confirmAiUsage(model, async () => {
        const context = this.host.cardContext();
        const language = context.batchCardLanguage(context.batchLanguageSource(), note);
        const style = await context.detailTemplateFor(node, undefined, undefined, language);
        const ask: TaskContext = {
          title: note.title,
          summary: note.summary,
          rules: "",
          detail: "",
          task: researchTopicTask(language, note.title),
          ancestors: await context.ancestorContext(node, language),
          ancestorPath: await context.ancestorPathContext(node),
          userTexts: context.userTextContext(node.id),
          sourceContext: "",
          mode: "task",
          outputLanguage: language,
          ...context.usageMapField(),
          ...researchContext(aiModeOptions(false, false, "fast", web, false), false),
          // The tab's 語氣 is the tone of this card's content; the original Detail is not an input (the tab's content stands alone).
          toneText: tab.instruction,
          detailTemplate: style.template,
          ...style.contextFields,
          updateMode: "fresh",
          addCharts: false
        };
        const progress = new Notice(t("ui.plain_detail_working_0", note.title), 0);
        let reply: AiResult;
        try {
          reply = await this.call(
            { context: ask, model, reasoning, language: this.plugin.settings.language, web },
            new AbortController().signal
          );
        } finally {
          progress.hide?.();
        }
        const text = plainDetailSafe(
          neutralizeAiMarkdown(withoutPictures(reply.detail.replace(/\r\n?/g, "\n").trim()))
        );
        if (!text) return void new Notice(t("ui.plain_detail_rejected_empty_0", ""));
        // New web sources are fine (this is research); any other kind of destination is not written.
        const odd = nonWebDestinations(text);
        if (odd.length) return void new Notice(t("ui.plain_detail_rejected_links_0", odd.slice(0, 3).join(", ")));
        wrote = await this.write(
          node.path,
          raw,
          text,
          detail,
          tab.id,
          t("ui.plain_detail_heading_0", tab.name),
          old,
          note.title
        );
        if (wrote) {
          const heading = t("ui.plain_detail_heading_0", tab.name);
          offerPlainUndo(t("ui.plain_detail_done_0", note.title), () =>
            this.restore(node.path, tab.id, heading, old, text)
          );
        } else new Notice(t("ui.plain_detail_not_written", note.title));
        if (wrote && live()) await this.host.mapWrite().hydrate();
      });
      if (!confirmed) new Notice(t("ui.research_all_not_started"));
    } catch (error) {
      errorNotice(error);
    } finally {
      this.busy.delete(cardId);
      if (!this.host.closed()) this.host.render();
    }
    return wrote;
  }

  private async write(
    path: string,
    seen: string,
    text: string,
    detail: string,
    tab: string,
    heading: string,
    old: PlainDetailStored | undefined,
    name: string
  ): Promise<boolean> {
    const vault = this.host.noteRecord().vault();
    const stored: PlainDetailStored = { text, source: plainDetailHash(detail), hash: plainDetailHash(text) };
    for (let attempt = 0; attempt < 3; attempt++) {
      const file = vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) return false;
      const raw = attempt === 0 ? seen : await vault.read(file);
      if (noteTextAiLocked(raw, parseYaml)) return false;
      const now = readPlainDetail(raw, tab);
      if (now && now.hash && now.hash !== plainDetailHash(now.text)) return false;
      if ((old || now) && !(await this.backup(path))) return false;
      const next = writePlainDetail(raw, tab, stored, heading);
      let done = false;
      await vault.process(file, current => {
        if (current !== raw) return current;
        done = true;
        return next;
      });
      if (!done) continue;
      const step = joinCardUndo(
        [
          {
            name,
            undo: () => this.restore(path, tab, heading, old, text),
            redo: () => this.restore(path, tab, heading, stored, old?.text ?? null)
          }
        ],
        t("ui.plain_detail_undo")
      );
      this.host.session().history.pushSolo(step, []);
      this.host.updateHistoryButtons();
      return true;
    }
    return false;
  }

  /**
   * Puts this card's 白話 Detail of the tab back to `target` (none = removed) on the note as it is NOW, so a re-save of the note
   * since the write (the rest of the note is not ours to compare) does not stop it. Only when the plain text still is the one
   * `expect` (null = none) names; text the user changed since is never overwritten.
   */
  private async restore(
    path: string,
    tab: string,
    heading: string,
    target: PlainDetailStored | undefined,
    expect: string | null
  ): Promise<void> {
    const vault = this.host.noteRecord().vault();
    const file = vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) throw new Error(path);
    let done = false;
    await vault.process(file, current => {
      const now = readPlainDetail(current, tab);
      if ((now?.text ?? null) !== expect) return current;
      done = true;
      return writePlainDetail(current, tab, target, heading);
    });
    if (!done) throw new Error(path);
    if (!this.host.closed()) await this.host.mapWrite().hydrate();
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

import { type Transaction } from "./map-transaction";
import { capEditorDrafts, editorDraftKey, pruneEditorDrafts } from "../../core/living-editor-drafts";
import { randomUUID } from "node:crypto";
import type VisualAgentMapPlugin from "../../main";
import { t } from "../../i18n";
import { ItemView, Notice, TFile, type App, type EventRef } from "obsidian";
import {
  livingCoordinator,
  prepareLivingTrial,
  saveLivingConfig,
  livingNoteCandidates,
  livingReplacedSources,
  type LivingConfigSave
} from "./living-node-runtime";
import { LivingTrial, type LivingAdoptionCheck } from "./living-node-trial";
import { renderLivingPreview } from "./living-node-markdown";
import { SidePanelRoom, type SideDock } from "./living-editor-room";
import { livingSaveReason, livingTrialReason } from "./living-node-trial-reason";
import { MapSession } from "./session/map-session";
import { clone, type MapDocument, type MapNode } from "../../map-model";
import type { Note } from "../../repository";
import { aiCardTitle, joinPrompt, splitPrompt } from "./prompt-run";
import { AiCardPopover, type AiCardPopoverValues } from "./ai-card-popover";
import { MapSourcePickerModal } from "../../ui/map-sources-panel";
import type { ReferenceGroup } from "../../ai/reference-materials";

/** How long a new AI editor waits for the previous one to give the pane and side panels back before it takes them anyway. */
const AI_CARD_CLOSE_TIMEOUT_MS = 3000;

/** The note list of the AI card window: Markdown notes only; `closed` runs after the choice has been handed over. */
class AiCardNotePicker extends MapSourcePickerModal<TFile> {
  constructor(
    app: App,
    files: TFile[],
    choose: (file: TFile) => void,
    private readonly closed: () => void
  ) {
    super(app, files, file => file.path, t("ui.ai_card_pick_placeholder"), t("ui.ai_card_pick_empty"), choose);
  }
  onClose(): void {
    super.onClose();
    window.setTimeout(this.closed, 0);
  }
}

export interface AiCardEditorHost {
  view: Pick<ItemView, "app" | "contentEl" | "registerEvent">;
  plugin: VisualAgentMapPlugin;
  session: MapSession;
  cardEl(id: string): HTMLElement | undefined;
  closed(): boolean;
  hidden(): boolean;
  captureSession(): () => boolean;
  transaction(): Transaction;
  refresh(): Promise<void>;
  createCard(
    parent: MapNode | null,
    name: string,
    afterTextId: string | undefined,
    living: { prompt: string; current: () => boolean; onSaved: (saved: LivingConfigSave) => void }
  ): Promise<unknown>;
  language(map: MapDocument, note: Note): string;
  mapSources(signal: AbortSignal): Promise<{ groups: ReferenceGroup[]; unavailable: number }>;
  recordCommit(path: string, before: string, after: string): void;
  restoreFocus(id: string | undefined): void;
  chatReposition(): void;
}

/** One preview warning from the prepared try, in plain words. */
function trialWarningText(warning: string): string {
  return warning.startsWith("suppressed-dropped:")
    ? t("ui.living_node_suppressed_dropped_0", Number(warning.slice(19)))
    : t(
        warning === "upstream-stale"
          ? "ui.living_node_trial_stale_sources"
          : warning === "frozen-source"
            ? "ui.living_node_trial_frozen_sources"
            : warning === "omitted-edits-skipped"
              ? "ui.living_node_omitted_edits_skipped"
              : warning === "ai-latest-user-edited"
                ? "ui.living_node_ai_latest_user_edited"
                : warning === "ai-latest-deleted"
                  ? "ui.living_node_ai_latest_deleted"
                  : "ui.living_node_optional_source_unavailable"
      );
}

/** What one opening of the AI card window hands to its preview. */
interface AiCardOpening {
  node: MapNode | null;
  parent: MapNode | null;
  mapPath: string;
  viewSession: string;
  current: () => boolean;
  promptOf: (values: AiCardPopoverValues) => string;
  /** The editor's open entry and its window: both are made after the preview. */
  entry: () => AiCardEditor["current"];
  win: () => AiCardPopover;
}

/** The preview of one opening of the AI card window: trying it, watching it, discarding it and adopting it. */
class AiCardPreview {
  readonly trial: LivingTrial;
  /** The latest save from the window; a preview being checked waits for it. */
  saving: Promise<unknown> = Promise.resolve();
  private activeTrial: AbortController | undefined;
  // A ready preview listens for changes to its card and sources until it is discarded or the editor closes.
  private unwatch = (): void => {};

  constructor(
    private readonly host: AiCardEditorHost,
    private readonly opening: AiCardOpening
  ) {
    this.trial = new LivingTrial(livingCoordinator(host.plugin));
  }

  /** The editor closes: stops the running try and the listener. */
  release(): void {
    this.activeTrial?.abort();
    this.unwatch();
  }

  invalidate(): void {
    this.unwatch();
    this.activeTrial?.abort();
    this.activeTrial = undefined;
    this.trial.invalidate();
    this.host.plugin.invalidateLivingTrial(this.opening.viewSession);
  }

  /** A change to the card or a source turns the preview invalid at once; an accepted identical save does not. */
  private watch(prepared: Awaited<ReturnType<typeof prepareLivingTrial>>): void {
    const { trial } = this;
    this.unwatch();
    const paths = new Set(prepared.watched);
    const ref: EventRef = this.host.view.app.vault.on("modify", file => {
      if (paths.has(file.path)) void check();
    });
    // Also released with the view, should the plugin unload without closing it.
    this.host.view.registerEvent(ref);
    let watching: EventRef | undefined = ref;
    this.unwatch = () => {
      if (!watching) return;
      this.host.view.app.vault.offref(watching);
      watching = undefined;
    };
    const check = async (): Promise<void> => {
      for (;;) {
        const pending = this.saving;
        await pending.catch(() => undefined);
        if (watching !== ref || trial.state !== "ready") return;
        let still = false;
        try {
          const content = await prepared.adoption.readSavedContent?.();
          still = content !== undefined && trial.matchesTarget(content) && (await prepared.inputsCurrent());
        } catch {
          still = false;
        }
        // A save started during the reads: judge the preview by that save's outcome, not by its half-done bytes.
        if (this.saving !== pending) continue;
        if (still || watching !== ref || trial.state !== "ready") return;
        this.invalidate();
        this.opening.win().trialInvalidated();
        return;
      }
    };
    // A change between the last input check and this listener is not missed.
    void check();
  }

  async run(values: AiCardPopoverValues): Promise<boolean> {
    const { trial } = this;
    const { node, parent, mapPath, viewSession, current, promptOf, entry } = this.opening;
    const win = this.opening.win();
    this.invalidate();
    // A card in a formal run cannot be tried out; the run reads and writes it. An unsaved card has no formal state.
    if (
      node &&
      (livingCoordinator(this.host.plugin).runsOf(mapPath).length ||
        livingCoordinator(this.host.plugin).formalBusy(node.path))
    ) {
      new Notice(t("ui.living_node_trial_formal_busy"));
      return false;
    }
    // An unsaved new card is tried from memory: no file, no configuration, nothing written.
    const draft = node
      ? undefined
      : {
          path: this.host.plugin.repo.topicFolder(mapPath, "Notes") + "/" + viewSession + ".md",
          title: values.title || aiCardTitle(values.question),
          parentId: parent?.id ?? null,
          model: parent
            ? (await this.host.plugin.repo.resolveTopicModel(parent.path, this.host.session.map ?? undefined)).model
            : this.host.plugin.currentModelChoice().model
        };
    const targetId = node?.id ?? viewSession;
    const targetPath = node?.path ?? draft!.path;
    const attempt = new AbortController();
    this.activeTrial = attempt;
    const currentTrial = (): boolean =>
      current() && this.activeTrial === attempt && !attempt.signal.aborted && entry()?.trial === trial;
    try {
      const prepared = await prepareLivingTrial(
        {
          app: this.host.view.app,
          repo: this.host.plugin.repo,
          calls: this.host.plugin.aiCalls,
          mapPath,
          viewSession,
          signal: attempt.signal,
          current: currentTrial,
          language: (map, note) => this.host.language(map, note),
          mapSources: signal => this.host.mapSources(signal)
        },
        targetId,
        promptOf(values),
        draft
      );
      let ready = false;
      let started = false;
      win.setTrialWaiting(true);
      try {
        await this.host.plugin.confirmAiUsage(prepared.model, async () => {
          win.setTrialWaiting(false);
          if (!currentTrial()) return;
          started = true;
          ready = await trial.run(prepared.request);
        });
      } finally {
        win.setTrialWaiting(false);
      }
      if (!currentTrial() || !ready || !trial.result || entry()?.trial !== trial) {
        // A try that never started (the user declined the usage question) or was stopped is a cancel, not a failure.
        if (currentTrial() && started) {
          this.invalidate();
          new Notice(t("ui.living_node_trial_invalid"));
          const failed = livingTrialReason(trial.failure ?? trial.failureCode ?? "");
          win.showTrialFailure(failed.key, failed.code);
        }
        return false;
      }
      entry()!.adoption = prepared.adoption;
      const warnings = prepared.warnings.map(trialWarningText);
      const shown = await this.host.plugin.showLivingTrial(
        this.host.plugin.repo.file(node ? targetPath : mapPath),
        renderLivingPreview(trial.result),
        viewSession,
        currentTrial,
        warnings,
        trial.changes,
        !node
      );
      if (!shown && currentTrial()) this.invalidate();
      if (shown && currentTrial()) this.watch(prepared);
      return shown && currentTrial();
    } catch (error) {
      if (currentTrial()) {
        this.invalidate();
        const reason = this.host.plugin.recordFailure(t("ui.living_node_trial"), error);
        new Notice(reason);
        const failed = livingTrialReason(error);
        win.showTrialFailure(failed.key, failed.code);
      }
      return false;
    }
  }

  async adopt(): Promise<boolean> {
    const { trial } = this;
    const { node, viewSession, current, entry } = this.opening;
    const check = entry()?.trial === trial ? entry()!.adoption : undefined;
    if (!check || !current()) return false;
    // Adoption makes its own exact check and writes the card: its write is not a change of the preview.
    this.unwatch();
    const outcome = await trial.adopt(this.host.plugin.repo, {
      ...check,
      onCommit: (path, before, after) => this.host.recordCommit(path, before, after)
    });
    if (outcome !== "written") {
      new Notice(t("ui.living_node_trial_invalid"));
      this.host.plugin.invalidateLivingTrial(viewSession);
      return false;
    }
    if (current()) {
      await this.host.plugin.restoreLivingOfficial(this.host.plugin.repo.file(node!.path), viewSession);
      await this.host.refresh();
    }
    return true;
  }
}

/** The AI card setup window: opening it beside the map, its preview and save, the room it takes and giving that back. */
export class AiCardEditor {
  /** The AI card setup window: `nodeId` is the card it edits, or null while it makes a new one under `parentId` (not made until 「存好」). */
  current: {
    nodeId: string | null;
    parentId: string | null;
    afterTextId?: string;
    mapId: string;
    win: AiCardPopover;
    trial: LivingTrial;
    controller: AbortController;
    viewSession: string;
    adoption?: LivingAdoptionCheck;
    /** The room this editor makes among the side panels, given back when it closes (null until the previous editor's close finished). */
    room: SidePanelRoom | null;
  } | null = null;
  /** The closing editor's pane and side panels, still being given back: the next editor starts on the state after it. */
  private closing: Promise<void> | null = null;
  closeTimeoutMs = AI_CARD_CLOSE_TIMEOUT_MS;

  constructor(private readonly host: AiCardEditorHost) {}

  /** Keep editing in the center; the right-hand leaf is for reading only. */
  open(node: MapNode | null, parent: MapNode | null = null, afterTextId?: string): void {
    const map = this.host.session.map;
    if (!map) return;
    const overlay = this.host.view.contentEl?.querySelector?.<HTMLElement>(".vam-canvas-overlay");
    if (!overlay) return;
    if (this.current) {
      this.current.win.requestClose();
      if (this.current) return;
    }
    const note = node ? this.host.session.notes.get(node.id) : undefined;
    if (node && !note) return;
    const split = note?.prompt.trim() ? splitPrompt(note.prompt) : { question: "", sources: [] as string[] };
    let expectedPrompt = note?.prompt;
    let expectedConfigRevision = note?.livingNode?.configRevision;
    const mapId = map.id;
    const mapPath = this.host.session.path;
    const mapSession = this.host.captureSession();
    const controller = new AbortController();
    const viewSession = randomUUID();
    const current = (): boolean => !controller.signal.aborted && mapSession() && !this.host.plugin.repo.isDisposed();
    const promptOf = (values: AiCardPopoverValues): string =>
      joinPrompt(values.question, values.sources, t("ui.ai_sources_label"), t("ui.ai_sources_separator"));
    const preview: AiCardPreview = new AiCardPreview(this.host, {
      node,
      parent,
      mapPath,
      viewSession,
      current,
      promptOf,
      entry: () => this.current,
      win: () => win
    });
    const trial = preview.trial;
    controller.signal.addEventListener("abort", () => preview.release(), { once: true });
    // An unsaved draft kept from an earlier close of this card's editor (data.json), offered back by the editor.
    const drafts = (this.host.plugin.settings.livingEditorDrafts ??= {});
    if (node && pruneEditorDrafts(drafts, mapId, new Set(map.nodes.map(item => item.id))))
      void this.host.plugin.saveSettings();
    const draftKey = node ? editorDraftKey(mapId, node.id) : null;
    const win: AiCardPopover = new AiCardPopover(
      {
        cardTitle: node ? (note?.title ?? node.path) : null,
        initial: { question: split.question, sources: split.sources, keepOld: true },
        restored: draftKey ? drafts[draftKey] : undefined,
        persist: draft => {
          if (!draftKey) return;
          if (!draft) {
            if (!drafts[draftKey]) return;
            delete drafts[draftKey];
          } else {
            drafts[draftKey] = {
              title: draft.values.title,
              question: draft.values.question,
              sources: draft.values.sources,
              reconfirm: draft.values.reconfirm ?? [],
              base: draft.base,
              at: Date.now()
            };
            capEditorDrafts(drafts);
          }
          void this.host.plugin.saveSettings();
        },
        anchor: () => {
          const area = this.host.view.contentEl
            ?.querySelector?.<HTMLElement>(".vam-canvas-overlay")
            ?.getBoundingClientRect?.();
          // The card being set up (or the one it is added under): the editor opens on the other side of it.
          const anchorId = node?.id ?? parent?.id;
          const card = (anchorId ? this.host.cardEl(anchorId) : undefined)?.getBoundingClientRect?.() ?? area;
          return area && card ? { card, area, controls: null } : null;
        },
        pickNote: (done, closed) => this.pickNote(node?.path ?? parent?.path ?? "", done, closed),
        save: values => {
          const run = (async () => {
            const saved = await this.save(
              node,
              parent,
              afterTextId,
              values,
              expectedPrompt,
              expectedConfigRevision,
              current
            );
            if (!saved) return false;
            if (node) {
              expectedPrompt = promptOf(values);
              expectedConfigRevision = saved.configRevision;
              trial.acceptSave(saved.before, saved.after);
            }
            return true;
          })();
          preview.saving = run;
          return run;
        },
        trial: values => preview.run(values),
        stopTrial: () => preview.invalidate(),
        adopt: node ? () => preview.adopt() : undefined,
        convert:
          node && note?.aiCard
            ? async () => {
                try {
                  await this.host.plugin.mutate(async () => {
                    if (!current()) return;
                    const entry = await this.host
                      .transaction()
                      .rewriteNote(node.path, (path, _attachment, scoped) => scoped.writeAiCard(path, false))
                      .commit({ deferRebuild: true, label: t("ui.living_node_convert") });
                    this.host.session.history.push(entry);
                    await this.host.refresh();
                  });
                  this.close();
                  return true;
                } catch (error) {
                  new Notice(this.host.plugin.recordFailure(t("ui.living_node_convert"), error));
                  return false;
                }
              }
            : undefined,
        changed: () => preview.invalidate(),
        cancel: () => this.close()
      },
      overlay
    );
    this.current = {
      nodeId: node?.id ?? null,
      parentId: parent?.id ?? null,
      afterTextId,
      mapId,
      win,
      trial,
      controller,
      viewSession,
      room: null
    };
    const open = this.current;
    win.mount(overlay);
    this.host.chatReposition();
    // The room and the pane start from the side panels and pane as the previous editor left them, once it gave them back.
    const start = (): void => {
      if (this.current !== open || !current()) return;
      open.room = new SidePanelRoom(this.sideDocks());
      // While the editor is open its room is the only part of VAM that folds or unfolds a side panel (the trial preview too).
      this.host.plugin.useSidePanelRoom?.(open.room);
      this.makeRoom();
      if (node) {
        void this.host.plugin
          .openDetails(this.host.plugin.repo.file(node.path), viewSession, "editor", note?.aiCard)
          .then(() => {
            // The reader took width in the right panel: the room is measured again.
            if (current() && this.current) this.makeRoom();
          })
          .catch(error => {
            if (current()) new Notice(error instanceof Error ? error.message : String(error));
          });
      }
    };
    if (this.closing) void this.closing.then(start);
    else start();
    if (node)
      void livingReplacedSources(this.host.view.app, this.host.plugin.repo, this.host.session.map ?? map, node.id)
        .then(names => {
          if (current() && names.length) win.markReplaced(names);
        })
        .catch(() => undefined);
  }
  close(): void {
    const open = this.current;
    this.current = null;
    if (!open) return;
    open.controller.abort();
    open.trial.close();
    open.win.destroy();
    this.host.chatReposition();
    if (!this.host.closed()) this.host.restoreFocus(open.nodeId ?? undefined);
    const node = open.nodeId ? this.nodeById(open.nodeId) : undefined;
    const target =
      node && !this.host.closed() && !this.host.plugin.repo.isDisposed()
        ? this.host.view.app.vault.getAbstractFileByPath(node.path)
        : undefined;
    const aiCard = node ? this.host.session.notes.get(node.id)?.aiCard : undefined;
    // The pane is given back first (it never unfolds a side panel), then the side panels.
    const released = (async () =>
      this.host.plugin.restoreLivingOfficial(
        target instanceof TFile ? target : undefined,
        open.viewSession,
        true,
        aiCard
      ))().then(
      () => true,
      () => false
    );
    // Not the raw error: what the user can do. The 「筆記」 entry reopens the pane; the side panels unfold by hand.
    const failed = (): void => void new Notice(t("ui.living_node_close_restore_failed"));
    const room = open.room;
    // Closed before its room started: the previous editor's close, still running, gives the side panels back.
    if (!room) {
      void released.then(ok => ok || failed());
      return;
    }
    // Given back once: when the pane is released, or when that takes too long (the next editor must not wait on it).
    const closing = new Promise<void>(resolve => {
      let done = false;
      const giveBack = (ok: boolean): void => {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        try {
          room.restore();
        } catch {
          ok = false;
        }
        this.host.plugin.useSidePanelRoom?.(null, room);
        if (this.closing === closing) this.closing = null;
        if (!ok) failed();
        resolve();
      };
      const timer = window.setTimeout(() => giveBack(false), this.closeTimeoutMs);
      void released.then(giveBack);
    });
    this.closing = closing;
  }
  /** The note picker of the setup window: Markdown notes only; hands back the link name that resolves from the card. */
  private pickNote(fromPath: string, done: (name: string) => void, closed: () => void): void {
    const files = livingNoteCandidates(this.host.view.app, this.host.view.app.vault.getMarkdownFiles());
    const modal = new AiCardNotePicker(
      this.host.view.app,
      files,
      file => done(this.host.view.app.metadataCache.fileToLinktext(file, fromPath, true)),
      closed
    );
    modal.open();
  }
  /** Configuration saves do not execute AI. An existing editor remains open for adoption. */
  async save(
    node: MapNode | null,
    parent: MapNode | null,
    afterTextId: string | undefined,
    values: AiCardPopoverValues,
    expectedPrompt: string | undefined,
    expectedConfigRevision: string | undefined,
    editorCurrent: () => boolean
  ): Promise<LivingConfigSave | undefined> {
    if (!this.host.session.map || !values.question.trim() || !editorCurrent()) return undefined;
    const mapCurrent = this.host.captureSession();
    const current = (): boolean => mapCurrent() && editorCurrent();
    let saved: LivingConfigSave | undefined;
    // A refusal is reported once, below, in plain words: it is kept out of mutate(), whose own notice would show the raw code first.
    let refused: Error | undefined;
    try {
      await this.host.plugin.mutate(async () => {
        try {
          if (!current()) return;
          if (!node) {
            const name = values.title || aiCardTitle(values.question);
            const found = parent ? this.nodeById(parent.id) : null;
            if (parent && !found) throw new Error("changed-target-identity");
            await this.host.createCard(found ?? null, name, afterTextId, {
              prompt: joinPrompt(
                values.question,
                values.sources,
                t("ui.ai_sources_label"),
                t("ui.ai_sources_separator")
              ),
              current,
              onSaved: result => {
                saved = result;
              }
            });
            return;
          }
          const target = this.nodeById(node.id);
          if (!target || !current()) return;
          saved = await this.write(target, values, expectedPrompt, expectedConfigRevision, current);
        } catch (error) {
          refused = error instanceof Error ? error : new Error(String(error));
        }
      });
      if (refused) throw refused;
      if (saved && !node && current()) this.close();
      return saved;
    } catch (error) {
      if (current()) {
        const failure = this.host.plugin.recordFailure(t("ui.ai_card"), error);
        const reason = livingSaveReason(error);
        new Notice(reason ? t("ui.living_node_save_failed_0", t(reason)) : failure);
      }
      return undefined;
    }
  }
  async write(
    node: MapNode,
    values: AiCardPopoverValues,
    expectedPrompt: string | undefined,
    expectedConfigRevision: string | undefined,
    current: () => boolean
  ): Promise<LivingConfigSave | undefined> {
    if (!this.host.session.map || !current()) return undefined;
    const viewport = clone(this.host.session.map.viewport);
    const mapPath = this.host.session.path;
    const mapId = this.host.session.map.id;
    const nodeId = node.id;
    const nodePath = node.path;
    const parentId = node.parentId;
    let firstCommit = true;
    const stillCurrent = (): boolean => {
      if (!firstCommit) return true; // redo has its own transaction preimage guard
      const live = this.host.session.map?.nodes.find(item => item.id === nodeId);
      return (
        current() &&
        this.host.session.path === mapPath &&
        this.host.session.map?.id === mapId &&
        live?.path === nodePath &&
        live?.parentId === parentId
      );
    };
    let saved: LivingConfigSave | undefined;
    const entry = await this.host
      .transaction()
      .rewriteNote(nodePath, async (path, _attachment, scoped) => {
        if (!stillCurrent()) throw new Error("changed-target");
        const liveMap = await scoped.readMap(mapPath);
        const live = liveMap.nodes.find(item => item.id === nodeId);
        if (liveMap.id !== mapId || live?.path !== path || live.parentId !== parentId)
          throw new Error("changed-target-identity");
        saved = await saveLivingConfig(
          this.host.view.app,
          scoped,
          liveMap,
          nodeId,
          joinPrompt(values.question, values.sources, t("ui.ai_sources_label"), t("ui.ai_sources_separator")),
          expectedPrompt,
          expectedConfigRevision,
          stillCurrent,
          undefined,
          firstCommit ? undefined : saved?.sourceRevision,
          values.reconfirm,
          firstCommit
        );
      })
      .editMap(mapPath, map => {
        map.viewport = clone(viewport);
      })
      .commit({ deferRebuild: true, label: t("ui.ai_card") });
    firstCommit = false;
    // The user's explicit re-confirmation is recorded only once the whole step committed.
    if (saved?.confirm) saved = { ...saved, sourceRevision: saved.confirm(), confirm: undefined };
    if (this.host.session.path === mapPath && this.host.session.map?.id === mapId && !this.host.closed()) {
      this.host.session.history.push(entry);
      await this.host.refresh();
    }
    return saved;
  }
  /** A narrow window with both side panels open leaves the central editor a few dozen pixels: fold a side panel until it fits. */
  makeRoom(): void {
    if (!this.current || this.host.hidden()) return;
    const overlay = this.host.view.contentEl?.querySelector?.<HTMLElement>(".vam-canvas-overlay");
    if (!overlay) return;
    const width = overlay.clientWidth ?? 0;
    this.current.room?.fit(width);
    this.host.chatReposition();
  }
  private sideDock(side: "left" | "right"): SideDock | undefined {
    const workspace = this.host.view.app.workspace as { leftSplit?: SideDock; rightSplit?: SideDock } | undefined;
    return side === "left" ? workspace?.leftSplit : workspace?.rightSplit;
  }
  /** Obsidian's side panels, the left one first. */
  private sideDocks(): SideDock[] {
    return [this.sideDock("left"), this.sideDock("right")].filter((dock): dock is SideDock => !!dock);
  }
  /** Before a repaint: takes the setup window out of the page; true when it held the focus. */
  detach(): boolean {
    const open = this.current;
    if (!open) return false;
    const active = this.host.view.contentEl?.ownerDocument?.activeElement ?? null;
    const held = !!active && !!open.win.el.contains?.(active);
    open.win.el.remove();
    return held;
  }
  /** After a repaint: puts the setup window back next to its card, or closes it when its card or map is gone. */
  remount(held: boolean): void {
    const open = this.current;
    if (!open) return;
    const map = this.host.session.map;
    const anchor = open.nodeId ?? open.parentId;
    if (!map || map.id !== open.mapId || (anchor && !map.nodes.some(n => n.id === anchor))) {
      this.close();
      return;
    }
    const overlay = this.host.view.contentEl?.querySelector?.<HTMLElement>(".vam-canvas-overlay");
    if (overlay) open.win.mount(overlay, held);
  }

  private nodeById(id: string | undefined): MapNode | undefined {
    return id === undefined ? undefined : this.host.session.map?.nodes.find(item => item.id === id);
  }
}

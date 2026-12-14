import { type MapSession } from "./session/map-session";
import { refusedWithoutWeb } from "./web-switch";
import { type MapNode, type MapDocument } from "../../map-model";
import { type MapCanvas } from "./map-canvas";
import { type ChatWindow } from "./chat-window";
import { type MapChatPanel } from "./map-chat";
import { readArgumentMap, managedNodeIds, effectiveVerdict } from "../../core/argument-map/model";
import { describeArgumentProgress } from "./argument-progress";
import { t } from "../../i18n";
import { applyPause, GateError } from "../../core/argument-map/machine";
import { type ArgumentCardView, describeArgumentCard } from "./argument-card";
import { type Note, isPlaceholder } from "../../repository";
import { type HypothesisLeaning } from "../../note-values";
import { ArgumentRunError } from "./argument-run";
import { Notice } from "obsidian";
import type VisualAgentMapPlugin from "../../main";

/** The hidden switch: false (the default) shows no way to start or resume hypothesis research; existing argument maps still display. */
export function argumentEnabled(plugin: VisualAgentMapPlugin): boolean {
  return plugin.settings?.experimentalArgumentMap === true;
}
/** The one resume action, shared by the progress bar's button and the paused card's button. */
export function requestArgumentResume(
  plugin: VisualAgentMapPlugin,
  path: string,
  button: HTMLElement,
  onFailed: () => void
): void {
  if (refusedWithoutWeb(plugin.settings)) return;
  (button as HTMLButtonElement).disabled = true;
  plugin.argumentRuns.resume(path).catch((error: unknown) => {
    onFailed();
    (button as HTMLButtonElement).disabled = false;
    if (!(error instanceof ArgumentRunError) || error.code === "busy") return;
    new Notice(
      t(
        error.code === "finished"
          ? "ui.argument_resume_refused_finished"
          : error.code === "legacy"
            ? "ui.argument_resume_refused_legacy"
            : "ui.argument_resume_refused"
      )
    );
  });
}

export interface ArgumentBarHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  contentEl(): HTMLElement;
  focusNode(node: MapNode): void;
  mapCanvas(): MapCanvas;
  closed(): boolean;
  chatWindow(): ChatWindow;
  chat(): MapChatPanel | null;
}

/** A usable argument map's progress bar (and where its focus goes), its cards' wording, its recovery and its start. */
export class ArgumentBar {
  /** Which button of the progress bar was pressed last, on which map: the focus waits for the other button to appear (see keepArgumentBarFocus). */
  argumentBarPressed: { path: string; action: "stop" | "resume" } | null = null;
  /** The action the last painted bar offered, so the focus code can tell when a pressed button has been swapped for the other one. */
  private argumentBarShown: "stop" | "resume" | null = null;
  /**
   * The opening screen's "Hypothesis research…": the start window. Nothing runs until its start button, and by then the map may have
   * changed (a card added, another map in this tab, the view closed, a run already going), so the press is checked again.
   */
  private argumentFocusMapId: string | null = null;

  constructor(private readonly host: ArgumentBarHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get path(): string {
    return this.host.session().path;
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get contentEl(): HTMLElement {
    return this.host.contentEl();
  }
  private focusNode(node: MapNode): void {
    this.host.focusNode(node);
  }
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  private get chatWindow(): ChatWindow {
    return this.host.chatWindow();
  }
  private get chat(): MapChatPanel | null {
    return this.host.chat();
  }
  /** Whether `map` is a usable argument map: its arrangement is fixed by the flow, so the layout controls are off (like AIM's). */
  argumentLive(map: MapDocument | null | undefined = this.map): boolean {
    return !!map && map.argumentMap !== undefined && readArgumentMap(map).kind === "usable";
  }
  /**
   * The hypothesis research progress bar, derived on every paint from the saved run state and whether this session drives the run
   * (nothing else is stored). A map without a usable argument key gets no element at all. Only fixed words and counts the program
   * computes are shown, never text from the model.
   */
  renderArgumentRunBar(parent: HTMLElement): void {
    const map = this.map;
    if (!map || map.argumentMap === undefined) return;
    const read = readArgumentMap(map);
    if (read.kind !== "usable") return;
    const path = this.path;
    const view = describeArgumentProgress(read.data, this.plugin.argumentRuns.isRunning(path), t);
    const bar = parent.createDiv({
      cls: "vam-argument-bar",
      attr: {
        role: "region",
        "aria-label": t("ui.argument_bar_label"),
        "data-state": view.tone,
        tabindex: "-1"
      }
    });
    const status = bar.createSpan({
      cls: "vam-argument-bar-status",
      attr: { role: "status", "aria-live": "polite" }
    });
    status.createEl("b", { text: view.title });
    if (view.detail) status.createSpan({ text: view.detail });
    if (view.count) bar.createSpan({ cls: "vam-argument-bar-count", text: view.count });
    bar.createSpan({ cls: "vam-argument-bar-spacer" });
    if (view.action === "stop") {
      const stop = bar.createEl("button", { text: t("ui.argument_bar_stop"), attr: { type: "button" } });
      stop.addEventListener("click", () => {
        stop.disabled = true;
        this.argumentBarPressed = { path, action: "stop" };
        void this.plugin.argumentRuns.stop(path);
      });
    } else if (view.action === "resume" && argumentEnabled(this.plugin)) {
      const resume = bar.createEl("button", {
        text: t("ui.argument_bar_resume"),
        cls: "mod-cta",
        attr: { type: "button" }
      });
      resume.addEventListener("click", () => {
        this.argumentBarPressed = { path, action: "resume" };
        requestArgumentResume(this.plugin, path, resume, () => (this.argumentBarPressed = null));
      });
    }
    this.argumentBarShown = view.action;
    // A press on another map is forgotten; the focus itself is moved by keepArgumentBarFocus, which sees where it was before the repaint.
    if (this.argumentBarPressed && this.argumentBarPressed.path !== path) this.argumentBarPressed = null;
  }
  /**
   * Call before a repaint; call the returned function after it. The repaint empties the content, so the focus is read before it:
   * - it was on the bar (or on the pressed button that fell to the page): it goes to the new bar's button, else to the bar;
   * - it is parked on the page after a press and the bar now offers the other button: it goes to that button;
   * - it was anywhere else: it is left alone, and the pending press is forgotten.
   */
  keepArgumentBarFocus(): () => void {
    const doc = this.contentEl?.ownerDocument;
    const active = doc?.activeElement ?? null;
    const bar = this.contentEl?.querySelector?.<HTMLElement>(".vam-argument-bar");
    const inBar = !!bar && !!active && !!bar.contains?.(active);
    const onPage = !active || active === doc?.body || active.isConnected === false;
    if (this.argumentBarPressed && (this.argumentBarPressed.path !== this.path || (!inBar && !onPage)))
      this.argumentBarPressed = null;
    const pressed = this.argumentBarPressed;
    if (!inBar && !pressed) return () => {};
    return () => {
      const next = this.contentEl?.querySelector?.<HTMLElement>(".vam-argument-bar");
      if (!next) return;
      const swapped = !!pressed && this.argumentBarShown !== pressed.action;
      if (swapped && this.argumentBarPressed === pressed) this.argumentBarPressed = null;
      if (inBar || swapped) (next.querySelector?.<HTMLElement>("button") ?? next).focus();
    };
  }
  /**
   * A hypothesis-research run left `running` by a reload has no owner: it is paused in this same mutation (items back to pending, no
   * provider call), like an interrupted note. A map without the `argumentMap` key never reaches the write.
   */
  async recoverArgumentRun(isCurrent: () => boolean): Promise<void> {
    const map = this.map;
    if (!map || map.argumentMap === undefined) return;
    const read = readArgumentMap(map);
    if (read.kind !== "usable" || read.data.run.status !== "running" || this.plugin.argumentRuns.isRunning(this.path))
      return;
    try {
      const updated = await this.plugin.repo.updateMap(this.path, doc => {
        const current = readArgumentMap(doc);
        if (current.kind !== "usable" || current.data.run.status !== "running") return;
        try {
          doc.argumentMap = applyPause(current.data, "interrupted");
        } catch (error) {
          if (!(error instanceof GateError)) throw error; // a finished run is left as it is
        }
      });
      if (isCurrent() && this.map === map) map.argumentMap = updated.argumentMap;
    } catch (error) {
      console.warn("Visual Agent Map argument run recovery", error);
    }
  }
  /** What the flow says on a managed card of a usable argument map, or null (an ordinary card, or a map without the key). */
  argumentCardView(id: string): ArgumentCardView | null {
    if (!this.map || this.map.argumentMap === undefined) return null;
    const read = readArgumentMap(this.map);
    if (read.kind !== "usable" || !managedNodeIds(this.map).has(id)) return null;
    return describeArgumentCard(read.data, id, t);
  }
  /** The heading of a managed card: its note's title, the note's summary (a concluded conclusion only), or the flow's own text. */
  argumentTitleOf(view: ArgumentCardView, note: Note | undefined): string {
    if (view.titleFrom === "text") return view.title ?? "";
    if (view.titleFrom === "summary")
      return note?.summary && !isPlaceholder(note.summary) ? note.summary : (note?.title ?? "");
    return note?.title ?? "";
  }
  /** The verdict of a hypothesis of an argument map (the user's, else the AI's, else undecided); undefined on any other map. */
  argumentVerdictOf(id: string): HypothesisLeaning | undefined {
    const read = this.map ? readArgumentMap(this.map) : null;
    const entry = read?.kind === "usable" ? read.data.hypotheses.find(item => item.id === id) : undefined;
    return entry ? effectiveVerdict(entry) : undefined;
  }
  /** After a run was started from the opening screen: the keyboard goes to the proposition card once, when the argument map first shows. */
  focusArgumentRootOnce(): void {
    const map = this.map;
    if (this.argumentFocusMapId === null || !map || map.id !== this.argumentFocusMapId || map.argumentMap === undefined)
      return;
    const read = readArgumentMap(map);
    if (read.kind !== "usable") return;
    const root = map.nodes.find(node => node.id === read.data.roles.proposition);
    if (!root) return;
    this.argumentFocusMapId = null;
    // focusNode only centres the camera: the keyboard is still in the opening screen's composer until the card takes it.
    this.focusNode(root);
    this.mapCanvas.cardEls.get(root.id)?.focus?.({ preventScroll: true });
  }
  /**
   * Sending from the opening screen's "Hypothesis research" tab: the run starts at once with the claim. Nothing starts when the
   * opening screen is gone, the map got cards or a research key, or a run is already going on this map.
   */
  startArgumentFromTab(claim: string): void {
    const map = this.map;
    const text = claim.trim();
    if (!argumentEnabled(this.plugin) || this.closed || !map || !this.chatWindow.chatHero() || !text) return;
    const path = this.path;
    if (map.argumentMap !== undefined || map.nodes.length > 0 || this.plugin.argumentRuns.isRunning(path)) return;
    if (refusedWithoutWeb(this.plugin.settings)) return;
    this.chat?.clearDraft();
    this.argumentFocusMapId = map.id;
    // The run is not awaited: its first checkpoint replaces the opening screen with the argument map. The model is the
    // current model: picking it in the composer's menu already set it.
    void this.plugin.argumentRuns.start(path, text).catch((error: unknown) => {
      this.argumentFocusMapId = null;
      if (error instanceof ArgumentRunError) new Notice(t("ui.argument_start_refused"));
    });
  }
}

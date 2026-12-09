import { t } from "../../../i18n";
import { Notice } from "obsidian";
import { type MapDocument } from "../../../map-model";
import { type Note, isPlaceholder } from "../../../repository";
import { type HypothesisLeaning } from "../../../note-values";
import { GateError, applyPause } from "../../../core/argument-map/machine";
import { effectiveVerdict, managedNodeIds, readArgumentMap } from "../../../core/argument-map/model";
import { describeArgumentCard, type ArgumentCardView } from "../argument-card";
import { ArgumentRunError } from "../argument-run";
import { describeArgumentProgress } from "../argument-progress";
import { argumentEnabled } from "../view-shared";
import { requestArgumentResume } from "../view-shared";
import type { VisualAgentMapView } from "../view";

/** The argument map run on the map: run bar, recovery, card view, start from the tab. Moved out of view.ts (PR #276). */
export class ArgumentViewController {
  constructor(private readonly view: VisualAgentMapView) {}

  /** Whether `map` is a usable argument map: its arrangement is fixed by the flow, so the layout controls are off (like AIM's). */
  argumentLive(map: MapDocument | null | undefined = this.view.map): boolean {
    return !!map && map.argumentMap !== undefined && readArgumentMap(map).kind === "usable";
  }
  /**
   * A hypothesis-research run left `running` by a reload has no owner: it is paused in this same mutation (items back to pending, no
   * provider call), like an interrupted note. A map without the `argumentMap` key never reaches the write.
   */
  async recoverArgumentRun(isCurrent: () => boolean): Promise<void> {
    const map = this.view.map;
    if (!map || map.argumentMap === undefined) return;
    const read = readArgumentMap(map);
    if (
      read.kind !== "usable" ||
      read.data.run.status !== "running" ||
      this.view.plugin.argumentRuns.isRunning(this.view.path)
    )
      return;
    try {
      const updated = await this.view.plugin.repo.updateMap(this.view.path, doc => {
        const current = readArgumentMap(doc);
        if (current.kind !== "usable" || current.data.run.status !== "running") return;
        try {
          doc.argumentMap = applyPause(current.data, "interrupted");
        } catch (error) {
          if (!(error instanceof GateError)) throw error; // a finished run is left as it is
        }
      });
      if (isCurrent() && this.view.map === map) map.argumentMap = updated.argumentMap;
    } catch (error) {
      console.warn("Visual Agent Map argument run recovery", error);
    }
  }
  /**
   * The hypothesis research progress bar, derived on every paint from the saved run state and whether this session drives the run
   * (nothing else is stored). A map without a usable argument key gets no element at all. Only fixed words and counts the program
   * computes are shown, never text from the model.
   */
  renderArgumentRunBar(parent: HTMLElement): void {
    const map = this.view.map;
    if (!map || map.argumentMap === undefined) return;
    const read = readArgumentMap(map);
    if (read.kind !== "usable") return;
    const path = this.view.path;
    const view = describeArgumentProgress(read.data, this.view.plugin.argumentRuns.isRunning(path), t);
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
        this.view.argumentBarPressed = { path, action: "stop" };
        void this.view.plugin.argumentRuns.stop(path);
      });
    } else if (view.action === "resume" && argumentEnabled(this.view.plugin)) {
      const resume = bar.createEl("button", {
        text: t("ui.argument_bar_resume"),
        cls: "mod-cta",
        attr: { type: "button" }
      });
      resume.addEventListener("click", () => {
        this.view.argumentBarPressed = { path, action: "resume" };
        requestArgumentResume(this.view.plugin, path, resume, () => (this.view.argumentBarPressed = null));
      });
    }
    this.argumentBarShown = view.action;
    // A press on another map is forgotten; the focus itself is moved by keepArgumentBarFocus, which sees where it was before the repaint.
    if (this.view.argumentBarPressed && this.view.argumentBarPressed.path !== path) this.view.argumentBarPressed = null;
  }
  /** The action the last painted bar offered, so the focus code can tell when a pressed button has been swapped for the other one. */
  argumentBarShown: "stop" | "resume" | null = null;
  /**
   * Call before a repaint; call the returned function after it. The repaint empties the content, so the focus is read before it:
   * - it was on the bar (or on the pressed button that fell to the page): it goes to the new bar's button, else to the bar;
   * - it is parked on the page after a press and the bar now offers the other button: it goes to that button;
   * - it was anywhere else: it is left alone, and the pending press is forgotten.
   */
  keepArgumentBarFocus(): () => void {
    const doc = this.view.contentEl?.ownerDocument;
    const active = doc?.activeElement ?? null;
    const bar = this.view.contentEl?.querySelector?.<HTMLElement>(".vam-argument-bar");
    const inBar = !!bar && !!active && !!bar.contains?.(active);
    const onPage = !active || active === doc?.body || active.isConnected === false;
    if (this.view.argumentBarPressed && (this.view.argumentBarPressed.path !== this.view.path || (!inBar && !onPage)))
      this.view.argumentBarPressed = null;
    const pressed = this.view.argumentBarPressed;
    if (!inBar && !pressed) return () => {};
    return () => {
      const next = this.view.contentEl?.querySelector?.<HTMLElement>(".vam-argument-bar");
      if (!next) return;
      const swapped = !!pressed && this.argumentBarShown !== pressed.action;
      if (swapped && this.view.argumentBarPressed === pressed) this.view.argumentBarPressed = null;
      if (inBar || swapped) (next.querySelector?.<HTMLElement>("button") ?? next).focus();
    };
  }
  /** True for a card the argument flow owns on a map whose `argumentMap` key is usable (those cards are plain rectangles). */
  isArgumentCard(id: string): boolean {
    if (!this.view.map || this.view.map.argumentMap === undefined || readArgumentMap(this.view.map).kind !== "usable")
      return false;
    return managedNodeIds(this.view.map).has(id);
  }
  /** What the flow says on a managed card of a usable argument map, or null (an ordinary card, or a map without the key). */
  argumentCardView(id: string): ArgumentCardView | null {
    if (!this.view.map || this.view.map.argumentMap === undefined) return null;
    const read = readArgumentMap(this.view.map);
    if (read.kind !== "usable" || !managedNodeIds(this.view.map).has(id)) return null;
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
    const read = this.view.map ? readArgumentMap(this.view.map) : null;
    const entry = read?.kind === "usable" ? read.data.hypotheses.find(item => item.id === id) : undefined;
    return entry ? effectiveVerdict(entry) : undefined;
  }
  /**
   * The opening screen's "Hypothesis research…": the start window. Nothing runs until its start button, and by then the map may have
   * changed (a card added, another map in this tab, the view closed, a run already going), so the press is checked again.
   */
  argumentFocusMapId: string | null = null;
  /** After a run was started from the opening screen: the keyboard goes to the proposition card once, when the argument map first shows. */
  focusArgumentRootOnce(): void {
    const map = this.view.map;
    if (this.argumentFocusMapId === null || !map || map.id !== this.argumentFocusMapId || map.argumentMap === undefined)
      return;
    const read = readArgumentMap(map);
    if (read.kind !== "usable") return;
    const root = map.nodes.find(node => node.id === read.data.roles.proposition);
    if (!root) return;
    this.argumentFocusMapId = null;
    // focusNode only centres the camera: the keyboard is still in the opening screen's composer until the card takes it.
    this.view.focusNode(root);
    this.view.cardEls.get(root.id)?.focus?.({ preventScroll: true });
  }
  /**
   * Sending from the opening screen's "Hypothesis research" tab: the run starts at once with the claim. Nothing starts when the
   * opening screen is gone, the map got cards or a research key, or a run is already going on this map.
   */
  startArgumentFromTab(claim: string): void {
    const map = this.view.map;
    const text = claim.trim();
    if (!argumentEnabled(this.view.plugin) || this.view.closed || !map || !this.view.chatPanel.chatHero() || !text)
      return;
    const path = this.view.path;
    if (map.argumentMap !== undefined || map.nodes.length > 0 || this.view.plugin.argumentRuns.isRunning(path)) return;
    this.view.chat?.clearDraft();
    this.argumentFocusMapId = map.id;
    // The run is not awaited: its first checkpoint replaces the opening screen with the argument map. The model is the
    // current model: picking it in the composer's menu already set it.
    void this.view.plugin.argumentRuns.start(path, text).catch((error: unknown) => {
      this.argumentFocusMapId = null;
      if (error instanceof ArgumentRunError) new Notice(t("ui.argument_start_refused"));
    });
  }
}

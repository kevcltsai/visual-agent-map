import { type MapCanvas } from "./map-canvas";
import { type MapSourcesControl } from "./map-sources-control";
import { type MapChatPanel } from "./map-chat";
import { type TopicSelection } from "./topic-selection";
import { type CanvasInsets, bottomInsetFromRects, INSET_GAP, statusBarClearance } from "./viewport-inset";
import type VisualAgentMapPlugin from "../../main";

/** The narrow edge the laid-over chat window leaves in place, and the gap the tool group keeps from the window. */
const CHAT_RAIL_WIDTH = 28;
const CHAT_TOOLS_GAP = 12;
/** The sources panel hangs this far under the tool group. */
const SOURCES_PANEL_GAP = 6;

export interface CanvasChromeHost {
  closed(): boolean;
  plugin(): VisualAgentMapPlugin;
  contentEl(): HTMLElement;
  mapCanvas(): MapCanvas;
  mapSourcesControl(): MapSourcesControl;
  chat(): MapChatPanel | null;
  selection(): TopicSelection;
  canvasInsets(): CanvasInsets;
  recentreReveal(): void;
}

/** What hangs over the canvas and where it may sit: the tool group, the sources panel, the status-bar clearance and the gesture hint. */
export class CanvasChrome {
  constructor(private readonly host: CanvasChromeHost) {}
  private get closed(): boolean {
    return this.host.closed();
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get contentEl(): HTMLElement {
    return this.host.contentEl();
  }
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get mapSourcesControl(): MapSourcesControl {
    return this.host.mapSourcesControl();
  }
  private get chat(): MapChatPanel | null {
    return this.host.chat();
  }
  private get selection(): TopicSelection {
    return this.host.selection();
  }
  private canvasInsets(): CanvasInsets {
    return this.host.canvasInsets();
  }
  private recentreReveal(): void {
    this.host.recentreReveal();
  }
  hintEl: HTMLElement | null = null;
  /** The canvas corner (zoom controls) of the last render: the "added N cards" hint is drawn there. */
  canvasControlsEl: HTMLElement | null = null;
  statusBarObserver: ResizeObserver | null = null;
  statusBarObserved: Element | null = null;
  toolPlacementObserver: ResizeObserver | null = null;
  toolPlacementObserved: HTMLElement[] = [];
  markCanvasHintSeen(): void {
    if (this.plugin.settings.canvasHintSeen) return;
    this.plugin.settings.canvasHintSeen = true;
    void this.plugin.saveSettings();
    if (this.selection.state.multiSelectMode) return;
    this.hintEl?.remove();
    this.hintEl = null;
  }
  /**
   * The tool group sits at the top left of the canvas. While the window is laid over a narrow pane it would be under the window,
   * so it moves to the window's right edge, as it sits beside a docked window.
   */
  placeMapTools(): void {
    const tools = this.contentEl?.querySelector<HTMLElement>(".vam-map-tools");
    this.watchToolPlacement();
    if (tools) {
      // The canvas starts after the narrow edge the laid-over window leaves in place.
      const left = this.chat?.isOverlay ? this.chat.overlayWidth - CHAT_RAIL_WIDTH + CHAT_TOOLS_GAP : 0;
      tools.style.left = left > 0 ? `${left}px` : "";
    }
    // Last: the sources panel hangs from the header, whether or not the canvas has its tool group.
    this.layoutTopStack();
  }
  /**
   * Every layer that decides the stack is watched: tools, sources panel, canvas, zoom bar and hint (a collapsing sidebar
   * changes the canvas without any chat event). The watch is dropped when the view closes.
   */
  private watchToolPlacement(): void {
    const q = (selector: string) => this.contentEl?.querySelector?.<HTMLElement>(selector) ?? null;
    const sources = this.mapSourcesControl?.mapSourcesPanelEl;
    const targets = [
      q(".vam-map-tools"),
      sources?.isConnected === false ? null : sources,
      this.mapCanvas.viewportEl,
      q(".vam-zoom-controls"),
      q(".vam-canvas-hint")
    ].filter((el): el is HTMLElement => !!el);
    const same =
      targets.length === this.toolPlacementObserved.length &&
      targets.every((el, i) => el === this.toolPlacementObserved[i]);
    if (same) return;
    this.toolPlacementObserver?.disconnect();
    this.toolPlacementObserver = null;
    this.toolPlacementObserved = targets;
    const win = (targets[0]?.ownerDocument ?? this.contentEl?.ownerDocument)?.defaultView as
      (Window & { ResizeObserver?: typeof ResizeObserver }) | null | undefined;
    if (!targets.length || this.closed || typeof win?.ResizeObserver !== "function") return;
    this.toolPlacementObserver = new win.ResizeObserver(() => {
      if (!this.closed) this.placeMapTools();
    });
    for (const el of targets) this.toolPlacementObserver.observe(el);
  }
  /**
   * The one place that places what hangs over the top of the canvas: the sources panel under its header button (height
   * limited). The tool group itself never moves: it keeps the stylesheet's top.
   */
  private layoutTopStack(): void {
    const sources = this.mapSourcesControl?.mapSourcesPanelEl;
    if (!sources || sources.isConnected === false) return;
    this.mapSourcesControl.placeMapSourcesPanel(sources);
    const room = this.sourcesRoom(sources);
    if (room !== null && typeof sources.style?.setProperty === "function") {
      sources.style.setProperty("--vam-sources-max", `${room}px`);
    }
  }
  /** Screen y the panels under the top stack must stay above: the zoom bar (with the status bar) or the hint, INSET_GAP clear. */
  private bottomLimit(overlay: HTMLElement | null | undefined, canvasHeight: number): number {
    const overlayRect = overlay?.getBoundingClientRect?.();
    const canvas = this.mapCanvas.viewportEl?.getBoundingClientRect?.();
    const hint = this.contentEl?.querySelector<HTMLElement>(".vam-canvas-hint")?.getBoundingClientRect?.();
    const clear = Math.max(
      this.canvasInsets().bottom,
      canvas ? bottomInsetFromRects(canvas.bottom, hint) : 0,
      INSET_GAP
    );
    return (canvas ? canvas.bottom : (overlayRect?.bottom ?? canvasHeight)) - clear;
  }
  /** Height the sources panel may take: from its header button's bottom edge (plus the gap) down to the same limit. */
  private sourcesRoom(panel: HTMLElement): number | null {
    const overlay = this.contentEl?.querySelector<HTMLElement>(".vam-canvas-overlay");
    const canvasHeight = overlay?.clientHeight ?? 0;
    const anchor = panel.parentElement?.getBoundingClientRect?.();
    if (!(canvasHeight > 0) || !anchor) return null;
    return Math.max(0, this.bottomLimit(overlay, canvasHeight) - anchor.bottom - SOURCES_PANEL_GAP);
  }
  private readonly clearances = new Map<string, string>();
  private readonly cleared = new WeakMap<HTMLElement, string>();
  /** Written only when it changes: everything inside inherits it, so a write makes the browser style every card again. */
  private keepClearance(el: HTMLElement, selector: string, clearance: string): void {
    this.clearances.set(selector, clearance);
    if (this.cleared.get(el) === clearance) return;
    this.cleared.set(el, clearance);
    el.style.setProperty("--vam-status-clearance", clearance);
  }
  /** A new canvas starts with the last one's clearance, before it holds any card. */
  startClear(canvas: HTMLElement): HTMLElement {
    const last = this.clearances.get(".vam-canvas");
    if (last !== undefined) this.keepClearance(canvas, ".vam-canvas", last);
    return canvas;
  }
  /**
   * Obsidian's status bar floats over the window's bottom-right corner. How far it reaches into the canvas and into the
   * chat is written as `--vam-status-clearance` (px), which the zoom controls, the canvas hint, the selection bar and the
   * chat body add to their bottom spacing. The bar changes size with the active note, so it is also watched.
   */
  syncStatusBarClearance(): void {
    if (this.closed) return;
    const doc = this.contentEl?.ownerDocument;
    const status = doc?.querySelector?.(".status-bar") ?? null;
    if (status !== this.statusBarObserved) {
      this.statusBarObserver?.disconnect();
      this.statusBarObserver = null;
      this.statusBarObserved = status;
      const win = doc?.defaultView as (Window & { ResizeObserver?: typeof ResizeObserver }) | null | undefined;
      if (status && typeof win?.ResizeObserver === "function") {
        this.statusBarObserver = new win.ResizeObserver(() => this.syncStatusBarClearance());
        this.statusBarObserver.observe(status);
      }
    }
    const statusRect = status?.getBoundingClientRect?.() ?? null;
    for (const selector of [".vam-canvas", ".vam-map-chat"]) {
      const el = this.contentEl.querySelector<HTMLElement>(selector);
      if (typeof el?.getBoundingClientRect !== "function" || typeof el.style?.setProperty !== "function") continue;
      this.keepClearance(el, selector, `${statusBarClearance(el.getBoundingClientRect(), statusRect)}px`);
    }
    // The suggestion card's room ends above the zoom bar and hint, which this clearance moves.
    this.placeMapTools();
    // Last: a resize and the status bar (it grows when the reader makes a note active) both move the visible centre.
    this.recentreReveal();
  }
}

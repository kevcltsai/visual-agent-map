import { t } from "../../i18n";
import { type MapDocument } from "../../map-model";
import { isEditableTarget } from "./editable-target";
import { type NoteLoading } from "./note-loading";
import { type PresentationState } from "./presentation-mode";
import { type MapSession } from "./session/map-session";
import { type SelectionChange, type TopicSelection } from "./topic-selection";

/** The select tool's inline icon (drawn like the approved mock-up); colour follows `currentColor`. */
function appendSelectSvg(parent: HTMLElement): void {
  const svg = createSvg("svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const add = (tag: string, attrs: Record<string, string>): void => {
    const el = createSvg(tag as "path");
    for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
    svg.appendChild(el);
  };
  const line = { fill: "none", stroke: "currentColor", "stroke-width": "2" };
  // The multi-select icon of the approved mock-up: a ticked box and a dashed one.
  add("rect", { ...line, "stroke-linejoin": "round", x: "3", y: "3", width: "8", height: "8", rx: "1.5" });
  add("rect", {
    ...line,
    "stroke-linejoin": "round",
    "stroke-dasharray": "3 2",
    x: "13",
    y: "13",
    width: "8",
    height: "8",
    rx: "1.5"
  });
  add("path", { ...line, "stroke-linejoin": "round", d: "M5 7l1.5 1.5L9.5 5" });
  parent.appendChild(svg);
}
/** What the select tools need from the map view. */
export interface SelectToolsHost {
  session(): MapSession;
  selection(): TopicSelection;
  noteLoading(): NoteLoading;
  presentation(): PresentationState | null;
  closed(): boolean;
  applySelectionChange(change: SelectionChange): void;
  autoLayout(): void;
}

/** The Drag | Select switch, the S and T keys, and the finish-selection tool. */
export class SelectTools {
  constructor(private readonly host: SelectToolsHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  /** Drag | Select, a two-segment switch beside the zoom buttons. Pressing the segment that is not on is pressing S. */
  renderSelectToggle(zoom: HTMLElement): void {
    const selecting = this.host.selection().state.multiSelectMode;
    zoom.createSpan({ cls: "vam-controls-sep", attr: { "aria-hidden": "true" } });
    const group = zoom.createDiv({
      cls: "vam-select-toggle",
      attr: { role: "group", "aria-label": t("ui.select_toggle") }
    });
    const segment = (on: boolean, text: string, key?: string): void => {
      const button = group.createEl("button", {
        cls: "vam-select-toggle-segment",
        attr: { "aria-pressed": String(on) }
      });
      if (on) button.addClass("is-active");
      button.createSpan({ text });
      if (key) button.createSpan({ cls: "vam-select-toggle-key", text: key });
      button.addEventListener("click", event => {
        event.stopPropagation();
        if (!on) this.toggleSelectMode();
      });
    };
    segment(!selecting, t("ui.select_toggle_drag"));
    segment(selecting, t("ui.select_toggle_select"), "S");
  }
  /** The S key and the Drag | Select switch: topic selection on or off. A map with no cards has nothing to select. */
  toggleSelectMode(): void {
    if (!this.map?.nodes.length) return;
    this.host.applySelectionChange(this.host.selection().toggleMultiSelect());
  }
  /**
   * S switches topic selection, T tidies the whole map. Only a bare letter: not with a modifier, not while composing, not in a
   * text field or the chat, not in a presentation. Returns true when the key was taken.
   */
  onMapLetterKey(event: KeyboardEvent): boolean {
    if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing || event.repeat) return false;
    if (event.key.length !== 1 || !/^[st]$/i.test(event.key)) return false;
    if (this.host.presentation() || this.host.closed() || !this.map || this.host.noteLoading().notesLoading())
      return false;
    if (isEditableTarget(event.target) || (event.target as Element | null)?.closest?.(".vam-map-chat")) return false;
    const select = event.key.toLowerCase() === "s";
    if (select && !this.map.nodes.length) return false;
    event.preventDefault();
    if (select) this.toggleSelectMode();
    else this.host.autoLayout();
    return true;
  }
  /** The one toolbar control: an icon-only button; the name shows as the aria-label tooltip. */
  renderSelectTool(tools: HTMLElement): void {
    const selecting = this.host.selection().state.multiSelectMode;
    // Starting a selection is in the header ⋯ menu; the canvas keeps only the way to finish it.
    if (!this.map?.nodes.length || !selecting) return;
    tools.addClass("vam-tools-mini");
    tools.toggleClass("is-open", selecting);
    const label = selecting ? t("ui.finish_topic_selection") : t("ui.select_topics");
    const integrate = tools.createEl("button", { cls: "vam-tools-select" });
    integrate.setAttr("aria-label", label);
    integrate.setAttr("aria-pressed", String(selecting));
    if (selecting) integrate.addClass("is-active");
    const icon = integrate.createSpan("vam-tools-select-icon");
    icon.setAttr("aria-hidden", "true");
    appendSelectSvg(icon);
    integrate.addEventListener("click", event => {
      event.stopPropagation();
      this.host.applySelectionChange(this.host.selection().toggleMultiSelect());
    });
  }
}

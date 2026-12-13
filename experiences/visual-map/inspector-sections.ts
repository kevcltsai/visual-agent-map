import { t } from "../../i18n";
import { type MapDocument, type MapNode } from "../../map-model";
import {
  HYPOTHESIS_LEANINGS,
  HYPOTHESIS_STRENGTHS,
  type HypothesisLeaning,
  type HypothesisStrength,
  type TopicKind
} from "../../note-values";
import { type Note } from "../../repository";
import { markerLabelKey, markerSymbol, TOPIC_MARKERS, type TopicMarker } from "../../topic-markers";
import { anchorRelationsForTopic } from "./canvas-items";
import { type CardMarks } from "./card-marks";
import { type CardTaskContext } from "./card-task-context";
import { LEANING_LABEL, STRENGTH_LABEL } from "./hypothesis-label";
import { type MapQueue } from "./map-queue";
import { type RelationEditor, type RelationListFocus } from "./relation-editor";
import { type RelationLines } from "./relation-lines";
import { type MapSession } from "./session/map-session";
import { TOPIC_KIND_SHAPES } from "./topic-kind-shape";
import { type UiParts } from "./ui-parts";

/** What the card settings sections need from the map view. */
export interface InspectorSectionsHost {
  session(): MapSession;
  cardContext(): CardTaskContext;
  cardMarks(): CardMarks;
  mapQueue(): MapQueue;
  relationLines(): RelationLines;
  relationEditor(): RelationEditor;
  uiParts(): UiParts;
  argumentVerdictOf(id: string): HypothesisLeaning | undefined;
  markersEditable(node: MapNode): boolean;
  changeTopicMarker(node: MapNode, id: TopicMarker): Promise<void>;
  changeTopicKind(node: MapNode, kind: TopicKind): Promise<void>;
  changeHypothesisLeaning(node: MapNode, leaning: HypothesisLeaning): Promise<void>;
  changeHypothesisStrength(node: MapNode, strength: HypothesisStrength): Promise<void>;
}

/** The structure dialog lists the types in the order of spec section 2 (not TOPIC_KINDS order, which the menus keep). */
const KIND_PICKER_ORDER: readonly TopicKind[] = ["topic", "atomic", "hypothesis", "evidence", "conclusion", "action"];

/** The marker toggles and the type, leaning, strength and relations sections of the card settings panel. */
export class InspectorSections {
  constructor(private readonly host: InspectorSectionsHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get notes(): Map<string, Note> {
    return this.host.session().notes;
  }
  /** The marker toggles of the topic panel: one `aria-pressed` button per marker (done, warning, star), any number on. */
  renderMarkerSection(panel: HTMLElement, node: MapNode): void {
    if (!this.host.markersEditable(node)) return;
    const section = panel.createDiv("vam-inspector-section vam-marker-section");
    section.createEl("strong", { text: t("ui.topic_markers"), cls: "vam-topic-tree-heading vam-section-heading" });
    const group = section.createDiv("vam-topic-markers");
    group.setAttr("role", "group");
    group.setAttr("aria-label", t("ui.topic_markers"));
    const paint = (focusId?: TopicMarker): void => {
      group.empty();
      const active = this.host.cardMarks().markersOf(node.id);
      const box = group.createDiv("vam-choice-group vam-topic-marker-group is-multi");
      for (const id of TOPIC_MARKERS) {
        const choice = this.host.uiParts().button(box, t(markerLabelKey(id)), () => {
          this.host.mapQueue().enqueue(async () => {
            await this.host.changeTopicMarker(node, id);
            paint(id);
          });
        });
        choice.createSpan({ cls: "vam-marker", text: markerSymbol(id), attr: { "aria-hidden": "true" } });
        choice.dataset.marker = id;
        const on = active.includes(id);
        choice.setAttr("aria-pressed", String(on));
        if (on) choice.addClass("is-pressed");
        // Repainting replaced the button; keep the keyboard focus on the one just toggled.
        if (id === focusId) choice.focus();
      }
    };
    paint();
  }
  /**
   * The six-type switch, a hypothesis's leaning and strength, and the relations that start or end at this topic. `part`
   * "strength" draws only the leaning and strength (nothing for another type), "type" everything else; `onKind` runs
   * after the type changed. Returns the repaint.
   */
  renderHypothesisSection(
    panel: HTMLElement,
    node: MapNode,
    close?: () => void,
    part: "all" | "strength" | "type" | "relations" = "all",
    onKind?: () => void
  ): (() => void) | undefined {
    if (!this.host.cardContext().relationsEnabled()) return;
    const section = panel.createDiv(
      part === "relations"
        ? "vam-inspector-section vam-relations-section"
        : "vam-inspector-section vam-hypothesis-section"
    );
    // Card settings fold the relations away, closed, behind "Relations (N)".
    const fold = part === "relations" ? this.host.uiParts().renderDisclosure(section, "") : null;
    const body = (fold?.body ?? section).createDiv("vam-hypothesis-body");
    const relationFocus: RelationListFocus = { editByPair: new Map(), anchorEdit: new Map(), addControl: null };
    const paint = (
      focusStrength = false,
      focusKind = false,
      focusAdd = false,
      focusLeaning?: HypothesisLeaning
    ): void => {
      body.empty();
      const currentKind = this.host.cardContext().topicKindOf(node.id);
      section.hidden = part === "strength" && currentKind !== "hypothesis";
      if (fold) {
        const count =
          (this.map?.topicRelations ?? []).filter(r => r.from === node.id || r.to === node.id).length +
          anchorRelationsForTopic(this.map?.canvasItems ?? [], node.id).length;
        fold.toggle.setText(t("ui.relations_count_0", String(count)));
      }
      if (part === "all" || part === "type") {
        body.createEl("strong", { text: t("ui.topic_type"), cls: "vam-topic-tree-heading vam-section-heading" });
        const kinds = body.createDiv("vam-topic-kinds vam-choice-group");
        kinds.setAttr("role", "group");
        kinds.setAttr("aria-label", t("ui.topic_type"));
        for (const option of KIND_PICKER_ORDER) {
          const choice = this.host.uiParts().button(kinds, t(TOPIC_KIND_SHAPES[option].labelKey), () => {
            if (option === currentKind) return;
            this.host.mapQueue().enqueue(async () => {
              await this.host.changeTopicKind(node, option);
              paint(false, true);
              onKind?.();
            });
          });
          this.host.relationLines().kindSwatch(choice, option);
          choice.setAttr("aria-pressed", String(option === currentKind));
          if (option === currentKind) {
            choice.addClass("is-pressed");
            // Repainting replaced the pressed button; keep the keyboard focus on the one now pressed.
            if (focusKind) choice.focus();
          }
        }
      }
      if (currentKind === "hypothesis" && (part === "all" || part === "strength")) {
        const current = this.notes.get(node.id)?.hypothesisStrength ?? "none",
          currentLeaning =
            this.host.argumentVerdictOf(node.id) ?? this.notes.get(node.id)?.hypothesisLeaning ?? "undecided";
        body.createEl("strong", {
          text: t("ui.hypothesis_leaning"),
          cls: "vam-topic-tree-heading vam-section-heading"
        });
        const leanings = body.createDiv("vam-hypothesis-leanings vam-choice-group");
        leanings.setAttr("role", "group");
        leanings.setAttr("aria-label", t("ui.hypothesis_leaning"));
        for (const option of HYPOTHESIS_LEANINGS) {
          const choice = this.host.uiParts().button(leanings, t(LEANING_LABEL[option]), () => {
            if (option === currentLeaning) return;
            this.host.mapQueue().enqueue(async () => {
              await this.host.changeHypothesisLeaning(node, option);
              paint(false, false, false, option);
            });
          });
          choice.setAttr("aria-pressed", String(option === currentLeaning));
          if (option === currentLeaning) {
            choice.addClass("is-pressed");
            // Repainting replaced the pressed button; keep the keyboard focus on the one now pressed.
            if (focusLeaning === option) choice.focus();
          }
        }
        body.createEl("strong", {
          text: t("ui.hypothesis_strength"),
          cls: "vam-topic-tree-heading vam-section-heading"
        });
        const group = body.createDiv("vam-hypothesis-strengths vam-choice-group");
        group.setAttr("role", "group");
        group.setAttr("aria-label", t("ui.hypothesis_strength"));
        for (const option of HYPOTHESIS_STRENGTHS) {
          // With a leaning, strength is at least weak: "none" stays visible but disabled, with the reason.
          const blocked = option === "none" && currentLeaning !== "undecided";
          const choice = this.host.uiParts().button(group, t(STRENGTH_LABEL[option]), () => {
            if (blocked || option === current) return;
            this.host.mapQueue().enqueue(async () => {
              await this.host.changeHypothesisStrength(node, option);
              paint(true);
            });
          });
          choice.setAttr("aria-pressed", String(option === current));
          if (blocked) {
            choice.setAttr("aria-disabled", "true");
            choice.addClass("is-disabled");
            choice.setAttr("aria-description", t("ui.hypothesis_none_disabled"));
            choice.setAttr("title", t("ui.hypothesis_none_disabled"));
          }
          if (option === current) {
            choice.addClass("is-pressed");
            // Repainting replaced the pressed button; keep the keyboard focus on the one now pressed.
            if (focusStrength) choice.focus();
          }
        }
      }
      if (part === "all" || part === "relations")
        this.host.relationEditor().renderList(
          body,
          node,
          relationFocus,
          () => paint(),
          () => paint(false, false, true),
          focusAdd,
          close
        );
    };
    paint();
    return () => paint();
  }
}

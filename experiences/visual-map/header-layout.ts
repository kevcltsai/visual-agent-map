import { t } from "../../i18n";
import { type MapDocument } from "../../map-model";
import { type BookStart } from "./book-start";
import { type MapQueue } from "./map-queue";
import { type MapSearchControl } from "./map-search-control";
import { type MapSourcesControl } from "./map-sources-control";
import { type ResearchAllControl } from "./research-all-control";
import { researchAllMenu, type ResearchAllRuns } from "./research-all";
import { type ResearchBar } from "./research-bar";
import { type RunAvailability } from "./run-availability";
import { type MapSession } from "./session/map-session";
import { type TreeProofControl } from "./tree-proof-control";

/** Under this pane width the header keeps only the title, undo and ⋯ (the rest moves into ⋯). */
const HEADER_NARROW_WIDTH = 480;

/** One entry a narrow header moves into ⋯ (see narrowHeaderItems). */
export interface MapActionItem {
  title: string;
  icon: string;
  action: () => void;
  disabled?: boolean;
  checked?: boolean;
}

/** What the header layout needs from the map view. */
export interface HeaderLayoutHost {
  session(): MapSession;
  contentEl(): HTMLElement;
  mapSourcesControl(): MapSourcesControl;
  mapFind(): MapSearchControl;
  mapQueue(): MapQueue;
  bookStart(): BookStart;
  researchAllRuns(): ResearchAllRuns;
  runAvailability(): RunAvailability;
  researchAll(): ResearchAllControl;
  researchBar(): ResearchBar;
  treeProof(): TreeProofControl;
  travel(redo: boolean): Promise<void>;
  openExportMenu(event: MouseEvent): void;
}

/** The header's data sources button, and what a narrow header moves into ⋯. */
export class HeaderLayout {
  constructor(private readonly host: HeaderLayoutHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  /** The data sources button (and the panel hanging under it); an empty map and an old AIM map have none. */
  renderHeaderSources(parent: HTMLElement): void {
    if (!this.map || this.map.aim || !this.map.nodes.length) return;
    // The wrapper stays in a narrow header (only its button hides), so the panel opened from ⋯ still has its place.
    this.host.mapSourcesControl().renderMapSourcesControl(parent.createDiv("vam-header-sources"));
  }
  headerNarrow(): boolean {
    return !!this.host.contentEl()?.hasClass?.("is-header-narrow");
  }
  /** A pane under HEADER_NARROW_WIDTH keeps title, undo and ⋯ in the header; a hidden pane (width 0) keeps its state. */
  syncHeaderNarrow(): void {
    const width = this.host.contentEl()?.getBoundingClientRect?.().width ?? 0;
    if (width > 0) this.host.contentEl().toggleClass("is-header-narrow", width < HEADER_NARROW_WIDTH);
  }
  /** What a narrow header hid, in header order, for the top of ⋯. Entries act as their buttons do. */
  narrowHeaderItems(header: HTMLElement, event: MouseEvent): MapActionItem[] {
    const items: MapActionItem[] = [];
    const sources = header.querySelector<HTMLButtonElement>(".vam-sources-button");
    if (sources) items.push({ title: t("ui.map_sources_button"), icon: "files", action: () => sources.click() });
    items.push({
      title: t("ui.command_map_search"),
      icon: "search",
      action: () => this.host.mapFind().openMapSearch()
    });
    items.push({
      title: t("ui.redo"),
      icon: "redo-2",
      disabled: !this.host.session().history.canRedo,
      action: () => this.host.mapQueue().enqueue(() => this.host.travel(true))
    });
    items.push({
      title: t("ui.book_button"),
      icon: "book-open",
      action: () => void this.host.bookStart().startBookPipelineFromUi()
    });
    items.push({ title: t("ui.export_or_share_map"), icon: "share-2", action: () => this.host.openExportMenu(event) });
    // 全部研究 hides with the header: its choices go straight into ⋯ (no second menu).
    const runs = !!header.querySelector(".vam-research-all");
    // A tree that shows a tab is not researched: only 全部改寫 is offered.

    const rewrites = this.host.researchBar().rewrites();
    const researches = runs && !rewrites;
    if (runs)
      for (const entry of researchAllMenu(
        this.host.researchAllRuns().isRunning(this.host.runAvailability().researchAllKey())
      ))
        items.push(
          entry.kind === "stop"
            ? {
                title: this.host.researchBar().runLabel(true),
                icon: "square",
                action: () => this.host.researchAll().stopResearchAll()
              }
            : rewrites
              ? {
                  title: this.host.researchBar().runLabel(false),
                  icon: "pen-line",
                  action: () => void this.host.treeProof().rewritePlain()
                }
              : {
                  title: t("ui.research_all"),
                  icon: "flask-conical",
                  action: () =>
                    this.host
                      .researchBar()
                      .pressResearchAll(header.querySelector<HTMLElement>(".vam-map-actions-button") ?? header)
                }
        );
    if (
      researches &&
      this.host.researchAll().zonesAllowed() &&
      !this.host.treeProof().proofRuns.isRunning(this.host.researchAll().treeProofKey())
    )
      items.push({
        title: this.host.treeProof().treeProofLabel(),
        icon: "check-check",
        action: () =>
          this.host
            .researchBar()
            .pressResearchAll(header.querySelector<HTMLElement>(".vam-map-actions-button") ?? header, true)
      });
    if (researches && !this.host.researchBar().researchAllRunning())
      for (const level of this.host
        .researchBar()
        .levelItems(header.querySelector<HTMLElement>(".vam-map-actions-button") ?? header))
        items.push({ title: level.title, icon: level.icon, action: level.run });
    if (researches && this.host.researchAll().zonesAllowed() && !this.host.researchBar().researchAllRunning())
      items.push({
        title: t("ui.research_all_again"),
        icon: "refresh-cw",
        action: () =>
          this.host
            .researchBar()
            .pressResearchAll(header.querySelector<HTMLElement>(".vam-map-actions-button") ?? header, false, true)
      });
    // The research switches, which a wide header has under the arrow beside 全部研究.
    if (researches)
      for (const entry of this.host.researchBar().switchItems())
        items.push({
          title: entry.title,
          icon: entry.icon,
          checked: entry.checked,
          disabled: entry.disabled,
          action: entry.toggle
        });
    if (researches) {
      const { title, icon, run } = this.host.researchBar().summaryMaxItem();
      items.push({ title, icon, action: run });
    }
    const reader = header.querySelector<HTMLButtonElement>(".vam-reader-toggle");
    if (reader)
      items.push({
        title: t("ui.reader_toggle"),
        icon: "panel-right",
        checked: reader.getAttr("aria-pressed") === "true",
        action: () => reader.click()
      });
    return items;
  }
}

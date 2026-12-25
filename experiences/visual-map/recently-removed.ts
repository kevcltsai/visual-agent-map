import { type App, Notice, setIcon, type TFile } from "obsidian";
import { getUiLanguage, t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import { CARD_WIDTH } from "../../map-graph";
import { clone, type MapDocument, type MapNode } from "../../map-model";
import { DEFAULT_CARD_HEIGHT, layoutOf } from "../../map-layout";
import { type MapCamera } from "./map-camera";
import { type MapCanvas } from "./map-canvas";
import { type MapLayout } from "./map-layout";
import { type MapQueue } from "./map-queue";
import { type MapWrite } from "./map-write";
import {
  closedGapOf,
  putBranchBack,
  type PutBack,
  readRemovedBranches,
  type RemovedBranchRecord
} from "./removed-branches";
import { type RunAvailability } from "./run-availability";
import { type MapSession } from "./session/map-session";
import { type TopicSelection } from "./topic-selection";

/** What the list of removed branches needs from the map view. */
export interface RecentlyRemovedHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  runAvailability(): RunAvailability;
  mapWrite(): MapWrite;
  mapLayout(): MapLayout;
  mapCanvas(): MapCanvas;
  mapCamera(): MapCamera;
  mapQueue(): MapQueue;
  selection(): TopicSelection;
  /** True when one of these cards stands on a tab (a tab changes no tree); it says so. */
  offTab(ids: readonly string[]): boolean;
}
/** One branch in the list, with the map as it would be after putting it back. */
interface Row {
  record: RemovedBranchRecord;
  after: MapDocument;
  back: PutBack;
}

const today = (date: Date): number => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
/** "Today 20:41", "Yesterday 15:20", or the date and the time. */
export function removedAt(at: string, now = new Date()): string {
  const date = new Date(at),
    locale = getUiLanguage();
  if (Number.isNaN(date.getTime())) return "";
  const days = Math.round((today(date) - today(now)) / 86_400_000);
  const day =
    days === 0 || days === -1
      ? new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(days, "day")
      : date.toLocaleDateString(locale, {
          month: "short",
          day: "numeric",
          ...(date.getFullYear() !== now.getFullYear() && { year: "numeric" })
        });
  return `${day} ${date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hour12: false })}`;
}

/** The ▾ beside Undo: the branches taken off this map. Pointing at one draws where it would go; one press puts it back whole. */
export class RecentlyRemoved {
  private button: HTMLElement | null = null;
  private list: HTMLElement | null = null;
  private preview: HTMLElement | null = null;
  /** The button of the row that is drawn on the map now. */
  private shown: HTMLElement | null = null;
  private stopOutside: (() => void) | null = null;
  constructor(private readonly host: RecentlyRemovedHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get path(): string {
    return this.host.session().path;
  }
  private get app(): App {
    return this.host.plugin().app;
  }
  /** Draws the ▾. A repaint draws a new one, so an open list opens again. */
  render(parent: HTMLElement, openOthers: (files: TFile[]) => void): void {
    const open = !!this.list;
    this.close();
    const anchor = parent.createDiv("vam-recent-anchor");
    const button = (this.button = anchor.createEl("button", {
      cls: "clickable-icon vam-icon-button vam-recent-button",
      attr: {
        type: "button",
        "aria-label": t("ui.recently_removed"),
        "aria-haspopup": "dialog",
        "aria-expanded": "false"
      }
    }));
    button.dataset.icon = "chevron-down";
    setIcon(button, "chevron-down");
    const show = (): void => void this.open(anchor, openOthers);
    button.addEventListener("click", event => {
      event.stopPropagation();
      if (this.list) this.close();
      else show();
    });
    if (open) show();
  }
  /** `refocus`: the focus goes back to the ▾ (Escape). */
  close(refocus = false): void {
    this.stopOutside?.();
    this.stopOutside = null;
    this.hidePreview();
    this.shown = null;
    this.list?.remove();
    this.list = null;
    this.button?.setAttr("aria-expanded", "false");
    if (refocus) this.button?.focus();
  }
  private async open(anchor: HTMLElement, openOthers: (files: TFile[]) => void): Promise<void> {
    const list = (this.list = anchor.createDiv({
      cls: "vam-recent-list",
      attr: { role: "dialog", "aria-label": t("ui.recently_removed") }
    }));
    this.button?.setAttr("aria-expanded", "true");
    list.createDiv({ cls: "vam-recent-title", text: t("ui.recently_removed") });
    list.addEventListener("keydown", event => {
      event.stopPropagation();
      if (event.key === "Escape") this.close(true);
    });
    const outside = (event: Event): void => {
      if (!anchor.contains(event.target as Node | null)) this.close();
    };
    const doc = anchor.ownerDocument;
    doc.addEventListener("pointerdown", outside, true);
    this.stopOutside = () => doc.removeEventListener("pointerdown", outside, true);
    const { rows, others } = await this.read();
    if (this.list !== list) return;
    for (const row of rows) this.renderRow(list, row);
    if (others.length) {
      const el = list.createDiv("vam-recent-row is-others");
      const said = others.length === 1 ? t("ui.removed_others_one") : t("ui.removed_others_0", others.length);
      el.createDiv({ cls: "vam-recent-text vam-recent-detail", text: said });
      el.createEl("button", { text: t("ui.removed_others_open"), attr: { type: "button" } }).addEventListener(
        "click",
        () => {
          this.close();
          openOthers(others);
        }
      );
    } else if (!rows.length) list.createDiv({ cls: "vam-recent-detail is-empty", text: t("ui.recently_removed_none") });
    // It hangs from the arrow to the left; in a narrow pane that would cut its first words off.
    const cut =
      (anchor.closest(".vam-view")?.getBoundingClientRect().left ?? 0) + 8 - list.getBoundingClientRect().left;
    if (cut > 0) list.style.right = `${-cut}px`;
    list.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
  }
  /** The branches that can go back, and the notes in Unassigned that belong to none of them. */
  private async read(): Promise<{ rows: Row[]; others: TFile[] }> {
    const map = this.map;
    if (!map) return { rows: [], others: [] };
    const files = await this.host.plugin().repo.collectionFiles(this.path, "Unassigned");
    const pathOf = this.finder(files);
    const taken = new Set<string>(),
      rows: Row[] = [];
    for (const record of readRemovedBranches(map)) {
      const after = clone(map);
      const back = this.putBackIn(after, record, pathOf);
      if (!back) continue;
      rows.push({ record, after, back });
      for (const { node } of record.cards) taken.add(pathOf(node) ?? "");
    }
    return { rows, others: files.filter(file => !taken.has(file.path)) };
  }
  /** Where a card's note waits: told by the card id in the note, because its file may have been renamed since. */
  private finder(files: readonly TFile[]): (node: MapNode) => string | undefined {
    const byCard = new Map<string, string>();
    for (const file of files) {
      const id: unknown = this.app.metadataCache.getFileCache(file)?.frontmatter?.["node-id"];
      if (typeof id === "string" && !byCard.has(id)) byCard.set(id, file.path);
    }
    return node => byCard.get(node.id);
  }
  /** Puts the branch in `map` and makes room for it: at its old place when its card above is still there, else laid out under the next one. */
  private putBackIn(
    map: MapDocument,
    record: RemovedBranchRecord,
    pathOf: (node: MapNode) => string | undefined
  ): PutBack | null {
    const layout = this.host.mapLayout();
    // Its place among its siblings is told by the order they have on screen now.
    map.nodes = layout.onScreenSiblingOrder(map);
    const back = putBranchBack(map, record, pathOf);
    if (!back) return null;
    const ids = new Set(back.ids);
    if (!layout.placesLocally(map)) layout.arrangeAll(map);
    else if (!back.atHome && back.parentId) layout.arrangeBranch(map, back.parentId, ids, undefined, undefined, true);
    else {
      const siblings = (nodes: readonly MapNode[]): string =>
        nodes
          .filter(node => node.parentId === back.parentId)
          .map(node => node.id)
          .join();
      const wanted = siblings(map.nodes);
      const closed = closedGapOf(record);
      if (closed && back.parentId)
        layout.reopen(map, back.ids[0], closed, id =>
          record.before.includes(id) ? true : record.after.includes(id) ? false : undefined
        );
      layout.pushFrom(map, ids);
      if (back.parentId && siblings(layout.onScreenSiblingOrder(map, back.parentId)) !== wanted)
        layout.arrangeBranch(map, back.parentId, ids, undefined, undefined, true);
    }
    return back;
  }
  private renderRow(list: HTMLElement, row: Row): void {
    const { record, back } = row;
    const el = list.createDiv("vam-recent-row");
    const text = el.createDiv("vam-recent-text");
    text.createDiv({ cls: "vam-recent-name", text: record.cards[0].title });
    const count = back.ids.length;
    text.createDiv({
      cls: "vam-recent-detail",
      text: [
        count === 1 ? t("ui.removed_one_card") : t("ui.removed_cards_0", count),
        removedAt(record.at),
        this.placeOf(row)
      ].join(t("ui.removed_detail_join"))
    });
    for (const change of this.differences(row)) text.createDiv({ cls: "vam-recent-detail", text: change });
    const button = el.createEl("button", { text: t("ui.add_to_mind_map"), attr: { type: "button" } });
    button.addEventListener("click", () => {
      this.close();
      this.host.mapQueue().enqueue(() => this.putBack(record.id));
    });
    // The row last pointed at or reached with the keyboard is the one drawn, until another is or the list closes.
    const show = (): void => {
      this.shown?.removeClass("mod-cta");
      this.shown = button;
      button.addClass("mod-cta");
      this.showPreview(row);
    };
    el.addEventListener("pointerenter", show);
    button.addEventListener("focus", show);
  }
  /** Where it hung, or where it will hang when that card is gone. */
  private placeOf({ record, back }: Row): string {
    if (back.atHome)
      return back.parentId ? t("ui.removed_from_under_0", record.under[0].title) : t("ui.removed_own_tree");
    const next = record.under.find(card => card.id === back.parentId);
    return next ? t("ui.removed_goes_under_0", next.title) : t("ui.removed_goes_alone");
  }
  /** What can not come back, said before the press. */
  private differences({ back }: Row): string[] {
    const said: string[] = [],
      { missing, lostRelations } = back;
    const names = missing.slice(0, 3).join(t("ui.list_separator")) + (missing.length > 3 ? "…" : "");
    if (missing.length) said.push(t("ui.removed_missing_0_1", missing.length, names));
    if (lostRelations) said.push(t("ui.removed_lost_relations_0", lostRelations));
    return said;
  }
  /** One undo step: the notes come back from Unassigned, the cards, relations and brackets go where they were. */
  async putBack(recordId: string): Promise<void> {
    const map = this.map;
    const record = map && readRemovedBranches(map).find(item => item.id === recordId);
    if (!map || !record) return;
    const { repo } = this.host.plugin();
    const pathOf = this.finder(await repo.collectionFiles(this.path, "Unassigned"));
    const planned = this.putBackIn(clone(map), record, pathOf);
    if (!planned) return;
    const { parentId } = planned,
      above = parentId ? [parentId] : [];
    if (this.host.offTab(above)) return;
    const runs = this.host.runAvailability();
    if (parentId && runs.bookLock([parentId]).structure) {
      new Notice(t("ui.outline_move_readonly"));
      return;
    }
    if (!runs.mergeUnlocked(above)) return;
    const viewport = clone(map.viewport),
      back = new Set(planned.ids);
    const tx = this.host.mapWrite().beginMapTransaction();
    for (const { node } of record.cards) {
      const path = back.has(node.id) ? pathOf(node) : undefined;
      if (path) tx.unpark(path, repo.topicFolder(this.path, "Notes"), map.id, map.id);
    }
    const entry = await tx
      .editMap(this.path, (saved, resolve) => {
        // Map.md on disk may hold an older viewport: the edit starts from the one on screen.
        saved.viewport = viewport;
        this.putBackIn(saved, record, node => {
          const path = back.has(node.id) ? pathOf(node) : undefined;
          return path && resolve(path);
        });
      })
      .commit();
    const [top] = planned.ids;
    this.host.selection().setSelected(top);
    this.host.session().history.push(entry);
    await this.host.mapWrite().refreshAfterSavedChange();
    this.host.mapCamera().showCard(top);
  }
  private hidePreview(): void {
    this.preview?.remove();
    this.preview = null;
  }
  /** Dashed cards and lines where the branch would stand. */
  private showPreview({ after, back }: Row): void {
    this.hidePreview();
    const canvas = this.host.mapCanvas(),
      stage = canvas.stageEl;
    // 逐層看 lays the tree out itself: the places of the map would be wrong there, and the row says where it goes.
    if (!stage || (back.parentId && this.host.mapCamera().inLevels(back.parentId))) return;
    const preview = (this.preview = stage.createDiv({ cls: "vam-put-back-preview", attr: { "aria-hidden": "true" } }));
    const ids = new Set(back.ids);
    const nodes = new Map(after.nodes.map(node => [node.id, node]));
    const box = (node: MapNode): { x: number; y: number; w: number; h: number } => ({
      x: node.x,
      y: node.y,
      w: node.width ?? CARD_WIDTH,
      h: this.host.mapLayout().cardHeightOf(node.id) ?? node.height ?? DEFAULT_CARD_HEIGHT
    });
    const vertical = ["down", "up"].includes(layoutOf(after).direction);
    const lines = preview.createSvg("svg", { cls: "vam-put-back-lines" });
    const titles = new Map(readRemovedBranches(this.map ?? after).flatMap(r => r.cards.map(c => [c.node.id, c.title])));
    for (const node of after.nodes) {
      if (!ids.has(node.id)) continue;
      const at = box(node);
      const card = preview.createDiv({ cls: "vam-put-back-card", text: titles.get(node.id) ?? "" });
      Object.assign(card.style, { left: `${at.x}px`, top: `${at.y}px`, width: `${at.w}px`, height: `${at.h}px` });
      const parent = nodes.get(node.parentId ?? "");
      if (!parent) continue;
      const from = box(parent);
      const [a, b] = [from, at].map(item => ({ x: item.x + item.w / 2, y: item.y + item.h / 2 }));
      const side = Math.sign(vertical ? b.y - a.y : b.x - a.x) || 1;
      if (vertical) {
        a.y += (side * from.h) / 2;
        b.y -= (side * at.h) / 2;
      } else {
        a.x += (side * from.w) / 2;
        b.x -= (side * at.w) / 2;
      }
      const middle = vertical ? (a.y + b.y) / 2 : (a.x + b.x) / 2;
      const bend = vertical ? `${a.x},${middle} ${b.x},${middle}` : `${middle},${a.y} ${middle},${b.y}`;
      lines.createSvg("path", { attr: { d: `M${a.x},${a.y} C${bend} ${b.x},${b.y}` } });
    }
  }
}

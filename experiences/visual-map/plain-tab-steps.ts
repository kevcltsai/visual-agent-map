// What changes the stored tabs of a map: new settings and a deletion, each one undo step. A tab of a tree is one place; a tone of a
// picture can be several (core/plain-language/picture-tabs.ts), which change together.
import { movedPaths } from "../../core/moved-paths";
import { t } from "../../i18n";
import type { MapDocument, MapNode } from "../../map-model";
import { Notice } from "obsidian";
import type { Repository } from "../../repository";
import { PLAIN_TABS_MAX, putPlainTabs, storedPlainTabs, type PlainTab } from "../../core/plain-language/tabs";
import { changeTone, type TonePlace } from "../../core/plain-language/picture-tabs";
import type { PlainViewHost } from "./plain-view";

/** One stored tab, with the cards whose notes may hold its texts. */
export interface TabTarget extends TonePlace {
  cards(): MapNode[];
  /** At most {@link PLAIN_TABS_MAX} are read under this key: a tab brought back may not push out another. */
  capped: boolean;
}
export interface TabStepsHost extends Pick<
  PlainViewHost,
  "session" | "mapWrite" | "vault" | "removeTexts" | "render" | "mutate"
> {
  /** A notice with an Undo button that stays for a while. */
  offerUndo(message: string, undo: () => Promise<void>): void;
}
/** What the view that shows the tabs does around a deletion. */
export interface DeletionShown {
  /** Before anything changes. */
  before(): void;
  /** The tab is gone and the map is drawn. */
  gone(): void;
  /** The tab is back (also when it could not be deleted): it shows again where it did. */
  back(): Promise<void>;
}

const leftOut = (names: readonly string[]): string =>
  t("ui.plain_tab_texts_left_0", names.join(t("ui.list_separator")));

export class PlainTabSteps {
  constructor(private readonly host: TabStepsHost) {}
  private get stored(): unknown {
    return this.host.session().map?.plainTabs;
  }
  private find({ owner, tabId }: TonePlace): PlainTab | undefined {
    return storedPlainTabs(this.stored, owner).find(tab => tab.id === tabId);
  }
  async write(change: (stored: unknown) => unknown): Promise<void> {
    await this.host.mapWrite().mapChange(map => {
      map.plainTabs = change(map.plainTabs);
    }, false);
  }
  /** Saves the tabs without a step to take back: nothing the user sees changed, or its step comes with the texts. In the write queue only. */
  private async unseen(change: (stored: unknown) => unknown): Promise<void> {
    const { history } = this.host.session();
    const top = history.undoEntry;
    await this.write(change);
    const own = history.undoEntry;
    if (own && own !== top) history.remove(own);
  }
  /** The same, through the write queue (see {@link step}). */
  quiet(change: (stored: unknown) => unknown): Promise<void> {
    return this.host.mutate(() => this.unseen(change));
  }
  /**
   * Saves the tabs as a step of the map's history, named `label`; `change` gives null when there is nothing to do any more. Through the
   * write queue: Map.md written outside it is an outside edit, which clears every undo and redo step of the map.
   */
  step(change: (stored: unknown) => { to: unknown } | null, label: string): Promise<void> {
    return this.host.mutate(async () => {
      const next = change(this.stored);
      if (!next) return;
      const { history } = this.host.session();
      const top = history.undoEntry;
      await this.write(() => next.to);
      const own = history.undoEntry;
      if (own && own !== top) own.label = label;
    });
  }

  /** Saves a tab's name and tone; what is written stays as it is. */
  async edit(places: readonly TonePlace[], draft: Omit<PlainTab, "id">): Promise<void> {
    const before = places.flatMap(place => {
      const tab = this.find(place);
      return tab ? [{ place, tab }] : [];
    });
    if (!before.length) return;
    await this.step(stored => {
      const there = before.filter(({ place }) => this.find(place));
      return there.length ? { to: there.reduce((now, { place }) => changeTone(now, place, draft), stored) } : null;
    }, t("ui.plain_menu_settings"));
    this.host.render();
    this.host.offerUndo(t("ui.plain_tab_saved_0", draft.name), async () => {
      const there = before.filter(({ place }) => this.find(place));
      if (!there.length) return;
      await this.write(stored => there.reduce((now, { place, tab }) => changeTone(now, place, tab), stored));
      this.host.render();
    });
  }

  /**
   * Deletes a tab with everything it has in the notes (each backed up first; one that cannot be leaves the tab as it was), as one
   * undo step. The Undo of the notice brings back the tab and its texts, the user's own ones too.
   */
  async takeOut(places: readonly TabTarget[], shown: DeletionShown): Promise<void> {
    const targets = places.flatMap(place => {
      const tabs = storedPlainTabs(this.stored, place.owner);
      const at = tabs.findIndex(tab => tab.id === place.tabId);
      return at < 0 ? [] : [{ ...place, at, tab: tabs[at] }];
    });
    if (!targets.length) return;
    const { name } = targets[0].tab;
    shown.before();
    const cards = targets.map(target => target.cards());
    const { path: opened, history } = this.host.session();
    const file = this.host.vault().getAbstractFileByPath(opened);
    const write = this.host.mapWrite();
    // Every later change goes to the map it was deleted in: another one may be open by then, or this one renamed.
    const path = (): string => file?.path ?? opened;
    const change = (to: (stored: unknown) => unknown, scope?: Repository): Promise<void> =>
      write.changeStored(path(), (map: MapDocument) => void (map.plainTabs = to(map.plainTabs)), scope);
    const others = (stored: unknown): unknown => targets.reduce((now, target) => changeTone(now, target, null), stored);
    const putTabs = (scope?: Repository): Promise<void> =>
      change(
        stored =>
          targets.reduce((now, { owner, tabId, at, tab, capped }) => {
            const list = storedPlainTabs(now, owner);
            if (list.some(item => item.id === tabId)) return now;
            if (capped && list.length >= PLAIN_TABS_MAX) throw new Error(t("ui.plain_tab_limit"));
            return putPlainTabs(now, owner, [...list.slice(0, at), tab, ...list.slice(at)]);
          }, stored),
        scope
      );
    /** Out of the notes of every place, or out of none. */
    const takeTexts = async (): Promise<{ restore?: () => Promise<string[]>; left: string[] }> => {
      const done: Array<() => Promise<string[]>> = [];
      const restore = async (): Promise<string[]> => {
        const left: string[] = [];
        for (const back of done) left.push(...(await back()));
        return left;
      };
      for (const [i, { tabId }] of targets.entries()) {
        const taken = await this.host.removeTexts(cards[i], tabId);
        if (!taken.restore) return { left: [...taken.left, ...(await restore())] };
        done.push(taken.restore);
      }
      return { restore, left: [] };
    };
    const notDeleted = (left: string[]): string =>
      left.length ? leftOut(left) : t("ui.plain_tab_not_deleted_0", name);

    // First the tab, so that a run that still writes it leaves the notes alone.
    await this.unseen(others);
    let taken = await takeTexts();
    if (!taken.restore) {
      await putTabs();
      await shown.back();
      this.host.render();
      return void new Notice(notDeleted(taken.left));
    }
    const erase = async (scope?: Repository): Promise<void> => {
      await change(others, scope);
      const again = await takeTexts();
      if (!again.restore) {
        await putTabs(scope);
        throw new Error(notDeleted(again.left));
      }
      taken = again;
    };
    const bring = async (scope?: Repository): Promise<string[]> => {
      await putTabs(scope);
      return (await taken.restore?.()) ?? [];
    };
    const step = {
      label: t("ui.plain_menu_delete"),
      skipped: [] as string[],
      onBookSave: "keep" as const,
      undo: async (scope?: Repository) => void (step.skipped = await bring(scope)),
      redo: async (scope?: Repository) => {
        step.skipped = [];
        await erase(scope);
      }
    };
    history.pushSolo(step);
    this.host.render();
    shown.gone();
    this.host.offerUndo(t("ui.plain_tab_deleted_0", name), async () => {
      const here = movedPaths.same(this.host.session().path, path());
      if (here && targets.every(target => this.find(target))) return;
      const left = await bring();
      if (left.length) new Notice(leftOut(left));
      if (!here) return;
      const back = {
        label: t("ui.undo"),
        skipped: [] as string[],
        onBookSave: "keep" as const,
        undo: step.redo,
        redo: async (scope?: Repository) => void (back.skipped = await bring(scope))
      };
      history.pushSolo(back);
      await shown.back();
      this.host.render();
    });
  }
}

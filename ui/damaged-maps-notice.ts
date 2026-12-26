import type { Notice } from "obsidian";
import { getUiLanguage, t } from "../i18n";
import { backgroundResultNotice } from "./background-run";

interface DamagedMap {
  title: string;
  /** When the text it can be put back to was the map's text. */
  savedAt: number;
}

/** How many maps the one notice for several names. */
const NAMED = 3;

/**
 * The one notice for all damaged map files, with one button that puts all of them back. A map leaves it when its file is fine
 * again. Clicked away, it says nothing more about those maps until {@link again}.
 */
export class DamagedMapsNotice {
  private readonly shown = new Map<string, DamagedMap>();
  private readonly aside = new Set<string>();
  private notice: Notice | null = null;

  constructor(private readonly restore: (paths: string[]) => void) {}

  offer(path: string, map: DamagedMap): void {
    if (this.knows(path)) return;
    this.shown.set(path, map);
    this.show();
  }
  /** Whether the user was told about this map already. */
  knows(path: string): boolean {
    this.noteClosed();
    return this.shown.has(path) || this.aside.has(path);
  }
  /** The map may be offered once more though its offer was clicked away. */
  again(path: string): void {
    this.noteClosed();
    this.aside.delete(path);
  }
  /** The file is fine, moved or gone: nothing to put back. */
  drop(path: string): void {
    this.noteClosed();
    this.aside.delete(path);
    if (this.shown.delete(path)) this.show();
  }
  close(): void {
    this.notice?.hide();
    this.notice = null;
  }

  private noteClosed(): void {
    if (this.notice?.containerEl?.isConnected !== false) return;
    this.notice = null;
    for (const path of this.shown.keys()) this.aside.add(path);
    this.shown.clear();
  }
  private show(): void {
    this.close();
    const maps = [...this.shown.values()];
    if (!maps.length) return;
    const [{ title, savedAt }] = maps;
    const names = maps.slice(0, NAMED).map(map => map.title);
    const message =
      maps.length === 1
        ? t("ui.map_rescue_offer_0_1", title, new Date(savedAt).toLocaleString(getUiLanguage()))
        : t(
            "ui.map_rescue_offers_0_1",
            maps.length,
            names.join(t("ui.list_separator")) + (maps.length > NAMED ? "…" : "")
          );
    this.notice = backgroundResultNotice(
      message,
      {
        label: t(maps.length === 1 ? "ui.map_rescue_do" : "ui.map_rescue_do_all"),
        open: () => {
          const paths = [...this.shown.keys()];
          this.shown.clear();
          this.notice = null;
          this.restore(paths);
        }
      },
      0
    );
  }
}

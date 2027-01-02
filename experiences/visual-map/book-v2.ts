// A book made by the retired v2 engine (owner 2026-12-04: picture books are back on the old engine). The old engine never
// writes to one: the bar says so and offers only "Give up", which drops the map's v2 `bookPipeline` key and moves the sidecar
// into the map's Archive folder. No note body, frontmatter or callout is touched.
import { t } from "../../i18n";
import { runBox } from "./run-box";
import type { MapDocument } from "../../map-model";
import { isV2Pipeline, v2BookSidecarPath } from "../../core/book-pipeline/model";

export interface BookV2GiveUpPorts {
  readMap(path: string): Promise<MapDocument>;
  updateMap(path: string, change: (map: MapDocument) => void): Promise<unknown>;
  exists(path: string): boolean;
  /** Creates the folder (and its parents) when missing. */
  folder(path: string): Promise<void>;
  /** Vault rename: the file moves, nothing is deleted. */
  rename(from: string, to: string): Promise<void>;
  now(): Date;
}

/** Gives up a v2 book: the map's v2 key goes (re-checked inside the write), the sidecar moves to `Archive/book-data-v2-<time>.json`. */
export async function giveUpV2Book(ports: BookV2GiveUpPorts, mapPath: string): Promise<void> {
  // A map without the key is not rewritten at all.
  if (isV2Pipeline((await ports.readMap(mapPath)).bookPipeline))
    await ports.updateMap(mapPath, map => {
      if (isV2Pipeline(map.bookPipeline)) delete map.bookPipeline;
    });
  const sidecar = v2BookSidecarPath(mapPath);
  if (!ports.exists(sidecar)) return;
  const folder = mapPath.split("/").slice(0, -1).join("/");
  const archive = folder ? `${folder}/Archive` : "Archive";
  await ports.folder(archive);
  const stamp = ports
    .now()
    .toISOString()
    .replace(/\.\d+Z$/, "")
    .replace(/[-:]/g, "")
    .replace("T", "-");
  let target = `${archive}/book-data-v2-${stamp}.json`;
  for (let n = 2; ports.exists(target); n++) target = `${archive}/book-data-v2-${stamp}-${n}.json`;
  await ports.rename(sidecar, target);
}

/** The bar a v2 book gets instead of the book bar: one sentence and "Give up". */
export function renderBookV2Bar(parent: HTMLElement, giveUp: () => void): HTMLElement {
  const bar = runBox(parent, "book", "rests");
  bar.addClass("vam-book-bar");
  bar.dataset.mode = "v2";
  bar.setAttr("role", "group");
  bar.setAttr("aria-label", t("ui.book_bar_label"));
  const top = bar.createDiv("vam-book-bar-top vam-run-row");
  top.createSpan({ cls: "vam-run-dot", attr: { "aria-hidden": "true" } });
  top.createSpan({ cls: "vam-book-bar-counts", text: t("ui.book_v2_notice") });
  const button = top.createDiv("vam-book-bar-actions").createEl("button", {
    cls: "vam-book-v2-give-up",
    text: t("ui.book_v2_give_up")
  });
  button.addEventListener("click", event => {
    event.stopPropagation();
    giveUp();
  });
  return bar;
}

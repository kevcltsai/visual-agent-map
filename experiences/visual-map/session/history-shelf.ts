import type { KeptSteps } from "../../../map-history";
import type { MapDocument } from "../../../map-model";
import type { Action, MapSession } from "./map-session";

/** Each step holds a copy of its map, so only the maps left last keep theirs. */
// Cut: inside, no content is lost: the Undo button of an older map is off, as for every map before.
const MAPS_KEPT = 5;

/** What the steps fit: the map without the camera, which moves without a step. */
const contentOf = (map: MapDocument): string => JSON.stringify({ ...map, viewport: null });

/**
 * The undo steps of maps that are not on the screen: switching to another map or closing the tab keeps them, and the map takes them
 * back when it is opened again as it was left. A map changed meanwhile (another tab, another device) starts without steps, as an open
 * map does when its file changes outside. In memory only.
 */
export class HistoryShelf {
  private readonly kept = new Map<string, { content: string; steps: KeptSteps<Action>; session: MapSession }>();
  put(session: MapSession): void {
    const { map, path, history } = session;
    // While a chat reply is written, the map on the screen is not the file yet.
    if (!map || !path || history.grouping || session.staging?.base) return;
    // Nothing done here: steps of another tab that still wait for this map stay (they are compared with it when it opens).
    if (!history.canUndo && !history.canRedo) return;
    this.kept.delete(path);
    this.kept.set(path, { content: contentOf(map), steps: history.leave(), session });
    const [oldest] = this.kept.keys();
    if (this.kept.size > MAPS_KEPT) this.kept.delete(oldest);
  }
  /** The map at `path` was changed by someone else: its steps are of no use. */
  forget(path: string): void {
    this.kept.delete(path);
  }
  /** An AI run wrote the note at `note`: the maps that show it forget their steps, as the open ones do. */
  forgetNote(note: string): void {
    for (const [path, { content }] of [...this.kept])
      if (content.includes(JSON.stringify(note))) this.kept.delete(path);
  }
  /** Gives `session` the steps of the map it just opened; false when there are none that fit. */
  takeBack(session: MapSession): boolean {
    const { map, path } = session;
    const kept = this.kept.get(path);
    if (!map || !kept) return false;
    if (kept.content !== contentOf(map)) {
      this.kept.delete(path);
      return false;
    }
    // The steps act on the map their own session has open: that must be this one, or one no tab shows any more. Else they wait for it.
    if (!session.takesOver(kept.session)) return false;
    this.kept.delete(path);
    session.history.comeBack(kept.steps);
    return true;
  }
}

const shelves = new WeakMap<object, HistoryShelf>();
/** The shelf of one plugin instance; it goes with the plugin. */
export function historyShelfOf(plugin: object): HistoryShelf {
  let shelf = shelves.get(plugin);
  if (!shelf) shelves.set(plugin, (shelf = new HistoryShelf()));
  return shelf;
}

/**
 * An AI run of `origin` wrote the note at `note`: the undo steps of every other open view, and of the maps not open that show it, no
 * longer match what is on disk, so they go.
 */
export function clearHistoryElsewhere(
  plugin: { views(): Iterable<{ historyTravel: { clearUndoHistory(): void } }> },
  origin: unknown,
  note: string
): void {
  for (const view of plugin.views()) if (view !== origin) view.historyTravel.clearUndoHistory();
  historyShelfOf(plugin).forgetNote(note);
}

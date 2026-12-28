// The browser's own way back (a phone's back gesture above all) goes through the places of this page before it leaves it: a card that was
// read, the note or the contents that lie over the map on a phone. Every place gets an entry in the history of the tab; the address stays.

/** Says where the reader is; "" is the map as the page opens. */
export type PlaceKey = string;
export interface PageHistory {
  /** Something was opened, closed or turned. */
  changed(): void;
}

export function createPageHistory(
  view: Window,
  host: {
    here(): PlaceKey;
    go(to: PlaceKey): void;
    /** It lies over another place: closing it is the way back to that one. */
    lies(place: PlaceKey): boolean;
    /** It is only passed through: what is chosen in it takes its entry. */
    passing(place: PlaceKey): boolean;
  }
): PageHistory {
  let at = host.here();
  /** The place under the ones that lie over it. */
  let under = at;
  let waits = false;
  const write = (how: "pushState" | "replaceState"): boolean => {
    try {
      view.history[how]({ vamPlace: at }, "");
      return true;
    } catch {
      // A frame that may not touch its history: back leaves the page, as before.
      return false;
    }
  };
  if (!write("replaceState")) return { changed: () => {} };
  // The page puts itself where it was; the browser's own guess would move it once more.
  const own = view.history.scrollRestoration;
  const settle = (): void => {
    waits = false;
    const next = host.here();
    if (next === at) return;
    const before = at;
    at = next;
    view.history.scrollRestoration = "manual";
    if (host.lies(before) && next === under) return view.history.back();
    if (!host.lies(before)) under = before;
    write(host.passing(before) ? "replaceState" : "pushState");
  };
  view.addEventListener("popstate", event => {
    const place: unknown = (event.state as { vamPlace?: unknown } | null)?.vamPlace;
    // An entry of the address alone (a chapter of a book).
    if (typeof place !== "string") return void (view.history.scrollRestoration = own);
    if (place === host.here()) return void (at = place);
    host.go(place);
    // Where it could not go (a card folded away since): the entry says where it is.
    at = host.here();
    if (at !== place) write("replaceState");
  });
  return {
    // One press can close one thing and open another: only where it ends counts.
    changed: () => {
      if (waits) return;
      waits = true;
      void Promise.resolve().then(settle);
    }
  };
}

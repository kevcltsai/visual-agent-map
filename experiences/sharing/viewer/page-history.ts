// The browser's own way back (a phone's back gesture above all) goes through the places of this page before it leaves it: a card that was
// read, the note or the contents that lie over the map. Every place gets an entry in the history of the tab; the address stays. On a computer
// (`on` says no) the page has one entry, and back leaves it as it leaves any other.

/** Says where the reader is; "" is the map as the page opens. */
export type PlaceKey = string;
export interface PageHistory {
  /** Something was opened, closed or turned. */
  changed(): void;
}
/** What an entry says. `over`: the places right below one that lies over them, the last one next to it. */
interface Entry {
  vamPlace: PlaceKey;
  vamOver: PlaceKey[];
}

export function createPageHistory(
  view: Window,
  host: {
    on(): boolean;
    here(): PlaceKey;
    go(to: PlaceKey): void;
    /** It lies over another place: closing it is the way back to that one. */
    lies(place: PlaceKey): boolean;
    /** It is only passed through: what is chosen in it takes its entry. */
    passing(place: PlaceKey): boolean;
  }
): PageHistory {
  let at = host.here();
  let over: PlaceKey[] = [];
  let waits = false;
  const write = (how: "pushState" | "replaceState"): boolean => {
    try {
      const entry: Entry = { vamPlace: at, vamOver: over };
      view.history[how](entry, "");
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
    if (!host.on()) {
      over = [];
      write("replaceState");
      return;
    }
    view.history.scrollRestoration = "manual";
    const below = over.lastIndexOf(next);
    // Closed: back to the entry it lay over, past the notes that were followed from one to the next.
    if (host.lies(before) && below >= 0) return view.history.go(below - over.length);
    const passed = host.passing(before);
    if (!host.lies(next)) over = [];
    else if (!passed) over = [...over, before];
    write(passed ? "replaceState" : "pushState");
  };
  view.addEventListener("popstate", event => {
    const entry = event.state as Partial<Entry> | null;
    // An entry of the address alone (a chapter of a book).
    if (typeof entry?.vamPlace !== "string") return void (view.history.scrollRestoration = own);
    over = entry.vamOver ?? [];
    if (entry.vamPlace !== host.here()) host.go(entry.vamPlace);
    // Where it could not go (a card folded away since): the entry says where it is.
    at = host.here();
    if (at !== entry.vamPlace) write("replaceState");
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

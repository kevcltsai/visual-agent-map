// What 「卡片引用過的來源」 reads from the open map, and where its rows lead. Reads only: the notes are the ones the map already holds.
import { FileSystemAdapter, Notice, type App } from "obsidian";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import { citedSources, noteSources, type CitedCard, type CitingCard, type NoteSource } from "../../core/cited-sources";
import { layoutOf } from "../../map-layout";
import { supersededAimNodeIds } from "../../map-model";
import type { Repository } from "../../repository";
import { normalizeTopicLink } from "../../topic-links";
import type { CitedSourcesHost, CitedSourcesShown } from "../../ui/cited-sources-list";
import { resolveKnowledgeRefs, visibleKnowledgeRefs, type RefResolution } from "./knowledge-refs";
import type { LevelView } from "./levels/level-view";
import type { LocatedCard } from "./locate-card";
import type { ExternalScope } from "./external-sources";
import { ownNoteFiles } from "./own-notes";
import type { MapSourcesControlPorts } from "./map-sources-control";
import { readingOrder } from "./presentation-order";
import type { MapSession } from "./session/map-session";

export interface CitedSourcesPort extends Omit<CitedSourcesHost, "toCard"> {
  /** The sources of every card, as the notes are now. `again` runs when cards of other maps have been read. */
  read(again: () => void): CitedSourcesShown;
  toCard(card: CitedCard): Promise<void>;
  /** The panel closed: cards of other maps are read anew the next time. */
  closed(): void;
}

export interface CitedSourcesFrom {
  app(): App;
  session(): MapSession;
  mapPath(): string;
  repo(): Repository;
  locate(card: LocatedCard): Promise<{ readonly levels: Pick<LevelView, "land"> } | null>;
}

export function citedSourcesPort(from: CitedSourcesFrom): CitedSourcesPort {
  /** What each text cites: a repaint asks again for hundreds of cards whose text is the same string as before. */
  let known = new Map<string, { detail: string; sources: NoteSource[] }>();
  /** The cards of other maps, read once per opening and again when the map shows other ones. */
  let linked: { refs: string; found: Map<string, RefResolution> | null } | null = null;
  let stale = false;

  const pathOf = (link: string, card = from.mapPath()): string =>
    from.app().metadataCache.getFirstLinkpathDest(link.replace(/\.md$/i, ""), card)?.path ?? link;
  /** A space is allowed in a link between angle brackets; an address has none. */
  const webAddress = (url: string): string | null => normalizeTopicLink(url.replace(/ /g, "%20"));
  const exists = (path: string): boolean =>
    !!from.app().metadataCache.getFirstLinkpathDest(path.replace(/\.md$/i, ""), from.mapPath());
  return {
    read: again => {
      const { map, notes } = from.session();
      if (!map) return { rows: [], unread: 0, whole: false };
      const refs = visibleKnowledgeRefs(map);
      const asked = JSON.stringify(refs);
      if (stale || linked?.refs !== asked) {
        stale = false;
        const mine = (linked = { refs: asked, found: refs.length ? null : new Map() });
        const done = (found: Map<string, RefResolution>): void => {
          if (linked !== mine) return;
          mine.found = found;
          again();
        };
        if (refs.length)
          resolveKnowledgeRefs(refs, from.repo().knowledgeRefIO(), { withBody: true }).then(done, () =>
            done(new Map())
          );
      }
      const under = new Map<string, typeof refs>();
      for (const ref of refs) under.set(ref.parentId, [...(under.get(ref.parentId) ?? []), ref]);

      const direction = layoutOf(map).direction;
      const removed = supersededAimNodeIds(map);
      const order = readingOrder(
        map.nodes.filter(node => !removed.has(node.id)),
        {
          includeHidden: true,
          siblingAxis: ["down", "up"].includes(direction) ? "x" : "y",
          balanced: direction === "balanced"
        }
      );
      const paths = new Map(map.nodes.map(node => [node.id, node.path]));
      const cards: CitingCard[] = [];
      let unread = 0;
      for (const id of order) {
        const note = notes.get(id);
        if (note) cards.push({ id, title: note.title, detail: note.detail, path: paths.get(id) });
        else if (paths.get(id)) unread++;
        for (const ref of under.get(id) ?? []) {
          const found = linked?.found?.get(ref.id);
          if (found?.ok)
            cards.push({
              id: ref.id,
              title: `${found.title} · ${found.mapTitle}`,
              detail: found.detail ?? "",
              path: found.notePath
            });
          else if (linked?.found) unread++;
        }
      }
      const now: typeof known = new Map();
      const { rows } = citedSources(
        cards,
        { ids: new Set(paths.keys()), paths: new Set(paths.values()), pathOf },
        card => {
          const had = known.get(card.id);
          const entry = had?.detail === card.detail ? had : { detail: card.detail, sources: noteSources(card.detail) };
          now.set(card.id, entry);
          return entry.sources;
        }
      );
      known = now;
      return { rows, unread, whole: !!linked?.found };
    },
    closed: () => {
      // Not forgotten: the panel closes as one of its card names is pressed, and that card may be one of them.
      stale = true;
    },
    noteExists: exists,
    openNote: path => void from.app().workspace.openLinkText(path, from.mapPath(), "tab"),
    webAddress,
    openWeb: url => {
      const clean = webAddress(url);
      if (clean) window.open(clean, "_blank", "noopener,noreferrer");
    },
    toCard: async card => {
      const { map } = from.session();
      const node = map?.nodes.find(item => item.id === card.id);
      const ref = map && visibleKnowledgeRefs(map).find(item => item.id === card.id);
      const found = ref && linked?.found?.get(ref.id);
      const place =
        map && node
          ? { id: node.id, mapId: map.id, mapPath: from.mapPath(), notePath: node.path }
          : ref && found?.ok
            ? { id: ref.nodeId, mapId: ref.mapId, mapPath: found.mapPath, notePath: found.notePath }
            : null;
      if (!place) return void new Notice(t("ui.map_search_locate_failed"));
      const shown = await from.locate(place);
      shown?.levels.land(place.id, card.quote);
    }
  };
}

/** Where an outside folder is judged from: this vault's real location (absent on a vault the plugin cannot locate). */
export function vaultScope(app: App): ExternalScope {
  const adapter = app.vault.adapter;
  return { vaultBase: adapter instanceof FileSystemAdapter ? adapter.getBasePath() : undefined };
}

/** What the data sources panel reads from the view about the open map itself. */
export function sourcesPorts(
  view: {
    readonly app: App;
    readonly closed: boolean;
    readonly path: string;
    locateCrossMapCard: CitedSourcesFrom["locate"];
  },
  own: () => { readonly session: MapSession; readonly plugin: VisualAgentMapPlugin }
): Pick<
  MapSourcesControlPorts,
  "app" | "closed" | "path" | "mapId" | "repo" | "cited" | "scope" | "takesSources" | "ownNoteCount"
> {
  const app = (): App => view.app;
  const path = (): string => view.path;
  const repo = (): Repository => own().plugin.repo;
  return {
    app,
    path,
    repo,
    closed: () => view.closed,
    mapId: () => own().session.map?.id,
    scope: () => vaultScope(view.app),
    takesSources: () => !!own().session.map && !own().session.map?.aim,
    ownNoteCount: () => ownNoteFiles(view.app, own().plugin.settings).length,
    cited: citedSourcesPort({
      app,
      repo,
      mapPath: path,
      session: () => own().session,
      locate: card => view.locateCrossMapCard(card)
    })
  };
}

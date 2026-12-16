import type { MapNode } from "../map-model";

/**
 * Scratch state shared by the `readNote` calls of ONE hydrate. Each file is read once.
 * It lives for one hydrate only (no global cache). Reads use Obsidian's
 * cachedRead (kept current by vault writes and the file watcher); writes still read the disk. It does not depend on the view.
 */
export interface NoteReadContext {
  /** The first node at each path, matching Array.find when a path occurs more than once. */
  nodesByPath: Map<string, MapNode>;
  /** Content reads by path. */
  reads: Map<string, Promise<string>>;
  /** Paths of notes that exist but whose read threw. A missing file is not listed. */
  failedPaths: Set<string>;
  /** The map this context was built for; a different map falls back to scanning. */
  map?: { nodes: MapNode[] };
}

export function createNoteReadContext(map?: { nodes: MapNode[] }): NoteReadContext {
  const nodesByPath = new Map<string, MapNode>();
  for (const node of map?.nodes ?? []) if (!nodesByPath.has(node.path)) nodesByPath.set(node.path, node);
  return {
    nodesByPath,
    reads: new Map(),
    failedPaths: new Set(),
    map
  };
}

/** Read `path` once per context; a throw is remembered in `failedPaths` and rethrown to every caller. */
export function readOnce(ctx: NoteReadContext, path: string, read: () => Promise<string>): Promise<string> {
  let pending = ctx.reads.get(path);
  if (!pending) {
    pending = read().catch(error => {
      ctx.failedPaths.add(path);
      throw error;
    });
    ctx.reads.set(path, pending);
  }
  return pending;
}

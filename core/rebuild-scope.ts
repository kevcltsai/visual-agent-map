/**
 * Which notes a rebuild of derived data may rewrite. There is no default: "all" reads every VAM note of the vault (seconds
 * on a large one), so a change to one map names that map and "all" is for first setup and the owner's Refresh command.
 */
export type RebuildScope =
  | "all"
  | {
      /** Folders. A map's own folder stands for the whole map, as `mapIds` does. */
      roots: string[];
      paths?: Iterable<string>;
      /** Maps by id: their cards, and the notes kept anywhere that belong to them (parked or archived elsewhere). */
      mapIds?: Iterable<string>;
      onWrite?: (path: string, before: string, after: string) => void;
    };

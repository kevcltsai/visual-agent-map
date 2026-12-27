export interface ReferenceDocument {
  path: string;
  content: string;
  external?: boolean;
  key?: string;
  /** The VAM note's `node-id`; read from the content's frontmatter when not given. A non-VAM note has none. */
  nodeId?: string;
  /** {@link sourceRevision} of the content; computed when not given. */
  rev?: string;
  /** Written by the AI in an earlier run (a card of VAM, or an exported one): the request says so beside its name. */
  byAi?: true;
  /** Picked for some cards of a batch only: the text each of them gets, by card id. {@link groupsForCard} turns it into `content`. */
  forCards?: Record<string, string>;
}

export interface ReferenceGroup {
  id: string;
  name: string;
  location: string;
  documents: ReferenceDocument[];
  /** Notes the program picked from a large folder: short enough to go in as they are, never condensed with the other sources. */
  picked?: true;
}

export interface ReferenceDocument {
  path: string;
  content: string;
  external?: boolean;
  key?: string;
  /** The VAM note's `node-id`; read from the content's frontmatter when not given. A non-VAM note has none. */
  nodeId?: string;
  /** {@link sourceRevision} of the content; computed when not given. */
  rev?: string;
}

export interface ReferenceGroup {
  id: string;
  name: string;
  location: string;
  documents: ReferenceDocument[];
}

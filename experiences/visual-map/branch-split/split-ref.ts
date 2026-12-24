/**
 * What a branch that became a map of its own leaves (branch-split/): in its place a reference that says what the branch says and
 * leads there, and in the new map one that leads back. Told by their ids, so an older version reads both as plain references.
 */
export const SPLIT_REF = "split-";
export const HOME_REF = "home-";
export const isSplitRef = (id: string): boolean => id.startsWith(SPLIT_REF);

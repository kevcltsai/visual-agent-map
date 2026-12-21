export function parentPath(path: string): string {
  return path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
}
export function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/**
 * Whether `candidate` is a sync-conflict or "name (1)" / "name 2" copy of the note at `original`: the same folder, the original's name
 * followed by a counter or by "conflict". Such a copy shares the original's node id, but it is not where the card went.
 */
export function isCopyOfNote(original: string, candidate: string): boolean {
  if (parentPath(original) !== parentPath(candidate)) return false;
  const name = baseName(original).replace(/\.md$/, "");
  const copy = baseName(candidate);
  if (!copy.startsWith(name) || !copy.toLowerCase().endsWith(".md")) return false;
  return /^(?: \(\d+\)| \d+|.*conflict.*)\.md$/i.test(copy.slice(name.length));
}

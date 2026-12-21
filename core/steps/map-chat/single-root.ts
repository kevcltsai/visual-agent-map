interface RootCandidate {
  kind: string;
  parentId?: string;
  ref?: string;
  topicKind?: string;
  imageId?: string;
}

/**
 * A brand-new map built in one reply is one tree. When the AI leaves the parent empty on the cards after the first root, the map
 * would be a heap of unlinked cards, so they go under that root (no extra AI call). Fewer than two loose cards (two independent
 * roots), or a conclusion-type root, is kept as asked.
 */
export function joinLooseRoots(actions: readonly RootCandidate[], refs: Set<string>, newPrefix: string): void {
  const roots = actions.filter(action => action.kind === "add_child" && !action.parentId && !action.imageId);
  if (roots.length < 3 || roots.some(root => root.topicKind === "conclusion")) return;
  const [first, ...loose] = roots;
  let ref = first.ref;
  if (!ref) {
    ref = "root";
    for (let n = 2; refs.has(ref); n++) ref = `root${n}`;
    first.ref = ref;
  }
  for (const card of loose) card.parentId = `${newPrefix}${ref}`;
}

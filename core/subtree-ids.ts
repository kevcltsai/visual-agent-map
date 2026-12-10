/**
 * The ids of `roots` and everything below them in a parent-linked tree (the roots themselves included, even when they are not in
 * `nodes`). `within` limits the walk: a child it rejects is left out, and so is everything below it. A corrupt map whose parent
 * links form a cycle cannot loop: each id is visited once.
 */
export function subtreeIds(
  nodes: readonly { id: string; parentId?: string | null }[],
  roots: Iterable<string>,
  within: (id: string) => boolean = () => true
): Set<string> {
  const children = new Map<string, string[]>();
  for (const node of nodes)
    if (node.parentId) {
      const list = children.get(node.parentId);
      if (list) list.push(node.id);
      else children.set(node.parentId, [node.id]);
    }
  const ids = new Set(roots);
  const queue = [...ids];
  for (let at = 0; at < queue.length; at++)
    for (const child of children.get(queue[at]) ?? [])
      if (!ids.has(child) && within(child)) {
        ids.add(child);
        queue.push(child);
      }
  return ids;
}

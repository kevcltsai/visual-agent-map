/**
 * Runs `work` on every item, at most `limit` at a time; the results keep the order of the items. The first failure rejects, and no
 * further item is started after it.
 */
export async function mapPool<T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++;
      try {
        results[index] = await work(items[index], index);
      } catch (error) {
        next = items.length;
        throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/**
 * `mapPool` for writes: after the first failure no further item is started, and the failure is thrown only once the work under way
 * has ended, so a caller that undoes the writes does not race with them.
 */
export async function writePool<T>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<void>
): Promise<void> {
  const failures: unknown[] = [];
  await mapPool(items, limit, async item => {
    if (failures.length) return;
    try {
      await work(item);
    } catch (error) {
      failures.push(error);
    }
  });
  if (failures.length) throw failures[0];
}

/** How many note files are read at a time (as the map's own load does). */
export const NOTE_READS = 8;

/** Reads that wait at the same time: enough to hide a slow disk, few enough not to flood it (the same number the map's own load uses). */
const READS_AT_ONCE = 8;

/** Runs `read` on every item, a few at a time; the results keep the order of `items`. */
export async function readParallel<T, R>(items: readonly T[], read: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++;
      results[index] = await read(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(READS_AT_ONCE, items.length) }, worker));
  return results;
}

/**
 * Which messages of a Map Chat conversation are one task: a question the user sent plus the automatic rounds that continued it.
 * Pure data, no Obsidian. Mirrors how a conversation is handed back to the model, so what the user sees as one task is one turn.
 */
export interface TaskSeed {
  auto?: boolean;
  /** The question is the automatic retry of the failed round before it (a user-role message, but the same task). */
  retry?: boolean;
  /** The chain the round belongs to (`origin.chain.seq`), when it has one. */
  seq?: number;
}
export interface TaskGroup {
  /** Message indexes `[from, to)`: pairs of question and answer, the first question first. */
  from: number;
  to: number;
  /**
   * The earlier task this one retries (a round of a chain whose task was already closed), or null. A retry is a new attempt of its own,
   * never folded into the task it retries.
   */
  retryOf: number | null;
}

/** Splits messages (question, answer, question, answer, ...) into tasks, oldest first. */
export function groupTasks(seeds: readonly TaskSeed[]): TaskGroup[] {
  const groups: TaskGroup[] = [];
  // Chain -> index of the task that closed it. A round of a closed chain starts a task of its own.
  const closedBy = new Map<number, number>();
  for (let at = 0; at < seeds.length;) {
    const chains = new Set<number>();
    const first = seeds[at].seq;
    if (first !== undefined) chains.add(first);
    const retryOf = seeds[at].auto && first !== undefined ? (closedBy.get(first) ?? null) : null;
    let end = Math.min(at + 2, seeds.length);
    while (end < seeds.length && (seeds[end].auto || seeds[end].retry)) {
      const seq = seeds[end].seq;
      if (seq !== undefined && closedBy.has(seq) && !chains.has(seq)) break;
      if (seq !== undefined) chains.add(seq);
      end = Math.min(end + 2, seeds.length);
    }
    for (const seq of chains) closedBy.set(seq, groups.length);
    groups.push({ from: at, to: end, retryOf });
    at = end;
  }
  return groups;
}

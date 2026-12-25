import type { ChatRun } from "./chat-action-writer";
import type { RebuildScope } from "../../repository";

/** How long a reply's card batch may wait for its write (the queue and the commit) before the reply gives up: the cards fail with a reason the user can retry. */
const CHAT_BATCH_WRITE_TIMEOUT_MS = 60000;
/** How long a reply waits for the queue after its writes (rebuild, re-read) before it stops waiting; that work still runs when the queue frees. */
const CHAT_BATCH_TAIL_TIMEOUT_MS = 10000;

/** What a view holds back while a batch runs: its own re-read. */
export interface ChatBatchView {
  mapDiskSync: { syncHold: number; syncPending: boolean };
}

/** A view whose repaints can wait. */
export interface HeldRepaints {
  renderHold: number;
  renderPending: boolean;
  render(): void;
}
/** Repaints the view once after `work`, not at each note it writes: on a big map every repaint stops the window. */
export async function drawnOnce(view: HeldRepaints, work: () => Promise<void>): Promise<void> {
  view.renderHold++;
  try {
    await work();
  } finally {
    view.renderHold = Math.max(0, view.renderHold - 1);
    if (view.renderHold === 0 && view.renderPending) {
      view.renderPending = false;
      view.render();
    }
  }
}

export interface ChatWriteBatchHost {
  /** The view the reply runs in: its repaints wait too. */
  view: ChatBatchView & { renderHold: number; renderPending: boolean };
  render(): void;
  plugin(): {
    views(): ChatBatchView[];
    mutate(work: () => Promise<void>): Promise<unknown>;
    rebuildDerivedData(scope: RebuildScope): Promise<unknown>;
  };
}

/** The repaints and re-reads held while a long chat reply is applied, and how long its writes may take. */
export class ChatWriteBatch {
  private heldViews: ChatBatchView[] = [];
  writeTimeoutMs = CHAT_BATCH_WRITE_TIMEOUT_MS;
  tailTimeoutMs = CHAT_BATCH_TAIL_TIMEOUT_MS;

  constructor(private readonly host: ChatWriteBatchHost) {}

  /**
   * Holds back every repaint of this view and every re-read of the plugin's views while a long reply is applied: each write
   * would otherwise repaint twice and re-read the whole map, which costs seconds for a hundred cards. {@link release}
   * lets them happen once.
   */
  hold(): void {
    if (this.heldViews.length) return;
    const own = this.host.view;
    this.heldViews = [
      own,
      ...this.host
        .plugin()
        .views()
        .filter(view => view !== own)
    ];
    own.renderHold++;
    for (const view of this.heldViews) view.mapDiskSync.syncHold++;
  }
  /** Waits for `work` at most `ms`; false when it is still running (it goes on, only this wait ends). */
  async waitAtMost(work: Promise<unknown>, ms: number): Promise<boolean> {
    let timer: number | undefined;
    const limit = new Promise<false>(resolve => {
      timer = window.setTimeout(() => resolve(false), ms);
    });
    try {
      return await Promise.race([work.then(() => true), limit]);
    } finally {
      window.clearTimeout(timer);
    }
  }
  async release(): Promise<void> {
    const held = this.heldViews;
    if (!held.length) return;
    this.heldViews = [];
    const own = this.host.view;
    own.renderHold = Math.max(0, own.renderHold - 1);
    if (own.renderHold === 0 && own.renderPending) {
      own.renderPending = false;
      this.host.render();
    }
    const unhold = (): void => {
      for (const view of held) {
        view.mapDiskSync.syncHold = Math.max(0, view.mapDiskSync.syncHold - 1);
        view.mapDiskSync.syncPending = false;
      }
    };
    if (!held.some(view => view.mapDiskSync.syncPending)) {
      unhold();
      return;
    }
    try {
      // An empty write: its tail re-reads every view once. The views stay held (with the read owed) until it runs, so a write
      // another view queued before it (a drag released while the batch settled) still sees the batch's Map.md as the owed
      // read, not as an outside edit (resolveMapConflict).
      await this.waitAtMost(
        this.host.plugin().mutate(async () => unhold()),
        this.tailTimeoutMs
      );
    } catch {
      // mutate() has logged it; the views catch up at their next write.
    }
  }
  /** Rebuilds the derived data once for the cards a reply added, then lets the held repaint and re-read happen. */
  async settle(run: ChatRun): Promise<void> {
    const mapIds = run.ownershipDirty;
    if (mapIds) {
      run.ownershipDirty = undefined;
      try {
        // plugin.rebuildDerivedData reports its own failure; the queue only keeps it from running between two writes.
        await this.waitAtMost(
          this.host.plugin().mutate(async () => {
            await this.host.plugin().rebuildDerivedData({ roots: [], mapIds });
          }),
          this.tailTimeoutMs
        );
      } catch {
        // mutate() has logged it.
      }
    }
    await this.release();
  }
}

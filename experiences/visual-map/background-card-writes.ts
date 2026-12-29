/**
 * What an AI writes into the cards behind a finished map, while the user works on: one run at a time, its Stop, the map that is closed
 * meanwhile, the chat that is at work, the cards read again right before each write, and the undo step. What stands on top of it only
 * says which cards, what is asked and what is written. It imports neither obsidian nor a view.
 */
import type { ModelChoice } from "../../ai/model-resolution";
import { joinSteps, type History } from "../../map-history";
import type { MapDocument, MapNode } from "../../map-model";
import type { Note, NotePatch } from "../../repository";
import type { AiWriteAnswer } from "./ai-note-write";
import type { ChatReplyStep } from "./merge-drafts";
import type { Action } from "./session/map-session";

/** How often a run looks whether the map is still open and the chat still busy. */
const IDLE_CHECK_MS = 500;
/** How often a card is looked at again whose file changed at the very write. */
const WRITE_ATTEMPTS = 3;

/** One card to write, already in the mutation queue. */
export interface GuardedCardWrite {
  node: MapNode;
  /** Its note as the run just read it. */
  read: Note;
  /** What is written, given the note as it is at the write; null: nothing after all. */
  patch: (now: Note) => NotePatch | null;
  stopped: () => boolean;
  /** Gets the undo entry of what was written. */
  sink: (entry: Action) => void;
}

/** What a run needs of the open map. */
export interface BackgroundCardWritesHost {
  map(): MapDocument | null;
  history(): Pick<History<Action>, "undoEntry" | "push">;
  /** Still this open map in this view (see MapQueue.captureBackgroundSession). */
  captureSession(): () => boolean;
  /** The chat works on the map (a reply, its actions, a continuation). */
  chatBusy(): boolean;
  mutate(work: () => Promise<void>): Promise<unknown>;
  freshNotesOf(ids: readonly string[]): Promise<Map<string, Note>>;
  /** Writes one card, only over the file it was made for: "edited" when the user typed in it meanwhile. */
  write(change: GuardedCardWrite): Promise<Pick<AiWriteAnswer, "answer"> & { error?: unknown }>;
  updateHistoryButtons(): void;
  /** The map is redrawn once after `work`, not at each card it writes: on a big map every redraw stops the window. */
  drawnOnce(work: () => Promise<void>): Promise<void>;
  /** A run started or ended: the bar with its Stop comes or goes. */
  runningChanged(): void;
}

export interface BackgroundRunOptions {
  /** Only these cards; absent: every card of the map. */
  only?: ReadonlySet<string>;
  /** The user's request the map was made for. */
  asked?: string;
  model: ModelChoice;
  /** The undo step of the reply that made the cards: while it is the newest, what is written goes back and forth with it. */
  replyStep?: ChatReplyStep;
  label: string;
}

/** What a run came to: the cards it wrote, and the failure that ended it early. */
export interface BackgroundRunResult {
  written: number;
  /** Cards that only lost something (their old points, quick-points.ts). */
  cleared?: number;
  /** The user pressed Stop, or the map was closed: what was written stays. */
  stopped?: true;
  error?: Error;
}

/** The map as it is right before a write; `notes`: the card and those it was `madeFrom`, just read. */
export interface CardsNow {
  map: MapDocument;
  byId: ReadonlyMap<string, MapNode>;
  notes: ReadonlyMap<string, Note>;
}
/** What the AI answered for one card. */
export interface CardWrite {
  id: string;
  /** Other cards whose words the answer rests on. */
  madeFrom?: readonly string[];
  /** What is written; null: it is not the card any more that the AI was asked about, and stays as it is. */
  patch(node: MapNode, now: CardsNow): NotePatch | null;
  /** It takes something off the card instead of adding to it. */
  clears?: true;
  /** It is in its note. */
  written?(): void;
}
/** One AI call and what it says for each card, in the order they are written. */
export type CardCall = (signal: AbortSignal) => Promise<readonly CardWrite[]>;

/** What is written behind the map: which cards, what is asked, what of the answer goes into a card. */
export interface CardWriteSource<Scope> {
  /** Calls at the same time. With 1, the next call is asked for only after what the one before it said is written. */
  readonly atOnce: number;
  /** Looks at the cards once and gives the calls one by one; null: that was all. */
  calls(options: BackgroundRunOptions, scope?: Scope): Promise<() => CardCall | null>;
}

interface Run {
  options: BackgroundRunOptions;
  /** The map is open and nobody pressed Stop. */
  alive(): boolean;
  written: number;
  cleared: number;
  /** The undo step of a run that joins no reply, and what is in it; its later calls add to it. */
  step: Action | null;
  entries: Action[];
}

export class BackgroundCardWrites<Scope> {
  private running: AbortController | null = null;
  private last: Promise<unknown> = Promise.resolve();
  constructor(
    private readonly host: BackgroundCardWritesHost,
    private readonly source: CardWriteSource<Scope>
  ) {}

  get busy(): boolean {
    return this.running !== null;
  }
  stop(): void {
    this.running?.abort();
  }
  /** One run at a time: a second one waits for the first. When a call fails, what the others wrote stays and is counted. */
  run(options: BackgroundRunOptions, scope?: Scope): Promise<BackgroundRunResult> {
    const same = this.host.captureSession();
    const turn = this.last.then(() => (same() ? this.start(options, same, scope) : { written: 0 }));
    this.last = turn.catch(() => undefined);
    return turn;
  }

  private async start(options: BackgroundRunOptions, same: () => boolean, scope?: Scope): Promise<BackgroundRunResult> {
    // Stop: nothing lost, every card keeps what it had and what is already written stays; the command writes the rest.
    const controller = new AbortController();
    const { signal } = controller;
    this.running = controller;
    this.host.runningChanged();
    const alive = (): boolean => same() && !signal.aborted;
    // The map was closed or another one opened: the answer would have nowhere to go, so the call ends too.
    const watch = window.setInterval(() => {
      if (!same()) controller.abort();
    }, IDLE_CHECK_MS);
    const run: Run = { options, alive, written: 0, cleared: 0, entries: [], step: null };
    let failure: Error | undefined;
    const failed = (error: unknown): void => {
      failure ??= error instanceof Error ? error : new Error(String(error));
    };
    try {
      const next = await this.source.calls(options, scope);
      const work = async (): Promise<void> => {
        // After a failure the calls under way are used, and no new one is sent.
        for (let call; alive() && !failure && (call = next());)
          await call(signal)
            .then(writes => this.whenQuiet(writes, run))
            .catch(failed);
      };
      await Promise.all(Array.from({ length: this.source.atOnce }, work));
    } catch (error) {
      failed(error);
    } finally {
      window.clearInterval(watch);
      this.running = null;
      if (same()) this.host.runningChanged();
    }
    const { written, cleared } = run;
    return { written, cleared, ...(!alive() ? { stopped: true as const } : failure ? { error: failure } : {}) };
  }

  /** A reply that is being made was asked about the cards as they are: they stay until it is done. */
  private async whenQuiet(writes: readonly CardWrite[], run: Run): Promise<void> {
    while (writes.length && run.alive()) {
      if (this.host.chatBusy()) await new Promise(resolve => window.setTimeout(resolve, IDLE_CHECK_MS));
      // One may start while this waits for its turn to write, so `save` looks again.
      else if (await this.save(writes, run)) return;
    }
  }

  /** Writes the cards that still are what the AI read. False: the chat is at work, and nothing was written. */
  private async save(writes: readonly CardWrite[], run: Run): Promise<boolean> {
    let busy = false;
    await this.host.mutate(async () => {
      const map = this.host.map();
      if (!run.alive() || !map) return;
      busy = this.host.chatBusy();
      if (busy) return;
      const byId = new Map(map.nodes.map(node => [node.id, node]));
      const history = this.host.history();
      const reply = run.options.replyStep;
      const joins = !!reply && history.undoEntry === reply.entry && (await reply.intact());
      const entries: Action[] = [];
      try {
        await this.host.drawnOnce(async () => {
          for (const write of writes) {
            if (!run.alive()) break;
            const node = byId.get(write.id);
            if (!node) continue;
            if (!(await this.writeCard(write, node, { map, byId }, run, entry => entries.push(entry)))) continue;
            if (write.clears) run.cleared++;
            else run.written++;
            write.written?.();
          }
        });
      } finally {
        if (entries.length) await this.keep(entries, run, history, joins ? reply : undefined);
      }
    });
    return !busy;
  }

  /** Whether the card was written. One that somebody typed in at the very write is looked at again: it may still be the card the AI read. */
  private async writeCard(
    write: CardWrite,
    node: MapNode,
    at: Pick<CardsNow, "map" | "byId">,
    run: Run,
    sink: (entry: Action) => void
  ): Promise<boolean> {
    for (let attempt = 0; attempt < WRITE_ATTEMPTS && run.alive(); attempt++) {
      // Read right before its write: the file may have been typed in while the cards before it were written.
      const notes = await this.host.freshNotesOf([write.id, ...(write.madeFrom ?? [])]);
      const read = notes.get(write.id);
      if (!read) return false;
      const { answer, error } = await this.host.write({
        node,
        read,
        patch: now => write.patch(node, { ...at, notes: new Map([...notes, [write.id, now]]) }),
        stopped: () => !run.alive(),
        sink
      });
      if (answer === "gone") throw error;
      if (answer !== "edited") return answer === "written";
    }
    return false;
  }

  /** The undo of what was just written: with the reply that made the cards, with the calls of this run before it, or a step of its own. */
  private async keep(
    entries: Action[],
    run: Run,
    history: Pick<History<Action>, "undoEntry" | "push">,
    reply: ChatReplyStep | undefined
  ): Promise<void> {
    const { label } = run.options;
    if (reply) await reply.absorb(joinSteps(entries, label));
    // One undo takes back all calls of the run, unless something was done in between.
    else if (run.step && history.undoEntry === run.step) run.entries.push(...entries);
    else {
      run.entries = entries;
      run.step = joinSteps(run.entries, label);
      history.push(run.step);
    }
    this.host.updateHistoryButtons();
  }
}

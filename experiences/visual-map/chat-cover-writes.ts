import { movedPaths } from "../../core/moved-paths";
import { type App, TFile } from "obsidian";
import { abortableSleep } from "../../core/abort";
import type { CoverCandidate, CoverCard, CoverPlaced } from "../../core/cover-hunt";
import { frontmatter, setFrontmatterKeys } from "../../core/repository-frontmatter";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import { joinCardUndo, type CardUndoItem } from "../../map-history";
import type { MapNode } from "../../map-model";
import { AiWriterRefusal, type Repository } from "../../repository";
import { attachmentPath, findSame, fingerprintOf } from "./attachment-store";
import {
  COVER_CREDIT_KEY,
  COVER_FRAME_KEY,
  COVER_KEPT_KEY,
  COVER_KEY,
  COVER_SOURCE_KEY,
  coverStand,
  withFoundCover
} from "./card-cover";
import { type ImageMime, safeImageName } from "./image-input";
import type { Action, MapSession } from "./session/map-session";
import { cardVault } from "../../core/card-vault";

/** How often a cover asks again whether the AI task that holds its note has ended. */
const HELD_WAIT_MS = 3_000;
/** Covers written in one turn of the write queue at most: each turn ends with every open map reading back, and others wait for it. */
const WRITES_AT_ONCE = 20;
/** Covers undone at the same time: each is a note of its own, and one after another hundreds take minutes. */
const UNDO_AT_ONCE = 64;
const KEYS = [COVER_KEY, COVER_FRAME_KEY, COVER_SOURCE_KEY, COVER_CREDIT_KEY, COVER_KEPT_KEY] as const;

export interface CoverFile {
  data: ArrayBuffer;
  mime: ImageMime;
}
export interface ChatCoverWritesHost {
  readonly app: App;
  readonly plugin: Pick<VisualAgentMapPlugin, "mutate" | "repo">;
  readonly session: MapSession;
  closed(): boolean;
  /** An AI task writes the card, or it is being merged. */
  held(node: MapNode): boolean;
  resolveLink(link: string, from: string): TFile | null;
  updateHistoryButtons(): void;
}
/** The covers of one search as one undo step: made at the first cover, and longer with each one after it. */
export interface CoverStep {
  readonly mapPath: string;
  readonly mapId: string | undefined;
  items: CardUndoItem[];
  entry: Action | null;
  /** The cards the undo or redo that runs has changed. */
  moved: string[];
  readonly on: CoverStepEvents;
}
export interface CoverStepEvents {
  /** The user takes the covers back, maybe while the search goes on: it ends first. */
  undoing(): void;
  /** These cards lost their cover by undo (`off`), or got it back by redo. */
  taken(ids: readonly string[], off: boolean): void;
}
interface PlaceOptions {
  /** Covers that are there are replaced. */
  rewrite: boolean;
  signal: AbortSignal;
}
type CoverOrigin = Pick<CoverCandidate, "source" | "credit">;

/** A value of the note's frontmatter as it can be written back (`topic-cover: [[a.png]]` without quotes reads as a nested list). */
const written = (value: unknown): string | null => {
  let inner = value;
  while (Array.isArray(inner)) inner = inner[0];
  return typeof inner !== "string" ? null : inner === value ? inner : `[[${inner}]]`;
};

/** The writes of find_covers: the picture file beside the note and the cover's keys in its frontmatter, never a word of its text. */
export class ChatCoverWrites {
  constructor(private readonly host: ChatCoverWritesHost) {}

  begin(on: CoverStepEvents): CoverStep {
    const { session } = this.host;
    return { mapPath: session.path, mapId: session.map?.id, items: [], moved: [], entry: null, on };
  }
  place(
    step: CoverStep,
    card: CoverCard,
    candidate: CoverCandidate,
    file: CoverFile,
    options: PlaceOptions
  ): Promise<CoverPlaced> {
    return this.write(step, card.id, candidate, options, async node => {
      const { app } = this.host;
      const name = safeImageName(card.title, file.mime) ?? safeImageName("cover", file.mime);
      if (!name) throw new Error(t("ui.context_ai_image_unavailable"));
      const free = await attachmentPath(app, name, node.path);
      const same = await findSame(app, free, fingerprintOf(file.data), step);
      if (same) return { path: same, made: null };
      return { path: free, made: await app.vault.createBinary(free, file.data) };
    });
  }
  /** Shows a picture that is in the vault already as the card's cover. */
  existing(
    step: CoverStep,
    id: string,
    cover: CoverOrigin & { path: string },
    options: PlaceOptions
  ): Promise<CoverPlaced> {
    return this.write(step, id, cover, options, () => Promise.resolve({ path: cover.path, made: null }));
  }

  private readonly waiting: { run: () => Promise<void>; fail: (error: unknown) => void }[] = [];
  private draining = false;
  /** Runs `run` in the write queue, together with the other covers that wait for it by then. */
  private inWrite(run: () => Promise<void>): Promise<void> {
    return new Promise((resolve, reject) => {
      this.waiting.push({ run: () => run().then(resolve), fail: reject });
      this.drain();
    });
  }
  private drain(): void {
    if (this.draining || !this.waiting.length) return;
    this.draining = true;
    let jobs: typeof this.waiting = [];
    void this.host.plugin
      .mutate(async () => {
        jobs = this.waiting.splice(0, WRITES_AT_ONCE);
        for (const job of jobs) await job.run();
      })
      .catch((error: unknown) => {
        // Reading back failed: a cover that was written has resolved already, and the ones after it get their own turn.
        // The queue refused (the plugin is being closed): nothing gets one.
        for (const job of jobs.length ? jobs : this.waiting.splice(0)) job.fail(error);
      })
      .finally(() => {
        this.draining = false;
        this.drain();
      });
  }
  private nodeOf(step: CoverStep, id: string): MapNode | null {
    const { session } = this.host;
    if (this.host.closed() || !movedPaths.same(session.path, step.mapPath) || session.map?.id !== step.mapId)
      return null;
    return session.map?.nodes.find(node => node.id === id) ?? null;
  }
  private async write(
    step: CoverStep,
    id: string,
    origin: CoverOrigin,
    { rewrite, signal }: PlaceOptions,
    picture: (node: MapNode) => Promise<{ path: string; made: TFile | null }>
  ): Promise<CoverPlaced> {
    const { app, plugin } = this.host;
    /** The note as it is now may get this cover: none was set or turned off since the search began. */
    const takes = (content: string, path: string): boolean => {
      const stand = coverStand(frontmatter(content)[COVER_KEY], link => this.host.resolveLink(link, path));
      return stand === "open" || (rewrite && stand === "has");
    };
    for (;;) {
      const node = this.nodeOf(step, id);
      if (signal.aborted) return "stopped";
      if (!node) return "left";
      if (this.host.held(node)) {
        await abortableSleep(HELD_WAIT_MS, signal);
        continue;
      }
      let outcome: CoverPlaced | "held" = "left";
      let failure: { error: unknown } | null = null;
      // A failure is carried out of the write queue: mutate() shows a Notice of its own for a throw.
      await this.inWrite(async () => {
        let made: TFile | null = null;
        try {
          const file = app.vault.getAbstractFileByPath(node.path);
          if (signal.aborted) {
            outcome = "stopped";
            return;
          }
          if (!this.nodeOf(step, id)) return;
          if (!(file instanceof TFile)) {
            outcome = "broken";
            return;
          }
          if (this.host.held(node)) {
            outcome = "held";
            return;
          }
          if (!takes(await cardVault(app).read(file), node.path)) return;
          const got = await picture(node);
          made = got.made;
          let before: Record<string, string | null> = {};
          const result = await plugin.repo.updateNoteRawGuarded(
            node.path,
            content => {
              const old = frontmatter(content);
              before = Object.fromEntries(KEYS.map(key => [key, written(old[key])]));
              return withFoundCover(content, got.path, origin);
            },
            { rejectAiCard: true, authorize: () => !signal.aborted && !this.host.held(node) }
          );
          if (result !== "written") {
            if (signal.aborted) outcome = "stopped";
            else if (this.host.held(node)) outcome = "held";
            return;
          }
          made = null;
          outcome = "placed";
          this.remember(step, id, node.path, got.path, origin, before);
        } catch (error) {
          // An old AI card takes no AI writes: it stays empty, and the answer must name it.
          if (error instanceof AiWriterRefusal) outcome = "broken";
          else failure = { error };
        } finally {
          // Nothing shows the new file: the note was locked or changed hands at the last moment.
          if (made) await app.fileManager.trashFile(made).catch(() => undefined);
        }
      });
      // Both are set inside the closure above, which the compiler does not follow.
      const failed = failure as { error: unknown } | null;
      if (failed) throw failed.error;
      const ended = outcome as CoverPlaced | "held";
      if (ended !== "held") return ended;
    }
  }

  /** Adds the cover to the one undo step of its search (a new step when the history no longer has the old one). */
  private remember(
    step: CoverStep,
    id: string,
    path: string,
    picture: string,
    origin: CoverOrigin,
    before: Record<string, string | null>
  ): void {
    const { session, plugin } = this.host;
    const link = `[[${picture}]]`;
    const change = (from: string | null, next: (content: string) => string) => async (scope?: Repository) => {
      const target = this.nodeOf(step, id)?.path ?? path;
      let kept = false;
      const result = await (scope ?? plugin.repo).updateNoteRawGuarded(target, content => {
        // Another cover was chosen since: it stays.
        kept = written(frontmatter(content)[COVER_KEY]) !== from;
        return kept ? content : next(content);
      });
      if (kept || result !== "written") throw new Error(t("error.map_transaction_stale"));
    };
    // Only the cards whose cover really changed are told: one that got another cover since is left alone.
    const told =
      (run: (scope?: Repository) => Promise<void>) =>
      async (scope?: Repository): Promise<void> => {
        await run(scope);
        step.moved.push(id);
      };
    const item: CardUndoItem = {
      name: session.notes.get(id)?.title ?? id,
      undo: told(change(link, content => setFrontmatterKeys(content, before))),
      redo: told(change(before[COVER_KEY] ?? null, content => withFoundCover(content, picture, origin)))
    };
    if (step.entry && session.history.holds(step.entry)) {
      step.items.push(item);
      return;
    }
    step.items = [item];
    const entry = joinCardUndo(step.items, t("ui.map_chat_covers_undo_label"), UNDO_AT_ONCE);
    const { undo, redo } = entry;
    entry.undo = async scope => {
      step.on.undoing();
      step.moved = [];
      await undo(scope);
      step.on.taken(step.moved, true);
    };
    entry.redo = async scope => {
      step.moved = [];
      await redo(scope);
      step.on.taken(step.moved, false);
    };
    step.entry = entry;
    session.history.pushSolo(entry, [id]);
    this.host.updateHistoryButtons();
  }
}

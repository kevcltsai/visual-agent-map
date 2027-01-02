// Plugin-level progress store for in-flight research, keyed by note path. No DOM; views subscribe and re-read via get().
import { PathMap } from "../../core/moved-paths";
import type { ResearchSource } from "../../ai/research-observer";
import { webUrlKey } from "../../core/web-sources";
import { checksAfterWriting, type TaskContext } from "../../ai/types";

export type ResearchStage = "waiting" | "searching" | "reading" | "writing" | "charts" | "proof" | "image";
/** A step the card counts ("step 2 of 4"): what the reader can tell apart, not each tool call. */
export type ResearchStep = "lookup" | "write" | "proof" | "image";
/**
 * The steps a research run planned when it started. The total never changes: a step that turns out not to be needed
 * (the picture search) counts as done. `reached` is the furthest step so far; the count never goes back, not even on
 * a resend, which repeats only the call that was slow.
 */
export interface ResearchSteps {
  readonly list: readonly ResearchStep[];
  reached?: ResearchStep;
}
/**
 * The steps a card counts while it researches, from what is known at the start: looking up (web on), writing, the
 * proofread (a full research, or a quick one with it turned on) and the picture search (pictures on). Charts run on their own and are not counted. Mirrors
 * the conditions the run itself uses (a host with a proofread port, never calling it here); whether a picture is really searched is known only after writing.
 */
export function planSteps(
  context: Pick<TaskContext, "mode" | "researchDepth" | "visualMode" | "switches">,
  online: boolean,
  run: { pipeline?: unknown },
  host: { proof?: unknown; settings(): { webResearch?: boolean } }
): ResearchSteps {
  const list: ResearchStep[] = [];
  if (online) list.push("lookup");
  list.push("write");
  if (!run.pipeline && host.proof && context.mode === "task" && checksAfterWriting(context)) list.push("proof");
  const web = (context.switches?.web ?? host.settings().webResearch) !== false;
  if (!run.pipeline && context.visualMode === "on" && web) list.push("image");
  return { list };
}
/** Which step of its plan a running research is on, or nothing when it has no plan of two steps or more (charts, one step). */
export function researchStepOf(progress: ResearchProgress): { index: number; total: number } | undefined {
  const steps = progress.steps;
  if (!steps || steps.list.length < 2 || progress.stage === "charts") return undefined;
  const step: ResearchStep =
    progress.stage === "writing"
      ? "write"
      : progress.stage === "proof"
        ? "proof"
        : progress.stage === "image"
          ? "image"
          : steps.list.includes("lookup")
            ? "lookup"
            : "write";
  const index = Math.max(steps.list.indexOf(step), steps.reached ? steps.list.indexOf(steps.reached) : -1);
  return index < 0 ? undefined : { index: index + 1, total: steps.list.length };
}
export interface ResearchPreview {
  summary?: string;
  detailTail?: string;
}
/** A finished search (its query) or an opened page (its site name), in the order they happened. */
export interface ResearchSourceItem {
  kind: "search" | "page";
  text: string;
}
export interface ResearchProgress {
  attemptId: string;
  startedAt: number;
  stage: ResearchStage;
  stageAt: number;
  query?: string;
  slow: boolean;
  /** Offered while `slow`: replaces the current attempt with a fresh one. */
  resend?: () => void;
  preview?: ResearchPreview;
  /** Searches and pages of the current attempt; absent until the first one. */
  sources?: ResearchSourceItem[];
  /** How many different web pages the current attempt has opened, all of them (`sources` stops at a limit and joins the pages of one site); absent until the first one. */
  pages?: number;
  /** The model that runs this task; shown after the stage name. */
  model?: string;
  /** The note style line ("Note style: … · …"); shown after the model. Absent unless a style file or a topic-type structure applies. */
  style?: string;
  /** The run's planned steps; absent for runs that count none (synthesis, merge, charts). */
  steps?: ResearchSteps;
}
export interface ResearchProgressClock {
  now(): number;
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}
export const PREVIEW_THROTTLE_MS = 200;
export const DETAIL_TAIL_CHARS = 600;
export const SOURCE_LIMIT = 20;
/** The site name of a page address ("www." dropped); the address itself when it does not parse. */
export function siteName(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "") || url;
  } catch {
    return url;
  }
}
const realClock: ResearchProgressClock = {
  now: () => Date.now(),
  setTimeout: (callback, ms) => window.setTimeout(callback, ms),
  clearTimeout: handle => window.clearTimeout(handle as number)
};

export class ResearchProgressStore {
  private entries = new PathMap<ResearchProgress>();
  private listeners = new Set<(path: string) => void>();
  private lastNotified = new PathMap<number>();
  private pending = new PathMap<{ handle: unknown }>();
  /** The pages behind each entry's `pages`. */
  private opened = new WeakMap<ResearchProgress, Set<string>>();
  /** Each path's latest research: its plan and when it began. Its proofread and picture entries (which begin anew) count on with both, the steps and the seconds. */
  private plans = new PathMap<{ list: readonly ResearchStep[]; startedAt: number }>();
  constructor(private clock: ResearchProgressClock = realClock) {}

  /** `steps`: a research's plan (it starts a new count), or the step a later entry of the same research is on. */
  begin(
    path: string,
    attemptId: string,
    now: number,
    model?: string,
    style?: string,
    steps?: ResearchSteps | ResearchStep
  ): void {
    this.cancelPending(path);
    if (typeof steps === "object") this.plans.set(path, { list: steps.list, startedAt: now });
    const research = steps === undefined ? undefined : this.plans.get(path);
    const plan = research && { list: research.list, ...(typeof steps === "string" ? { reached: steps } : {}) };
    this.entries.set(path, {
      attemptId,
      startedAt: research?.startedAt ?? now,
      stage: "waiting",
      stageAt: now,
      slow: false,
      ...(model ? { model } : {}),
      ...(style ? { style } : {}),
      ...(plan ? { steps: plan } : {})
    });
    this.notify(path);
  }
  /** The next call of this run uses another model. */
  setModel(path: string, model: string): void {
    const entry = this.entries.get(path);
    if (!entry || entry.model === model) return;
    entry.model = model;
    this.notify(path);
  }
  stage(path: string, attemptId: string, stage: ResearchStage, now: number, query?: string): void {
    const entry = this.current(path, attemptId);
    if (!entry) return;
    entry.stage = stage;
    entry.stageAt = now;
    if (query !== undefined) entry.query = query;
    else if (stage !== "searching") delete entry.query;
    this.keepReached(entry);
    this.notify(path);
  }
  /** Remembers the furthest step, so that a new attempt (which starts at "waiting") does not count back. */
  private keepReached(entry: ResearchProgress): void {
    const at = researchStepOf(entry);
    if (at && entry.steps) entry.steps.reached = entry.steps.list[at.index - 1];
  }
  markSlow(path: string, attemptId: string, slow: boolean, resend?: () => void): void {
    const entry = this.current(path, attemptId);
    if (!entry || (entry.slow === slow && entry.resend === (slow ? resend : undefined))) return;
    entry.slow = slow;
    if (slow && resend) entry.resend = resend;
    else delete entry.resend;
    this.notify(path);
  }
  preview(path: string, attemptId: string, fields: { summary?: string; detail?: string }): void {
    const entry = this.current(path, attemptId);
    if (!entry) return;
    const summary = fields.summary || undefined;
    const detail = fields.detail || undefined;
    if (summary === undefined && detail === undefined) {
      if (!entry.preview) return;
      delete entry.preview;
      this.notify(path);
      return;
    }
    const preview: ResearchPreview = {};
    if (summary !== undefined) preview.summary = summary;
    if (detail !== undefined)
      preview.detailTail = detail.length > DETAIL_TAIL_CHARS ? detail.slice(-DETAIL_TAIL_CHARS) : detail;
    entry.preview = preview;
    this.notifyThrottled(path);
  }
  source(path: string, attemptId: string, source: ResearchSource): void {
    const entry = this.current(path, attemptId);
    if (!entry) return;
    const text = (source.kind === "search" ? source.query : siteName(source.url)).trim();
    if (!text) return;
    const sources = (entry.sources ??= []);
    const counted = source.kind === "page" && this.countPage(entry, source.url);
    const listed =
      sources.length < SOURCE_LIMIT && !sources.some(item => item.kind === source.kind && item.text === text);
    if (listed) sources.push({ kind: source.kind, text });
    if (listed || counted) this.notify(path);
  }
  /** Look-ups that run at the same time may open the same page: it is one page. */
  private countPage(entry: ResearchProgress, url: string): boolean {
    const opened = this.opened.get(entry) ?? new Set<string>();
    this.opened.set(entry, opened.add(webUrlKey(url)));
    const more = opened.size !== entry.pages;
    entry.pages = opened.size;
    return more;
  }
  newAttempt(path: string, attemptId: string, now: number): void {
    const entry = this.entries.get(path);
    if (!entry) return;
    this.cancelPending(path);
    entry.attemptId = attemptId;
    entry.stage = "waiting";
    entry.stageAt = now;
    entry.slow = false;
    delete entry.resend;
    delete entry.preview;
    delete entry.query;
    delete entry.sources;
    delete entry.pages;
    this.opened.delete(entry);
    this.notify(path);
  }
  /** Removes the entry (and so its preview). With an attempt id, only if that attempt still owns it (a chart step may have taken over). */
  end(path: string, attemptId?: string): void {
    const entry = this.entries.get(path);
    if (attemptId !== undefined && entry && entry.attemptId !== attemptId) return;
    this.cancelPending(path);
    this.lastNotified.delete(path);
    if (!this.entries.delete(path)) return;
    for (const listener of [...this.listeners]) listener(path);
  }
  get(path: string): ResearchProgress | undefined {
    return this.entries.get(path);
  }
  subscribe(listener: (path: string) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) {
        this.clearAllTimers();
        this.lastNotified.clear();
      }
    };
  }

  private current(path: string, attemptId: string) {
    const entry = this.entries.get(path);
    return entry && entry.attemptId === attemptId ? entry : undefined;
  }
  private cancelPending(path: string) {
    const pending = this.pending.get(path);
    if (!pending) return;
    this.pending.delete(path);
    this.clock.clearTimeout(pending.handle);
  }
  private clearAllTimers() {
    for (const path of [...this.pending.keys()]) this.cancelPending(path);
  }
  private notify(path: string) {
    this.cancelPending(path);
    if (!this.listeners.size) return;
    this.lastNotified.set(path, this.clock.now());
    for (const listener of [...this.listeners]) listener(path);
  }
  private notifyThrottled(path: string) {
    if (!this.listeners.size || this.pending.has(path)) return;
    const wait = (this.lastNotified.get(path) ?? -Infinity) + PREVIEW_THROTTLE_MS - this.clock.now();
    if (wait <= 0) {
      this.notify(path);
      return;
    }
    const pending: { handle: unknown } = { handle: undefined };
    this.pending.set(path, pending);
    pending.handle = this.clock.setTimeout(() => {
      if (this.pending.get(path) !== pending) return;
      this.pending.delete(path);
      if (this.entries.has(path)) this.notify(path);
    }, wait);
  }
}

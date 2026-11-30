import { t } from "../../i18n";
import { existingDiagrams } from "../../core/steps/chart/insert";
import type { LivingCoordinator } from "./living-node-coordinator";
import { livingChartedContent, readLivingMarkdown, type LivingMarkdownPort } from "./living-node-markdown";
import { neutralizeLivingText } from "./living-node-provider";

/** What the chart step of an AI card needs from its caller (the view). */
export interface LivingChartPort {
  coordinator: LivingCoordinator;
  mapId: string;
  viewSession: string;
  repo: LivingMarkdownPort;
  /** The round's stop: a stop before the diagrams are written drops them. */
  signal: AbortSignal;
  /** The view still shows the map and the plugin is loaded. */
  current(): boolean;
  /** Another writer (a topic run, an expansion) works on the note. */
  busy(path: string): boolean;
  /** The diagrams setting and the style allow the chart step. */
  eligible(): boolean;
  /** The chart step's model call (logged and counted like a topic card's); returns the text with diagrams, or unchanged. */
  chart(detail: string, signal: AbortSignal, onExchange: (id: string) => void): Promise<string>;
  failExchange(id: string, reason: string): void;
  /** After the diagrams were written, with the exact bytes for undo. */
  onCommit?(path: string, before: string, after: string): void;
}

export interface LivingChartJob {
  path: string;
  /** The note exactly as the formal commit wrote it. */
  content: string;
  /** Settles when the round that wrote the note has released its cards. */
  released: Promise<void>;
}

const running = new WeakMap<LivingCoordinator, Map<string, AbortController>>();

/**
 * The chart step after an AI card's commit, in the background: it never blocks or fails the round. One job per card (a
 * newer commit stops the older job). The diagrams are written only after the round has released the card, under a short
 * lease of their own, and only when the note is still byte for byte what the commit wrote; a stop, a closed view, an
 * unload, a lock, an edit or another run on the card drops them and leaves the note as committed.
 */
export async function addLivingCharts(
  port: LivingChartPort,
  job: LivingChartJob
): Promise<"written" | "skipped" | "dropped"> {
  let output: string;
  try {
    const knowledge = readLivingMarkdown(job.content);
    output = knowledge.output.text;
    // Same rule as a topic card: a card whose output already has a diagram gets no chart call.
    if (
      knowledge.output.owner !== "ai" ||
      !output.trim() ||
      existingDiagrams(output).count > 0 ||
      port.signal.aborted ||
      !port.current() ||
      !port.eligible()
    )
      return "skipped";
  } catch {
    // An unreadable note or an unavailable chart service: the commit stands without diagrams.
    return "skipped";
  }
  let jobs = running.get(port.coordinator);
  if (!jobs) running.set(port.coordinator, (jobs = new Map<string, AbortController>()));
  jobs.get(job.path)?.abort();
  const controller = new AbortController();
  jobs.set(job.path, controller);
  const stop = (): void => controller.abort();
  port.signal.addEventListener("abort", stop, { once: true });
  const untrack = port.coordinator.track(controller);
  let exchangeId = "";
  // The job runs unawaited (void): a log that cannot record the drop must not turn into an unhandled rejection.
  const fail = (reason: string): void => {
    try {
      port.failExchange(exchangeId, reason);
    } catch (error) {
      console.warn("Visual Agent Map chart step", error);
    }
  };
  const live = (): boolean => !controller.signal.aborted && !port.signal.aborted && port.current();
  try {
    const charted = await port.chart(output, controller.signal, id => {
      exchangeId = id;
    });
    if (!live()) throw new DOMException("Aborted", "AbortError");
    // Diagram text is AI text: it passes the same sanitizer as the card's output.
    const safe = neutralizeLivingText(charted);
    if (safe === output) return "skipped";
    await job.released;
    if (!live()) throw new DOMException("Aborted", "AbortError");
    let next: string;
    try {
      next = livingChartedContent(job.content, safe);
    } catch {
      fail(t("log.chart_stale_not_applied"));
      return "dropped";
    }
    // A short lease of its own: a round that holds the card (or starts meanwhile) wins, and the diagrams are dropped.
    const lease = port.busy(job.path)
      ? undefined
      : port.coordinator.acquire(port.mapId, port.viewSession, [job.path], true);
    if (!lease) {
      fail(t("log.chart_stale_not_applied"));
      return "dropped";
    }
    try {
      const outcome = await port.repo.updateNoteRawGuarded(
        job.path,
        content => (content === job.content ? next : content),
        {
          expectedContent: job.content,
          authorize: () => lease.current() && live()
        }
      );
      if (outcome !== "written") {
        fail(t(live() ? "log.chart_stale_not_applied" : "log.chart_stopped_not_applied"));
        return "dropped";
      }
    } finally {
      lease.release();
    }
    try {
      port.onCommit?.(job.path, job.content, next);
    } catch {
      // The diagrams are written; a history that cannot refresh does not undo them.
    }
    return "written";
  } catch (error) {
    if (controller.signal.aborted || port.signal.aborted || (error instanceof Error && error.name === "AbortError"))
      fail(t("log.chart_stopped_not_applied"));
    else {
      console.warn("Visual Agent Map chart step", error);
      fail(t("log.chart_not_added_0", "apply_error"));
    }
    return "dropped";
  } finally {
    port.signal.removeEventListener("abort", stop);
    untrack();
    if (jobs.get(job.path) === controller) jobs.delete(job.path);
  }
}

import { attemptsOf, MAX_STEP_ATTEMPTS } from "../../core/book-pipeline/model";
import { formatPipelineLog } from "../../core/book-pipeline/log";
import { markerPlaceLines } from "../../core/book-pipeline/image-slots";
import { dedupeFigures } from "../../core/book-pipeline/refind-slot";
import {
  appendResearchNote,
  carryImageSection,
  carryWorkLog,
  extractProofRecords,
  hidePipelineLog,
  normalizeWorkRecords,
  workLogLines
} from "../../core/book-pipeline/note-sections";
import type { AtlasReservation } from "./book-chapter-pictures";
import type { Drive } from "./book-run-types";

/**
 * An atlas chapter's markers must stand in the arranged order: a wrong order is asked again (true; the reservation stays); on the last try
 * it is kept and logged (false), and the proof shows the notice.
 */
export function atlasOrderAgain(
  log: (line: string) => void,
  drive: Pick<Drive, "store">,
  runId: string,
  nodeId: string,
  detail: string,
  atlas: AtlasReservation
): boolean {
  // Where each picture will stand (a marker inside a paragraph puts its picture after that paragraph; pictures of one paragraph go in slot order).
  const lines = [...markerPlaceLines(detail, atlas.slots)].sort((a, b) => a[0] - b[0]).map(one => one[1]);
  if (!lines.some((at, i) => i > 0 && at < lines[i - 1])) return false;
  const tries = attemptsOf(drive.store.state, nodeId).write;
  const again = tries < MAX_STEP_ATTEMPTS;
  log(
    formatPipelineLog({
      event: "atlas_order",
      runId,
      card: nodeId,
      step: "write",
      attempt: tries,
      result: again ? "again" : "accepted",
      ms: 0
    })
  );
  return again;
}

/**
 * A rewrite that replaced the whole Detail drops the work records and the picture section: the card's earlier log lines, its latest proof record
 * (its lines are in `knownLines` by construction) and its `### 圖像` section come back; the next proof replaces the record.
 * The write-back's own log section (or an older Research notes section) is turned into the hidden callout first, the card's first write in the new form.
 * Only the card's own earlier content (never what the author wrote this time) is turned into the hidden form.
 */
export function carriedDetail(
  cardDetail: string,
  writtenDetail: string,
  hasSlots: boolean,
  backupPath: string | undefined
): string {
  const earlier = normalizeWorkRecords(cardDetail);
  let carried = carryWorkLog(earlier, hidePipelineLog(writtenDetail, new Set(workLogLines(earlier)), backupPath));
  for (const record of extractProofRecords(earlier).slice(-1)) carried = appendResearchNote(carried, record).text;
  // #12: an old Prompt (no picture plan) keeps the card's picture section; a card with a plan gets its pictures from the slots.
  if (!hasSlots) carried = carryImageSection(cardDetail, carried);
  // The author's rewrites and the fix/expand passes can leave one picture more than once; each address stays once.
  return dedupeFigures(carried).detail;
}

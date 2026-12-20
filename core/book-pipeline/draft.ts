/** A chapter's cut-off write step and where it got to ({@link BookDraft}): saved, read back and dropped in the run state. */
import type { BookDraft, BookPipelineData } from "./model";
import { cardRevision, type Committed, type StepToken } from "./machine";

const clone = (data: BookPipelineData): BookPipelineData => JSON.parse(JSON.stringify(data)) as BookPipelineData;

/**
 * Saves where a chapter's write step got to ({@link BookDraft}). Kept even when a stop came meanwhile (that is what it is for), but only
 * for the same run and while the card's revision is still the one the step started under.
 */
export function recordDraft(
  data: BookPipelineData,
  token: StepToken,
  draft: Omit<BookDraft, "revision" | "lengthRound">
): Committed {
  const nodeId = token.nodeId;
  if (!nodeId || token.kind !== "write" || data.runId !== token.runId || cardRevision(data, nodeId) !== token.revision)
    return { state: data, accepted: false };
  const next = clone(data);
  next.drafted = {
    ...(next.drafted ?? {}),
    [nodeId]: {
      revision: token.revision,
      ...(token.lengthRound !== undefined ? { lengthRound: token.lengthRound } : {}),
      ...draft
    }
  };
  next.revision++;
  return { state: next, accepted: true };
}

/** The draft record a write step may go on from: same run, revision and length round as `token`. Undefined when there is none or it is stale. */
export function draftFor(data: BookPipelineData, token: StepToken): BookDraft | undefined {
  const draft = token.nodeId && data.runId === token.runId ? data.drafted?.[token.nodeId] : undefined;
  if (!draft || draft.revision !== token.revision || (draft.lengthRound ?? 0) !== (token.lengthRound ?? 0))
    return undefined;
  return draft;
}

/** Drops a chapter's draft record (its write step ended: written, or failed). No change when there is none. */
export function clearDraft(data: BookPipelineData, nodeId: string): Committed {
  if (!data.drafted?.[nodeId]) return { state: data, accepted: false };
  const next = clone(data);
  delete next.drafted![nodeId];
  if (!Object.keys(next.drafted!).length) delete next.drafted;
  next.revision++;
  return { state: next, accepted: true };
}

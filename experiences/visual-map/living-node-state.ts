import { createHash } from "node:crypto";

export interface LivingRead {
  id: string;
  revision: string;
  scope: string;
}

export interface LivingInput {
  configRevision: string;
  model: string;
  language: string;
  reads: readonly LivingRead[];
}

const digest = (value: string): string => createHash("sha256").update(value).digest("hex");
const canonical = (values: readonly string[]): string[] => [...new Set(values)].sort();

/** Configuration identity is independent of display order and execution times. */
export function livingConfigRevision(prompt: string, sourceIds: readonly string[]): string {
  return digest(JSON.stringify([prompt.trim(), canonical(sourceIds)]));
}

export function livingInputRevision(input: LivingInput): string {
  const reads = canonical(input.reads.map(read => JSON.stringify([read.id, read.revision, read.scope])));
  return digest(JSON.stringify([input.configRevision, input.model, input.language, reads]));
}

export interface LivingCandidateIdentity {
  executionId: string;
  cardId: string;
  mapId: string;
  baseRevision: string;
  inputRevision: string;
  viewSession: string;
}

export interface LivingCommitCheck extends LivingCandidateIdentity {
  locked: boolean;
  aborted: boolean;
  dependenciesReady: boolean;
  alreadyCommitted: boolean;
}

/** Compare at the write boundary, not only before the AI call. The storage port must serialize this with the write. */
export function canCommitLivingCandidate(candidate: LivingCandidateIdentity, current: LivingCommitCheck): boolean {
  return (
    !!candidate.executionId &&
    !!candidate.cardId &&
    !!candidate.mapId &&
    !!candidate.baseRevision &&
    !!candidate.inputRevision &&
    !!candidate.viewSession &&
    !current.locked &&
    !current.aborted &&
    current.dependenciesReady &&
    !current.alreadyCommitted &&
    candidate.executionId === current.executionId &&
    candidate.cardId === current.cardId &&
    candidate.mapId === current.mapId &&
    candidate.baseRevision === current.baseRevision &&
    candidate.inputRevision === current.inputRevision &&
    candidate.viewSession === current.viewSession
  );
}

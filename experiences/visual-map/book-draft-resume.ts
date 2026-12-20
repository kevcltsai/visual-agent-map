import type { BookDraft } from "../../core/book-pipeline/model";
import type { StepToken } from "../../core/book-pipeline/machine";
import { draftFor, recordDraft } from "../../core/book-pipeline/draft";
import { formatPipelineLog } from "../../core/book-pipeline/log";
import { detailBlockOf } from "../../core/book-pipeline/note-sections";
import { hashText } from "../../core/book-pipeline/text";
import { integrityFp, readBodyRecord } from "../../core/book-pipeline/body-integrity";
import type { SlotDiagram } from "../../core/book-pipeline/image-slots";
import type { Drive, PipelineCard } from "./book-run-types";

/** What a saved draft record is checked against: the card's Prompt and its Detail block as saved (see BookDraft). */
const draftFingerprint = (raw: string, prompt: string): string =>
  hashText(`${prompt}\n\u0000\n${detailBlockOf(raw) ?? ""}`);
/** The Detail is the program's own text: it carries the fingerprint the program's write gave it, and still matches it. */
const programWrote = (raw: string): boolean => {
  const detail = detailBlockOf(raw) ?? "";
  const fp = readBodyRecord(detail)?.fp;
  return !!fp && fp === integrityFp(detail);
};

export interface DraftResume {
  /** The draft this write step goes on from; undefined = the author writes as usual. */
  resumed: BookDraft | undefined;
  /** The figure compose already ran (a resumed `composed` or `filled` draft). */
  composed: boolean;
  /** The pictures are already in (a resumed `filled` draft): no search, no fill. */
  filled: boolean;
  /** The figures a resumed compose drew, by slot; undefined when there are none. */
  figures(): Map<number, SlotDiagram> | undefined;
  /**
   * Saves where this step got to (each stage after a program write of this step): the Prompt this step was given and the Detail the
   * program wrote. A Detail changed by hand since (no longer the program's fingerprint) is not recorded: the chapter is then written again.
   */
  save(stage: BookDraft["stage"], figures?: Map<number, SlotDiagram>): Promise<void>;
}

/**
 * A write cut off after the author's draft was saved (a stop, a map change, the budget) goes on from where it got to: the author is not
 * asked again while the card's Prompt and Detail are still exactly what this step wrote (a hand edit, or a plan changed meanwhile, means
 * a fresh write under the usual rules). `afresh` (a redo, an expansion, an atlas chapter whose pictures are arranged anew) and the
 * owner's rerun always write.
 */
export function draftResume(
  ports: { readCard(path: string): Promise<PipelineCard>; log(line: string): void },
  drive: Pick<Drive, "store" | "avoid" | "rerun">,
  token: StepToken,
  card: { raw: string; prompt: string },
  path: string,
  afresh: boolean,
  attempt: number
): DraftResume {
  const nodeId = token.nodeId ?? "";
  const draft =
    !afresh && !drive.avoid.has(nodeId) && drive.rerun?.nodeId !== nodeId
      ? draftFor(drive.store.state, token)
      : undefined;
  const resumed = draft && draft.fingerprint === draftFingerprint(card.raw, card.prompt) ? draft : undefined;
  if (resumed)
    ports.log(
      formatPipelineLog({
        event: "draft_resumed",
        runId: token.runId,
        card: nodeId,
        step: "write",
        attempt,
        result: resumed.stage,
        ms: 0
      })
    );
  return {
    resumed,
    composed: resumed?.stage === "composed" || resumed?.stage === "filled",
    filled: resumed?.stage === "filled",
    figures: () =>
      resumed && resumed.stage !== "authored" && resumed.figures
        ? new Map(
            resumed.figures.map(figure => [
              figure.slot,
              {
                title: figure.title,
                mermaid: figure.mermaid,
                composed: true as const,
                ...(figure.fence ? { fence: figure.fence } : {})
              }
            ])
          )
        : undefined,
    save: async (stage, figures) => {
      const now = await ports.readCard(path);
      if (!programWrote(now.raw)) return;
      const fingerprint = draftFingerprint(now.raw, card.prompt);
      const listed = figures
        ? [...figures].map(([slot, figure]) => ({
            slot,
            title: figure.title,
            mermaid: figure.mermaid,
            ...(figure.fence ? { fence: figure.fence } : {})
          }))
        : undefined;
      await drive.store.commit(state =>
        recordDraft(state, token, { fingerprint, stage, ...(listed ? { figures: listed } : {}) })
      );
    }
  };
}

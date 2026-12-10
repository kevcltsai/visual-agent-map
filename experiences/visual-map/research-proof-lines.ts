import type { AiResult } from "../../ai/types";
import type { TaskOptions } from "./modals";
import type { MapChatLine } from "./map-chat";
import { t } from "../../i18n";
import type { ResearchProofOutcome } from "../../core/steps/research-proof/outcome";
import type { ResearchImageOutcome } from "../../core/steps/research-image/outcome";

/**
 * The completion line of the proofread of one card or of a batch (counts, not a line per card); undefined when no card was
 * proofread (Brief and the book add none). A "fix" skip means nothing was written, so its fixes and unchanged problems are not reported.
 */
export function researchProofLine(outcomes: readonly ResearchProofOutcome[]): string | undefined {
  if (!outcomes.length) return undefined;
  const join = t("ui.proof_join");
  const reason = (outcome: ResearchProofOutcome): string => t(`ui.proof_reason_${outcome.skipped!.reason}`);
  if (outcomes.length === 1) {
    const [one] = outcomes;
    if (one.skipped?.phase === "proof") return t("ui.proof_skipped_0", reason(one));
    if (one.skipped) return t("ui.proof_unfixed_0", reason(one));
    const parts = [
      ...(one.fixed ? [t("ui.proof_fixed_0", one.fixed)] : []),
      ...(one.unverified ? [t("ui.proof_unverified_0", one.unverified)] : []),
      ...(one.unchanged ? [t("ui.proof_unchanged_0", one.unchanged)] : []),
      ...(one.unreadable ? [t("ui.proof_unreadable_0", one.unreadable)] : []),
      ...(one.noSources ? [t("ui.proof_no_sources")] : [])
    ];
    return t("ui.proof_prefix_0", parts.length ? parts.join(join) : t("ui.proof_clean"));
  }
  const sum = (pick: (outcome: ResearchProofOutcome) => number): number =>
    outcomes.reduce((total, outcome) => total + pick(outcome), 0);
  const fixed = sum(outcome => (outcome.skipped ? 0 : outcome.fixed));
  const unverified = sum(outcome => outcome.unverified);
  const unchanged = sum(outcome => (outcome.skipped ? 0 : outcome.unchanged));
  const unreadable = sum(outcome => outcome.unreadable);
  const noSources = outcomes.filter(outcome => outcome.noSources).length;
  const notProofread = outcomes.filter(outcome => outcome.skipped?.phase === "proof").length;
  const notFixed = outcomes.filter(outcome => outcome.skipped?.phase === "fix").length;
  const parts = [
    ...(fixed ? [t("ui.proof_fixed_0", fixed)] : []),
    ...(unverified ? [t("ui.proof_unverified_0", unverified)] : []),
    ...(unchanged ? [t("ui.proof_unchanged_0", unchanged)] : []),
    ...(unreadable ? [t("ui.proof_unreadable_0", unreadable)] : []),
    ...(noSources ? [t("ui.proof_batch_no_sources_0", noSources)] : []),
    ...(notProofread ? [t("ui.proof_batch_skipped_0", notProofread)] : []),
    ...(notFixed ? [t("ui.proof_batch_unfixed_0", notFixed)] : [])
  ];
  return t("ui.proof_prefix_0", parts.length ? parts.join(join) : t("ui.proof_clean"));
}

/**
 * The completion line of the picture search of one card or of a batch (counts, not a line per card); undefined when no card was
 * searched or allowed a search. One card: the picture was added, none was found, or the search did not run and why.
 */
export function researchImageLine(outcomes: readonly ResearchImageOutcome[]): string | undefined {
  if (!outcomes.length) return undefined;
  if (outcomes.length === 1) {
    const [one] = outcomes;
    if (one.added) return t("ui.image_prefix_0", t("ui.image_added"));
    if (!one.skipped || one.skipped === "none") return t("ui.image_prefix_0", t("ui.image_none"));
    return t("ui.image_skipped_0", t(`ui.image_reason_${one.skipped}`));
  }
  const added = outcomes.filter(outcome => outcome.added).length;
  const none = outcomes.filter(outcome => !outcome.added && (!outcome.skipped || outcome.skipped === "none")).length;
  const notSearched = outcomes.length - added - none;
  const parts = [
    ...(added ? [t("ui.image_batch_added_0", added)] : []),
    ...(none ? [t("ui.image_batch_none_0", none)] : []),
    ...(notSearched ? [t("ui.image_batch_skipped_0", notSearched)] : [])
  ];
  return t("ui.image_prefix_0", parts.join(t("ui.proof_join")));
}

/** Web activity of the topics a research batch finished: the searches made. */
export interface ResearchWebTally {
  searches: number;
  /** The one line that says whether the run looked for images and videos, and why (settings or this chat request). */
  media?: string;
  /** What the proofread of each Standard or In-depth card came to; nothing for a card that was never proofread. */
  proof?: ResearchProofOutcome[];
  /** What the picture search of each researched card without a picture came to; nothing for a card that was not searched or allowed a search. */
  image?: ResearchImageOutcome[];
}
/** Whether a research looked for images and videos and why: the settings decided unless the chat's one-time words did. The research depth never changes it (it only turns charts off). */
export function researchMediaLine(
  choices: Pick<TaskOptions, "visualMode" | "videoMode">,
  byChat: { images: boolean; videos: boolean }
): string {
  const part = (mode: string | undefined, chat: boolean): string[] => [
    t(mode === "on" ? "ui.research_media_on" : "ui.research_media_off"),
    t(chat ? "ui.research_media_chat" : "ui.research_media_settings")
  ];
  return t(
    "ui.research_media_line_0_1_2_3",
    ...part(choices.visualMode, byChat.images),
    ...part(choices.videoMode, byChat.videos)
  );
}

/** Adds what the proofread and the picture search of one researched card came to (nothing for a card that was not written). */
export function tallyResearch(web: ResearchWebTally, result: Pick<AiResult, "proof" | "image"> | undefined): void {
  if (result?.proof) (web.proof ??= []).push(result.proof);
  if (result?.image) (web.image ??= []).push(result.image);
}
/** The line that says how many web searches a research batch made (none when the AI made no search). */
export function researchWebLines(web: ResearchWebTally): MapChatLine[] {
  const proof = researchProofLine(web.proof ?? []);
  const image = researchImageLine(web.image ?? []);
  return [
    ...(web.searches ? [{ status: "done" as const, text: t("ui.multi_research_searches_0", web.searches) }] : []),
    ...(web.media ? [{ status: "done" as const, text: web.media }] : []),
    ...(proof ? [{ status: "done" as const, text: proof }] : []),
    ...(image ? [{ status: "done" as const, text: image }] : [])
  ];
}

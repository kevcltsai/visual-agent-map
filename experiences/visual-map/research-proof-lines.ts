import { t } from "../../i18n";
import type { ResearchProofOutcome } from "../../core/steps/research-proof/outcome";
import type { ResearchImageOutcome } from "../../core/steps/research-image/outcome";

/** Sentences no page was found to hold, or not the year of. */
const unverifiedIn = (outcome: ResearchProofOutcome): number => outcome.unverified + (outcome.undated ?? 0);
/** Sources nobody read. When every sentence was compared, only one that a sentence rests on (a picture's address is none). */
const unreadIn = (outcome: ResearchProofOutcome): number =>
  outcome.compared === undefined || outcome.openFrom?.some(item => item.read === false) ? outcome.unreadable : 0;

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
      ...(one.claimsRemoved ? [t("ui.proof_removed_0", one.claimsRemoved)] : []),
      ...(unverifiedIn(one) ? [t("ui.proof_unverified_0", unverifiedIn(one))] : []),
      ...(one.unchanged ? [t("ui.proof_unchanged_0", one.unchanged)] : []),
      ...(unreadIn(one) ? [t("ui.proof_unreadable_0", unreadIn(one))] : []),
      ...(one.noSources ? [t("ui.proof_no_sources")] : [])
    ];
    return t("ui.proof_prefix_0", parts.length ? parts.join(join) : t("ui.proof_clean"));
  }
  const sum = (pick: (outcome: ResearchProofOutcome) => number): number =>
    outcomes.reduce((total, outcome) => total + pick(outcome), 0);
  const fixed = sum(outcome => (outcome.skipped ? 0 : outcome.fixed));
  const unverified = sum(unverifiedIn);
  const removed = sum(outcome => (outcome.skipped ? 0 : (outcome.claimsRemoved ?? 0)));
  const unchanged = sum(outcome => (outcome.skipped ? 0 : outcome.unchanged));
  const unreadable = sum(unreadIn);
  const noSources = outcomes.filter(outcome => outcome.noSources).length;
  const notProofread = outcomes.filter(outcome => outcome.skipped?.phase === "proof").length;
  const notFixed = outcomes.filter(outcome => outcome.skipped?.phase === "fix").length;
  const parts = [
    ...(fixed ? [t("ui.proof_fixed_0", fixed)] : []),
    ...(removed ? [t("ui.proof_removed_0", removed)] : []),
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
    if (one.added)
      return t("ui.image_prefix_0", one.count ? t("ui.image_added_count_0", one.count) : t("ui.image_added"));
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

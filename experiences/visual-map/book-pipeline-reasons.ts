import { t, type TranslationKey } from "../../i18n";

/**
 * Reasons in one line: the panel's separator between them, none after a piece that already ends a sentence (live v5: 「位置不符。，刪除或改寫…」);
 * a sentence end in a Latin script keeps one space. Its own module: the card view and the review panel both use it (no import cycle).
 */
export function joinReasons(parts: readonly string[]): string {
  const sep = t("ui.book_panel_lead_sep");
  return parts.reduce((out, part, at) => {
    if (!at) return part;
    if (!/[。！？.!?]\s*$/.test(out)) return out + sep + part;
    return /[.!?]\s*$/.test(out) ? `${out.trimEnd()} ${part}` : out.trimEnd() + part;
  }, "");
}

/** `write failed: <code> + <the issue the chapter still had>`: a failed rewrite of a chapter that keeps its text keeps its reasons too (live v6). */
const CARRIED = /^((?:plan|write|proof) failed: \S+) \+ (\S[\s\S]*)$/;
const FAILED_ONLY = /^(?:plan|write|proof) failed: \S+$/;
/** The failure and the reasons it carries, or undefined for an issue that carries none. */
export function splitCarriedIssue(issue: string): { failure: string; carried: string } | undefined {
  const found = CARRIED.exec(issue.trim());
  return found ? { failure: found[1], carried: found[2].trim() } : undefined;
}
/** `failure` with every reason of `previous` it does not replace (an earlier failure in `previous` is dropped, never stacked). */
export function carryIssue(failure: string, previous: string | undefined): string {
  const before = (previous ?? "").trim();
  const carried = splitCarriedIssue(before)?.carried ?? (FAILED_ONLY.test(before) ? "" : before);
  return carried ? `${failure} + ${carried}` : failure;
}

const STEP_KEY = { plan: "ui.book_step_plan", write: "ui.book_step_write", proof: "ui.book_step_self_check" } as const;
const REASON_KEY: Record<string, TranslationKey> = {
  missing: "ui.book_reason_missing",
  card_removed: "ui.book_reason_card_removed",
  backup_failed: "ui.book_reason_backup_failed",
  discarded: "ui.book_reason_discarded",
  empty_list: "ui.book_reason_empty_list",
  no_body: "ui.book_reason_no_body",
  fix_no_body: "ui.book_reason_fix_no_body",
  rewrite_no_body: "ui.book_reason_rewrite_no_body",
  invalid_reply: "ui.book_reason_invalid_reply",
  failed: "ui.book_reason_failed",
  images_search_failed: "ui.book_reason_images_search_failed",
  author_failed: "ui.book_reason_author_failed",
  unparsable: "ui.book_reason_unparsable",
  missing_item: "ui.book_reason_checklist_mismatch",
  duplicate_item: "ui.book_reason_checklist_mismatch",
  unknown_item: "ui.book_reason_checklist_mismatch",
  no_open_page: "ui.book_reason_no_open_page",
  all_facts_unverified: "ui.book_reason_all_facts_unverified",
  invalid_step: "ui.book_reason_invalid_reply",
  unsafe_body: "ui.book_reason_unsafe_body",
  fix_no_edits: "ui.book_reason_fix_no_edits",
  fix_lost_text: "ui.book_reason_fix_lost_text",
  no_view: "ui.book_reason_no_view",
  chapters_too_long: "ui.book_reason_chapters_too_long"
};

/** A step failure with a plain sentence (cause and next step) instead of "step failed: reason"; keyed `step:code`. */
const PLAIN_KEY: Record<string, TranslationKey> = {
  "plan:ai_locked": "ui.ai_locked_notice",
  "write:ai_locked": "ui.ai_locked_notice",
  "proof:ai_locked": "ui.ai_locked_notice",
  "write:no_body": "ui.book_plain_write_no_body",
  "write:fix_no_body": "ui.book_plain_write_fix_no_body",
  "write:rewrite_no_body": "ui.book_plain_write_rewrite_no_body",
  "write:author_failed": "ui.book_plain_write_author_failed",
  "write:images_search_failed": "ui.book_plain_write_images_search_failed",
  "write:hand_edited": "ui.book_plain_write_hand_edited",
  "proof:no_body": "ui.book_plain_proof_no_body",
  "proof:empty_list": "ui.book_plain_proof_empty_list",
  "proof:unparsable": "ui.book_plain_proof_unparsable",
  "proof:missing_item": "ui.book_plain_proof_mismatch",
  "proof:duplicate_item": "ui.book_plain_proof_mismatch",
  "proof:unknown_item": "ui.book_plain_proof_mismatch",
  "proof:no_open_page": "ui.book_plain_proof_no_open_page",
  "proof:invalid_reply": "ui.book_plain_proof_invalid_reply",
  "proof:failed": "ui.book_plain_proof_failed"
};

/** A step failure, an unmet check or the consistency issue as the sentence shown on the card. */
export function plainIssueText(issue: string): string {
  if (issue.trim() === "consistency") return t("ui.book_issue_consistency");
  const failed = /^(plan|write|proof) failed: (\S+)$/.exec(issue.trim());
  if (failed) {
    const step = failed[1] as keyof typeof STEP_KEY;
    const plain = Object.prototype.hasOwnProperty.call(PLAIN_KEY, `${step}:${failed[2]}`)
      ? PLAIN_KEY[`${step}:${failed[2]}`]
      : undefined;
    if (plain) return t(plain);
    const reason = Object.prototype.hasOwnProperty.call(REASON_KEY, failed[2]) ? REASON_KEY[failed[2]] : undefined;
    if (reason) return t("ui.book_issue_step_0_1", t(STEP_KEY[step]), t(reason));
  }
  const unmet = /^proof unmet: (\S+(?: \S+)*)$/.exec(issue.trim());
  if (unmet && unmet[1] === "facts_unverified") return t("ui.book_reason_all_facts_unverified");
  if (unmet) return t("ui.book_issue_unmet_0", unmet[1]);
  return t("ui.book_issue_unknown");
}

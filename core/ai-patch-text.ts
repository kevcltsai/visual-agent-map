import { summaryAsText } from "../ai/markdown-neutralize";
import { programStamp } from "./book-pipeline/body-integrity";
import { detailAiHash, summaryTextHash, summaryWhoseTagsStay } from "./detail-ai-hash";
import { inertCode } from "./inert-code";
import { pointsFromMark } from "./points-from";
import type { NotePatch } from "./repository-note-types";
import { sanitizeModelTitle } from "./title-safety";

/** What a card says now, for what stays of it in an AI's new text. */
export type CardWords = Pick<
  NotePatch,
  "title" | "summary" | "detail" | "prompt" | "rules" | "preview" | "newFindings"
> & {
  /** The summary and the preview whose tags an AI's new ones keep: never ones the AI wrote itself. */
  keptSummary?: string;
  keptPreview?: string;
};

/**
 * An AI's patch of a card with nothing in it that a plugin would run. Every AI write of a card comes past here before anything is
 * compared or recorded, so the note's record of who wrote what is of the words really saved. What stood in the same field of the card,
 * in the cards it was made from, or in `stood` stays word for word.
 */
export function aiPatchAsText(patch: NotePatch, words: () => CardWords, stood = ""): NotePatch {
  const next: NotePatch = { ...patch };
  let card: CardWords | undefined;
  const made = patch.madeFrom ?? [];
  const old = (...parts: readonly (string | undefined)[]): string => [...parts, stood].filter(Boolean).join("\n\n");
  /** `before` is only asked for when something in the text would run. */
  const plain = (text: string, before: (card: CardWords) => string): string =>
    inertCode(text) === text ? text : inertCode(text, before((card ??= words())));

  if (patch.title !== undefined && inertCode(patch.title) !== patch.title && patch.title !== (card ??= words()).title)
    next.title = sanitizeModelTitle(patch.title);
  /** The summary and its copies also keep no tag that would hide words ({@link summaryAsText}). */
  const short = (text: string, before: (card: CardWords) => string): string =>
    summaryAsText(text) === text ? text : summaryAsText(text, before((card ??= words())));

  if (patch.summary !== undefined)
    next.summary = short(patch.summary, now => old(now.keptSummary, ...made.map(summaryWhoseTagsStay)));
  if (patch.detail !== undefined)
    next.detail = plain(patch.detail, now => old(now.detail, ...made.flatMap(note => [note.summary, note.detail])));
  // A chapter's fingerprint is of its text.
  if (next.detail !== patch.detail) next.detail = programStamp(patch.detail!, next.detail!);
  for (const key of ["prompt", "rules", "newFindings"] as const)
    if (patch[key] !== undefined) next[key] = plain(patch[key], now => old(now[key]));
  for (const key of ["preview", "previewSection"] as const) {
    const said = patch[key];
    if (said === undefined || summaryAsText(said) === said) continue;
    // A preview written back word for word is not the AI's writing.
    if (said !== (card ??= words()).preview) next[key] = short(said, now => old(now.keptPreview));
  }
  if (patch.autoPreview !== undefined)
    next.autoPreview = short(patch.autoPreview, now =>
      old(now.keptPreview, now.keptSummary, ...made.map(summaryWhoseTagsStay))
    );
  if (patch.visualReferences !== undefined)
    next.visualReferences = short(patch.visualReferences, now => old(now.detail));
  if (patch.previewEdits)
    next.previewEdits = patch.previewEdits.map(edit => ({
      old: edit.old,
      new: short(edit.new, now => old(now.keptPreview && edit.old))
    }));
  if (patch.titleSuggestion)
    next.titleSuggestion = {
      ...patch.titleSuggestion,
      title: sanitizeModelTitle(patch.titleSuggestion.title),
      reason: inertCode(patch.titleSuggestion.reason)
    };

  // A record the caller took of its own text is taken again of the text that is saved.
  if (next.summary !== patch.summary || next.detail !== patch.detail) {
    if (patch.summary !== undefined && patch.summaryTextHash === summaryTextHash(patch.summary))
      next.summaryTextHash = summaryTextHash(next.summary!);
    if (patch.detail !== undefined && patch.detailAiHash === detailAiHash(patch.detail))
      next.detailAiHash = detailAiHash(next.detail!);
    if (patch.summary !== undefined && patch.pointsFrom) {
      const from = patch.detail ?? (card ??= words()).detail ?? "";
      if (patch.pointsFrom === pointsFromMark(patch.summary, from))
        next.pointsFrom = pointsFromMark(next.summary!, next.detail ?? from);
    }
  }
  return next;
}

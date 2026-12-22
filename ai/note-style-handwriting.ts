import type { ContentLanguage } from "../i18n";
import type { Note } from "../repository";
import { isPureAiDetail } from "../core/detail-ai-hash";
import { KIND_DEFAULT_RECIPE } from "./note-style-recipe";
import type { NoteStyleStore, RunStyle, RunStyleRequest } from "./note-style-store";

/** The standard sections: what a plain topic used before "AI suggested" became the default. */
const STANDARD_STYLE = "builtin:general";

/**
 * The request of a run. A run that only adds its findings on top of a note that is not pure AI text (`handwritten`) must not
 * insert them into the writer's own sections, which is what "AI suggested" does when it follows the note. So when "AI
 * suggested" is only the default (the user and the card chose no style), that run uses the standard sections, as the default
 * did before. A style the user chose is never replaced.
 */
export function handwritingRequest(
  settings: { noteStyleByKind?: Record<string, unknown> },
  request: RunStyleRequest,
  handwritten?: boolean
): RunStyleRequest {
  const { kind, topic, choice } = request;
  const onlyDefault =
    KIND_DEFAULT_RECIPE[kind] === "builtin:ai-suggested" &&
    !choice?.style &&
    !topic?.style &&
    !topic?.template &&
    !topic?.tone &&
    !settings.noteStyleByKind?.[kind];
  return handwritten && onlyDefault ? { ...request, choice: { style: STANDARD_STYLE } } : request;
}

/** The style of a topic run from its note (see {@link handwritingRequest}). */
export function runNoteStyle(
  store: NoteStyleStore,
  settings: { noteStyleByKind?: Record<string, unknown> },
  input: { note: Note; outputLanguage: ContentLanguage; rewrite?: boolean }
): RunStyle {
  const { note, outputLanguage, rewrite } = input;
  return store.runStyle(
    handwritingRequest(
      settings,
      {
        topic: { style: note.noteStyle, template: note.detailTemplateId, tone: note.toneId },
        kind: note.topicKind ?? "topic",
        outputLanguage,
        detail: note.detail,
        ...(rewrite ? { rewrite } : {})
      },
      // A whole rewrite is not held to the writer's text.
      !rewrite && !isPureAiDetail(note)
    )
  );
}

/**
 * Whether a run must resolve its style again from the Detail it sends: the note's sections decide an "AI suggested" run and
 * the Detail can change after the caller resolved it; a whole rewrite ("fresh") is not held to them; and a note that is not
 * pure AI text only gets the findings on top (see {@link runNoteStyle}).
 */
export function needsNewStyle(style: RunStyle, note: Note, rewrite: boolean): boolean {
  const sections = style.aiSections;
  return (
    !!sections &&
    (sections.forDetail !== note.detail || (rewrite && sections.mode !== "decide") || !isPureAiDetail(note))
  );
}

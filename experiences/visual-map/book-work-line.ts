import { t } from "../../i18n";
import type { PipelineStage } from "../../core/book-pipeline/model";
import type { BookStructure, CardPlace } from "../../core/book-pipeline/structure";
import type { BookBarState, BookCurrent } from "./book-pipeline-ui";

/** The work line of a card being written or proofread: which chapter (of how many), and how many chapters are written and proofread. */
export function workLineOf(
  structure: BookStructure,
  order: readonly string[],
  place: CardPlace,
  current: BookCurrent,
  stageOf: (nodeId: string) => PipelineStage | undefined,
  titleOf?: (nodeId: string) => string | undefined
): BookBarState["workLine"] {
  if (current.step !== "write" && current.step !== "images" && current.step !== "proof") return undefined;
  const chapters = structure.chapters.length;
  const id = order[(current.chapter as number) - 1] ?? "";
  const title = titleOf?.(id) ?? "";
  // A card in its one automatic fix round is being revised, not written for the first time (the line still names it).
  const verb = current.fix ? "fix" : current.step === "proof" ? "proof" : "write";
  const chapter = place.kind === "section" ? structure.placeOf(place.chapterId ?? "")?.chapter : place.chapter;
  const at =
    place.kind === "preface" || !chapter
      ? t(`ui.book_work_${verb}_preface_0`, chapters)
      : t(`ui.book_work_${verb}_${place.kind === "section" ? "section" : "chapter"}_0_1_2`, chapter, chapters, title);
  // A chapter counts once it and every one of its sections are written (proofread).
  const all = (chapterId: string, ok: (stage: PipelineStage | undefined) => boolean): boolean =>
    [chapterId, ...structure.sectionsOf(chapterId)].every(cardId => ok(stageOf(cardId)));
  const proofread = (stage: PipelineStage | undefined): boolean => stage === "checked" || stage === "needs-review";
  const written = structure.chapters.filter(c => all(c, stage => stage === "written" || proofread(stage))).length;
  // "Proofread" counts only chapters that passed; one still marked "needs you" is named apart so it is not read as finished.
  const checked = structure.chapters.filter(c => all(c, stage => stage === "checked")).length;
  const needsYou = structure.chapters.filter(c => all(c, proofread) && !all(c, stage => stage === "checked")).length;
  return {
    at,
    done: needsYou
      ? t("ui.book_work_done_needs_you_0_1_2", written, checked, needsYou)
      : t("ui.book_work_done_0_1", written, checked)
  };
}

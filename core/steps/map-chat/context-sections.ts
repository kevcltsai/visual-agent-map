import { renderTemplate } from "../../step-runner";
import type { MapChatBookLength, MapChatContext } from "../../map-chat-context";
import bookOutlineEn from "./book-outline.en.md";
import bookOutlineZh from "./book-outline.zh.md";
import bookLengthEn from "./book-length.en.md";
import bookLengthZh from "./book-length.zh.md";
import selectedImageEn from "./selected-image.en.md";
import selectedImageZh from "./selected-image.zh.md";
import noSelectedImageEn from "./no-selected-image.en.md";
import noSelectedImageZh from "./no-selected-image.zh.md";
import bookPlanEn from "./book-plan.en.md";
import bookPlanZh from "./book-plan.zh.md";
import firstLevelEn from "./first-level.en.md";
import firstLevelZh from "./first-level.zh.md";
import anchorActionsEn from "./anchor-actions.en.md";
import anchorActionsZh from "./anchor-actions.zh.md";
import aimRuleEn from "./aim-rule.en.md";
import aimRuleZh from "./aim-rule.zh.md";
import webOffEn from "./web-off.en.md";
import webOffZh from "./web-off.zh.md";
import ownNotesEn from "./own-notes-missing.en.md";
import ownNotesZh from "./own-notes-missing.zh.md";
import ownNotesTopicEn from "./own-notes-topic.en.md";
import ownNotesTopicZh from "./own-notes-topic.zh.md";

/** The size sentence of an outline asked with an answer (reader, reading time, about how many cards fit); nothing without one. */
function bookLengthRule(length: MapChatBookLength | undefined, zh: boolean): string {
  if (!length) return "";
  const reader = length.reader ? JSON.stringify(length.reader) : zh ? "未指定" : "not given";
  const text = renderTemplate(zh ? bookLengthZh : bookLengthEn, {
    reader,
    minutes: String(length.minutes),
    cards: String(length.cards)
  });
  return `${text} `;
}

/**
 * The map chat prompt's sections that only matter when the context has their field, filled in only then (the rest of the
 * prompt is the same every turn). The picture and book-plan sections keep the blank line that followed them, so a turn that
 * has the field gets the bytes it got when they were part of prompt.*.md.
 */
export function contextSections(
  context: MapChatContext,
  zh: boolean
): Record<
  | "bookOutlineRule"
  | "selectedImageRule"
  | "bookPlanRule"
  | "anchorActions"
  | "aimRule"
  | "firstLevelRule"
  | "webOffRule"
  | "ownNotesRule",
  string
> {
  const ownNotes = zh ? { none: ownNotesZh, topic: ownNotesTopicZh } : { none: ownNotesEn, topic: ownNotesTopicEn };
  return {
    // Only a map that is still empty is drawn while it is written (growing-map.ts), so only then are the titles listed first.
    firstLevelRule: context.emptyMap ? (zh ? firstLevelZh : firstLevelEn).trim() : "",
    // The anchor actions only work on the selected annotated image; the rest of the turns never need them.
    anchorActions: context.selectedImage ? `\n${(zh ? anchorActionsZh : anchorActionsEn).trim()}` : "",
    // An AIM map has no appearance, types or relations; every other map never reads the sentences.
    aimRule: context.aimMap ? `${zh ? "" : " "}${(zh ? aimRuleZh : aimRuleEn).trim()}` : "",
    bookOutlineRule: context.bookOutline
      ? bookLengthRule(context.bookLength, zh) + (zh ? bookOutlineZh : bookOutlineEn)
      : "",
    // Without a selection only the section's last sentence applies (ask the user to click the picture; no actions).
    selectedImageRule: `${(context.selectedImage ? (zh ? selectedImageZh : selectedImageEn) : zh ? noSelectedImageZh : noSelectedImageEn).trim()}\n\n`,
    bookPlanRule: context.bookPlan ? `${(zh ? bookPlanZh : bookPlanEn).trim()}\n\n` : "",
    // Without it the reply promises a look-up that the program then has to take back under the answer.
    webOffRule: context.webOff ? `${(zh ? webOffZh : webOffEn).trim()}\n\n` : "",
    // The prompt tells the AI not to say that it writes from what it knows; here the user must hear it.
    ownNotesRule: context.ownNotesMissing ? `${ownNotes[context.ownNotesMissing].trim()}\n\n` : ""
  };
}

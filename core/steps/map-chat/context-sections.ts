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
): Record<"bookOutlineRule" | "selectedImageRule" | "bookPlanRule", string> {
  return {
    bookOutlineRule: context.bookOutline
      ? bookLengthRule(context.bookLength, zh) + (zh ? bookOutlineZh : bookOutlineEn)
      : "",
    // Without a selection only the section's last sentence applies (ask the user to click the picture; no actions).
    selectedImageRule: `${(context.selectedImage ? (zh ? selectedImageZh : selectedImageEn) : zh ? noSelectedImageZh : noSelectedImageEn).trim()}\n\n`,
    bookPlanRule: context.bookPlan ? `${(zh ? bookPlanZh : bookPlanEn).trim()}\n\n` : ""
  };
}

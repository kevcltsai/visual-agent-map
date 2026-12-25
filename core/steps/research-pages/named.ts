import type { TaskContext } from "../../../ai/types";
import { instructionLanguageOf, type ContentLanguage } from "../../../i18n";
import { allowedUrl } from "../../argument-map/source-proof";
import { webUrlKey, webUrlsIn } from "../../web-sources";

const EMBED = /!\[[^\]\n]*\]\([^)\n]*\)/g;

/**
 * The web pages the user named for a card: the public addresses in the card's title and task, in the text blocks under it and in the
 * request its plan was made from, each once and as https. The links of the written note are not among them: an AI put those there.
 */
export function namedPages(context: Pick<TaskContext, "title" | "task" | "userTexts" | "planUserText">): string[] {
  const words = [context.title, context.task, context.planUserText, context.userTexts].filter(Boolean).join("\n");
  const pages = new Map<string, string>();
  for (const found of webUrlsIn(words.replace(EMBED, ""))) {
    const url = found.replace(/^http:/i, "https:");
    if (allowedUrl(url) && !pages.has(webUrlKey(url))) pages.set(webUrlKey(url), url);
  }
  return [...pages.values()];
}

const NOTES = {
  zh: {
    unopened: "使用者指定的網頁打不開，沒有讀到：",
    empty: "使用者指定的網頁讀過了，沒有這幾段要的內容：",
    over: "使用者指定的網頁太多，這一頁沒有讀："
  },
  en: {
    unopened: "A page the user named could not be opened and was not read: ",
    empty: "A page the user named was read and holds nothing for these sections: ",
    over: "The user named too many pages; this one was not read: "
  }
} as const;

/** What the writer is told about a named page that gave nothing. Its address goes without the scheme: a full one is taken out of this list. */
export const namedNote = (what: keyof (typeof NOTES)["en"], url: string, language: ContentLanguage): string =>
  NOTES[instructionLanguageOf(language)][what] + url.replace(/^https?:\/\//i, "");

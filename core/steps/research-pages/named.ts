import type { TaskContext } from "../../../ai/types";
import { instructionLanguageOf, type ContentLanguage } from "../../../i18n";
import { allowedUrl } from "../../argument-map/source-proof";
import { renderTemplate } from "../../step-runner";
import { youtubeVideoId } from "../../video-embeds";
import { webUrlKey, webUrlsIn } from "../../web-sources";
import emptyEn from "./note-empty.en.md";
import emptyZh from "./note-empty.zh.md";
import partEn from "./note-part.en.md";
import partZh from "./note-part.zh.md";
import overEn from "./note-over.en.md";
import overZh from "./note-over.zh.md";
import unopenedEn from "./note-unopened.en.md";
import unopenedZh from "./note-unopened.zh.md";

const EMBED = /!\[[^\]\n]*\]\([^)\n]*\)/g;

/**
 * The web pages the user named for a card: the public addresses in the card's title and task, in the text blocks under it and in the
 * request its plan was made from, each once and as https. The links of the written note are not among them: an AI put those there.
 */
export function namedPages(context: Pick<TaskContext, "title" | "task" | "userTexts" | "planUserText">): string[] {
  const words = [context.title, context.task, context.planUserText, context.userTexts].filter(Boolean).join("\n");
  const pages = new Map<string, string>();
  for (const found of webUrlsIn(words.replace(EMBED, ""))) {
    // A video has no page to read; one the user pasted is vouched for elsewhere.
    if (youtubeVideoId(found)) continue;
    const url = found.replace(/^http:/i, "https:");
    if (allowedUrl(url) && !pages.has(webUrlKey(url))) pages.set(webUrlKey(url), url);
  }
  return [...pages.values()];
}

/** `url` up to the Chinese, Japanese or Korean text typed right behind it (`https://a.example/x這篇`); undefined when there is none. */
export function withoutGluedText(url: string): string | undefined {
  const cut = /^(https:\/\/[\x21-\x7e]*\w)[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.exec(url)?.[1];
  return cut && allowedUrl(cut) ? cut : undefined;
}

const NOTES = {
  zh: { unopened: unopenedZh, empty: emptyZh, part: partZh, over: overZh },
  en: { unopened: unopenedEn, empty: emptyEn, part: partEn, over: overEn }
} as const;

/** What the writer is told about a named page that gave nothing. Its address goes without the scheme: a full one is taken out of this list. */
export const namedNote = (what: keyof (typeof NOTES)["en"], url: string, language: ContentLanguage): string =>
  renderTemplate(NOTES[instructionLanguageOf(language)][what], { page: url.replace(/^https?:\/\//i, "") }).trimEnd();

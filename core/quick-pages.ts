import { standardTemplate } from "../ai/detail-templates";
import type { AiResult, TaskContext } from "../ai/types";
import { noteLanguageOf, type ContentLanguage } from "../i18n";
import { fetchableSearches, searchedUrlsFromEvents } from "./argument-map/source-proof";
import { detachLinks } from "./detach-links";
import { withoutMarks } from "./sentence-marks";
import { listSearchedPages, takeSearchedPages, type SearchedPage } from "./steps/task/searched-pages";
import { webUrlKey, webUrlsIn } from "./web-sources";

/**
 * A search-only look-up: which page holds which sentence is unknown. The writer cites as in every other run, then the program
 * moves its links from the sentences to one list at the end. The earlier list vouches for no sentence either: it is taken
 * out of both texts and written again with the new pages.
 */
export function movePagesToEnd(
  result: AiResult,
  about: {
    input: Pick<TaskContext, "detail" | "sourceContext" | "updateMode" | "detailTemplate">;
    /** The pages the look-up named; absent: looked up and written in one call, so the list is what the text itself cites. */
    pages?: readonly SearchedPage[];
    events: readonly unknown[];
    /** Addresses that are no citation of this run: the ones the note vouched for before, and the ones the user gave. */
    known: readonly string[];
    given: readonly string[];
    markers: readonly string[];
    language: ContentLanguage;
  }
): void {
  const { input, pages, events, known, given, markers, language } = about;
  const old = takeSearchedPages(input.detail ?? "");
  const vouched = new Set(webUrlsIn([old.detail, input.sourceContext].filter(Boolean).join("\n")).map(webUrlKey));
  const kept = new Set([...known.map(webUrlKey).filter(key => vouched.has(key)), ...given.map(webUrlKey)]);
  const template = result.decidedTemplate ?? input.detailTemplate ?? standardTemplate(noteLanguageOf(language));
  const top = input.updateMode === "top";
  const found = new Set(searchedUrlsFromEvents(events).map(webUrlKey));
  const reply = takeSearchedPages(pages ? result.detail : withoutMarks(result.detail, input.detail));
  const body = detachLinks(
    reply.detail,
    keys => keys.some(key => kept.has(key)),
    markers,
    template,
    old.detail,
    pages ?? []
  );
  const cited = body.links.filter(link => found.has(webUrlKey(link.url)));
  result.detail = listSearchedPages(
    body.text,
    [...(top ? [] : old.pages), ...(pages ?? []), ...cited],
    language,
    template,
    top ? webUrlsIn(input.detail ?? "") : []
  );
  if (pages) return;
  result.summary = withoutMarks(result.summary);
  if (result.preview) result.preview = withoutMarks(result.preview);
  // Whose pictures may be used: only an address the search itself returned, never one read out of its text.
  const mayFetch = new Set(searchedUrlsFromEvents(fetchableSearches(events)).map(webUrlKey));
  const fetchable = cited.map(link => link.url).filter(url => mayFetch.has(webUrlKey(url)));
  if (fetchable.length) result.citedPages = [...new Set(fetchable)];
}

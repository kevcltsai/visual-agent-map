import type { AiResult, TaskContext } from "../../ai/types";
import type { ContentLanguage } from "../../i18n";
import type { Note } from "../../repository";
import { chartPreserves, type WritebackRecord } from "../../ai/note-writeback";
import { guardGivenMedia } from "../../ai/markdown-neutralize";
import type { FetchPage } from "../../core/argument-map/source-proof";
import { chooseWriterQuotes, setSourceQuotes } from "../../core/source-quotes";
import { quietSources } from "../../core/quiet-sources";
import { fetchQuotePages } from "../../core/steps/research-proof/sources";
import { webUrlKey, webUrlsIn } from "../../core/web-sources";

/** Slow pages are not waited for any longer: the note has the sentences of those that came. */
export const PASSAGES_MS = 20_000;

/**
 * The note with the page's own sentence under its sources (the owner's rule for notes, 2026-12-24), without a call of the AI: whoever
 * looked the pages up copied the sentences down, the program opens the cited pages and keeps a sentence only where it stands word for
 * word. It says nothing about whether the text agrees with the page; that is 核對. Null: nothing to add.
 */
export async function withPassages(input: {
  saved: Pick<Note, "detail">;
  result: Pick<AiResult, "sourceQuotes" | "sourceUrls">;
  context: Pick<TaskContext, "referenceGroups">;
  language: ContentLanguage;
  /** top: the inserts of this run; the old text comes back byte for byte. */
  record: WritebackRecord | undefined;
  fetch: FetchPage;
  parseHtml: (html: string) => string;
  /** Ends with Stop and with the time limit; what was read until then counts. */
  signal: AbortSignal;
  watch: <T>(work: Promise<T>) => Promise<T>;
}): Promise<string | null> {
  const { saved, result, record, language } = input;
  const quotes = result.sourceQuotes ?? [];
  const cited = new Set(webUrlsIn(saved.detail).map(webUrlKey));
  const urls = new Map(quotes.map(({ url }) => [webUrlKey(url), url]));
  const sources = [...urls]
    .filter(([key]) => cited.has(key))
    .map(([, url]) => ({ id: url, title: url, url, status: "unreadable" as const, text: "" }));
  if (!sources.length) return null;
  const pages = new Map<string, string>();
  const { fetch, parseHtml, signal } = input;
  const reading = { allowed: result.sourceUrls ?? [], fetch, parseHtml, signal, timeoutMs: PASSAGES_MS };
  await input.watch(fetchQuotePages(sources, reading, pages)).catch(() => undefined);
  const found = chooseWriterQuotes(quotes, url => pages.get(webUrlKey(url)));
  const next = quietSources(
    setSourceQuotes(saved.detail, found, language),
    language,
    record ? { untouched: record.kept.join("\n") } : {}
  );
  if (next === saved.detail || (record && !chartPreserves(record, next))) return null;
  // As after the proofread: beside private documents no picture or tag that was written as text comes alive.
  return input.context.referenceGroups?.length ? guardGivenMedia(next, new Set(), saved.detail) : next;
}

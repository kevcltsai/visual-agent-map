import {
  allowedUrl,
  FETCH_TIMEOUT_MS,
  fetchWithTimeout,
  header,
  MAX_PAGE_BYTES,
  SHELL_TEXT_MAX,
  TIMED_OUT,
  type FetchPage
} from "../../argument-map/source-proof";
import { webUrlKey } from "../../web-sources";
import type { NoteCitations } from "./citations";
import { CJK_CHARS } from "../../../ai/context-builder";

/**
 * At most this many pages are fetched for one proofread. The limits below are in characters of Chinese text, about a token each; other
 * text takes {@link sent} less. The pages' whole texts together fit this many, and what the documents leave of {@link PROOF_REFERENCE_CHARS}.
 */
export const PROOF_MAX_PAGES = 8;
export const PROOF_PAGE_CHARS = 60_000;
/** The cited local reference documents are passed as whole texts, together within this many characters. */
export const PROOF_REFERENCE_CHARS = 40_000;
/** A note up to this long leaves the sources their full budget; what it has above takes from it, so the whole prompt stays inside the step limit. */
export const PROOF_NOTE_CHARS = 15_000;

/** read: the whole text is here; cut: too long for the budget, no text is sent; unreadable: no text (not fetched, not allowed, failed, too large, not text, no real content). */
export type ProofSourceStatus = "read" | "cut" | "unreadable";
export interface ProofSource {
  id: string;
  /** A web page (https) or a local reference document, never both. */
  url?: string;
  path?: string;
  status: ProofSourceStatus;
  text: string;
  /**
   * The web page's whole text as fetched, also when it was too long to send (`cut`), for checking page sentences; "" when it was
   * fetched for this proofread and no text came; absent when it was not fetched. Never sent to the proofreader.
   */
  page?: string;
}

export interface ProofSourceInput {
  /** The text that is proofread (`NoteProofRequest.parts`): a long one leaves less room for the sources. */
  parts: readonly string[];
  /** What the note cites (`noteCitations`): its addresses and documents, the body's first. */
  citations: NoteCitations;
  /** The web addresses the writing run opened, got from search or was given (`AiResult.sourceUrls`); only a cited one among them is fetched. */
  allowed: readonly string[];
  fetch: FetchPage;
  parseHtml: (html: string) => string;
  /** Local reference documents the writing run was given; only one the note links to is passed, as text. */
  documents?: readonly { path: string; content: string }[];
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Told of every page that could not be read, and why ({@link PageFailure}). */
  onUnread?: (url: string, why: PageFailure) => void;
}

/**
 * Why a page gave no text: `http_403` (the site's answer), the network's own code (`ECONNRESET`, `HPE_HEADER_OVERFLOW`), or timeout,
 * address (a redirect to one that may not be read), size, type (not text), empty (no real content without its scripts), aborted, not_fetched (the run did
 * not open or find it, not https, or over the limit of pages).
 */
export type PageFailure = string;

/** Spaces and blank lines collapsed, so the budget counts text and not layout. */
const squeeze = (text: string): string =>
  text
    .replace(/[ \t]+/g, " ")
    .replace(/ ?\n\s*/g, "\n")
    .trim();

/** Of text that is not Chinese, Japanese or Korean, this many characters count as one: a token is about four, and this leaves room. */
const OTHER_CHARS = 2.5;
/** What a text takes of the budget in the prompt, where it is a JSON string (line breaks and quotes are escaped). */
const sent = (text: string): number => {
  const cjk = text.match(CJK_CHARS)?.length ?? 0;
  return cjk + Math.ceil((JSON.stringify(text).length - 2 - cjk) / OTHER_CHARS);
};

/** Which of `texts` are kept whole: the shortest first, while they fit `budget` together. The others are not sent. */
function fit(texts: readonly string[], budget: number): boolean[] {
  const whole = texts.map(() => false);
  let left = budget;
  texts
    .map((text, at) => ({ length: sent(text), at }))
    .sort((a, b) => a.length - b.length)
    .forEach(({ length, at }) => {
      if (length > left) return;
      left -= length;
      whole[at] = true;
    });
  return whole;
}

/** The page text of one https address through `fetch` (a transport that reports the final address, such as `createPageFetch`), or why not. */
export async function readPage(
  url: string,
  input: Pick<ProofSourceInput, "fetch" | "parseHtml" | "signal" | "timeoutMs" | "onUnread">
): Promise<string | undefined> {
  const unread = (why: PageFailure): undefined => {
    input.onUnread?.(url, why);
    return undefined;
  };
  const requested = new URL(url);
  requested.hash = "";
  let response;
  try {
    response = await fetchWithTimeout(input.fetch, requested.href, input.timeoutMs ?? FETCH_TIMEOUT_MS);
  } catch (error) {
    const { code, message } = error as { code?: unknown; message?: unknown };
    // Only a short word: the message of a network error can hold the address.
    return unread(
      [code, message].find((it): it is string => typeof it === "string" && /^\w{1,40}$/.test(it)) ?? "network"
    );
  }
  if (input.signal?.aborted) return unread("aborted");
  if (response === TIMED_OUT) return unread("timeout");
  // A transport that does not report the final address cannot show where a redirect went: the page is unreadable.
  // (The transport checks every hop itself; a redirect to another public https host is fine.)
  const final = typeof response.url === "string" && response.url ? allowedUrl(response.url) : null;
  if (!final || final.protocol !== "https:") return unread("address");
  if (response.status < 200 || response.status > 299) return unread(`http_${response.status}`);
  const declared = Number(header(response.headers, "content-length"));
  if (Number.isFinite(declared) && declared > MAX_PAGE_BYTES) return unread("size");
  if ((response.arrayBuffer?.byteLength ?? response.text.length) > MAX_PAGE_BYTES) return unread("size");
  const type = header(response.headers, "content-type").toLowerCase();
  const html = type === "" || type.includes("text/html") || type.includes("application/xhtml");
  if (!html && !type.includes("text/plain") && !type.includes("text/markdown")) return unread("type");
  try {
    const text = squeeze(html ? input.parseHtml(response.text) : response.text);
    // An HTML page with no real content (a script shell, "enable JavaScript") is not a page that was read.
    return !text || (html && text.length < SHELL_TEXT_MAX) ? unread("empty") : text;
  } catch {
    return unread("empty");
  }
}

/**
 * The sources a proofread may read, fetched by the program (the proofreader never holds a web tool). A web page is fetched only when
 * the note lists it (anywhere: body, footnote definitions, source list) AND the writing run opened it, got it from its search or was given it, and it is https with an allowed host
 * (`allowedUrl`: no credentials, local or private address literal); at most {@link PROOF_MAX_PAGES}, the ones the body cites first.
 * Every other listed address is listed `unreadable` (never fetched). A local document the note links to is passed whole within
 * {@link PROOF_REFERENCE_CHARS}, the shortest first; whole pages then fit {@link PROOF_PAGE_CHARS} and what the documents left, the
 * shortest first. A document or page that does not fit is `cut` and nothing of it is sent: a part of a text can never back a change or
 * a mark, and the completion line counts it as not checked. Never throws.
 *
 * `fetch` must be a transport that refuses private addresses at connect time, checks every redirect hop and reports the final address
 * (`createPageFetch`, experiences/visual-map/page-transport.ts); Obsidian's `requestUrl` is not one (it follows redirects itself and
 * reports no final address), so with it every page is unreadable. What is fetched is only ever shown to the proofreader and never
 * written to the note.
 */
export async function fetchProofSources(input: ProofSourceInput): Promise<ProofSource[]> {
  const allowed = new Set(input.allowed.map(webUrlKey));
  const sources: ProofSource[] = [];
  const pages: { source: ProofSource; text: string }[] = [];
  const fetchable: ProofSource[] = [];
  for (const url of input.citations.urls) {
    const source: ProofSource = { id: `S${sources.length + 1}`, url, status: "unreadable", text: "" };
    sources.push(source);
    if (
      allowed.has(webUrlKey(url)) &&
      url.startsWith("https://") &&
      allowedUrl(url) &&
      fetchable.length < PROOF_MAX_PAGES
    )
      fetchable.push(source);
    else input.onUnread?.(url, "not_fetched");
  }
  await Promise.all(
    fetchable.map(async source => {
      if (input.signal?.aborted) return;
      const text = await readPage(source.url as string, input);
      source.page = text ?? "";
      if (text) pages.push({ source, text });
    })
  );
  const documents = (input.documents ?? [])
    .filter(document => input.citations.docs.includes(document.path))
    .map(document => ({ path: document.path, text: squeeze(document.content) }));
  const noteChars = input.parts.reduce((sum, part) => sum + sent(part), 0);
  // The listed sources take room too, with no text: id, address or path and status of each (JSON, as the prompt has them).
  const listed = [
    ...input.citations.urls.map((url, at) => ({ id: `S${at + 1}`, url })),
    ...documents.map((document, at) => ({ id: `S${input.citations.urls.length + at + 1}`, path: document.path }))
  ].reduce((sum, item) => sum + JSON.stringify({ ...item, status: "unreadable", text: "" }).length + 1, 0);
  const budget = PROOF_PAGE_CHARS + PROOF_REFERENCE_CHARS - Math.max(noteChars - PROOF_NOTE_CHARS, 0) - listed;
  const kept = fit(
    documents.map(document => document.text),
    Math.min(PROOF_REFERENCE_CHARS, budget)
  );
  const left = documents.reduce((sum, document, at) => sum - (kept[at] ? sent(document.text) : 0), budget);
  const given = fit(
    pages.map(page => page.text),
    left
  );
  pages.forEach((page, at) => {
    page.source.status = given[at] ? "read" : "cut";
    page.source.text = given[at] ? page.text : "";
  });
  documents.forEach((document, at) =>
    sources.push({
      id: `S${sources.length + 1}`,
      path: document.path,
      status: kept[at] ? "read" : "cut",
      text: kept[at] ? document.text : ""
    })
  );
  return sources;
}

/** At most this many more cited pages are fetched for their sentences alone (no model reads them), this many at a time. */
export const QUOTE_MAX_PAGES = 40;
export const QUOTE_FETCH_AT_ONCE = 6;

/**
 * The page texts of the cited web addresses the proofread did not fetch (`sources` with no `page`), for checking page sentences only:
 * the same rule as {@link fetchProofSources} (listed in the note, opened, searched or given in the writing run, https, allowed host),
 * at most {@link QUOTE_MAX_PAGES}, {@link QUOTE_FETCH_AT_ONCE} at a time. By address key: the text, or "" when the page could not be
 * read. An address that may not be fetched is not in the map. Never throws; no model call.
 */
export async function fetchQuotePages(
  sources: readonly ProofSource[],
  input: Pick<ProofSourceInput, "allowed" | "fetch" | "parseHtml" | "signal" | "timeoutMs" | "onUnread">,
  /** Filled page by page as the texts come, so a caller that stops waiting still holds the pages read so far. */
  out: Map<string, string> = new Map()
): Promise<Map<string, string>> {
  const allowed = new Set(input.allowed.map(webUrlKey));
  const urls = sources
    .filter(
      source =>
        !!source.url &&
        source.page === undefined &&
        source.url.startsWith("https://") &&
        allowed.has(webUrlKey(source.url)) &&
        !!allowedUrl(source.url)
    )
    .map(source => source.url as string)
    .slice(0, QUOTE_MAX_PAGES);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < urls.length && !input.signal?.aborted) {
      const url = urls[next++];
      let text: string | undefined;
      try {
        text = await readPage(url, input);
      } catch {
        text = undefined;
      }
      out.set(webUrlKey(url), text ?? "");
    }
  };
  await Promise.all(Array.from({ length: Math.min(QUOTE_FETCH_AT_ONCE, urls.length) }, worker));
  return out;
}

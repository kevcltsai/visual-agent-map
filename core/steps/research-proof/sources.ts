import {
  allowedUrl,
  FETCH_TIMEOUT_MS,
  fetchWithTimeout,
  header,
  MAX_PAGE_BYTES,
  numbersIn,
  TIMED_OUT,
  type FetchPage
} from "../../argument-map/source-proof";
import { webUrlKey, webUrlsIn } from "../../web-sources";

/** At most this many pages are fetched for one proofread, and their text together is cut to this many characters. */
export const PROOF_MAX_PAGES = 8;
export const PROOF_PAGE_CHARS = 60_000;
/** The cited local reference documents are passed as text, together within this many characters. */
export const PROOF_REFERENCE_CHARS = 40_000;

/** read: the whole text is here; cut: only the paragraphs that matter are here; unreadable: no text (not fetched, not allowed, failed, too large, not text). */
export type ProofSourceStatus = "read" | "cut" | "unreadable";
export interface ProofSource {
  id: string;
  /** A web page (https) or a local reference document, never both. */
  url?: string;
  path?: string;
  status: ProofSourceStatus;
  text: string;
}

export interface ProofSourceInput {
  /** The note text the proofreader reads (`proofBody` of each part): what is cited is found in it. */
  texts: readonly string[];
  /** The web addresses the writing run opened, got from search or was given (`AiResult.sourceUrls`); only a cited one among them is fetched. */
  allowed: readonly string[];
  fetch: FetchPage;
  parseHtml: (html: string) => string;
  /** Local reference documents the writing run was given; only a cited one is passed, as text. */
  documents?: readonly { path: string; content: string }[];
  signal?: AbortSignal;
  timeoutMs?: number;
}

/** The first `share` characters worth keeping: paragraphs sharing a number or a name with the citing text first, in page order. */
function relevantPart(text: string, cites: string, share: number): string {
  const names = cites.match(/[A-Z][\p{L}\p{N}-]{2,}|「[^」\n]{2,20}」/gu) ?? [];
  const tokens = [...new Set([...numbersIn(cites), ...names])];
  const paragraphs = text
    .split(/\n+/)
    .map((paragraph, at) => ({ at, paragraph: paragraph.trim() }))
    .filter(item => item.paragraph);
  const scored = paragraphs
    .map(item => ({ ...item, score: tokens.filter(token => item.paragraph.includes(token)).length }))
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score || a.at - b.at);
  const kept: typeof scored = [];
  let used = 0;
  for (const item of scored) {
    if (used + item.paragraph.length > share) continue;
    kept.push(item);
    used += item.paragraph.length + 1;
  }
  const picked = kept.sort((a, b) => a.at - b.at).map(item => item.paragraph);
  return (picked.length ? picked.join("\n") : text).slice(0, share);
}

/** Splits `budget` characters over the texts: a short one keeps all it has, the rest share what is left. */
function shares(lengths: readonly number[], budget: number): number[] {
  const order = lengths.map((length, at) => ({ length, at })).sort((a, b) => a.length - b.length);
  const out = new Array<number>(lengths.length).fill(0);
  let left = budget;
  order.forEach((item, rank) => {
    out[item.at] = Math.min(item.length, Math.floor(left / (order.length - rank)));
    left -= out[item.at];
  });
  return out;
}

/** The document's name as a note cites it (no folder, no extension). */
const nameOf = (path: string): string => path.replace(/\.md$/i, "").split("/").pop() ?? path;

/** The lines of the texts that cite `needle` (an address or a document name), as one string. */
const citingLines = (texts: readonly string[], match: (line: string) => boolean): string =>
  texts
    .flatMap(text => text.split("\n"))
    .filter(match)
    .join("\n");

const sameUrl = (line: string, key: string): boolean => webUrlsIn(line).some(url => webUrlKey(url) === key);

/** Whether a line of the note cites this source. */
export const citesSource = (line: string, source: ProofSource): boolean =>
  source.url ? sameUrl(line, webUrlKey(source.url)) : !!source.path && line.includes(nameOf(source.path));

/** The page text of one https address through `fetch` (a transport that reports the final address, such as `createPageFetch`), or why not. */
async function readPage(url: string, input: ProofSourceInput): Promise<string | undefined> {
  const requested = new URL(url);
  requested.hash = "";
  let response;
  try {
    response = await fetchWithTimeout(input.fetch, requested.href, input.timeoutMs ?? FETCH_TIMEOUT_MS);
  } catch {
    return undefined;
  }
  if (response === TIMED_OUT || input.signal?.aborted) return undefined;
  // A transport that does not report the final address cannot show where a redirect went: the page is unreadable.
  // (The transport checks every hop itself; a redirect to another public https host is fine.)
  const final = typeof response.url === "string" && response.url ? allowedUrl(response.url) : null;
  if (!final || final.protocol !== "https:") return undefined;
  if (response.status < 200 || response.status > 299) return undefined;
  const declared = Number(header(response.headers, "content-length"));
  if (Number.isFinite(declared) && declared > MAX_PAGE_BYTES) return undefined;
  if ((response.arrayBuffer?.byteLength ?? response.text.length) > MAX_PAGE_BYTES) return undefined;
  const type = header(response.headers, "content-type").toLowerCase();
  const html = type === "" || type.includes("text/html") || type.includes("application/xhtml");
  if (!html && !type.includes("text/plain")) return undefined;
  try {
    return (html ? input.parseHtml(response.text) : response.text).replace(/[ \t]+/g, " ").trim() || undefined;
  } catch {
    return undefined;
  }
}

/**
 * The sources a proofread may read, fetched by the program (the proofreader never holds a web tool). A web page is fetched only when
 * the note cites it AND the writing run opened it, got it from its search or was given it, and it is https with an allowed host
 * (`allowedUrl`: no credentials, local or private address literal); at most {@link PROOF_MAX_PAGES}, in the order the note cites them.
 * Every other cited address is listed `unreadable` (never fetched). Page text is cut to {@link PROOF_PAGE_CHARS} together; a page over its
 * share keeps the paragraphs that share a number or a name with the sentences citing it and is `cut`. A cited local document is passed
 * as text within {@link PROOF_REFERENCE_CHARS}. Never throws.
 *
 * `fetch` must be a transport that refuses private addresses at connect time, checks every redirect hop and reports the final address
 * (`createPageFetch`, experiences/visual-map/page-transport.ts); Obsidian's `requestUrl` is not one (it follows redirects itself and
 * reports no final address), so with it every page is unreadable. What is fetched is only ever shown to the proofreader and never
 * written to the note.
 */
export async function fetchProofSources(input: ProofSourceInput): Promise<ProofSource[]> {
  const allowed = new Set(input.allowed.map(webUrlKey));
  const cited = new Map<string, string>();
  for (const url of webUrlsIn(input.texts.join("\n"))) if (!cited.has(webUrlKey(url))) cited.set(webUrlKey(url), url);
  const sources: ProofSource[] = [];
  const pages: { source: ProofSource; text: string; cites: string }[] = [];
  const fetchable: ProofSource[] = [];
  for (const [key, url] of cited) {
    const source: ProofSource = { id: `S${sources.length + 1}`, url, status: "unreadable", text: "" };
    sources.push(source);
    if (allowed.has(key) && url.startsWith("https://") && allowedUrl(url) && fetchable.length < PROOF_MAX_PAGES)
      fetchable.push(source);
  }
  await Promise.all(
    fetchable.map(async source => {
      if (input.signal?.aborted) return;
      const text = await readPage(source.url as string, input);
      if (text)
        pages.push({
          source,
          text,
          cites: citingLines(input.texts, line => citesSource(line, source))
        });
    })
  );
  const given = shares(
    pages.map(page => page.text.length),
    PROOF_PAGE_CHARS
  );
  pages.forEach((page, at) => {
    const whole = given[at] >= page.text.length;
    page.source.status = whole ? "read" : "cut";
    page.source.text = whole ? page.text : relevantPart(page.text, page.cites, given[at]);
  });
  const joined = input.texts.join("\n");
  const documents = (input.documents ?? []).filter(
    document => joined.includes(document.path.replace(/\.md$/i, "")) || joined.includes(nameOf(document.path))
  );
  const kept = shares(
    documents.map(document => document.content.length),
    PROOF_REFERENCE_CHARS
  );
  documents.forEach((document, at) => {
    const whole = kept[at] >= document.content.length;
    sources.push({
      id: `S${sources.length + 1}`,
      path: document.path,
      status: whole ? "read" : "cut",
      text: whole
        ? document.content
        : relevantPart(
            document.content,
            citingLines(input.texts, line => line.includes(nameOf(document.path))),
            kept[at]
          )
    });
  });
  return sources;
}

/**
 * Source helpers shared by research, proofreading and the page transport: which addresses may be fetched (`allowedUrl`), the
 * bounded page request, inert HTML text, and what the provider's own tool log shows it searched and opened.
 */
export const FETCH_TIMEOUT_MS = 15_000;
/** `requestUrl` cannot cap a download, so size is judged afterwards: a larger body is not parsed. */
export const MAX_PAGE_BYTES = 2 * 1024 * 1024;
/** An HTML page with less visible text than this and no quote is treated as a script-rendered shell. */
export const SHELL_TEXT_MAX = 200;

/** The slice of Obsidian's `requestUrl` this module uses. */
export interface FetchRequest {
  url: string;
  method: "GET";
  throw: false;
}
export interface FetchResponse {
  status: number;
  headers: Record<string, string>;
  text: string;
  /** Where the request ended up, when the transport says (after redirects). */
  url?: string;
  arrayBuffer?: { byteLength: number };
}
export type FetchPage = (request: FetchRequest, signal?: AbortSignal) => Promise<FetchResponse>;

export const TIMED_OUT = Symbol("timed out");

function ipv4Blocked(a: number, b: number): boolean {
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

const PRIVATE_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".intranet",
  ".lan",
  ".home",
  ".home.arpa",
  ".corp",
  ".localdomain",
  ".arpa"
];

/** The eight 16-bit groups of a normalized IPv6 literal (as `URL` prints it, so no dotted tail), or null when malformed. */
function ipv6Groups(literal: string): number[] | null {
  const parts = literal.split("::");
  if (parts.length > 2) return null;
  const read = (text: string): number[] | null => {
    if (!text) return [];
    const groups = text.split(":").map(g => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN));
    return groups.some(Number.isNaN) ? null : groups;
  };
  const head = read(parts[0] ?? "");
  const tail = parts.length === 2 ? read(parts[1] ?? "") : [];
  if (!head || !tail) return null;
  if (parts.length === 1) return head.length === 8 ? head : null;
  const fill = 8 - head.length - tail.length;
  return fill < 1 ? null : [...head, ...new Array<number>(fill).fill(0), ...tail];
}

const embeddedBlocked = (high: number): boolean => ipv4Blocked(high >> 8, high & 0xff);

function ipv6Blocked(literal: string): boolean {
  const g = ipv6Groups(literal);
  if (!g) return true;
  const first = g[0];
  const rest = g.slice(1);
  if (first >= 0xff00) return true; // multicast ff00::/8
  if ((first & 0xfe00) === 0xfc00) return true; // unique local fc00::/7
  if ((first & 0xffc0) === 0xfe80 || (first & 0xffc0) === 0xfec0) return true; // link-local and site-local
  if (g.slice(0, 5).every(x => x === 0) && g[5] === 0xffff) return true; // IPv4-mapped
  if (g.slice(0, 6).every(x => x === 0)) return embeddedBlocked(g[6]); // IPv4-compatible, ::, ::1
  if (first === 0x64 && g[1] === 0xff9b && rest.slice(1, 5).every(x => x === 0)) return embeddedBlocked(g[6]); // NAT64
  if (first === 0x2002) return embeddedBlocked(g[1]); // 6to4
  return false;
}

/**
 * The parsed URL when it may be fetched: http(s), no credentials, no single-label or local-suffix name, no private, loopback,
 * link-local, multicast or embedded-private address literal. DNS names that resolve to a private address cannot be seen here.
 */
export function allowedUrl(raw: string): URL | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host || host === "localhost" || host === "home.arpa" || host === "arpa" || host === "localdomain") return null;
  if (PRIVATE_SUFFIXES.some(suffix => host.endsWith(suffix))) return null;
  if (host.startsWith("[")) return ipv6Blocked(host.slice(1, -1)) ? null : url;
  if (!host.includes(".")) return null;
  const octets = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (octets && ipv4Blocked(Number(octets[1]), Number(octets[2]))) return null;
  return url;
}

export function numbersIn(text: string): string[] {
  return (text.normalize("NFKC").match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map(n => n.replace(/,/g, "").replace(/\.0+$/, ""));
}

export function header(headers: Record<string, string>, name: string): string {
  for (const key of Object.keys(headers ?? {})) if (key.toLowerCase() === name) return String(headers[key]);
  return "";
}

const BLOCK_ELEMENTS =
  "p,div,li,ul,ol,dl,dt,dd,h1,h2,h3,h4,h5,h6,tr,td,th,table,caption,section,article,header,footer,nav,aside,main,blockquote,pre,figure,figcaption,details,summary,hr,br";

/** Visible text of an HTML string through DOMParser, which builds an inert document: nothing in it runs or loads. Blocks are on lines of their own. */
export function inertHtmlText(html: string): string {
  const parser = (window as unknown as { DOMParser?: new () => { parseFromString(s: string, t: string): Document } })
    .DOMParser;
  if (!parser) return "";
  const doc = new parser().parseFromString(html, "text/html");
  for (const el of Array.from(doc.querySelectorAll("script,style,noscript,template"))) el.remove();
  // The source's own line breaks inside a text are layout, not blocks: one space, so only a real block boundary below is a line break.
  const texts = doc.createTreeWalker(doc.documentElement, 4 /* NodeFilter.SHOW_TEXT */);
  for (let node = texts.nextNode(); node; node = texts.nextNode())
    if (!node.parentElement?.closest("pre")) node.textContent = (node.textContent ?? "").replace(/\s+/g, " ");
  // A line break between blocks (paragraphs, headings, list items, cells): a sentence quoted from the text never runs into the next block.
  for (const el of Array.from(doc.querySelectorAll(BLOCK_ELEMENTS))) {
    if (el.tagName === "BR") el.replaceWith("\n");
    else {
      el.before("\n");
      el.after("\n");
    }
  }
  return doc.documentElement.textContent ?? "";
}

/** A Codex result that is an opened page (`turn1view0`), not a search snippet (`turn0search0`). */
const VIEW_REF = /^turn\d+view\d+$/;

/**
 * URLs the provider opened successfully, from its web events: Claude WebFetch and a Codex openPage by URL carry `action.url`; a Codex
 * page opened from a search hit reports `action.type: "other"` with the page as a `turnNviewM` result carrying its `url`.
 */
export function openedUrlsFromEvents(events: readonly unknown[]): string[] {
  const urls: string[] = [];
  for (const event of events) {
    const e = event as {
      method?: unknown;
      params?: {
        item?: { type?: unknown; action?: { type?: unknown; url?: unknown } | null; results?: unknown };
      };
    } | null;
    if (!e || typeof e !== "object" || e.method !== "item/completed") continue;
    const item = e.params?.item;
    if (item?.type !== "webSearch") continue;
    if (item.action?.type === "openPage") {
      if (typeof item.action.url === "string" && item.action.url) urls.push(item.action.url);
      continue;
    }
    if (item.action?.type !== "other" || !Array.isArray(item.results)) continue;
    for (const result of item.results as { ref_id?: unknown; url?: unknown }[])
      if (
        typeof result?.ref_id === "string" &&
        VIEW_REF.test(result.ref_id) &&
        typeof result.url === "string" &&
        result.url
      )
        urls.push(result.url);
  }
  return urls;
}

/** A Codex search hit (`turn0search0`), as opposed to an opened page. */
const SEARCH_REF = /^turn\d+search\d+$/;

/**
 * URLs a web search returned (not pages the provider opened): a Claude search event's `action.urls`, and the `turnNsearchM` results
 * of a Codex search event. A snippet or a hit is not an opened page; `openedUrlsFromEvents` is the other list.
 */
export function searchedUrlsFromEvents(events: readonly unknown[]): string[] {
  const urls: string[] = [];
  for (const event of events) {
    const e = event as {
      method?: unknown;
      params?: { item?: { type?: unknown; action?: { type?: unknown; urls?: unknown } | null; results?: unknown } };
    } | null;
    if (!e || typeof e !== "object" || e.method !== "item/completed") continue;
    const item = e.params?.item;
    if (item?.type !== "webSearch") continue;
    if (item.action?.type === "search" && Array.isArray(item.action.urls))
      for (const url of item.action.urls as unknown[]) if (typeof url === "string" && url) urls.push(url);
    if (!Array.isArray(item.results)) continue;
    for (const result of item.results as { ref_id?: unknown; url?: unknown }[])
      if (
        typeof result?.ref_id === "string" &&
        SEARCH_REF.test(result.ref_id) &&
        typeof result.url === "string" &&
        result.url
      )
        urls.push(result.url);
  }
  return urls;
}

/** The events whose searched addresses the program may request itself: all but a Claude search whose addresses come from its result text. */
export function fetchableSearches(events: readonly unknown[]): unknown[] {
  return events.filter(event => {
    const action = (
      event as { params?: { item?: { action?: { urls?: unknown; structured?: unknown } | null } } } | null
    )?.params?.item?.action;
    return !action?.urls || action.structured === true;
  });
}

/** How many search events the provider completed during a call (each counts once, whatever its queries). */
export function searchEventCount(events: readonly unknown[]): number {
  let count = 0;
  for (const event of events) {
    const e = event as {
      method?: unknown;
      params?: { item?: { type?: unknown; action?: { type?: unknown } | null } };
    } | null;
    if (!e || typeof e !== "object" || e.method !== "item/completed") continue;
    const item = e.params?.item;
    if (item?.type === "webSearch" && item.action?.type === "search") count++;
  }
  return count;
}

/** Search queries the provider ran, from its completed search events (`action.query` or `action.queries`); blank and repeated ones dropped. */
export function searchQueriesFromEvents(events: readonly unknown[]): string[] {
  const queries: string[] = [];
  const add = (value: unknown): void => {
    if (typeof value !== "string") return;
    const query = value.trim();
    if (query && !queries.includes(query)) queries.push(query);
  };
  for (const event of events) {
    const e = event as {
      method?: unknown;
      params?: { item?: { type?: unknown; action?: { type?: unknown; query?: unknown; queries?: unknown } | null } };
    } | null;
    if (!e || typeof e !== "object" || e.method !== "item/completed") continue;
    const item = e.params?.item;
    if (item?.type !== "webSearch" || item.action?.type !== "search") continue;
    add(item.action.query);
    if (Array.isArray(item.action.queries)) for (const query of item.action.queries as unknown[]) add(query);
  }
  return queries;
}

export async function fetchWithTimeout(
  fetch: FetchPage,
  url: string,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<FetchResponse | typeof TIMED_OUT> {
  let timer: number | undefined;
  const timeout = new Promise<typeof TIMED_OUT>(resolve => {
    timer = window.setTimeout(() => resolve(TIMED_OUT), timeoutMs);
  });
  const request = Promise.resolve().then(() => fetch({ url, method: "GET", throw: false }, signal));
  // The request cannot be aborted; a late failure after the race is settled must not surface as an unhandled rejection.
  request.catch(() => undefined);
  try {
    return await Promise.race([request, timeout]);
  } finally {
    if (timer !== undefined) window.clearTimeout(timer);
  }
}

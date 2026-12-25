import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import {
  allowedUrl,
  FETCH_TIMEOUT_MS,
  inertHtmlText,
  MAX_PAGE_BYTES,
  type FetchPage,
  type FetchResponse
} from "../../core/argument-map/source-proof";
import { pageOpener, type PageOpener, type PageReading } from "../../core/page-lookup";
import { createSafeLookup, isPrivateAddress, type Request, safeHop } from "./picture-transport";

/** The Node https transport for pages a proofread reads (desktop only; the manifest says isDesktopOnly). Kept out of core/, which stays platform-free. */
export const PAGE_MAX_REDIRECTS = 4;

/**
 * The page's text in its own charset: the Content-Type header's, else the HTML meta tag's (read in the first 2 KB), else UTF-8.
 * "" (nothing readable) for a charset the runtime does not know or for text whose non-ASCII characters are mostly replacement characters.
 */
function pageText(bytes: Uint8Array, headers: Record<string, string>): string {
  const named = (value: string): string | undefined => /charset\s*=\s*["']?([\w.:-]+)/i.exec(value)?.[1];
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 2048));
  const label = named(headers["content-type"] ?? "") ?? /<meta\b[^>]*charset\s*=\s*["']?([\w.:-]+)/i.exec(head)?.[1];
  let text: string;
  try {
    text = new TextDecoder(label ?? "utf-8").decode(bytes);
  } catch {
    return "";
  }
  // Measured against the non-ASCII characters (the ones a wrong charset breaks), so a large script of plain ASCII cannot hide garbled text.
  const broken = text.split("\uFFFD").length - 1;
  const nonAscii = text.match(/\P{ASCII}/gu)?.length ?? 0;
  return broken > nonAscii * 0.05 ? "" : text;
}

/**
 * The production {@link FetchPage} for a proofread: a GET over Node https with no automatic redirect (at most {@link PAGE_MAX_REDIRECTS}
 * by hand; every hop must be https and pass `allowedUrl`), a lookup that refuses a host whose connected address is private, loopback,
 * link-local or otherwise not public (checked at connect time, IPv4-mapped IPv6 included), an address literal checked before any connect,
 * the body cap enforced while it streams, one time limit over all hops, and no cookies or credentials. The response carries the final
 * address. `signal` closes the connection. Rejects on any refusal or failure. Injectable for tests.
 */
export function createPageFetch(
  deps: {
    signal?: AbortSignal;
    timeoutMs?: number;
    request?: Request;
    lookup?: ReturnType<typeof createSafeLookup>;
  } = {}
): FetchPage {
  const request = deps.request ?? httpsRequest;
  const lookup = deps.lookup ?? createSafeLookup();
  return async ({ url: address }): Promise<FetchResponse> => {
    const stop = new AbortController();
    const onOuter = (): void => stop.abort();
    if (deps.signal?.aborted) onOuter();
    deps.signal?.addEventListener("abort", onOuter, { once: true });
    const timer = window.setTimeout(onOuter, deps.timeoutMs ?? FETCH_TIMEOUT_MS);
    try {
      let url = new URL(address);
      for (let redirects = 0; ; redirects++) {
        const host = url.hostname.replace(/^\[|\]$/g, "");
        if (url.protocol !== "https:" || !allowedUrl(url.href) || (isIP(host) && isPrivateAddress(host)))
          throw new Error("url");
        const result = await safeHop(url, request, lookup, stop.signal, {
          headers: {
            Accept: "text/html,text/plain",
            "Accept-Encoding": "identity",
            "User-Agent": "VisualAgentMap-Obsidian-plugin"
          },
          maxBytes: MAX_PAGE_BYTES,
          lengthOnAnyStatus: true,
          failure: reason => new Error(reason),
          networkFailure: error =>
            Object.assign(new Error(error.message), { code: (error as NodeJS.ErrnoException).code })
        });
        if (!("redirect" in result)) {
          const text = pageText(result.bytes, result.headers);
          return {
            status: result.status,
            headers: result.headers,
            text,
            url: url.href,
            arrayBuffer: { byteLength: result.bytes.byteLength }
          };
        }
        if (redirects >= PAGE_MAX_REDIRECTS) throw new Error("redirects");
        url = new URL(result.redirect, url);
      }
    } finally {
      window.clearTimeout(timer);
      deps.signal?.removeEventListener("abort", onOuter);
    }
  };
}

/** How the product opens a web page and turns it into text; the proofread and the look-up share it. */
export const safePages = {
  pageFetch: (signal?: AbortSignal): FetchPage => createPageFetch({ signal }),
  parseHtml: inertHtmlText
};

/** The look-up's pages (`AiTaskServiceOptions.pages`): each card gets an opener of its own. */
export const programPages = (
  setting: () => PageReading | undefined
): { reading: () => PageReading; opener: () => PageOpener } => ({
  reading: () => setting() ?? "ai",
  opener: () => pageOpener(safePages.pageFetch, safePages.parseHtml)
});

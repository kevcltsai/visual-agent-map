import { request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import {
  allowedUrl,
  FETCH_TIMEOUT_MS,
  MAX_PAGE_BYTES,
  type FetchPage,
  type FetchResponse
} from "../../core/argument-map/source-proof";
import { createSafeLookup, isPrivateAddress } from "./picture-transport";

/** The Node https transport for pages a proofread reads (desktop only; the manifest says isDesktopOnly). Kept out of core/, which stays platform-free. */
export const PAGE_MAX_REDIRECTS = 4;
const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);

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
  const nonAscii = text.match(/[^\x00-\x7f]/g)?.length ?? 0;
  return broken > nonAscii * 0.05 ? "" : text;
}

type Request = typeof httpsRequest;
/** One hop's answer: where to go next, or the page. */
type Hop = { redirect: string } | { status: number; headers: Record<string, string>; bytes: Uint8Array };

function hop(
  url: URL,
  request: Request,
  lookup: ReturnType<typeof createSafeLookup>,
  signal: AbortSignal
): Promise<Hop> {
  return new Promise<Hop>((resolve, reject) => {
    let finish = (settle: () => void): void => settle();
    const fail = (message: string, req?: { destroy(): void }): void =>
      finish(() => {
        req?.destroy();
        reject(new Error(message));
      });
    const req = request(
      url,
      {
        method: "GET",
        lookup: lookup as unknown as LookupFunction,
        // No cookie, no Authorization, no stored credentials: only these headers are sent.
        headers: {
          Accept: "text/html,text/plain",
          "Accept-Encoding": "identity",
          "User-Agent": "VisualAgentMap-Obsidian-plugin"
        }
      },
      res => {
        const status = res.statusCode ?? 0;
        const location = res.headers.location;
        if (REDIRECT_STATUS.has(status) && typeof location === "string") {
          // The body of a redirect is never read.
          finish(() => resolve({ redirect: location }));
          req.destroy();
          return;
        }
        const length = Number(res.headers["content-length"]);
        if (Number.isFinite(length) && length > MAX_PAGE_BYTES) return fail("size", req);
        const chunks: Uint8Array[] = [];
        let total = 0;
        res.on("data", (chunk: Uint8Array) => {
          total += chunk.length;
          if (total > MAX_PAGE_BYTES) return fail("size", req);
          chunks.push(chunk);
        });
        res.on("end", () => {
          const bytes = new Uint8Array(total);
          let at = 0;
          for (const chunk of chunks) {
            bytes.set(chunk, at);
            at += chunk.length;
          }
          const headers: Record<string, string> = {};
          for (const [name, value] of Object.entries(res.headers)) if (typeof value === "string") headers[name] = value;
          finish(() => resolve({ status, headers, bytes }));
        });
        res.on("error", () => fail("failed", req));
        res.on("aborted", () => fail("failed", req));
      }
    );
    const onAbort = (): void => fail("aborted", req);
    finish = settle => {
      signal.removeEventListener("abort", onAbort);
      finish = () => undefined;
      settle();
    };
    req.on("error", (error: Error) => fail(error.message));
    if (signal.aborted) return onAbort();
    signal.addEventListener("abort", onAbort, { once: true });
    req.end();
  });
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
        const result = await hop(url, request, lookup, stop.signal);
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

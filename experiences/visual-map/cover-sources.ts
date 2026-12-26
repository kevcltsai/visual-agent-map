import { searchCommons, type CommonsFetch, type CommonsQueue } from "../../core/book-pipeline/commons-search";
import { coverCandidates, coverDownloadUrl } from "../../core/book-pipeline/cover";
import { downloadPicture, type PictureFetch } from "../../core/steps/book-pipeline/image-fit-check";
import { runCoverSearch } from "../../core/steps/cover-search/step";
import type { CoverSources } from "./chat-cover-finder";
import type { CommonsPorts } from "./commons-ports";
import { IMAGE_MAX_BYTES } from "./image-input";

/** The AI that names what to look for and picks among what came. */
export const aiCoverAsk =
  (calls: Parameters<typeof runCoverSearch>[0]): CoverSources["ask"] =>
  (request, signal) =>
    runCoverSearch(calls, request, { signal });

/**
 * The pictures find_covers chooses from. Commons is asked one phrase at a time through the queue every feature shares; its limits
 * (time, waits after "too many requests") end that one question, never the card's search.
 */
export function createCoverSources(
  commons: Pick<CommonsPorts, "fetchCommons" | "fetchCoverImage">,
  ask: CoverSources["ask"],
  web: PictureFetch,
  queue?: CommonsQueue
): CoverSources {
  return {
    ask,
    commons: async (phrase, skip, signal) => {
      let ms = 0;
      let asked = 0;
      // The wait for a turn in the queue is not the card's: only the requests are timed.
      const timed: CommonsFetch = async url => {
        asked = Date.now();
        try {
          return await commons.fetchCommons(url);
        } finally {
          if (asked) ms += Date.now() - asked;
          asked = 0;
        }
      };
      const slot = { index: 0, kind: "photo", explains: phrase, terms: [phrase], search: phrase };
      const result = await searchCommons([slot], timed, { signal, skip, ...(queue ? { queue } : {}) });
      // A request that never answered was given up on: its time counts too.
      if (asked) ms += Date.now() - asked;
      asked = 0;
      if (result.answered)
        return {
          ms,
          found: coverCandidates(result.bySlot.get(0) ?? []).map(item => ({
            title: item.title,
            url: item.url,
            source: item.source,
            about: item.description,
            credit: [item.author, item.license].filter(Boolean).join(" · ")
          }))
        };
      // Too many requests, or the queue was so long that it was never asked.
      return result.limited || !result.requests ? { ms, limited: true } : { ms, down: true };
    },
    commonsFile: (url, signal) => {
      const address = coverDownloadUrl(url);
      if (!address) return undefined;
      return commons.fetchCoverImage(address, signal).then(got => {
        if (!got.ok) return null;
        const { buffer, byteOffset, byteLength } = got.bytes;
        return buffer.slice(byteOffset, byteOffset + byteLength) as ArrayBuffer;
      });
    },
    webFile: async (url, signal) => {
      const got = await downloadPicture(url, web, { signal, maxBytes: IMAGE_MAX_BYTES });
      return got.ok ? (got.bytes.buffer as ArrayBuffer) : null;
    }
  };
}

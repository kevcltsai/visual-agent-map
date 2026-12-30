import type { MultiResearchRequest } from "./multi-research-modal";

/** The key of a 快速研究 in a batch of its own beside whatever else runs on the map. */
export const briefKey = (mapPath: string, ids: readonly string[]): string => `brief:${mapPath}:${ids.join(",")}`;
/** What the user asked for in one research only, about pictures and videos. */
export interface OnceWords {
  pictures?: "search" | "none";
  videos?: boolean;
}
type OnceRequest = Pick<MultiResearchRequest, "imagesRequired" | "imagesOff" | "videosRequired" | "videosOff">;
/** {@link OnceWords} as a request carries them. */
export const onceRequest = ({ pictures, videos }: OnceWords): OnceRequest => ({
  ...(pictures === "search" ? { imagesRequired: true } : pictures === "none" ? { imagesOff: true } : {}),
  ...(videos === undefined ? {} : videos ? { videosRequired: true } : { videosOff: true })
});
/** What the user asked for in the research a request belonged to, for trying it again. */
export const onceWords = (request: OnceRequest): OnceWords => ({
  ...(request.imagesRequired
    ? { pictures: "search" as const }
    : request.imagesOff
      ? { pictures: "none" as const }
      : {}),
  ...(request.videosRequired ? { videos: true } : request.videosOff ? { videos: false } : {})
});

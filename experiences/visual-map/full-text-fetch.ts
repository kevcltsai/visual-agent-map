import { requestUrl } from "obsidian";
import type { FetchFile } from "../../core/full-text";

/** Full-text requests: core/full-text.ts only asks for raw GitHub file addresses and caps size and time itself. */
export const fetchFullTextFile: FetchFile = async request => {
  const { status, headers, text, arrayBuffer } = await requestUrl(request);
  return { status, headers, text, arrayBuffer };
};

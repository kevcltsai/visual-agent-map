import type { CodexWebSearchEvent } from "../../../ai/runtime/codex-app-server";
import { instructionLanguageOf } from "../../../i18n";
import { openedUrlsFromEvents } from "../../argument-map/source-proof";
import type { ResearchLookupRequest } from "./step";
import stopEn from "./stop.en.md";
import stopZh from "./stop.zh.md";

/** The web use of one look-up. The prompt names it, but a model does not keep to a number it is told, so the program holds it. */
export interface LookupLimits {
  searches: number;
  pages: number;
}

/** A quick research opens no page; its cost is its searches (about 16,600 tokens each, 7 a card without a limit). */
const QUICK_SEARCHES = 5;
/** A look-up without settled sections counts as one with this many. */
const USUAL_SECTIONS = 5;

/**
 * One search and one page a section, and one search and two pages more: for a second source of a figure, or a section whose first
 * page did not help. Null for a deep research: it decides by itself how far it goes.
 */
export function lookupLimits(
  request: Pick<ResearchLookupRequest, "limits" | "settled" | "searchOnly" | "researchDepth">
): LookupLimits | null {
  if (request.searchOnly) return { searches: QUICK_SEARCHES, pages: 0 };
  if (request.researchDepth === "deep") return null;
  if (request.limits) return request.limits;
  const sections = request.settled?.split("\n").filter(line => line.startsWith("- ")).length || USUAL_SECTIONS;
  return { searches: sections + 1, pages: sections + 2 };
}

/**
 * Counts the pages a running look-up asks for and, at the limit, tells the model once to report. Asked for, not opened: the word
 * then arrives together with those pages, before the model plans a next round. Codex names a page only once it is open, so there
 * that counts. The search limit needs no such word: the CLI refuses the search itself. A reply that cannot take the word (it is
 * already ending) goes on as it is.
 */
export function pageGuard(
  limits: LookupLimits | null,
  language: Parameters<typeof instructionLanguageOf>[0]
): { onSteer: (send: (text: string) => Promise<void>) => void; onEvent: (event: CodexWebSearchEvent) => void } | null {
  if (!limits?.pages) return null;
  const pages = new Set<unknown>();
  let send: ((text: string) => Promise<void>) | undefined;
  let told = false;
  const tell = (): void => {
    if (told || !send || pages.size < limits.pages) return;
    told = true;
    void send((instructionLanguageOf(language) === "zh" ? stopZh : stopEn).trimEnd()).catch(() => undefined);
  };
  return {
    onSteer: sender => {
      send = sender;
      tell();
    },
    onEvent: event => {
      const { item } = event.params as { item?: { id?: string; opens?: boolean } };
      if (item?.opens || openedUrlsFromEvents([event]).length) pages.add(item?.id ?? event);
      tell();
    }
  };
}

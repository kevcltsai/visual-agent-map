import { instructionLanguageOf } from "../../../i18n";
import type { AiCalls } from "../../ai-calls";
import { fetchableSearches, searchedUrlsFromEvents } from "../../argument-map/source-proof";
import { clip } from "../../clip";
import { prepareStep, renderTemplate, type StepDefinition } from "../../step-runner";
import { webUrlKey } from "../../web-sources";
import { fail, overBudget, parseJson, type BookStepBase } from "../book-pipeline/base";
import { planFailMessage } from "../book-pipeline/run";
import { PROOF_MAX_PAGES } from "./sources";
import type { NoteRun } from "./step";
import findEn from "./find-pages.en.md";
import findZh from "./find-pages.zh.md";

/** The searches one 核對 may make. */
export const CHECK_SEARCHES = 8;

export interface FindPagesRequest extends BookStepBase {
  title: string;
  /** The sentences no page holds yet, as the reader sees them. */
  sentences: readonly string[];
}

export const FIND_PAGES_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: { pages: { type: "array", items: { type: "string" } } },
  required: ["pages"]
};

/** 核對: which pages may speak of these sentences. The one call of it that goes online, and it only searches. */
export const findPagesStep: StepDefinition<FindPagesRequest, string[]> = {
  id: "note-check.find-pages",
  version: 1,
  render: ({ language, title, sentences }) =>
    renderTemplate(instructionLanguageOf(language) === "zh" ? findZh : findEn, {
      searches: String(CHECK_SEARCHES),
      pages: String(PROOF_MAX_PAGES),
      title: JSON.stringify(clip(title, 200)),
      sentences: JSON.stringify(sentences)
    }),
  schema: FIND_PAGES_SCHEMA,
  policy: (prompt, request) => {
    if (!request.sentences.length) fail("No sentence to find a page for");
    overBudget(prompt, FIND_PAGES_SCHEMA);
  },
  parse: raw => {
    const { pages } = parseJson(raw);
    return (Array.isArray(pages) ? (pages as unknown[]) : []).filter((url): url is string => typeof url === "string");
  }
};

/**
 * The addresses to read, the best first. Only what the search tool itself returned counts: the call reads the user's own words, so an
 * address it writes by itself could carry them away. The program opens the pages, never the AI.
 */
export async function runFindPages(aiCalls: AiCalls, request: FindPagesRequest, run: NoteRun): Promise<string[]> {
  const prepared = prepareStep(findPagesStep, request);
  const events: unknown[] = [];
  const named = await aiCalls.run(
    prepared,
    {
      model: request.model,
      effort: request.reasoning,
      topic: "Note check search",
      taskName: "note-check",
      signal: run.signal,
      localCodex: false,
      noContentLog: true,
      failMessage: planFailMessage,
      usage: { action: "research", mapPath: request.usageMapPath },
      ...(run.admission ? { admission: run.admission } : {}),
      task: {
        webSearch: true,
        webSearchOnly: true,
        optionalWebSearch: true,
        webFetch: false,
        searchBudget: CHECK_SEARCHES,
        maxSearches: CHECK_SEARCHES,
        onWebSearchEvent: event => void events.push(event),
        ...(run.timeoutMs ? { timeoutMs: run.timeoutMs } : {})
      }
    },
    raw => prepared.parse(raw)
  );
  const returned = new Map(searchedUrlsFromEvents(fetchableSearches(events)).map(url => [webUrlKey(url), url]));
  const chosen = new Set(named.map(webUrlKey).filter(key => returned.has(key)));
  // A reply that names none of them: the first ones the search gave.
  const keys = chosen.size ? chosen : new Set(returned.keys());
  return [...keys].map(key => returned.get(key)!);
}

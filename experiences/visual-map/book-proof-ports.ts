/** The plugin's side of a chapter's AI proofread: the calls it makes and the researched cards it is given. */
import type { AiCalls } from "../../core/ai-calls";
import { runAiBookProof, runAiProof } from "../../core/steps/book-pipeline/ai-proof";
import { runAiFix } from "../../core/steps/book-pipeline/ai-fix";
import { runChapterRead } from "../../core/steps/book-pipeline/chapter-read";
import type { MapDocument } from "../../map-model";
import type { BookPipelinePorts } from "./book-pipeline-run";
import { checkedCardTexts } from "./chapter-ref-sources";
import type { KnowledgeRefIO } from "./knowledge-refs";

export function bookProofPorts(
  aiCalls: () => AiCalls,
  repo: () => { readMap(path: string): Promise<MapDocument>; knowledgeRefIO(): KnowledgeRefIO }
): Required<Pick<BookPipelinePorts, "aiProof" | "aiFix" | "aiBookProof" | "chapterRead" | "checkedCards">> {
  return {
    aiProof: (request, run) => runAiProof(aiCalls(), request, run),
    aiFix: (request, run) => runAiFix(aiCalls(), request, run),
    chapterRead: (request, run) => runChapterRead(aiCalls(), request, run),
    aiBookProof: (request, run) => runAiBookProof(aiCalls(), request, run),
    checkedCards: async (mapPath, nodeId) =>
      checkedCardTexts(await repo().readMap(mapPath), nodeId, repo().knowledgeRefIO())
  };
}

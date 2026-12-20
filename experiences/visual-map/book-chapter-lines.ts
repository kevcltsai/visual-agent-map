import { NOTE_READS, mapPool } from "../../core/map-pool";
import { effectiveOrder } from "../../core/book-pipeline/model";
import { parseCardPrompt } from "../../core/book-pipeline/plan-text";
import type { Drive, PipelineCard } from "./book-run-types";

type ChapterLine = { title: string; covers: string; entry?: string };
type ReadCard = (path: string) => Promise<PipelineCard>;

/** How many characters of one chapter's covers line the proofread gets (15 chapters stay a few thousand characters). */
const PROOF_COVERS_MAX = 160;
const singleLineText = (value: string, max: number): string =>
  Array.from(value.replace(/\s+/g, " ").trim()).slice(0, max).join("");

/** The book's chapters in reading order for the proofread: each title and its Prompt's covers line (an unreadable card keeps its title only). */
export async function proofChapters(
  drive: Pick<Drive, "cards" | "store">,
  nodeId: string,
  card: { title: string; prompt: string },
  readCard: ReadCard,
  withEntry = false
): Promise<ChapterLine[]> {
  const own = drive.cards.get(nodeId);
  const shown = effectiveOrder(drive.store.state).flatMap(id => drive.cards.get(id) ?? []);
  return mapPool(shown, NOTE_READS, async info => {
    const other = info === own ? card : await readCard(info.path).catch(() => undefined);
    const covers = other ? (parseCardPrompt(other.prompt).covers ?? "") : "";
    const entry = withEntry && other ? singleLineText(parseCardPrompt(other.prompt).entry ?? "", PROOF_COVERS_MAX) : "";
    return {
      title: other?.title ?? info.title,
      covers: singleLineText(covers, PROOF_COVERS_MAX),
      ...(entry ? { entry } : {})
    };
  });
}

/** The book's chapters for the author: the proofread's list with this chapter marked (the whole plan, so links and ownership are known). */
export async function authorChapters(
  drive: Pick<Drive, "cards" | "store">,
  nodeId: string,
  card: { title: string; prompt: string },
  readCard: ReadCard
): Promise<(ChapterLine & { current?: boolean })[]> {
  const ids = effectiveOrder(drive.store.state).filter(id => drive.cards.has(id));
  const chapters = await proofChapters(drive, nodeId, card, readCard, true);
  return chapters.map((chapter, at) => (ids[at] === nodeId ? { ...chapter, current: true } : chapter));
}

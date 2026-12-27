import { removeBookPlanCallout } from "../../core/book-pipeline/note-sections";
import { bookScopeNodes } from "../../core/book-tree";
import type { MapDocument } from "../../map-model";
import type { BookPipelinePorts } from "./book-pipeline-run";

/** Abandon: takes the book-plan callout off the root note (the one hidden box the confirm text promises to remove). An AI-locked root, or a note that cannot be written, is left as it is; the abandon goes on. */
export async function clearBookPlan(
  ports: Pick<BookPipelinePorts, "readCard" | "updateNoteRawGuarded">,
  map: MapDocument,
  authorize: () => boolean
): Promise<void> {
  const [root, other] = bookScopeNodes(map).filter(node => !node.parentId);
  if (!root || other) return;
  try {
    const card = await ports.readCard(root.path);
    if (card.aiLocked || removeBookPlanCallout(card.raw) === card.raw) return;
    await ports.updateNoteRawGuarded(root.path, removeBookPlanCallout, { expectedContent: card.raw, authorize });
  } catch {
    // the callout stays; the run is still given up
  }
}

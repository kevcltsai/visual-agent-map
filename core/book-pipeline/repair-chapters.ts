import type { MapDocument } from "../../map-model";
import { effectiveOrder, readBookPipeline } from "./model";

/**
 * The notes the repeated-pictures repair walks: the book's reading order when the map has a usable pipeline record, else every card the
 * old engine wrote (`pipeline-role` front matter), so a book whose pipeline record was archived still gets its chapters repaired.
 */
export function repairChapterPaths(map: MapDocument, engineWritten: (path: string) => boolean): string[] {
  const read = readBookPipeline(map);
  if (read.kind === "usable") {
    const order = new Set(effectiveOrder(read.data));
    return map.nodes.filter(node => order.has(node.id)).map(node => node.path);
  }
  return map.nodes.filter(node => engineWritten(node.path)).map(node => node.path);
}

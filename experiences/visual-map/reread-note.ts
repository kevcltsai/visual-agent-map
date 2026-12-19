import { type MapNode } from "../../map-model";
import { type Repository } from "../../repository";
import { type MapSession } from "./session/map-session";

/** Reads one card's note again into the open map, for a write that changed only it. A note that cannot be read stays as it was shown. */
export async function rereadNote(session: MapSession, repo: Repository, node: MapNode): Promise<void> {
  const { map } = session;
  if (!map) return;
  const note = await repo.readNote(node.path, map).catch(() => undefined);
  // The map was closed, or another one opened, while the note was read.
  if (note && session.map?.id === map.id && session.map.nodes.some(item => item.id === node.id))
    session.notes.set(node.id, note);
}

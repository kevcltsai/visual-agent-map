import type VisualAgentMapPlugin from "../../main";
import { t } from "../../i18n";
import type { MapSession } from "./session/map-session";

/**
 * A note still at `status: running` that no task in this plugin instance owns was left by a reload or a closed Obsidian: mark it as an
 * error so the card stops saying "AI running". One of `rest`, 「把剩下 N 張做完」, is no error: that button tells it.
 */
export async function recoverInterrupted(
  plugin: VisualAgentMapPlugin,
  session: Pick<MapSession, "map" | "notes">,
  rest: ReadonlySet<string>,
  isCurrent: () => boolean
): Promise<void> {
  const { repo, topicRuns } = plugin;
  const message = t("ui.ai_task_interrupted_by_reload");
  for (const node of [...(session.map?.nodes ?? [])]) {
    if (!isCurrent()) return;
    const note = session.notes.get(node.id);
    if (note?.status !== "running" || topicRuns.noteRuns.holds(node.path, "alive")) continue;
    const was = !rest.has(node.id) ? undefined : note.detail.trim() ? "completed" : "idea";
    try {
      await repo.markInterruptedRun(node.path, message, () => !topicRuns.noteRuns.holds(node.path, "alive"), was);
      if (!isCurrent()) return;
      const fresh = await repo.readNote(node.path, session.map ?? undefined);
      if (!isCurrent()) return;
      session.notes.set(node.id, fresh);
    } catch (error) {
      console.warn("Visual Agent Map interrupted run", error);
    }
  }
}

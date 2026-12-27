import type VisualAgentMapPlugin from "../../main";
import { t } from "../../i18n";
import { backgroundResultNotice } from "../../ui/background-run";
import { logErrorNotice } from "../../ui/error-notice-log";
import { citedFrom } from "./knowledge-refs";

const NOTICE_MS = 15000;
interface UndoStep {
  undo(...args: never[]): Promise<unknown>;
}

/**
 * Says which other maps cite cards that just left the map `from`: there they can no longer be read, and for privacy those maps do not know
 * which card it was. Every way a card leaves its map calls it with the `step` that takes it back. Looked up after the change, which never
 * waits for it. Once that step is undone what it says is no longer so: it goes away, or never comes.
 */
export function sayCited(
  plugin: VisualAgentMapPlugin,
  from: { id: string; path: string },
  titles: ReadonlyMap<string, string>,
  step: UndoStep
): void {
  let undone = false,
    hide: (() => void) | undefined;
  const undo = step.undo.bind(step);
  step.undo = async (...args) => {
    const result = await undo(...args);
    undone = true;
    hide?.();
    return result;
  };
  void findCiting(plugin, from, new Set(titles.keys()))
    .then(({ cited, maps }) => {
      if (undone || !maps.length) return;
      const notice = backgroundResultNotice(
        t("ui.removed_cited_0_1", list(cited.map(id => titles.get(id)!)), list(maps)),
        undefined,
        NOTICE_MS
      );
      hide = () => notice.hide();
    })
    .catch(logErrorNotice);
}
const list = (words: string[]): string =>
  // Cut: inside, the notice names the first three and ends in "…"; every card and map is still there.
  words.slice(0, 3).join(t("ui.list_separator")) + (words.length > 3 ? "…" : "");

async function findCiting(
  { repo, app }: VisualAgentMapPlugin,
  from: { id: string; path: string },
  ids: ReadonlySet<string>
): Promise<{ cited: string[]; maps: string[] }> {
  const cited = new Set<string>(),
    maps: string[] = [];
  for (const file of await repo.mapFiles()) {
    const text = file.path === from.path ? "" : await app.vault.cachedRead(file).catch(() => "");
    // Most maps cite nothing: only one that names this map is read as a map.
    if (!text.includes('"knowledgeRefs"') || !text.includes(from.id)) continue;
    const other = await repo.readMap(file.path).catch(() => null);
    const found = other ? citedFrom(other, from.id, ids) : [];
    if (!other || !found.length) continue;
    maps.push(other.title);
    for (const id of found) cited.add(id);
  }
  return { cited: [...cited], maps };
}

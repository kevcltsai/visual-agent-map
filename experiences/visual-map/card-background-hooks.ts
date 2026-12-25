import type { MapNode } from "../../map-model";
import type { Note } from "../../repository";
import { t } from "../../i18n";
import { backgroundResultNotice } from "../../ui/background-run";
import type { CardRuns } from "./card-runs";
import type { BackgroundHooks } from "./modals";
import type { MapSession } from "./session/map-session";

export interface CardBackgroundHost {
  session(): Pick<MapSession, "map"> & { notes: ReadonlyMap<string, Note> };
  captureSession(): () => boolean;
  cardRuns(): Pick<CardRuns, "beginStarting" | "endStarting">;
  render(): void;
  openDetails(node: MapNode): void;
}

/**
 * What a Next Step dialog needs to hide itself once AI starts: the card shows running and Stop from `begin` until
 * the provider accepts (`end`), and a result that arrives with the dialog closed is announced by one Notice.
 */
export function cardBackgroundHooks(host: CardBackgroundHost, key: string, node?: MapNode): BackgroundHooks {
  let own: AbortController | undefined;
  const session = host.captureSession();
  const currentNode = (): MapNode | undefined =>
    session() && node ? host.session().map?.nodes.find(item => item.id === node.id) : undefined;
  return {
    begin: controller => {
      if (!session() || controller.signal.aborted) {
        controller.abort();
        return;
      }
      own = controller;
      host.cardRuns().beginStarting(key, controller);
      host.render();
    },
    end: () => {
      const owned = host.cardRuns().endStarting(key, own);
      own = undefined;
      if (owned && session()) host.render();
    },
    completed: () => {
      const current = currentNode();
      if (!current) return;
      const title = host.session().notes.get(current.id)?.title ?? current.path;
      const view = {
        label: t("ui.background_view"),
        open: () => {
          const current = currentNode();
          if (current) host.openDetails(current);
        }
      };
      backgroundResultNotice(t("ui.background_research_done_0", title), view);
    }
  };
}

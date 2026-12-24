import type { MapChatResult, MapChatUnsure, MapChatUpgrade } from "../../core/steps/map-chat/step";
import { t } from "../../i18n";
import type { ChatChainRun } from "./map-chat-chain-run";
import type { MapChatChoices, MapChatHost, MapChatLine, MapChatMessage } from "./map-chat-types";

/** The one new card the model thinks holds a wrong claim: named under the last reply of a request, with a button that researches it. */
export interface NamedDoubt {
  title: string;
  said: string;
}

/**
 * Names the doubted card of the request once, when nothing is left to do, and puts its button first. A card researched meanwhile is not
 * named; with web research off the sentence says where to turn it on, and research that waits for its own button gets no second one.
 */
export function nameDoubt(
  run: Pick<ChatChainRun, "unsure" | "everResearched">,
  result: MapChatResult,
  webOff: boolean,
  held: boolean,
  titleOf: (id: string) => string | null
): NamedDoubt | undefined {
  const doubted: MapChatUnsure | undefined = result.unsure ?? run.unsure;
  run.unsure = doubted;
  if (!doubted || result.remaining) return undefined;
  run.unsure = undefined;
  const { title, reason } = doubted;
  if ([...run.everResearched].some(id => titleOf(id) === title)) return undefined;
  const said = t(webOff ? "ui.map_chat_unsure_web_off_0_1" : "ui.map_chat_unsure_0_1", title, reason);
  result.reply = `${result.reply.trimEnd()}\n\n${said}`;
  if (!webOff && !held)
    result.upgrades = [
      { label: t("ui.map_chat_quick_request_0", title), message: "", card: doubted },
      ...(result.upgrades ?? [])
    ].slice(0, 3);
  return { title, said };
}

/** The doubted card could not be made: there is nothing to name. */
export function dropUnmadeDoubt(
  result: MapChatResult,
  doubt: NamedDoubt | undefined,
  lines: readonly MapChatLine[]
): void {
  const made = result.actions.findIndex(action => action.kind === "add_child" && action.title === doubt?.title);
  if (doubt && made >= 0 && (lines[made]?.status ?? "done") !== "done")
    result.reply = result.reply.replace(`\n\n${doubt.said}`, "");
}

/** Offers show once something was written. Also when nothing was: the last round of a chain may only check the earlier tree; held research needs its button. */
export const offersDue = (
  message: MapChatMessage,
  before: MapChatMessage | undefined,
  heldResearch: boolean
): boolean => (!message.plan && (heldResearch || !!before?.auto)) || message.lines.some(line => line.status === "done");

/**
 * The buttons of a reply's offers; null: none can be shown. A doubted card is looked up now, while it is the newest of its title: a
 * rename or a second card of that name changes nothing later. `again`: its research did not start or failed, so it may be pressed again.
 */
export function upgradeChoices(
  upgrades: readonly MapChatUpgrade[],
  host: MapChatHost,
  again: (choices: MapChatChoices) => void
): MapChatChoices | null {
  const research = async (id: string, reason: string): Promise<void> => {
    if (!(await host.researchCard?.(id, t("ui.map_chat_unsure_check_0", reason)))) again(choices);
  };
  const options = upgrades.flatMap(({ label, message, card }) => {
    if (!card) return [{ label, pick: () => host.sendUpgrade?.(message) }];
    const id = host.newestCard?.(card.title);
    return id ? [{ label, pick: () => void research(id, card.reason) }] : [];
  });
  // A research button alone needs no heading: the reply above it names the card.
  const prompt = upgrades.every(upgrade => upgrade.card) ? "" : t("ui.map_chat_upgrade_prompt");
  const choices: MapChatChoices = { prompt, options, picked: false, upgrade: true };
  return options.length ? choices : null;
}

// The cards a chat plan would make, hung in the trees of 逐層看 where they would stand after 「套用」. Drawn only, never a map node.
import { MAP_CHAT_NEW_PREFIX } from "../../../core/map-chat-prefix";
import { t } from "./level-words";
import type { PlanGhostSpec } from "../chat-plan-preview";
import { UNRATED, type LevelCard } from "./level-face";
import type { LevelText, LevelTree } from "./level-tree";

const PLANNED = "planned-card:";
export const isPlanned = (id: string): boolean => id.startsWith(PLANNED);
/** After every card that is there, on both axes a layout may sort by. */
const LAST = 1e7;

export class PlannedCards {
  private cards = new Map<string, LevelText & { title: string; summary: string }>();

  /** Takes the plan's cards. One under a card of the same plan hangs on that one; a new topic has no tree here (PlanPreview draws it). */
  take(specs: readonly PlanGhostSpec[]): readonly LevelText[] {
    this.cards.clear();
    const refs = new Map<string, string>();
    specs.forEach(({ parentId, ref, title, summary = "" }, i) => {
      const id = `${PLANNED}${i}`;
      if (ref) refs.set(ref, id);
      const under = parentId.startsWith(MAP_CHAT_NEW_PREFIX)
        ? refs.get(parentId.slice(MAP_CHAT_NEW_PREFIX.length))
        : parentId;
      if (under) this.cards.set(id, { id, parentId: under, x: LAST + i, y: LAST + i, title, summary });
    });
    return [...this.cards.values()];
  }
  titleOf(id: string): string | undefined {
    return this.cards.get(id)?.title;
  }
  /** What a planned card says: its title and its one sentence. It has no note, no list and nothing to open. */
  cardOf(id: string, below: LevelCard["below"]): LevelCard | undefined {
    const card = this.cards.get(id);
    if (!card) return undefined;
    const none = {
      points: "",
      body: "",
      own: "",
      opens: false,
      why: "",
      kind: "",
      change: "",
      status: "",
      failed: "",
      look: {}
    };
    return {
      ...none,
      id,
      title: card.title,
      line: card.summary,
      below,
      bullets: [],
      parts: [],
      ...UNRATED,
      color: undefined,
      // The word the map's own dashed cards carry.
      tag: { text: t("ui.map_chat_ghost_label"), look: "vam-planned-tag" },
      text: true,
      planned: true
    };
  }
  /** Marks each card that has planned cards further down than this screen draws: 「預覽 N」. `reading` is the open card: its page says its own. */
  markHidden(tree: LevelTree, faces: ReadonlyMap<string, HTMLElement>, reading = ""): void {
    const hidden = new Map<string, number>();
    for (const id of this.cards.keys()) {
      if (!tree.has(id) || faces.has(id) || tree.above(id).includes(reading)) continue;
      const up = tree
        .above(id)
        .reverse()
        .find(above => faces.has(above));
      // A planned card says 「N 張」 like any other.
      if (up && !isPlanned(up)) hidden.set(up, (hidden.get(up) ?? 0) + 1);
    }
    for (const [id, count] of hidden)
      faces.get(id)!.createDiv({ cls: "vam-planned-more", text: `${t("ui.map_chat_ghost_label")} ${count}` });
  }
}

/** The cards below that are on the map; of a planned card, those planned under it. */
export const countBelow = ({ below, planned }: Pick<LevelCard, "below" | "planned">): number =>
  below.filter(({ id }) => planned || !isPlanned(id)).length;
/** How many cards the plan would make anywhere under this one. */
export const plannedUnder = (tree: LevelTree, id: string): number => tree.under(id).filter(isPlanned).length;

/** Brings the next planned card, or the card that has it further down, into sight, with the end of the card before it; after the last one the first. */
export function scrollToPlanned(page: HTMLElement, tree: LevelTree): void {
  const list = page.querySelector<HTMLElement>("[data-scroll=kids], [data-scroll=page]");
  if (!list) return;
  const top = list.getBoundingClientRect().top;
  const most = list.scrollHeight - list.clientHeight;
  const stops = Array.from(list.querySelectorAll<HTMLElement>(".vam-read-card"))
    .filter(({ dataset: { levelId = "" } }) => isPlanned(levelId) || plannedUnder(tree, levelId) > 0)
    .map(el => Math.max(0, Math.min(most, list.scrollTop + el.getBoundingClientRect().top - top - 56)));
  // The one that is at its place already was seen: a press always moves on.
  list.scrollTop = stops.find(stop => stop > list.scrollTop + 4) ?? stops[0] ?? list.scrollTop;
}

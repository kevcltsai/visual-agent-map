// What the reading screen has of the map's own card: its texts, buttons, markers and list, its state now, and the links in its text.
// level-view.ts says which card it is and where a press leads.
import type { MapDocument } from "../../../map-model";
import { mirrorRun, statusOf } from "./level-face";
import type { CardSource, LevelViewHost } from "./level-host";
import { t } from "./level-words";
import { showFootnote } from "./reading-flow";
import type { ReadingActions } from "./reading-page";

/** The card of a group on the reading screen. */
export const cardOn = (id: string | null | undefined): string =>
  `.vam-read-card[data-level-id="${CSS.escape(id ?? "")}"]`;

type Menu = (event: MouseEvent, id: string) => void;
type OwnActions = Pick<
  ReadingActions,
  "markdown" | "tools" | "marks" | "menu" | "more" | "naming" | "again" | "report"
>;

export function cardActions(
  host: LevelViewHost,
  map: MapDocument | null,
  own: { menu: Menu; more: (into: HTMLElement, id: string) => void },
  texts: Promise<void>[]
): OwnActions {
  const nodeOf = (id: string) => map?.nodes.find(node => node.id === id);
  return {
    ...own,
    markdown: (text, into, id, then?: () => void) =>
      void texts.push(
        Promise.resolve(host.markdown(text, into, nodeOf(id)?.path ?? host.session().path)).then(() => then?.())
      ),
    tools: (into, id) => {
      const node = nodeOf(id);
      if (node) host.cardToolbar().paintCardToolbar(into, node, true);
    },
    marks: (into, id) => host.cardMarks().paintCardMarkers(into, into, id),
    again: id => host.researchAgain(id),
    report: id => host.reportFailure(id),
    naming: (into, id) => {
      const node = nodeOf(id);
      const note = host.session().notes.get(id);
      if (host.cardTextEdit().namingCard !== id || !node || !note) return false;
      host.cardTextEdit().paintCardNameEdit(into, node, note);
      return true;
    }
  };
}

/** ⋯ on the card being read: there while the pointer or the keyboard is on the card, and opens the list its right button has. */
export function drawDots(into: HTMLElement, open: (event: MouseEvent) => void): void {
  const more = into.createEl("button", {
    cls: "vam-level-dots",
    text: "⋯",
    attr: { type: "button", "aria-label": t("ui.card_tool_more"), "aria-haspopup": "menu" }
  });
  more.addEventListener("keydown", event => {
    // Its own press; every other key still turns pages and cards.
    if (event.key === "Enter" || event.key === " ") event.stopPropagation();
  });
  more.addEventListener("click", open);
}

/** A link in the text: Obsidian's own handler is not attached to this screen. A card this view holds opens here, another note as anywhere. */
export function followLink(
  event: MouseEvent | KeyboardEvent,
  id: string,
  page: HTMLElement,
  {
    host,
    map,
    holds,
    open
  }: {
    host: LevelViewHost;
    map: MapDocument | null;
    holds: (id: string) => boolean;
    open: (id: string) => void;
  }
): boolean {
  const link = (event.target as Element).closest?.<HTMLElement>("a.internal-link, a[href^='#']");
  if (!link) return false;
  event.preventDefault();
  event.stopPropagation();
  const href = link.dataset.href ?? link.getAttribute("href") ?? "";
  if (!link.hasClass("internal-link")) {
    showFootnote(page, href);
    return true;
  }
  const of = link.closest<HTMLElement>(".vam-read-card")?.dataset.levelId ?? id;
  const from = map?.nodes.find(node => node.id === of)?.path ?? host.session().path;
  const path = host.linkTarget(href, from);
  const card = map?.nodes.find(node => node.path === path && holds(node.id));
  if (card && !event.ctrlKey && !event.metaKey) open(card.id);
  else host.openLink(href, from, event);
  return true;
}

/** Marks the sentence the user came for, and brings it into view the first time. */
export function markPassage(
  main: HTMLElement,
  passage: { quote: string; seen: boolean },
  jumps: ReturnType<LevelViewHost["relatedJumps"]>
): void {
  const parts = Array.from(main.querySelectorAll<HTMLElement>(".vam-read-paper, .vam-read-line"));
  let mark: HTMLElement | null = null;
  for (const part of parts.reverse()) mark ??= jumps.markPassage(part, passage.quote);
  const folded = mark?.closest("details");
  if (folded) folded.open = true;
  if (mark && !passage.seen) mark.scrollIntoView?.({ block: "center" });
  passage.seen = true;
}

/** The lights and chips of what runs on the cards now: they come and go without a new drawing. */
export function paintChips(
  cards: CardSource,
  host: LevelViewHost,
  faces: ReadonlyMap<string, HTMLElement>,
  { at, page }: { at: string | null; page: HTMLElement | null }
): void {
  const chips: Array<[string, HTMLElement]> = [...faces].map(([id, face]) => [
    id,
    face.querySelector("h3") ??
      // The topic has it under its title, which keeps the whole width of the card.
      (face.matches(".is-whole.is-root") ? face.querySelector<HTMLElement>(".vam-level-said") : null) ??
      face
  ]);
  const head = page?.querySelector<HTMLElement>(".vam-read-head");
  if (head && at) chips.push([at, head]);
  for (const [id, into] of chips) {
    const from = cards.chipOf(id);
    let chip = into.querySelector<HTMLElement>(":scope > .vam-level-status");
    if (!from) {
      chip?.remove();
      continue;
    }
    chip ??= into.createSpan();
    if (into === head) head.querySelector(":scope > .vam-level-dots")?.before(chip);
    into.querySelector(":scope > .vam-level-title")?.after(chip);
    statusOf(from, chip);
  }
  if (head) paintRun(host, head, at);
}
/** The buttons of a run stand on the card behind, out of reach: the ones here press them. */
export function paintRun(host: LevelViewHost, head: HTMLElement, at: string | null): void {
  mirrorRun(head, button =>
    at ? host.mapCanvas().cardEls.get(at)?.querySelector(`.vam-node-header > ${button}`) : null
  );
}

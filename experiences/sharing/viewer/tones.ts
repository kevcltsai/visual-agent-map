// The tone tabs beside a tree, as on the map (experiences/visual-map/plain-view.ts and plain-tab-bar.ts): the same tree with other texts, laid out
// for them on the screen only. Making, changing and rewriting a tab is the map's.
import { CARD_WIDTH, type MapNode } from "../../../map-graph";
import { cardsOverlapAny, DEFAULT_CARD_HEIGHT, resolveLayout, type MapLayout } from "../../../map-layout";
import { arrangeNewBranchWithRings } from "../../../map-layout-text";
import { pushAffected } from "../../../layouts/push";
import type { CanvasItem } from "../../visual-map/canvas-items";
import { imageRootBar, imageRootIndex } from "../../visual-map/image-root";
import { openForKeyboard, placeColumns, stepOf } from "../../visual-map/plain-tab-column";
import { arrangeTabTrees } from "../../visual-map/tab-trees";
import type { Zone, ZoneTree } from "../../visual-map/tree-zones";
import type { ShareNodePayload, ShareTonePayload } from "../share-format";
import type { ShareViewerUi } from "../share-viewer-ui";
import { drawnHints } from "./fold";
import type { Make } from "./legend";
import { takePlaces, type Spot } from "./take-places";

export interface TonesHost {
  make: Make;
  ui(): ShareViewerUi;
  viewport: HTMLElement;
  stage: HTMLElement;
  view(): { x: number; y: number; zoom: number };
  nodes: MapNode[];
  /** Pictures and text blocks: a layout of the whole map moves them, and the original puts them back. */
  images: Spot[];
  texts: Spot[];
  layout: MapLayout;
  /** False in a translated version: the tabs are written in the map's own language. */
  allowed(): boolean;
  /** Draws the page again after a change of tab. */
  changed(root: string): void;
}

/** The usable tabs of the file, by tree. */
function readTones(value: unknown, trees: readonly ZoneTree[]): Map<string, ShareTonePayload[]> {
  const out = new Map<string, ShareTonePayload[]>();
  for (const item of Array.isArray(value) ? (value as Partial<ShareTonePayload>[]) : []) {
    if (!item || typeof item.id !== "string" || typeof item.name !== "string") continue;
    const root = trees.find(tree => tree.rootId === item.root && tree.kind !== "book")?.rootId;
    if (root) out.set(root, [...(out.get(root) ?? []), item as ShareTonePayload]);
  }
  return out;
}

/** Where these cards stand on the screen, the one nearest its middle first. */
export function nearestMiddle(
  viewport: HTMLElement,
  ids: readonly string[],
  cards: ReadonlyMap<string, HTMLElement>
): Array<{ id: string; rect: DOMRect }> {
  const { left, top, width, height } = viewport.getBoundingClientRect();
  const x = left + width / 2,
    y = top + height / 2;
  const away = ({ rect }: { rect: DOMRect }): number =>
    Math.hypot(Math.max(0, rect.left - x, x - rect.right), Math.max(0, rect.top - y, y - rect.bottom));
  return ids
    .flatMap(id => {
      const card = cards.get(id);
      return card ? { id, rect: card.getBoundingClientRect() } : [];
    })
    .sort((a, b) => away(a) - away(b));
}

/** The card the reader is at: the selected one while it can be seen, else the one nearest the middle of the screen. */
export function cardInView(viewport: HTMLElement, selected: string | null, cards: ReadonlyMap<string, HTMLElement>) {
  const { left, top, right, bottom } = viewport.getBoundingClientRect();
  const near = nearestMiddle(viewport, [...cards.keys()], cards);
  const seen = ({ rect }: { rect: DOMRect }): boolean =>
    rect.right > left && rect.left < right && rect.bottom > top && rect.top < bottom;
  return near.find(one => one.id === selected && seen(one)) ?? near[0];
}

export function createTones(value: unknown, trees: readonly ZoneTree[], host: TonesHost) {
  const { make, nodes } = host;
  const tabs = readTones(value, trees);
  const rootOf = new Map(trees.flatMap(tree => tree.ids.map(id => [id, tree.rootId] as const)));
  /** Tree -> the tab it shows; a tree on its original is absent. */
  const active = new Map<string, string>();
  const layer = tabs.size ? make("div", "vam-plain-tabs") : null;
  const bars = new Map<string, HTMLElement>();
  const lines = new Map<string, HTMLElement>();
  const others = [...host.images, ...host.texts];
  let zones: readonly Zone[] = [];
  /** The cards as they stood while every tree showed its original, and everything a layout moves with them. */
  let base: { cards: Map<string, Pick<MapNode, "x" | "y" | "height" | "collapsed">>; others: Spot[] } | null = null;
  /** Tree -> what was folded on its original: a tab folds for itself. */
  const folds = new Map<string, Map<string, boolean>>();
  if (layer) host.stage.append(layer);

  const tabOf = (id: string): string | undefined => active.get(rootOf.get(id) ?? "");
  const holds = (id: string): boolean => tabOf(id) !== undefined;

  const keep = (): void => {
    base ??= {
      cards: new Map(nodes.map(({ id, x, y, height, collapsed }) => [id, { x, y, height, collapsed }])),
      others: others.map(item => ({ ...item }))
    };
  };
  /** Every card where it stood on the original; those of a tab as tall as their text. */
  const restore = (): void => {
    if (!base) return;
    for (const node of nodes) {
      const { x, y, height } = base.cards.get(node.id)!;
      node.x = x;
      node.y = y;
      if (height && !holds(node.id)) node.height = height;
      else delete node.height;
    }
    others.forEach((item, i) => Object.assign(item, base!.others[i]));
    if (!active.size) base = null;
  };
  const show = (root: string, tone: ShareTonePayload | undefined): void => {
    const cards = nodes.filter(node => rootOf.get(node.id) === root);
    if (tone) {
      keep();
      if (!active.has(root)) folds.set(root, new Map(cards.map(node => [node.id, node.collapsed])));
      active.set(root, tone.id);
    } else {
      active.delete(root);
      for (const node of cards) node.collapsed = folds.get(root)?.get(node.id) ?? node.collapsed;
      folds.delete(root);
    }
    restore();
  };
  const select = (root: string, id: string | null): void => {
    if ((active.get(root) ?? null) === id) return;
    show(
      root,
      tabs.get(root)?.find(tone => tone.id === id)
    );
    host.changed(root);
  };

  const place = (): void =>
    placeColumns(
      { el: host.viewport, ...host.view() },
      zones.map(({ rootId, rect }) => ({
        rect,
        bar: bars.get(rootId)!,
        line: lines.get(rootId)!,
        colour: tabs.get(rootId)!.findIndex(tone => tone.id === active.get(rootId)) + 1
      }))
    );
  const fillBar = (bar: HTMLElement, root: string): void => {
    const list = tabs.get(root)!;
    const ids = [null, ...list.map(tone => tone.id)];
    const focused = bar.contains(bar.ownerDocument.activeElement);
    bar.setAttribute("aria-label", host.ui().tonesLabel);
    bar.replaceChildren(
      ...ids.map((id, colour) => {
        const name = id === null ? host.ui().toneOriginal : list[colour - 1].name;
        const on = (active.get(root) ?? null) === id;
        const button = make("button", `vam-plain-tab vam-plain-c${colour}${on ? " is-active" : ""}`);
        button.type = "button";
        button.tabIndex = on ? 0 : -1;
        button.setAttribute("role", "tab");
        button.setAttribute("aria-selected", String(on));
        button.setAttribute("aria-label", name);
        button.append(make("span", "vam-plain-label", name));
        button.addEventListener("click", event => {
          event.stopPropagation();
          select(root, id);
        });
        button.addEventListener("keydown", event => {
          const next = stepOf(event, colour, ids.length);
          if (next !== null) select(root, ids[next]);
        });
        return button;
      })
    );
    if (focused) bar.querySelector<HTMLElement>(".is-active")?.focus({ preventScroll: true });
  };

  return {
    holds,
    any: (): boolean => active.size > 0,
    restore,
    /** Every card is on a tab: "Auto layout" arranges the whole map. */
    all: (): boolean => nodes.every(node => holds(node.id)),
    /**
     * A tree on its original was folded or unfolded while another shows a tab: as on the map, the originals are arranged for it, and
     * the tabs make their room from there. `arrange` starts from the cards drawn (`draw`) as they were before the fold.
     */
    followFolds(draw: () => void, arrange: () => void): void {
      const before = base?.cards;
      const turned = nodes.filter(
        node => !holds(node.id) && before && before.get(node.id)!.collapsed !== node.collapsed
      );
      if (!turned.length) return;
      const shown = [...active];
      const folded = nodes.filter(node => holds(node.id)).map(node => [node, node.collapsed] as const);
      for (const [root] of shown) show(root, undefined);
      const turn = (): void => turned.forEach(node => (node.collapsed = !node.collapsed));
      turn();
      draw();
      turn();
      arrange();
      for (const [root, id] of shown)
        show(
          root,
          tabs.get(root)!.find(tone => tone.id === id)
        );
      for (const [node, collapsed] of folded) node.collapsed = collapsed;
    },
    /** The card's own texts in the tab its tree shows; undefined on the original. A card with no text there shows its title only. */
    textOf(
      item: ShareNodePayload
    ): Pick<ShareNodePayload, "title" | "summary" | "detailHtml" | "previewHtml"> | undefined {
      const tab = tabOf(item.id);
      if (tab === undefined) return undefined;
      const text = item.tones?.[tab];
      return {
        title: item.title,
        summary: text?.summary ?? "",
        previewHtml: text?.previewHtml,
        // The note itself opens where the tab has no content of its own.
        detailHtml: text?.detailHtml ?? item.detailHtml
      };
    },
    /** The tabs the file was made on. */
    start(): void {
      if (!host.allowed()) return;
      for (const [root, list] of tabs) {
        const tone = list.find(one => one.shown === true);
        if (!tone) continue;
        show(root, tone);
        for (const node of nodes) {
          const fold = rootOf.get(node.id) === root ? tone.folds?.[node.id] : undefined;
          if (typeof fold === "boolean") node.collapsed = fold;
        }
      }
    },
    /** Every tree back on its original. */
    clear(): void {
      for (const root of [...active.keys()]) show(root, undefined);
    },
    /**
     * Places the cards for the tabs' texts from where they stand on the original (`restore` first): only what a taller card covers or crowds is pushed on
     * (MapLayout.tidyAfterResize). False when that is not enough and the whole map has to be arranged.
     */
    settle(
      heightOf: (id: string) => number | undefined,
      cards: Map<string, HTMLElement>,
      textEls: ReadonlyMap<string, HTMLElement>,
      bracketLayer: HTMLElement,
      items: CanvasItem[],
      fixed: ReadonlySet<string>,
      /** "Auto layout" was pressed: the trees on a tab are arranged, the others keep their places. */
      tidied: boolean
    ): boolean {
      const grown = new Set([...cards.keys()].filter(id => holds(id) && !fixed.has(id)));
      const hintsNow = () => drawnHints(nodes, items, { cards, bracketLayer, view: host.view() });
      if (tidied) {
        const roots = imageRootIndex(items, nodes);
        const widthOf = (id: string): number | undefined => textEls.get(id)?.offsetWidth || undefined;
        arrangeTabTrees([...active.keys()], {
          nodes: () => nodes,
          treeOf: id => (holds(id) ? rootOf.get(id) : undefined),
          arrangeBranch: (root, moved) => {
            const out = arrangeNewBranchWithRings(
              nodes,
              items,
              root,
              moved,
              heightOf,
              undefined,
              host.layout,
              widthOf,
              hintsNow()
            );
            takePlaces(nodes, host, out);
          },
          box: node => {
            const image = roots.get(node.id);
            const bar = image && imageRootBar(image);
            return bar
              ? { x: bar.x, y: bar.y, w: bar.width, h: bar.height }
              : { x: node.x, y: node.y, w: node.width ?? CARD_WIDTH, h: heightOf(node.id) ?? DEFAULT_CARD_HEIGHT };
          }
        });
        return true;
      }
      const gap = resolveLayout(host.layout).gap;
      const crowded = (room: number): boolean => cardsOverlapAny(nodes, grown, heightOf, undefined, room);
      if (!crowded(gap - 1)) return true;
      const hints = hintsNow();
      const out = pushAffected(nodes, grown, {
        fixed,
        boxOf: hints.boxOf,
        heightOf,
        decorations: hints.decorations ?? [],
        layout: { direction: host.layout.direction, gap },
        settleMoving: true,
        room: gap - 1
      });
      out.nodes.forEach((node, i) => {
        nodes[i].x = node.x;
        nodes[i].y = node.y;
      });
      return !out.unsupported && !crowded(0);
    },
    /** A card the reader dragged stays there, and so do the pictures that went with it. */
    moved(ids: Iterable<string>, pictures: readonly Spot[]): void {
      for (const { id, x, y } of pictures) {
        const spot = base?.others[others.findIndex(one => one.id === id)];
        if (spot) Object.assign(spot, { x, y });
      }
      for (const id of ids) {
        const node = nodes.find(one => one.id === id);
        const spot = base?.cards.get(id);
        if (node && spot) Object.assign(spot, { x: node.x, y: node.y });
      }
    },
    place,
    paint(areas: readonly Zone[]): void {
      if (!layer) return;
      zones = host.allowed() ? areas.filter(zone => tabs.has(zone.rootId)) : [];
      layer.hidden = !zones.length;
      for (const { rootId } of zones) {
        let bar = bars.get(rootId);
        if (!bar) {
          bar = make("div", "vam-plain-bar");
          bar.setAttribute("role", "tablist");
          bar.setAttribute("aria-orientation", "vertical");
          for (const type of ["pointerdown", "mousedown", "dblclick"])
            bar.addEventListener(type, event => event.stopPropagation());
          openForKeyboard(bar);
          const line = make("div", "vam-plain-line");
          layer.append(line, bar);
          bars.set(rootId, bar);
          lines.set(rootId, line);
        }
        const state = `${active.get(rootId) ?? ""}|${host.ui().toneOriginal}`;
        if (bar.dataset.shown !== state) {
          bar.dataset.shown = state;
          fillBar(bar, rootId);
        }
      }
      place();
    }
  };
}

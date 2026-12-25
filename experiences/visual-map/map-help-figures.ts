import { t, type TranslationKey } from "../../i18n";
import { TREE_KIND_KEY, type ZoneKind } from "./tree-zones";
import type { TopicRelationKind } from "../../map-model";

export type HelpFigure =
  | "chat"
  | "parts"
  | "card"
  | "ask"
  | "removed"
  | "unsourced"
  | "maps"
  | "line"
  | "affected"
  | "kinds"
  | "original"
  | "tab"
  | "hypothesis"
  | "knowledge"
  | "question"
  | "book";

/** Drawn, not photographed: in the colours of the user's theme, in their language, and never out of date with a screenshot. */
const WIDTH = 360;
const CARD = { w: 132, h: 40 };
type Point = readonly [number, number];

/** A Han character is as wide as the font is high, a Latin one about half of that. */
const wideOf = (value: string, size: number): number =>
  [...value].reduce((sum, letter) => sum + (letter > "\u2e80" ? 1 : 0.56), 0) * size;

class Drawing {
  readonly svg: SVGSVGElement;
  constructor(private readonly height: number) {
    this.svg = createSvg("svg");
    this.svg.addClass("vam-maphelp-figure");
    this.svg.setAttribute("viewBox", `0 0 ${WIDTH} ${height}`);
    this.svg.setAttribute("aria-hidden", "true");
  }
  private add(
    tag: "rect" | "path" | "text" | "circle",
    cls: string,
    attrs: Record<string, string | number>
  ): SVGElement {
    const el = createSvg(tag);
    el.addClass(...cls.split(" "));
    for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, String(value));
    this.svg.appendChild(el);
    return el;
  }
  /** One line of text; squeezed when it is longer than `room`. */
  text(value: string, cls: string, [x, y]: Point, room: number, size = 12): void {
    const el = this.add("text", cls, { x, y, "font-size": size });
    el.textContent = value;
    if (wideOf(value, size) <= room) return;
    el.setAttribute("textLength", String(room));
    el.setAttribute("lengthAdjust", "spacingAndGlyphs");
  }
  zone(name: TranslationKey, kind: ZoneKind, right = 0): void {
    this.add("rect", `vam-maphelp-zone is-${kind}`, {
      x: 1,
      y: 1,
      width: WIDTH - 2 - right,
      height: this.height - 2,
      rx: 10
    });
    this.text(t(name), `vam-maphelp-zone-name is-${kind}`, [12, 20], 200, 12);
  }
  card(name: TranslationKey, [x, y]: Point, look = ""): void {
    this.add("rect", `vam-maphelp-card ${look}`.trim(), { x, y, width: CARD.w, height: CARD.h, rx: 6 });
    this.text(t(name), `vam-maphelp-name ${look}`.trim(), [x + CARD.w / 2, y + CARD.h / 2 + 4], CARD.w - 12);
  }
  /** The line of a branch: no word on it. An issue tree's points at the card above. */
  branch(from: Point, to: Point, arrow = false): void {
    const mid = (from[0] + to[0]) / 2;
    this.add("path", `vam-maphelp-branch${arrow ? " is-issue" : ""}`, {
      d: `M ${from[0] + (arrow ? 7 : 0)} ${from[1]} C ${mid} ${from[1]}, ${mid} ${to[1]}, ${to[0]} ${to[1]}`
    });
    if (arrow)
      this.add("path", "vam-maphelp-branch-tip", {
        d: `M ${from[0]} ${from[1]} l 9 -5 v 10 Z`
      });
  }
  /** A line between two cards, straight down or to the right, in the stroke the map gives its kind. */
  relation(kind: TopicRelationKind, from: Point, to: Point, hot = false): void {
    const down = from[0] === to[0];
    const end: Point = down ? [to[0], to[1] - 8] : [to[0] - 8, to[1]];
    const look = hot ? " vam-maphelp-hot" : "";
    this.add("path", `vam-maphelp-relation is-${kind}${look}`, {
      d: `M ${from[0]} ${from[1]} L ${kind === "related" ? to.join(" ") : end.join(" ")}`
    });
    if (kind !== "related")
      this.add("path", `vam-maphelp-tip${look}`, {
        d: down ? `M ${to[0]} ${to[1]} l -5 -9 h 10 Z` : `M ${to[0]} ${to[1]} l -9 -5 v 10 Z`
      });
    this.text(
      t(`ui.relation_name_${kind}`),
      "vam-maphelp-word",
      [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2 + 4],
      down ? 90 : 76,
      11
    );
  }
  /** One of the bookmarks beside a tree. The words run down, as on the map. */
  bookmark(name: string, y: number, h: number, look: string): void {
    const x = WIDTH - 37;
    this.add("rect", `vam-maphelp-mark ${look}`, { x, y, width: 26, height: h, rx: 5 });
    const el = this.add("text", `vam-maphelp-mark-name ${look}`, { x: x + 13, y: y + h / 2, "font-size": 11 });
    el.textContent = name;
  }
  tag(value: string, right: number, y: number, width = 64, look = ""): void {
    this.add("rect", `vam-maphelp-tag ${look}`.trim(), { x: right - width, y: y - 9, width, height: 18, rx: 6 });
    this.text(value, `vam-maphelp-tag-name ${look}`.trim(), [right - width / 2, y + 4], width - 8, 11);
  }
  /** A button or a row of a menu; `is-on`: the one to press. */
  button(value: string, [x, y]: Point, width: number, look = "", height = 24): void {
    this.add("rect", `vam-maphelp-button ${look}`.trim(), { x, y, width, height, rx: 5 });
    this.text(value, `vam-maphelp-button-name ${look}`.trim(), [x + width / 2, y + height / 2 + 4], width - 10, 12);
  }
  /** The number the text under the picture explains. */
  number(n: number, [x, y]: Point): void {
    this.add("circle", "vam-maphelp-number", { cx: x, cy: y, r: 9 });
    this.text(String(n), "vam-maphelp-number-name", [x, y + 4], 14, 11);
  }
  /** A frame of dashes around what belongs together. */
  around([x, y]: Point, width: number, height: number): void {
    this.add("rect", "vam-maphelp-around", { x, y, width, height, rx: 8 });
  }
  /** The sign on the button that opens the AI chat. */
  bubble([x, y]: Point): void {
    this.add("path", "vam-maphelp-bubble", { d: `M${x} ${y}h14v10h-10l-4 4z` });
  }
  /** A whole map, with its name. */
  box(name: TranslationKey, [x, y]: Point, width: number, height: number): void {
    this.add("rect", "vam-maphelp-zone is-knowledge", { x, y, width, height, rx: 10 });
    this.text(t(name), "vam-maphelp-zone-name is-knowledge", [x + 12, y + 20], width - 24, 12);
  }
  /** From here to there: not a line of the map, so it has no word. */
  jump(from: Point, to: Point): void {
    this.add("path", "vam-maphelp-jump", { d: `M ${from.join(" ")} L ${to[0] - 8} ${to[1]}` });
    this.add("path", "vam-maphelp-jump-tip", { d: `M ${to[0]} ${to[1]} l -9 -5 v 10 Z` });
  }
  diamond([x, y]: Point, w: number, h: number): void {
    this.add("path", "vam-maphelp-diamond", { d: `M ${x} ${y - h} L ${x + w} ${y} L ${x} ${y + h} L ${x - w} ${y} Z` });
  }
}

function tree(kind: ZoneKind, top: TranslationKey, below: readonly TranslationKey[]): Drawing {
  const drawing = new Drawing(178);
  drawing.zone(TREE_KIND_KEY[kind], kind);
  const middle = 101;
  below.forEach((_, i) => drawing.branch([14 + CARD.w, middle], [214, middle + (i - 1) * 49], kind === "issue"));
  drawing.card(top, [14, middle - CARD.h / 2]);
  below.forEach((name, i) => drawing.card(name, [214, middle + (i - 1) * 49 - CARD.h / 2]));
  return drawing;
}

function pair(affected: boolean): Drawing {
  const drawing = new Drawing(148);
  const x = (WIDTH - CARD.w) / 2;
  drawing.relation("supports", [WIDTH / 2, 12 + CARD.h], [WIDTH / 2, 96], affected);
  drawing.card("ui.maphelp_fig_rent", [x, 12]);
  drawing.card("ui.maphelp_fig_cups", [x, 96], affected ? "is-hot" : "");
  if (affected) drawing.tag(`${t("ui.tree_change_affected")} ▾`, x + CARD.w + 22, 96);
  return drawing;
}

const KINDS: readonly (readonly [TopicRelationKind, TranslationKey, TranslationKey])[] = [
  ["supports", "ui.maphelp_fig_rent", "ui.maphelp_fig_cups"],
  ["contradicts", "ui.maphelp_fig_empty", "ui.maphelp_fig_night"],
  ["verifies", "ui.maphelp_fig_trial", "ui.maphelp_fig_sixty"],
  ["derives_from", "ui.maphelp_fig_fixed", "ui.maphelp_fig_cups"],
  ["related", "ui.maphelp_fig_menu", "ui.maphelp_fig_gear"],
  ["prerequisite", "ui.maphelp_fig_costing", "ui.maphelp_fig_pricing"]
];

/** The picture `name` of a page. The text beside it says the same, so it is hidden from a screen reader. */
export function helpFigure(name: HelpFigure): SVGSVGElement {
  switch (name) {
    case "chat": {
      const drawing = new Drawing(118);
      drawing.button("", [14, 14], 30, "is-on", 28);
      drawing.bubble([22, 21]);
      drawing.card("ui.maphelp_fig_gear", [204, 38], "is-picked");
      drawing.jump([200, 58], [150, 74]);
      drawing.button("", [14, 60], 130, "is-row", 46);
      drawing.button(`${t("ui.maphelp_fig_gear")} ×`, [20, 66], 74, "", 20);
      drawing.button("↑", [116, 80], 22, "is-on", 20);
      drawing.number(1, [58, 28]);
      drawing.number(2, [270, 26]);
      drawing.number(3, [158, 98]);
      return drawing.svg;
    }
    case "parts": {
      const drawing = new Drawing(236);
      const w = CARD.w,
        mid = CARD.h / 2;
      drawing.zone("ui.tree_kind_topdown", "knowledge");
      drawing.branch([14 + w, 78], [208, 60]);
      drawing.branch([14 + w, 78], [208, 142]);
      drawing.card("ui.maphelp_fig_shop", [14, 78 - mid]);
      drawing.card("ui.maphelp_fig_rent", [208, 60 - mid]);
      drawing.around([200, 112], 150, 116);
      drawing.branch([224, 162], [230, 202]);
      drawing.card("ui.maphelp_fig_cups", [208, 142 - mid]);
      drawing.card("ui.maphelp_fig_sixty", [214, 202 - mid]);
      drawing.relation("supports", [330, 80], [330, 122]);
      drawing.number(1, [28 + wideOf(t("ui.tree_kind_topdown"), 12), 15]);
      drawing.number(2, [14 + w, 58]);
      drawing.number(3, [208, 40]);
      drawing.number(4, [200, 172]);
      drawing.number(5, [314 - wideOf(t("ui.relation_name_supports"), 11) / 2, 98]);
      return drawing.svg;
    }
    case "card": {
      const drawing = new Drawing(118);
      drawing.button("", [92, 32], 200, "is-row", 76);
      drawing.button("", [78, 18], 200, "is-marked", 76);
      drawing.text(t("ui.maphelp_fig_gear"), "vam-maphelp-left is-title", [112, 46], 130, 14);
      drawing.text(t("ui.maphelp_fig_costs"), "vam-maphelp-left", [112, 70], 150, 12);
      drawing.text("★", "vam-maphelp-name", [262, 38], 20, 14);
      drawing.number(1, [96, 41]);
      drawing.number(2, [96, 66]);
      drawing.number(3, [278, 24]);
      drawing.number(4, [292, 101]);
      return drawing.svg;
    }
    case "ask": {
      const drawing = new Drawing(100);
      const x = 24;
      drawing.button(t("ui.card_tool_ai"), [x, 14], 40, "is-on");
      drawing.button(t("ui.card_tool_note"), [x + 46, 14], 52);
      drawing.button("⋯", [x + 104, 14], 28);
      drawing.card("ui.maphelp_fig_rent", [x, 46]);
      drawing.jump([x + CARD.w + 10, 26], [208, 26]);
      drawing.button(t("ui.card_menu_brief_research"), [214, 14], 122, "is-row", 30);
      drawing.button(t("ui.research_all_notes"), [214, 48], 122, "is-row", 30);
      return drawing.svg;
    }
    case "removed": {
      const drawing = new Drawing(112);
      drawing.button(`↶ ${t("ui.undo")}`, [24, 12], 72);
      drawing.button(`▾ ${t("ui.recently_removed")}`, [102, 12], 132, "is-on");
      drawing.button("", [24, 44], 312, "is-row", 54);
      drawing.text(t("ui.maphelp_fig_rent"), "vam-maphelp-name", [104, 75], 140, 13);
      drawing.button(t("ui.add_to_mind_map"), [212, 58], 112, "is-on", 26);
      return drawing.svg;
    }
    case "unsourced": {
      const drawing = new Drawing(84);
      const x = (WIDTH - CARD.w) / 2;
      drawing.card("ui.maphelp_fig_people", [x, 28]);
      drawing.tag(`${t("ui.unsourced_tag")} ▾`, x + CARD.w + 14, 28, 96, "is-quiet");
      return drawing.svg;
    }
    case "maps": {
      const drawing = new Drawing(112);
      drawing.box("ui.maphelp_fig_here", [6, 6], 158, 100);
      drawing.box("ui.maphelp_fig_other", [196, 6], 158, 100);
      drawing.jump([152, 66], [208, 66]);
      drawing.card("ui.maphelp_fig_rent", [19, 46]);
      drawing.card("ui.maphelp_fig_street", [209, 46]);
      return drawing.svg;
    }
    case "line":
      return pair(false).svg;
    case "affected":
      return pair(true).svg;
    case "kinds": {
      const drawing = new Drawing(KINDS.length * 48 + 8);
      KINDS.forEach(([kind, from, to], i) => {
        const y = 8 + i * 48;
        drawing.relation(kind, [2 + CARD.w, y + CARD.h / 2], [WIDTH - 2 - CARD.w, y + CARD.h / 2]);
        drawing.card(from, [2, y]);
        drawing.card(to, [WIDTH - 2 - CARD.w, y]);
      });
      return drawing.svg;
    }
    case "original":
    case "tab": {
      const added = name === "tab";
      const drawing = new Drawing(added ? 236 : 150);
      drawing.zone("ui.tree_kind_topdown", "knowledge", 38);
      const middle = added ? 118 : 75;
      drawing.branch([14 + CARD.w, middle], [180, middle - 26]);
      drawing.branch([14 + CARD.w, middle], [180, middle + 26]);
      drawing.card("ui.maphelp_fig_shop", [14, middle - CARD.h / 2]);
      drawing.card("ui.maphelp_fig_rent", [180, middle - 26 - CARD.h / 2]);
      drawing.card("ui.maphelp_fig_cups", [180, middle + 26 - CARD.h / 2]);
      const original = t("ui.plain_tab_original");
      if (!added) {
        drawing.bookmark(original, 16, 52, "is-original");
        drawing.bookmark(t("ui.plain_first_add"), 72, 74, "is-add");
        return drawing.svg;
      }
      drawing.bookmark(original, 10, 52, "is-original");
      drawing.bookmark(t("ui.plain_write_0", 5), 66, 68, "is-write");
      drawing.bookmark(t("ui.plain_template_friend"), 134, 72, "is-tab");
      drawing.bookmark("⋯", 210, 20, "is-add is-more");
      return drawing.svg;
    }
    case "hypothesis": {
      const drawing = new Drawing(140);
      drawing.diamond([WIDTH / 2, 70], 150, 64);
      const tag = t("ui.hypothesis_tag_0_1", t("ui.hypothesis_supported"), t("ui.hypothesis_weak"));
      drawing.text(tag, "vam-maphelp-kind", [WIDTH / 2, 62], 190, 12);
      drawing.text(t("ui.maphelp_fig_alley"), "vam-maphelp-name", [WIDTH / 2, 84], 190, 13);
      return drawing.svg;
    }
    case "knowledge":
      return tree("knowledge", "ui.maphelp_fig_shop", [
        "ui.maphelp_fig_rent",
        "ui.maphelp_fig_cups",
        "ui.maphelp_fig_menu"
      ]).svg;
    case "question":
      return tree("issue", "ui.maphelp_fig_ask", [
        "ui.maphelp_fig_people",
        "ui.maphelp_fig_profit",
        "ui.maphelp_fig_costs"
      ]).svg;
    case "book":
      return tree("book", "ui.maphelp_fig_shop", ["ui.maphelp_fig_rent", "ui.maphelp_fig_cups", "ui.maphelp_fig_menu"])
        .svg;
  }
}

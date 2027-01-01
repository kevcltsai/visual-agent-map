// What a composed 圖解書 figure may hold so that it can be read on a phone 360 px wide. The numbers are the measurements of
// 2026-12-08 (360x640, reader scale 1, Chinese labels), copied here as data; the program never reads the measurement files.
// FIGURE_LIMITS (figure-spec.ts) stays as it is for every other book. Pure functions only.
import type { FigureSpec } from "./figure-spec";

/** Limits by a count: "1-3" or "4" is the count (groups, nodes, side) the number holds for. */
export type ByCount = Record<string, number>;

export const PHONE_LIMITS = {
  /** A full-width character counts 1, any other character this much. */
  otherCharWidth: 0.6,
  bar: {
    groups: 6,
    series: 3,
    groupText: { "1-3": 10, "4": 8, "5": 6, "6": 5 } as ByCount,
    seriesText: 8,
    /** The unit beside the values (measured with 3 to 6 groups and 1 to 3 series: 4 passes in all of them, 6 and more only with fewer values). */
    unitText: 4
  },
  scale: {
    marks: 6,
    text: 8,
    /** The unit beside the axis: 2 passes, 3 reaches outside the figure. */
    unitText: 2,
    /** Neighbouring marks closer than this share of the range are clustered. */
    clusterShare: 0.03,
    marksClustered: 3,
    textClustered: 12
  },
  graph: {
    circle: {
      nodes: 8,
      edges: 12,
      nodeText: { "4": 12, "5-6": 4, "7": 3, "8": 2 } as ByCount,
      edgeText: { "4": 6, "5-6": 3, "7": 2 } as ByCount
    },
    row: {
      nodes: 8,
      edges: 12,
      nodeText: { "4-6": 5, "7-8": 4 } as ByCount,
      edgeText: { "4": 8, "6": 5, "8": 4 } as ByCount,
      /** Edge label at most this when an edge skips a node (drawn as an arc above the row). */
      edgeTextWithSkipArcs: 5
    }
  },
  board: {
    side: 10,
    cellText: { "3-6": 3, "7-8": 2, "9-10": 1 } as ByCount,
    /** Label of a pair whose cells are neighbours, by side. */
    pairText: { "4": 3, "6": 5, "8": 4, "10": 3 } as ByCount,
    /** A pair whose cells are not neighbours may be labelled only as the single arc of row 1, up to this. */
    arcText: 8
  },
  mermaid: {
    /** Anything else (timeline, xychart-beta, stateDiagram-v2, sequenceDiagram, mindmap) is refused. */
    allowedTypes: ["flowchart", "graph", "pie"],
    pie: { slices: 8, text: 6 },
    flowchart: {
      /**
       * By direction ("TB" and no direction are read as "TD"), the shapes that pass; a chart passes when it fits one of them
       * (every count at most the shape's, every label at most its limit). A shape with edgeText 0 is measured without edge labels.
       */
      directions: {
        LR: [
          { name: "chain of 2", nodes: 2, longestPath: 2, widestLevel: 1, text: 12, edgeText: 0 },
          { name: "chain of 2 with edge labels", nodes: 2, longestPath: 2, widestLevel: 1, text: 8, edgeText: 4 },
          { name: "one node to up to 3 others", nodes: 4, longestPath: 2, widestLevel: 3, text: 12, edgeText: 0 },
          {
            name: "one node to up to 3 others with edge labels",
            nodes: 4,
            longestPath: 2,
            widestLevel: 3,
            text: 10,
            edgeText: 2
          },
          {
            name: "up to 4 nodes in a path of at most 3",
            nodes: 4,
            longestPath: 3,
            widestLevel: 2,
            text: 5,
            edgeText: 0
          },
          {
            name: "up to 4 nodes in a path of at most 3 with edge labels",
            nodes: 4,
            longestPath: 3,
            widestLevel: 2,
            text: 4,
            edgeText: 2
          },
          { name: "chain of 4", nodes: 4, longestPath: 4, widestLevel: 1, text: 2, edgeText: 0 }
        ],
        TD: [
          { name: "column of 3", nodes: 3, longestPath: 3, widestLevel: 1, text: 24, edgeText: 2 },
          { name: "column of 4", nodes: 4, longestPath: 4, widestLevel: 1, text: 24, edgeText: 0 },
          { name: "column of 4 with edge labels", nodes: 4, longestPath: 4, widestLevel: 1, text: 12, edgeText: 2 },
          { name: "column of 5", nodes: 5, longestPath: 5, widestLevel: 1, text: 12, edgeText: 0 },
          { name: "one node to 2 others", nodes: 3, longestPath: 2, widestLevel: 2, text: 12, edgeText: 2 },
          { name: "one node to 3 others", nodes: 4, longestPath: 2, widestLevel: 3, text: 5, edgeText: 2 },
          { name: "diamond of 4", nodes: 4, longestPath: 3, widestLevel: 2, text: 12, edgeText: 2 }
        ]
      } as Record<string, FlowShape[]>
    }
  }
};

/** One flowchart shape that passes: counts are at most these, labels at most `text` / `edgeText` characters. */
export interface FlowShape {
  name: string;
  nodes: number;
  /** Nodes on the longest path. */
  longestPath: number;
  /** Most nodes on one level (a level = the longest distance from a start). */
  widestLevel: number;
  text: number;
  edgeText: number;
}

export type PhoneCheck = { ok: true } | { ok: false; reason: string };

const WIDE = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹯＀-｠￠-￦\u{20000}-\u{3FFFF}\u{1F1E6}-\u{1F1FF}\p{Extended_Pictographic}]/u;

/** The label's width in full-width characters: a full-width character counts 1, any other 0.6. In tenths, so no rounding trouble. */
function widthTenths(label: string): number {
  let sum = 0;
  for (const ch of label) sum += WIDE.test(ch) ? 10 : Math.round(PHONE_LIMITS.otherCharWidth * 10);
  return sum;
}
export const labelWidth = (label: string): number => widthTenths(label) / 10;
const over = (label: string, limit: number): boolean => widthTenths(label) > limit * 10;

interface Band {
  lo: number;
  hi: number;
  value: number;
}
function bands(table: ByCount): Band[] {
  return Object.entries(table)
    .map(([key, value]) => {
      const [lo, hi] = key.split("-").map(Number);
      return { lo, hi: hi ?? lo, value };
    })
    .sort((a, b) => a.lo - b.lo);
}
/** The limit for a count: the band it is in; between two measured bands the stricter neighbour; outside them the nearest one. */
export function limitAt(table: ByCount, count: number): number {
  const list = bands(table);
  const inside = list.find(band => count >= band.lo && count <= band.hi);
  if (inside) return inside.value;
  const below = [...list].reverse().find(band => band.hi < count);
  const above = list.find(band => band.lo > count);
  if (below && above) return Math.min(below.value, above.value);
  return (below ?? above ?? list[0]).value;
}
/** The table in words for the prompt: "1-3 groups: 10, 4: 8". */
function bandsText(table: ByCount, thing: string): string {
  return bands(table)
    .map(band => `${band.lo === band.hi ? band.lo : `${band.lo}-${band.hi}`} ${thing}: ${band.value}`)
    .join(", ");
}

const fail = (reason: string): PhoneCheck => ({ ok: false, reason });
const ok: PhoneCheck = { ok: true };
const chars = (n: number): string => `${n} character${n === 1 ? "" : "s"}`;
/** The longest chart body measured. */
const MAX_BODY = 1500;
const WIDTH_NOTE = "(full-width counts 1, other 0.6)";

/** The first label over the limit as a reason, or ok. `what` is "6 groups", `kind` "group labels". */
function labelsWithin(labels: readonly string[], limit: number, what: string, kind: string): PhoneCheck {
  if (!labels.some(label => over(label, limit))) return ok;
  return fail(`${what}: ${kind} at most ${chars(limit)} ${WIDTH_NOTE}`);
}
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

function checkBar(spec: Extract<FigureSpec, { type: "bar" }>): PhoneCheck {
  const t = PHONE_LIMITS.bar;
  const what = plural(spec.groups.length, "group");
  const group = labelsWithin(
    spec.groups.map(g => g.label),
    limitAt(t.groupText, spec.groups.length),
    what,
    "group labels"
  );
  if (!group.ok) return group;
  const series = labelsWithin(
    spec.groups.flatMap(g => g.values.flatMap(v => (v.series ? [v.series] : []))),
    t.seriesText,
    "bar",
    "series labels"
  );
  if (!series.ok) return series;
  return labelsWithin(spec.unit ? [spec.unit] : [], t.unitText, "bar", "the unit");
}

function checkScale(spec: Extract<FigureSpec, { type: "scale" }>): PhoneCheck {
  const t = PHONE_LIMITS.scale;
  const min = Number(spec.min.replace(/,/g, "")),
    max = Number(spec.max.replace(/,/g, ""));
  const centres = spec.marks
    .map(m =>
      "at" in m
        ? Number(m.at.replace(/,/g, ""))
        : (Number(m.from.replace(/,/g, "")) + Number(m.to.replace(/,/g, ""))) / 2
    )
    .sort((a, b) => a - b);
  const clustered = centres.some((c, i) => i > 0 && c - centres[i - 1] < t.clusterShare * (max - min));
  const what = plural(spec.marks.length, "mark");
  const unit = labelsWithin(spec.unit ? [spec.unit] : [], t.unitText, what, "the unit");
  if (!unit.ok) return unit;
  if (clustered) {
    if (spec.marks.length > t.marksClustered)
      return fail(`${what}, some closer than 3% of the range: at most ${t.marksClustered} marks that close`);
    return labelsWithin(
      spec.marks.map(m => m.label),
      t.textClustered,
      `${what}, close together`,
      "mark labels"
    );
  }
  return labelsWithin(
    spec.marks.map(m => m.label),
    t.text,
    what,
    "mark labels"
  );
}

function checkGraph(spec: Extract<FigureSpec, { type: "graph" }>): PhoneCheck {
  const t = PHONE_LIMITS.graph[spec.layout];
  const n = spec.nodes.length;
  const what = `${plural(n, "node")} in a ${spec.layout}`;
  const labels = spec.nodes.map(node => node.label);
  const edgeLabels = spec.edges.flatMap(e => (e.label ? [e.label] : []));
  const node = labelsWithin(labels, limitAt(t.nodeText, n), what, "node labels");
  if (!node.ok) return node;
  let edgeLimit = limitAt(t.edgeText, n);
  let note = "edge labels";
  if (spec.layout === "row") {
    const at = new Map(spec.nodes.map((node, i) => [node.id, i]));
    const skips = spec.edges.some(e => Math.abs((at.get(e.from) ?? 0) - (at.get(e.to) ?? 0)) > 1);
    if (skips) {
      edgeLimit = Math.min(edgeLimit, PHONE_LIMITS.graph.row.edgeTextWithSkipArcs);
      note = "edge labels (an edge skips a node)";
    }
  }
  return labelsWithin(edgeLabels, edgeLimit, what, note);
}

function checkBoard(spec: Extract<FigureSpec, { type: "board" }>): PhoneCheck {
  const t = PHONE_LIMITS.board;
  const side = Math.max(Number(spec.rows), Number(spec.cols));
  const what = `a ${spec.rows} by ${spec.cols} board`;
  const cell = labelsWithin(
    spec.cells.flatMap(c => (c.label ? [c.label] : [])),
    limitAt(t.cellText, side),
    what,
    "cell labels"
  );
  if (!cell.ok) return cell;
  const labelled = new Set(spec.cells.filter(c => c.label).map(c => `${c.row},${c.col}`));
  const arcsInRow = (row: number): number =>
    spec.pairs.filter(p => p.a[0] === row && p.b[0] === row && !adjacent(p)).length;
  for (const pair of spec.pairs) {
    if (!pair.label) continue;
    if (adjacent(pair)) {
      const under = [pair.a, pair.b].some(c => labelled.has(`${c[0]},${c[1]}`));
      if (under) return fail(`${what}: the two cells under a labelled pair must have no label of their own`);
      const pairLimit = limitAt(t.pairText, side);
      const r = labelsWithin([pair.label], pairLimit, what, "pair labels");
      if (!r.ok) return r;
    } else {
      const single = pair.a[0] === 1 && pair.b[0] === 1 && arcsInRow(1) === 1;
      if (!single) return fail(`${what}: a pair whose cells are not neighbours cannot have a label; leave it out`);
      const r = labelsWithin([pair.label], t.arcText, what, "arc labels");
      if (!r.ok) return r;
    }
  }
  return ok;
}
const adjacent = (p: { a: [number, number]; b: [number, number] }): boolean =>
  Math.abs(p.a[0] - p.b[0]) + Math.abs(p.a[1] - p.b[1]) === 1;

/** Whether a figure (a parsed one: bar, scale, graph or board) is within the phone limits; if not, why, in words the model can act on. */
export function checkFigurePhoneLimits(spec: FigureSpec): PhoneCheck {
  switch (spec.type) {
    case "bar":
      return checkBar(spec);
    case "scale":
      return checkScale(spec);
    case "graph":
      return checkGraph(spec);
    case "board":
      return checkBoard(spec);
  }
}

// ---- Mermaid -----------------------------------------------------------------------------------------------------------------

const unquote = (text: string): string =>
  text
    .trim()
    .replace(/^["'`]|["'`]$/g, "")
    .trim();

/** The text inside a node's brackets, with the bracket marks and quotes taken off. */
function shapeLabel(inner: string): string {
  return unquote(inner.replace(/^[[({<>/\\]+/, "").replace(/(?<![\])}>/\\])[\])}>/\\]+$/, "")).replace(
    /^["']|["']$/g,
    ""
  );
}

interface Flow {
  nodes: Map<string, string>;
  /** Each distinct from-to pair once (the widest label of its repeats). */
  edges: { from: string; to: string; label: string }[];
}

// Only the ordinary length of a link is read: a longer one (`---->`, `-..->`) lays the chart out differently and was not measured.
const ARROW_END = String.raw`(?:-->|--[ox]|---|\.->|\.-|==>|===)`;
const ARROW_SPACED = new RegExp(String.raw`^(?:-\.|--|==)[ \t]+("[^"]*"|[^\s"=-][^=]*?)[ \t]${ARROW_END}`);
const ARROW_TIGHT = new RegExp(String.raw`^(?:-\.|--|==)("[^"]*"|[^\s"=<>|ox.-][^=<>|-]*?)${ARROW_END}`);
const ARROW = /^(?:<?-->|<?--[ox]|---|<?==>|===|<?-\.->|-\.-|~~~)/;
/** A node id: starts with a letter (Chinese too), a digit or `_`, then those and a hyphen that does not start a link. */
const NODE_ID = /^[\p{L}\p{N}_](?:[\p{L}\p{N}_]|-(?![->.=]))*/u;

/**
 * Reads the flowchart's nodes and edges; undefined when a line is not understood (the chart then cannot be measured), "big" as soon as
 * it has more than `maxNodes` distinct nodes (nothing larger passes, so nothing larger is walked or built: at most maxNodes squared edges).
 */
function parseFlow(lines: readonly string[], maxNodes: number): Flow | undefined | "big" {
  const nodes = new Map<string, string>();
  const edges = new Map<string, Flow["edges"][number]>();
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("%%") || /^direction\s+(?:TB|TD|BT|RL|LR)\s*;?$/i.test(line)) continue;
    let i = 0;
    let previous: string[] | undefined;
    let pending: { label: string } | undefined;
    let group: string[] = [];
    let repeated = false;
    const flush = (): void => {
      if (!group.length) return;
      if (previous && pending)
        for (const from of previous)
          for (const to of group) {
            const key = `${from}\u0000${to}`;
            const had = edges.get(key);
            // Two links between the same nodes are drawn as two lines: not measured when one has a label.
            if (had && (had.label || pending.label)) repeated = true;
            if (!had || widthTenths(pending.label) > widthTenths(had.label))
              edges.set(key, { from, to, label: pending.label });
          }
      previous = group;
      group = [];
      pending = undefined;
    };
    while (i < line.length) {
      const rest = line.slice(i);
      const space = /^\s+/.exec(rest);
      if (space) {
        i += space[0].length;
        continue;
      }
      if (rest[0] === ";") {
        // A new statement: what follows is not joined to what came before.
        flush();
        if (pending || repeated) return undefined;
        previous = undefined;
        i++;
        continue;
      }
      if (rest[0] === "&") {
        i++;
        continue;
      }
      const spaced = ARROW_SPACED.exec(rest);
      const plain = spaced ? null : ARROW.exec(rest);
      const withText = spaced ?? (plain ? null : ARROW_TIGHT.exec(rest));
      const arrow = withText ?? plain;
      if (arrow) {
        // Two links in a row are one longer link: not measured.
        if (pending && !group.length) return undefined;
        flush();
        if (!previous) return undefined;
        i += arrow[0].length;
        // A longer link (`----`, `-..->`) lays the chart out differently: not measured.
        if (/^[-=.<>~]/.test(line.slice(i))) return undefined;
        let label = withText ? unquote(withText[1]) : "";
        const bar = /^\s*\|([^|]*)\|/.exec(line.slice(i));
        if (bar) {
          label = unquote(bar[1]);
          i += bar[0].length;
        }
        pending = { label };
        continue;
      }
      const id = NODE_ID.exec(rest);
      // A subgraph (its title and its one-line form) was not measured.
      if (!id || id[0] === "subgraph" || id[0] === "end") return undefined;
      i += id[0].length;
      let label = "";
      if (/[[({>]/.test(line[i] ?? "")) {
        let depth = 0;
        let quote = "";
        let j = i;
        for (; j < line.length; j++) {
          const ch = line[j];
          if (quote) {
            if (ch === quote) quote = "";
            continue;
          }
          if (ch === '"') quote = ch;
          else if ("[({".includes(ch)) depth++;
          else if ("])}".includes(ch) && --depth <= 0) {
            j++;
            break;
          }
        }
        label = shapeLabel(line.slice(i, j));
        i = j;
      }
      if (!nodes.has(id[0]) || label) nodes.set(id[0], label || nodes.get(id[0]) || id[0]);
      if (nodes.size > maxNodes) return "big";
      if (!group.includes(id[0])) group.push(id[0]);
    }
    flush();
    if (pending || repeated) return undefined;
  }
  return nodes.size ? { nodes, edges: [...edges.values()] } : undefined;
}

/** Nodes on the longest path, and the most nodes on a level (a level = the longest distance from a start, by at most n-1 rounds). */
function flowShape(flow: Flow): { longestPath: number; widestLevel: number; steps: number } {
  const ids = [...flow.nodes.keys()];
  const out = new Map<string, Set<string>>(ids.map(id => [id, new Set()]));
  for (const e of flow.edges) out.get(e.from)?.add(e.to);
  let longest = 1;
  let steps = 0;
  const walk = (id: string, seen: Set<string>): void => {
    steps++;
    longest = Math.max(longest, seen.size);
    for (const next of out.get(id) ?? []) {
      if (seen.has(next)) continue;
      seen.add(next);
      walk(next, seen);
      seen.delete(next);
    }
  };
  for (const id of ids) walk(id, new Set([id]));
  const level = new Map<string, number>(ids.map(id => [id, 0]));
  for (let round = 0; round < ids.length; round++)
    for (const e of flow.edges) {
      const next = (level.get(e.from) ?? 0) + 1;
      if (next < ids.length && next > (level.get(e.to) ?? 0)) level.set(e.to, next);
    }
  const sizes = new Map<number, number>();
  for (const l of level.values()) sizes.set(l, (sizes.get(l) ?? 0) + 1);
  return { longestPath: longest, widestLevel: Math.max(...sizes.values()), steps };
}

/** The flowchart words of a shape's limits, for a reason and for the prompt. */
const shapeText = (s: FlowShape): string =>
  `${s.name}: at most ${s.nodes} nodes, ${s.longestPath} in a path, ${s.widestLevel} on a level, node labels at most ${s.text} characters, ${s.edgeText ? `edge labels at most ${s.edgeText}` : "no edge labels"}`;

function checkFlowchart(lines: readonly string[]): PhoneCheck {
  const header = lines[0].trim().split(/\s+/);
  const given = (header[1] ?? "").replace(/;$/, "").toUpperCase();
  const direction = given === "TB" || given === "" ? "TD" : given;
  const shapes = PHONE_LIMITS.mermaid.flowchart.directions[direction] ?? [];
  if (!shapes.length) {
    const allowed = Object.keys(PHONE_LIMITS.mermaid.flowchart.directions).filter(
      key => PHONE_LIMITS.mermaid.flowchart.directions[key].length
    );
    return fail(
      `${header[0]} ${given || "(no direction)"} is not allowed: write ${allowed.map(d => `flowchart ${d}`).join(" or ")}`
    );
  }
  const flow = parseFlow(lines.slice(1), Math.max(...shapes.map(s => s.nodes)));
  if (flow === "big")
    return fail(`flowchart with more than ${Math.max(...shapes.map(s => s.nodes))} nodes is too big for a phone`);
  if (!flow)
    return fail(
      'the flowchart has a line the program cannot read (subgraph, longer link, other forms); use A["label"] and A --> B'
    );
  const { longestPath, widestLevel } = flowShape(flow);
  const n = flow.nodes.size;
  const fitting = shapes.filter(s => n <= s.nodes && longestPath <= s.longestPath && widestLevel <= s.widestLevel);
  if (!fitting.length)
    return fail(
      `flowchart with ${plural(n, "node")}, path of ${longestPath}, ${widestLevel} on a level is too big: at most ${Math.max(...shapes.map(s => s.nodes))} nodes, path of ${Math.max(...shapes.map(s => s.longestPath))}`
    );
  const labels = [...flow.nodes.values()];
  const edgeLabels = flow.edges.flatMap(e => (e.label ? [e.label] : []));
  if (fitting.some(s => !labels.some(l => over(l, s.text)) && !edgeLabels.some(l => over(l, s.edgeText)))) return ok;
  // The refusal names what the chart breaks in the shape closest to it: the one with the fewest limits broken, then the least over them.
  const widest = (list: readonly string[]): number => Math.max(0, ...list.map(widthTenths));
  const nodeWidth = widest(labels);
  const edgeWidth = widest(edgeLabels);
  const closest = fitting
    .map(s => {
      const node = nodeWidth > s.text * 10;
      const edge = edgeWidth > s.edgeText * 10;
      return {
        s,
        node,
        edge,
        cost: (node ? 1000 + nodeWidth - s.text * 10 : 0) + (edge ? 1000 + edgeWidth - s.edgeText * 10 : 0)
      };
    })
    .sort((a, b) => a.cost - b.cost)[0];
  const parts: string[] = [];
  if (closest.node) parts.push(`node labels at most ${chars(closest.s.text)}`);
  if (closest.edge)
    parts.push(closest.s.edgeText ? `edge labels at most ${chars(closest.s.edgeText)}` : "no room for edge labels");
  return fail(`flowchart with ${plural(n, "node")}: ${parts.join(", ")} ${WIDTH_NOTE}`);
}

function checkPie(lines: readonly string[]): PhoneCheck {
  const t = PHONE_LIMITS.mermaid.pie;
  const unread = fail('the pie has a line the program cannot read (title, single quotes); use "name" : number lines');
  // A title or showData on the first line, or any line that is not a double-quoted name and a number, was not measured.
  if (lines[0].trim() !== "pie") return unread;
  const names: string[] = [];
  for (const raw of lines.slice(1)) {
    const line = raw.trim();
    if (!line || line.startsWith("%%")) continue;
    const slice = /^"([^"]*)"\s*:\s*-?\d[\d.,]*$/.exec(line);
    if (!slice) return unread;
    names.push(slice[1]);
  }
  if (names.length > t.slices) return fail(`pie with ${names.length} slices: at most ${t.slices} slices`);
  return labelsWithin(names, t.text, plural(names.length, "slice"), "slice labels");
}

/** Whether a Mermaid chart body (first line is its type) is allowed in a composed 圖解書 figure and within the phone limits. */
export function checkMermaidPhoneLimits(body: string): PhoneCheck {
  // The compose step takes at most 1500 characters (draw-diagrams.ts MERMAID_MAX); a longer body is not walked at all, so the work stays bounded.
  if (body.length > MAX_BODY) return fail(`the chart is longer than ${MAX_BODY} characters`);
  const lines = body.replace(/\r\n?/g, "\n").trim().split("\n");
  const type = lines[0].trim().split(/\s+/)[0];
  if (!PHONE_LIMITS.mermaid.allowedTypes.includes(type)) {
    const why: Record<string, string> = {
      timeline: "too small on a phone, use a scale figure or flowchart LR",
      "xychart-beta": "too small on a phone, use a bar figure",
      "stateDiagram-v2": "too large on a phone, use flowchart LR",
      sequenceDiagram: "no room on a phone, use flowchart LR",
      mindmap: "no room on a phone, use a graph figure or flowchart LR"
    };
    return fail(`${type} is not allowed: ${why[type] ?? "use flowchart LR, pie or a figure"}`);
  }
  if (type === "pie") return checkPie(lines);
  return checkFlowchart(lines);
}

// ---- the compose prompt, from the same table --------------------------------------------------------------------------------

/** The limits in words for the compose prompt: every number comes from {@link PHONE_LIMITS}, so prompt and check cannot differ. */
export function phoneLimitsPrompt(): string {
  const t = PHONE_LIMITS;
  const flow = t.mermaid.flowchart.directions;
  const dirs = Object.keys(flow).filter(key => flow[key].length);
  return [
    `The figure must be readable on a phone. Count labels so: a full-width character counts 1, any other character ${t.otherCharWidth}. A figure over these limits is refused; a label over its limit has to be shortened. A TD flowchart has room for clauses (a label up to ${Math.max(0, ...(flow.TD ?? []).map(shape => shape.text))} characters in a column) where LR does not.`,
    `- bar: at most ${plural(t.bar.groups, "group")} and ${plural(t.bar.series, "series value")} a group; group label at most (${bandsText(t.bar.groupText, "groups")}); series label at most ${t.bar.seriesText}; unit at most ${t.bar.unitText}.`,
    `- scale: at most ${t.scale.marks} marks, label at most ${t.scale.text}; when marks are closer than ${Math.round(t.scale.clusterShare * 100)}% of the range, at most ${t.scale.marksClustered} marks, label at most ${t.scale.textClustered}; unit at most ${t.scale.unitText}.`,
    `- graph, layout circle: at most ${t.graph.circle.nodes} nodes and ${t.graph.circle.edges} edges; node label at most (${bandsText(t.graph.circle.nodeText, "nodes")}); edge label at most (${bandsText(t.graph.circle.edgeText, "nodes")}).`,
    `- graph, layout row: at most ${t.graph.row.nodes} nodes and ${t.graph.row.edges} edges; node label at most (${bandsText(t.graph.row.nodeText, "nodes")}); edge label at most (${bandsText(t.graph.row.edgeText, "nodes")}), and ${t.graph.row.edgeTextWithSkipArcs} when an edge skips a node.`,
    `- board: at most ${t.board.side} by ${t.board.side}; cell label at most (${bandsText(t.board.cellText, "side")}); label of a pair of neighbouring cells at most (${bandsText(t.board.pairText, "side")}) and those two cells have no label of their own; a pair of cells that are not neighbours has no label, except the single arc in row 1 (at most ${t.board.arcText}).`,
    `- chart types allowed: ${t.mermaid.allowedTypes.join(", ")} only (the first line is flowchart LR, flowchart TD, graph LR or pie). Flowchart directions allowed: ${dirs.join(", ")}; any other direction is refused. Flowchart shapes (${dirs.map(d => flow[d].map(shapeText).join("; ")).join("; ")}). Pie: at most ${t.mermaid.pie.slices} slices, slice label at most ${t.mermaid.pie.text}.`
  ].join("\n");
}

/** For tests: the work a flowchart body costs to measure (distinct nodes and edges kept, path-walk steps); undefined when refused before the walk. */
export function flowWork(body: string, maxNodes = 4): { nodes: number; edges: number; steps: number } | undefined {
  const flow = parseFlow(body.replace(/\r\n?/g, "\n").trim().split("\n").slice(1), maxNodes);
  if (!flow || flow === "big") return undefined;
  return { nodes: flow.nodes.size, edges: flow.edges.length, steps: flowShape(flow).steps };
}

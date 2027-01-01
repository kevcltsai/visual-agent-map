/**
 * The labels of a Mermaid diagram that `mermaidLabelSpans` does not cut: names that stand in the source as they are
 * shown (a bare flowchart box, a state, a person in a sequence, an entity, a class), and the words of kinds with a
 * syntax of their own. A name that other lines refer to stays; it gets a label beside it in the diagram's own syntax.
 * Only where the kind has no such syntax is the name itself replaced, everywhere alike. Pure text.
 */

export interface MermaidCut {
  start: number;
  end: number;
  /** What the reader sees. */
  text: string;
  /** The translation goes between double quotes. */
  quoted: boolean;
  /** What stands in the source instead of `start` to `end`. */
  write: (translated: string) => string;
  /** The name is its own label: two names must stay two. */
  name?: true;
}

interface Line {
  text: string;
  offset: number;
}
const linesOf = (source: string): Line[] => {
  let offset = 0;
  return source.split("\n").map(text => {
    const line = { text, offset };
    offset += text.length + 1;
    return line;
  });
};

/** A name worth a label: words, not `A` or `s1`. */
const isWord = (text: string): boolean =>
  /[A-Za-z]{3}/.test(text) || /[^\x20-\x7e]/.test(text.replace(/[^\p{L}]/gu, ""));
const indentOf = (line: Line): number => line.text.length - line.text.trimStart().length;
const plain = (text: string): string => text;
const inQuotes = (text: string): string => `"${text}"`;

class Cuts {
  readonly list: MermaidCut[] = [];
  /** Group `group` of `match` in `line`; `write` null leaves it as plain text. */
  part(
    line: Line,
    match: RegExpExecArray | RegExpMatchArray | null,
    group: number,
    write?: MermaidCut["write"],
    name?: true
  ): void {
    const [start, end] = match?.indices?.[group] ?? [0, 0];
    this.span(line.offset + start, line.text.slice(start, end), write, name);
  }
  span(start: number, raw: string, write?: MermaidCut["write"], name?: true): void {
    const text = raw.trim();
    if (!/\p{L}/u.test(text) || text.includes('"')) return;
    const from = start + raw.indexOf(text);
    this.list.push({
      start: from,
      end: from + text.length,
      text,
      quoted: write === inQuotes,
      write: write ?? plain,
      ...(name ? { name } : {})
    });
  }
  /** Something new at `at`, with the label of `text`. */
  insert(at: number, text: string, quoted: boolean, write: MermaidCut["write"]): void {
    if (isWord(text)) this.list.push({ start: at, end: at, text, quoted, write });
  }
}

/** Names seen for the first time on the line at hand get their label just before it. */
function declarer(cuts: Cuts, known: ReadonlySet<string>, declare: (name: string, label: string) => string) {
  const seen = new Set(known);
  return (line: Line, names: ReadonlyArray<string | undefined>): void => {
    const fresh = [...new Set(names)].filter((name): name is string => !!name && !seen.has(name));
    for (const name of fresh) {
      seen.add(name);
      const indent = line.text.slice(0, indentOf(line));
      cuts.insert(line.offset, name, true, label => `${indent}${declare(name, label)}\n`);
    }
  };
}

const FLOW_SKIP = /^\s*(?:style|classDef|class|linkStyle|direction|accTitle|accDescr|click|end)\b/;
const same = (text: string): string => " ".repeat(text.length);

function flowchart(source: string, cuts: Cuts): void {
  const flat = source.replace(/"[^"]*"/g, text => `"${text.slice(1, -1).replace(/[^\n]/g, " ")}"`);
  const labelled = new Set<string>();
  const bare: { name: string; end: number }[] = [];
  for (const [index, line] of linesOf(flat).entries()) {
    if (index === 0 || FLOW_SKIP.test(line.text)) continue;
    const sub = /^\s*subgraph\s+(\S(?:.*\S)?|.(?=[\n\r\u2028\u2029]*$))\s*$/d.exec(line.text);
    if (sub) {
      const title = sub[1];
      const end = line.offset + (sub.indices?.[1][1] ?? 0);
      if (/["[(]/.test(title)) labelled.add(title.split(/["[(\s]/)[0]);
      else if (/\s/.test(title)) cuts.part(line, sub, 1, inQuotes);
      else {
        labelled.add(title);
        cuts.insert(end, title, true, label => `["${label}"]`);
      }
      continue;
    }
    const masked = line.text
      .replace(/@\{[^}]*\}?/g, text => `@${same(text.slice(1))}`)
      .replace(/\|[^|]*\|/g, same)
      // The words in a shape, then those on an arrow, then the arrows.
      .replace(
        /([^\s([{])([([{])(?<!(?:[^\s([{\]]|\](?<!>[^\]]*\]))[([{](?:(?![})](?:[\s;&:~=<-]|$))[^\]\n\r\u2028\u2029])*?[^\s([{][([{])(.*?[\])}])(?=[\s;&:~=<-]|$)|([\p{L}\p{N}_])(>)([^\]]*\])/gu,
        (_all, a: string, open: string, inside: string, b: string, flag: string, text: string) =>
          a ? `${a}${open}${same(inside)}` : `${b}${flag}${same(text)}`
      )
      .replace(/(--|==|-\.)(\s+[^\s>|=-](?:|.*?\S)\s+)(-->|==>|\.->|---|===|-\.-|--[xo]\b)/g, (all: string) =>
        same(all)
      )
      .replace(/<?(?:-{2,}|={2,}|-\.+-|~{3,})(?:>|[xo](?=\s|$))?/g, same);
    for (const match of masked.matchAll(/([^\s&;:()[\]{}>"|@]+)(:::[\w-]+)?([([{>@])?/g)) {
      const name = match[1];
      if (match[3] && !match[2]) labelled.add(name);
      else if (!masked.slice(0, match.index).endsWith(":::"))
        bare.push({ name, end: line.offset + (match.index ?? 0) + name.length });
    }
  }
  for (const { name, end } of bare) {
    if (labelled.has(name)) continue;
    labelled.add(name);
    cuts.insert(end, name, true, label => `["${label}"]`);
  }
}

function state(source: string, cuts: Cuts): void {
  const lines = linesOf(source).slice(1);
  const described = new Set<string>(["[*]"]);
  const idOf = (text: string): string => text.split(":::")[0];
  for (const { text } of lines) {
    const known =
      /\bas\s+(\S+(?=\{\s*$)|\S+)\s*(?:\{\s*)?$/.exec(text) ??
      /^\s*state\s+([^\s"{]+)/.exec(text) ??
      (/-->/.test(text) ? null : /^\s*([^\s:"]+)\s*:(?!:)/.exec(text));
    if (known) described.add(idOf(known[1]));
  }
  const declare = declarer(cuts, described, (name, label) => `state "${label}" as ${name}`);
  let inNote = false;
  for (const line of lines) {
    const { text } = line;
    if (inNote) {
      if (/^\s*end note\b/i.test(text)) inNote = false;
      else cuts.span(line.offset, text);
      continue;
    }
    const note = /^\s*note\s+(?:left|right)\s+of\s+[^\s:]+\s*(?::\s*(\S.*|.))?$/di.exec(text);
    if (note) {
      if (note[1]) cuts.part(line, note, 1);
      else inNote = true;
      continue;
    }
    if (/^\s*(?:classDef|class|style|direction|accTitle|accDescr|note|title)\b/.test(text)) continue;
    const own = /^\s*state\s+([^\s"{<]+)\s*(\{|$)/d.exec(text);
    if (own) {
      const [name, at] = [idOf(own[1]), line.offset + (own.indices?.[1][0] ?? 0)];
      cuts.insert(at, name, true, label => `"${label}" as `);
      continue;
    }
    const step = /^\s*(\S+)\s*-->(?![^\s:]*?-->[^\s:])\s*([^\s:]+(?::::[\w-]+)?)\s*(?::\s*(\S.*|.))?$/d.exec(text);
    if (step) {
      declare(line, [idOf(step[1]), idOf(step[2])]);
      if (step[3]) cuts.part(line, step, 3);
      continue;
    }
    const says = /^\s*[^\s:"]+\s*:(?!:)\s*(\S.*|.)$/d.exec(text);
    if (says) cuts.part(line, says, 1);
    else if (/^\s*[^\s{}"[\]-]+\s*$/.test(text)) declare(line, [idOf(text.trim())]);
  }
}

const SEQUENCE_MESSAGE =
  /^(?=[^:]*:\s*(?:\S.*|.)$)\s*((?!\s)[^:\n](?:|[^:\n]*?[^\s:])|[^\S\n](?=\n*(?!\s)))\s*(?:<<-->>|<<->>|-->>|->>|--x|-x|--\)|-\)|-->|->)\s*(?:[+-]\s*)?((?!\s)[^:\n]+(?<!\s)|[^\S\n](?=\n*:))\s*:\s*(\S.*|.)$/d;
function sequence(source: string, cuts: Cuts): void {
  const lines = linesOf(source).slice(1);
  const declared = new Set<string>();
  const seen = new Set<string>();
  for (const line of lines) {
    const { text } = line;
    const person = /^\s*(?:create\s+)?(?:participant|actor)\s+(\S(?:.*\S)?|.(?=[\n\r\u2028\u2029]*$))\s*$/di.exec(text);
    if (person) {
      const name = person[1].split(/(?<!\s)\s+as\s+|@\{/i)[0].trim();
      if (name === person[1] && !seen.has(name))
        cuts.insert(line.offset + (person.indices?.[1][1] ?? 0), name, false, label => ` as ${label}`);
      declared.add(name);
      seen.add(name);
      continue;
    }
    const box =
      /^\s*box\s+(?:(?:rgba?\([^)]*\)|transparent|[a-z]+)\s+)?(\S(?:.*\S)?|.(?=[\n\r\u2028\u2029]*$))\s*$/di.exec(text);
    const titled = /^\s*title\s*:\s*(\S.*|.)$/di.exec(text);
    if (box || titled) {
      cuts.part(line, box ?? titled, 1);
      continue;
    }
    const message = SEQUENCE_MESSAGE.exec(text);
    const note = /^\s*note\s+(?:over|left of|right of)\s+((?!\s)[^:\n]+|[^\S\n](?=:)):/i.exec(text);
    const active = /^\s*(?:activate|deactivate)\s+(\S(?:.*\S)?|.(?=[\n\r\u2028\u2029]*$))\s*$/i.exec(text);
    const names = message ? [message[1], message[2]] : note ? note[1].split(",") : active ? [active[1]] : [];
    if (message) cuts.part(line, message, 3);
    // Who comes first stands first: everybody new on this line is named here, in order.
    const fresh = [...new Set(names.map(name => name.trim()))].filter(name => name && !seen.has(name));
    if (fresh.some(isWord)) {
      const indent = text.slice(0, indentOf(line));
      for (const name of fresh)
        if (isWord(name)) cuts.insert(line.offset, name, false, label => `${indent}participant ${name} as ${label}\n`);
        else
          cuts.list.push({
            start: line.offset,
            end: line.offset,
            text: "",
            quoted: false,
            write: () => `${indent}participant ${name}\n`
          });
    }
    for (const name of fresh) seen.add(name);
  }
}

function quadrant(source: string, cuts: Cuts): void {
  for (const line of linesOf(source)) {
    const axis =
      /^\s*[xy]-axis\s+(\S(?:|.*?\S)(?=\s*-->\s*(?:\S(?:.*\S)?|.(?=[\n\r\u2028\u2029]*$))\s*$)|[^\S\n\r\u2028\u2029](?=[\n\r\u2028\u2029]*-->\s*(?:\S(?:.*\S)?|.(?=[\n\r\u2028\u2029]*$))\s*$)|\S(?:.*\S)?|.(?=[\n\r\u2028\u2029]*$))(?:\s*-->\s*(\S(?:.*\S)?|.(?=[\n\r\u2028\u2029]*$)))?\s*$/d.exec(
        line.text
      );
    const area = /^\s*quadrant-[1-4]\s+(\S(?:.*\S)?|.(?=[\n\r\u2028\u2029]*$))\s*$/d.exec(line.text);
    const point = /^\s*((?!\s)[^":\n]+(?<!\s)|[^\S\n](?=\n*(?!\s)))\s*(?::::[\w-]+\s*)?:\s*\[/d.exec(line.text);
    for (const [match, group] of [
      [axis, 1],
      [axis, 2],
      [area, 1],
      [point, 1]
    ] as const)
      if (match?.[group]) cuts.part(line, match, group, inQuotes);
  }
}

function xychart(source: string, cuts: Cuts): void {
  for (const line of linesOf(source)) {
    const axis =
      /^\s*[xy]-axis\s+(?:"[^"]*"|((?:[^\s"[\]\d-]|\s(?!\s))(?:|[^"[\]]*?[^\s"[\]]))|(?!\s))\s*(?:\[([^\]]*)\]\s*|(?<!\S[-\d.])[-\d.]+\s*-->.*(?:[\n\r\u2028\u2029]\s*)?)?$/d.exec(
        line.text
      );
    if (axis?.[1]) cuts.part(line, axis, 1, inQuotes);
    if (axis?.[2] === undefined) continue;
    let at = line.offset + (axis.indices?.[2][0] ?? 0);
    for (const item of axis[2].split(",")) {
      cuts.span(at, item, inQuotes);
      at += item.length + 1;
    }
  }
}

function entities(source: string, cuts: Cuts): void {
  const lines = linesOf(source).slice(1);
  const labelled = new Set<string>();
  for (const { text } of lines) {
    const own = /^\s*([^\s"[\]{}:]+)\[/.exec(text);
    if (own) labelled.add(own[1]);
  }
  const declare = declarer(cuts, labelled, (name, label) => `${name}["${label}"]`);
  const underscored = (label: string): string =>
    label.replace(/[^\p{L}\p{N}]+/gu, "_").replace(/^_+|(?<!_)_+$/g, "") || "_";
  let inside = false;
  for (const line of lines) {
    const { text } = line;
    if (inside) {
      if (/^\s*\}/.test(text)) inside = false;
      else {
        const field = /^\s*([^\s"]+)\s+([^\s"]+)/d.exec(text);
        if (field && /[^\x20-\x7e]/.test(field[1])) cuts.part(line, field, 1, underscored);
        if (field && isWord(field[2])) cuts.part(line, field, 2, underscored);
      }
      continue;
    }
    if (/^\s*(?:style|classDef|class|direction|title|accTitle|accDescr)\b/.test(text)) continue;
    const link =
      /^\s*([^\s"[\]{}:]+)\s(?:\s*(?=\S*?(?:--|\.\.))\S+|(?:\s*[\n\r\u2028\u2029])?.+\bto\b(?:(?!\bto\b).)*?(?<!\s))\s+([^\s"[\]{}:]+)\s*(?::\s*([^"]*))?$/d.exec(
        text
      );
    if (link) {
      declare(line, [link[1], link[2]]);
      if (link[3]) cuts.part(line, link, 3, inQuotes);
      continue;
    }
    const label = /^\s*[^\s"[\]{}:]+\[([^"\]]+)\]/d.exec(text);
    if (label) cuts.part(line, label, 1, inQuotes);
    const own = /^\s*([^\s"[\]{}:]+)\s*(?:\{|$)/.exec(text);
    if (own) declare(line, [own[1]]);
    inside = /\{\s*$/.test(text);
  }
}

const CLASS_LINK =
  /^\s*([^\s"`:~]+?)(?:~[^~]*~)?\s*(?:"[^"]*"\s*)?(?:<\||<|\*|(?<=\s)o|\|>|>|\(\))?(?:--|\.\.)(?!(?<=[^\s"`:~](?:--|\.\.)[^\s"`:~]*?(?:--|\.\.))(?!(?:\|>|>|<\||<|\*|o(?=\s)|\(\))(?![^\s"`:~]))[^\s"`:~])(?:\|>|>|<\||<|\*|o(?=\s)|\(\))?\s*(?:"[^"]*"\s*)?([^\s"`:~]+)(?:~[^~]*~)?\s*(?::\s*(\S.*|.))?$/d;
function classes(source: string, cuts: Cuts): void {
  const lines = linesOf(source).slice(1);
  const stated = new Set<string>();
  for (const { text } of lines) {
    const own = /^\s*class\s+([^\s"`{[~:]+)/.exec(text);
    if (own) stated.add(own[1]);
  }
  const declare = declarer(cuts, stated, (name, label) => `class ${name}["${label}"]`);
  const labelled = new Set<string>();
  const member = (line: Line, from: number): void => {
    for (const word of line.text.slice(from).matchAll(/[^\x20-\x7e]+/g))
      cuts.span(line.offset + from + (word.index ?? 0), word[0]);
  };
  let inside = false;
  for (const line of lines) {
    const { text } = line;
    if (inside) {
      if (/^\s*\}/.test(text)) inside = false;
      else member(line, 0);
      continue;
    }
    if (/^\s*(?:style|classDef|cssClass|direction|note|title|accTitle|accDescr|\})/.test(text)) continue;
    const space = /^\s*namespace\s+([^\s{]+)/d.exec(text);
    if (space) {
      if (isWord(space[1])) cuts.part(line, space, 1, label => label.replace(/[^\p{L}\p{N}]+/gu, "_"), true);
      continue;
    }
    const own = /^\s*class\s+([^\s"`{[~:]+)(?:~[^~]*~)?(\[)?/d.exec(text);
    if (own) {
      const end = line.offset + (own.indices?.[1][1] ?? 0);
      if (!own[2] && !labelled.has(own[1]) && !text.includes("~"))
        cuts.insert(end, own[1], true, label => `["${label}"]`);
      labelled.add(own[1]);
      inside = /\{\s*$/.test(text);
      continue;
    }
    const link = CLASS_LINK.exec(text);
    if (link) {
      declare(line, [link[1], link[2]]);
      if (link[3]) cuts.part(line, link, 3);
      continue;
    }
    const says = /^\s*([^\s:"]+)\s*:\s*/.exec(text);
    if (!says) continue;
    declare(line, [says[1]]);
    member(line, says[0].length);
  }
}

function journey(source: string, cuts: Cuts): void {
  for (const line of linesOf(source)) {
    const people = /^\s*(?:(?!\s)[^:\n]+|(?<=[^\S\n])):\s*[\d.]+\s*:\s*(\S.*|.)$/d.exec(line.text);
    if (!people) continue;
    let at = line.offset + (people.indices?.[1][0] ?? 0);
    for (const name of people[1].split(",")) {
      cuts.span(at, name, plain, true);
      at += name.length + 1;
    }
  }
}

function timeline(source: string, cuts: Cuts): void {
  for (const line of linesOf(source).slice(1)) {
    if (/^\s*(?:title|section|accTitle|accDescr)\b/.test(line.text)) continue;
    cuts.part(line, /^\s*((?!\s)[^:\n]+(?<!\s)|[^\S\n](?=\n*(?!\s)))\s*(?::|$)/d.exec(line.text), 1);
  }
}

function sankey(source: string, cuts: Cuts): void {
  const field = (label: string): string => (label.includes(",") ? inQuotes(label) : label);
  for (const line of linesOf(source).slice(1)) {
    const row =
      /^\s*((?!\s)[^",\n]+(?![^",\n])|"[^"\n]*"|[^\S\n](?=\n*(?!\s)))\s*,\s*((?!\s)[^",\n]+(?![^",\n])|"[^"\n]*"|[^\S\n](?=\n*(?!\s)))\s*,/d.exec(
        line.text
      );
    for (const group of [1, 2]) if (row) cuts.part(line, row, group, field, true);
  }
}

function kanban(source: string, cuts: Cuts): void {
  for (const line of linesOf(source).slice(1)) {
    const card = /(?<!\[)\[([^\]"]+)\]/d.exec(line.text);
    if (card) cuts.part(line, card, 1);
    else if (!/[@[\]{}"]/.test(line.text)) cuts.span(line.offset, line.text);
    const who = /\bassigned\s*:\s*'([^'\n]+)'/d.exec(line.text);
    if (who) cuts.part(line, who, 1, label => label.replace(/'/g, "’"));
  }
}

function requirement(source: string, cuts: Cuts): void {
  for (const line of linesOf(source)) {
    const value = /^\s*(?:text|type|docref)\s*:\s*([^"\s](?:.*\S)?)\s*$/di.exec(line.text);
    if (value) cuts.part(line, value, 1, inQuotes);
  }
}

const bracketed = (source: string, cuts: Cuts): void => {
  for (const line of linesOf(source).slice(1))
    for (const match of line.text.matchAll(/[[(]([^[\]()"{}|\n]+)\]/dg)) cuts.part(line, match, 1);
};

const KINDS: ReadonlyArray<[RegExp, (source: string, cuts: Cuts) => void]> = [
  [/^(?:flowchart|graph)/, flowchart],
  [/^statediagram/, state],
  [/^sequencediagram/, sequence],
  [/^quadrantchart/, quadrant],
  [/^xychart/, xychart],
  [/^erdiagram/, entities],
  [/^classdiagram/, classes],
  [/^journey/, journey],
  [/^timeline/, timeline],
  [/^sankey/, sankey],
  [/^kanban/, kanban],
  [/^requirementdiagram/, requirement],
  [/^(?:architecture|block)/, bracketed]
];

/** The cuts of `source`, a diagram of kind `type` without comments and front matter, in the order of the text. */
export function mermaidCuts(type: string, source: string): MermaidCut[] {
  const cuts = new Cuts();
  KINDS.find(([kind]) => kind.test(type))?.[1](source, cuts);
  return cuts.list;
}

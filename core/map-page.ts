import { parseYaml, stringifyYaml } from "obsidian";
import type { MapDocument } from "../map-model";
import { mapCards, piecesOf } from "./card-data";
import { frontmatter } from "./repository-frontmatter";
import { canLink, noteLink } from "./repository-note-references";

/**
 * What a person sees of the file of a map that keeps its own data (core/card-data.ts): its title, which is also a name it is found by,
 * and its cards as a list of links. The program's own part stands in a comment.
 */
export const CONTENTS_START = "<!-- visual-agent-map:contents:start -->";
export const CONTENTS_END = "<!-- visual-agent-map:contents:end -->";
const MARKER = /^\s*<!-- visual-agent-map:contents:(start|end) -->\s*$/;

const PROGRAMS =
  /(<!-- visual-agent-map:contents:start -->[\s\S]*?<!-- visual-agent-map:contents:end -->|^```agent-map[^\n]*\n[\s\S]*?^```)/m;
/** The file with `change` made to what the user wrote in it: the list and the data are the program's, and follow the map. */
export const changeUsersPart = (content: string, change: (text: string) => string): string =>
  content
    .split(PROGRAMS)
    .map((part, index) => (index % 2 ? part : change(part)))
    .join("");
export const hasContents = (content: string): boolean => content.includes(CONTENTS_START);

const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");
/** A name inside a link or a line: what would end the link, or start a comment that hides the lines below it, is written wide. */
const shown = (name: string): string =>
  name.replace(/[[\]|]/g, char => ({ "[": "［", "]": "］", "|": "｜" })[char] ?? char).replace(/%%/g, "％％");

/** In a map file: each card's note has a link to the card above it, so the list links the cards at the top only. */
export const PARENT_LINKS_KEY = "agent-map-parent-links";
const PARENT_LINKS = new RegExp(`^${PARENT_LINKS_KEY}:[ \\t]*true[ \\t]*\\r?$`, "m");
export const linksParents = (content: string): boolean =>
  PARENT_LINKS.test(/^---\r?\n[\s\S]*?\n---(?:\r?\n|$)/.exec(content)?.[0] ?? "");

/** What would mean something in Markdown or HTML is written as its number. */
const coded = (text: string): string => text.replace(/[&<>"'*_`~=$\\]/g, char => `&#${char.charCodeAt(0)};`);
const decoded = (text: string): string => text.replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(+code));
/** A line that opens the note when it is pressed, and that Obsidian does not count as a link: the graph has no line for it. */
const anchor = (path: string, name: string): string =>
  `<a class="internal-link" data-href="${coded(path)}" href="${coded(path)}">${coded(name)}</a>`;
const ANCHOR = /^<a class="internal-link" data-href="([^"]*)" href="\1">([^<]*)<\/a>$/;
/** How many cards the list in `text` leads to. */
export const listedLinks = (text: string): number => (text.match(/- (?:\[\[|<a class="internal-link")/g) ?? []).length;

/**
 * One line a card, below the card it hangs on, in the order the map keeps them. A card no link can lead to has its name only.
 * `parentLinks`: see {@link PARENT_LINKS_KEY}.
 */
export function contentsLines(
  { nodes }: Pick<MapDocument, "nodes">,
  hasNote: (path: string) => boolean,
  parentLinks = false
): string[] {
  const below = new Map<string | null, MapDocument["nodes"]>();
  for (const node of nodes) {
    const siblings = below.get(node.parentId ?? null);
    if (siblings) siblings.push(node);
    else below.set(node.parentId ?? null, [node]);
  }
  const lines: string[] = [];
  const list = (parent: string | null, depth: number): void => {
    for (const { id, path } of below.get(parent) ?? []) {
      const name = shown(nameOf(path));
      const link = noteLink(path);
      const linked = parentLinks && depth ? anchor(link, name) : `[[${link}|${name}]]`;
      lines.push(`${"\t".repeat(depth)}- ${hasNote(path) && canLink(path) ? linked : name}`);
      list(id, depth + 1);
    }
  };
  list(null, 0);
  return lines;
}

interface Named {
  nodes: readonly { path: string }[];
}
/**
 * Which lines of `list` are the program's: as it writes them for a card of one of `maps`, also where Obsidian wrote the link its own way,
 * and for a card an older VAM took off the map without knowing the list. A line the user changed or typed is not one.
 */
function ownLines(list: readonly string[], maps: readonly Named[]): (line: string) => boolean {
  const paths = maps.flatMap(map => map.nodes.map(node => node.path.replace(/\.md$/i, "")));
  const targets = new Set(paths.flatMap(path => [path, nameOf(path)]));
  const names = new Set(paths.map(path => shown(nameOf(path))));
  const folders = new Set(paths.map(path => path.slice(0, path.lastIndexOf("/") + 1)));
  const read = (line: string): { target?: string; name: string } | null => {
    const text = /^\s*- (.*\S|)\s*$/.exec(line)?.[1];
    if (text === undefined) return null;
    const wiki = /^\[\[([^\]|]+)\|([^\]]*)\]\]$/.exec(text);
    if (wiki) return { target: wiki[1].replace(/\.md$/i, ""), name: wiki[2] };
    const opens = ANCHOR.exec(text);
    if (opens) return { target: decoded(opens[1]), name: decoded(opens[2]) };
    const link = /^\[([^\]]*)\]\(<?(.+?)>?\)$/.exec(text);
    if (!link) return { name: text };
    try {
      return { target: decodeURIComponent(link[2]).replace(/\.md$/i, ""), name: link[1] };
    } catch {
      return { target: link[2], name: link[1] };
    }
  };
  const linkOf = (line: string): string | undefined => {
    const item = read(line);
    if (item?.target === undefined) return undefined;
    const { target, name } = item;
    const own = targets.has(target)
      ? names.has(name)
      : shown(nameOf(target)) === name && folders.has(target.slice(0, target.lastIndexOf("/") + 1));
    return own ? name : undefined;
  };
  const count = (names: readonly (string | undefined)[]): Map<string | undefined, number> => {
    const times = new Map<string | undefined, number>();
    for (const name of names) times.set(name, (times.get(name) ?? 0) + 1);
    return times;
  };
  const links = count(list.map(linkOf));
  const cards = maps.map(map => count(map.nodes.map(node => shown(nameOf(node.path)))));
  // The program writes a name without a link for each card it cannot link: more cards of that name than links to them.
  const unlinked = (name: string): boolean => cards.some(times => (times.get(name) ?? 0) > (links.get(name) ?? 0));
  return line => {
    const item = read(line);
    if (!item) return false;
    return item.target === undefined ? unlinked(item.name) : linkOf(line) !== undefined;
  };
}

/** The place in the file for the list: in front of the program's part. */
const PROGRAM_PART = /(?:^%%[ \t]*\r?\n\s*)?^```agent-map[ \t]*$/m;

/** Where the list stands, and which lines are the program's in it; `start` is below 0 when there is none. */
function listIn(
  head: readonly string[],
  maps: Named[]
): { start: number; end: number; own: (line: string) => boolean } {
  const edge = (name: string): number => head.findIndex(line => MARKER.exec(line)?.[1] === name);
  let start = edge("start");
  let end = edge("end");
  const own = ownLines(start >= 0 && end > start ? head.slice(start, end) : head, maps);
  // One of the two was deleted: the lines next to the other one are the list.
  if (start >= 0 && end < start) for (end = start + 1; end < head.length && own(head[end]);) end++;
  else if (start < 0 && end >= 0) for (start = end; start > 0 && own(head[start - 1]);) start--;
  return { start, end, own };
}
/** `content` with the list of `map`. What the user typed between its lines moves below it; every other line stays. */
function withContents(
  content: string,
  before: Named,
  map: Pick<MapDocument, "nodes">,
  hasNote: (path: string) => boolean
): string {
  const program = PROGRAM_PART.exec(content)?.index ?? content.length;
  const head = content.slice(0, program).split("\n");
  const { start, end, own } = listIn(head, [before, map]);
  const block = [CONTENTS_START, ...contentsLines(map, hasNote, linksParents(content)), CONTENTS_END];
  if (start < 0) return [...trimmed(head), "", ...block, "", content.slice(program)].join("\n");
  // What stood apart, with lines of the list between, stays apart.
  const typed = trimmed(head.slice(start, end).map(line => (MARKER.test(line) || own(line) ? "" : line)));
  const apart = typed.filter((line, index) => line.trim() || typed[index - 1]?.trim());
  // A VAM that does not know the lines that open a note took them for the user's and moved them below the list.
  const left = (line: string): boolean => ANCHOR.test(line.replace(/^\s*- /, "").trimEnd()) && own(line);
  const rest = head.slice(end).filter(line => !MARKER.test(line) && !left(line));
  const next = [
    ...head.slice(0, start),
    ...(start && head[start - 1].trim() ? [""] : []),
    ...block,
    ...(apart.length ? ["", ...apart] : []),
    ...(rest[0]?.trim() ? [""] : []),
    ...rest
  ].join("\n");
  return `${next}${content.slice(program)}`;
}
function trimmed(lines: string[]): string[] {
  let end = lines.length;
  while (end && !lines[end - 1].trim()) end--;
  return lines.slice(0, end);
}

const FRONT = /^(---\n)([\s\S]*?\n)(---(?:\n|$))/;
/**
 * The map's title among the names Obsidian finds the file by; the title it had before goes, the user's own names stay. Only the line of
 * that name changes where the names stand in a list. When the result could not be read back, nothing is changed.
 */
function withAlias(content: string, before: string, title: string): string {
  const front = FRONT.exec(content);
  const name = title.replace(/\s+/g, " ").trim();
  const old = before.replace(/\s+/g, " ").trim();
  if (!front || !name) return content;
  try {
    const names = namesIn(content);
    if (names.includes(name) && (old === name || !names.includes(old))) return content;
    const add = !names.includes(name);
    const item = stringifyYaml([name]).trim();
    const pieces = piecesOf(front[2]);
    const at = pieces.findIndex(piece => piece.key === "aliases");
    if (at < 0) pieces.push({ text: `aliases:\n  ${item}\n` });
    else {
      const lines = pieces[at].text.split("\n");
      const first = lines.findIndex((line, index) => index && /^\s*- /.test(line));
      const mine = lines.findIndex((line, index) => index && old !== name && String(itemIn(line)) === old);
      if (mine > 0)
        lines.splice(
          mine,
          1,
          ...(add
            ? [
                lines[mine].replace(
                  /^(\s*)- (?:"[^"]*"|'[^']*'|(?:|.*?\S)(?=\s+#|$)|.*$)(\s+#.*)?$/,
                  (_, indent: string, note = "") => `${indent}${item}${note}`
                )
              ]
            : [])
        );
      else if (first > 0) lines.splice(first, 0, ...(add ? [`${/^\s*/.exec(lines[first])![0]}${item}`] : []));
      else {
        const note = /\s#.*$/.exec(lines[0])?.[0] ?? "";
        const next = [...(add ? [name] : []), ...names.filter(own => own !== old)];
        lines.splice(0, lines.length, `aliases:${note}`, ...next.map(own => `  ${stringifyYaml([own]).trim()}`), "");
      }
      pieces[at].text = lines.join("\n");
    }
    const result = front[1] + pieces.map(piece => piece.text).join("") + front[3] + content.slice(front[0].length);
    const kept = namesIn(result);
    return kept.includes(name) && names.every(own => own === old || kept.includes(own)) ? result : content;
  } catch {
    return content;
  }
}
function namesIn(content: string): string[] {
  const known = frontmatter(content).aliases;
  return (Array.isArray(known) ? known : known === undefined || known === null ? [] : [known]).map(String);
}
const itemIn = (line: string): unknown => {
  const list = /^\s*- /.test(line) ? (parseYaml(line.trim()) as unknown) : undefined;
  return Array.isArray(list) ? list[0] : undefined;
};

/** The program's part in a comment, so a reader of the file sees the list and not the data. A sign of it that is there stays. */
function hidden(content: string): string {
  const block = /^```agent-map[ \t]*\n[\s\S]*?\n```[ \t]*$/m.exec(content);
  if (!block) return content;
  const before = content.slice(0, block.index);
  const after = content.slice(block.index + block[0].length);
  const open = /(?:^|\n)%%[ \t]*\n\s*$/.test(before) ? "" : "%%\n";
  // The next one may open the comment of the cards' data.
  const close = /^\s*\n%%[ \t]*(?:\n(?!\s*```agent-map-cards)|$)/.test(after) ? "" : "\n%%";
  return before + open + block[0] + close + after;
}
/** `%%` would end that comment. It only stands inside the strings of the data, where this means the same. */
export const mapJson = (map: MapDocument): string => JSON.stringify(map, null, 2).replace(/%(?=%)/g, "\\u0025");

/** The page of `map` around its data, which `content` already holds; `before` is the map the file had. */
export function writeMapPage(
  content: string,
  before: Named & { title: string },
  map: MapDocument,
  hasNote: (path: string) => boolean
): string {
  return withAlias(withContents(hidden(content), before, map, hasNote), before.title, map.title);
}

/**
 * The page without what only a map that keeps its own data has: the list of cards and the comment signs around its data. What the user
 * wrote stays. So does the title among its names: nobody can tell whether the user had it there before.
 */
export function plainPage(content: string): string {
  const program = PROGRAM_PART.exec(content)?.index ?? content.length;
  const head = content.slice(0, program).split("\n");
  const { start, end, own } = listIn(head, [mapCards(content)]);
  const data = content
    .slice(program)
    .replace(/^%%[ \t]*\r?\n\s*(```agent-map[ \t]*\r?\n[\s\S]*?\n```)[ \t]*\r?\n%%[ \t]*(?=\r?\n|$)/, "$1");
  if (start < 0) return content.slice(0, program) + data;
  const parts = [head.slice(0, start), head.slice(start, end), head.slice(end)].map((lines, index) =>
    lines.filter(line => !MARKER.test(line) && !(index === 1 && own(line)))
  );
  const text = parts.map(lines =>
    lines
      .join("\n")
      .replace(/^(?:[ \t]*\r?\n)+/, "")
      .trimEnd()
  );
  const gap = head[0].endsWith("\r") ? "\r\n\r\n" : "\n\n";
  return [...text.filter(Boolean), data].join(gap);
}

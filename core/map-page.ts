import { stringifyYaml } from "obsidian";
import type { MapDocument } from "../map-model";
import { frontmatter } from "./repository-frontmatter";
import { noteLink } from "./repository-note-references";

/**
 * What a person sees of the file of a map that keeps its own data (core/card-data.ts): its title, which is also a name it is found by,
 * and its cards as a list of links. The program's own part stands in a comment.
 */
export const CONTENTS_START = "<!-- visual-agent-map:contents:start -->";
export const CONTENTS_END = "<!-- visual-agent-map:contents:end -->";
const MARKER = /^<!-- visual-agent-map:contents:(start|end) -->[ \t]*$/;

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

/** No link of Obsidian can hold these. */
const UNLINKABLE = /[[\]|#^]/;

/** One line a card, below the card it hangs on, in the order the map keeps them. A card no link can lead to has its name only. */
export function contentsLines({ nodes }: Pick<MapDocument, "nodes">, hasNote: (path: string) => boolean): string[] {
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
      lines.push(
        `${"\t".repeat(depth)}- ${hasNote(path) && !UNLINKABLE.test(path) ? `[[${noteLink(path)}|${name}]]` : name}`
      );
      list(id, depth + 1);
    }
  };
  list(null, 0);
  return lines;
}

interface Named {
  nodes: readonly { path: string }[];
}
/** Whether a line of the list is the program's: it names a card of one of `maps`, wherever Obsidian made its link point meanwhile. */
function ownLine(maps: readonly Named[]): (line: string) => boolean {
  const names = new Set(maps.flatMap(map => map.nodes.map(node => shown(nameOf(node.path)))));
  return line => {
    const text = /^\s*- (.*?)\s*$/.exec(line)?.[1];
    if (text === undefined) return !line.trim();
    const wiki = /^\[\[([^\]|]+?)(?:\\?\|([^\]]*))?\]\]$/.exec(text);
    const link = /^\[([^\]]*)\]\(<?([^)>]+)>?\)$/.exec(text);
    if (!wiki && !link) return names.has(text);
    let target = wiki ? wiki[1] : link![2];
    try {
      if (link) target = decodeURIComponent(target);
    } catch {
      // As it is written.
    }
    return [nameOf(target), wiki?.[2], link?.[1]].some(name => name !== undefined && names.has(shown(name)));
  };
}

/** The place in the file for the list: in front of the program's part. */
const PROGRAM_PART = /(?:^%%[ \t]*\r?\n)?^```agent-map[ \t]*\r?$/m;

/** `content` with the list of `map`. What the user typed between its lines moves below it; every other line stays. */
function withContents(
  content: string,
  before: Named,
  map: Pick<MapDocument, "nodes">,
  hasNote: (path: string) => boolean
): string {
  const program = PROGRAM_PART.exec(content)?.index ?? content.length;
  const head = content.slice(0, program).split("\n");
  const own = ownLine([before, map]);
  const edge = (name: string): number => head.findIndex(line => MARKER.exec(line)?.[1] === name);
  let start = edge("start");
  let end = edge("end");
  // One of the two was deleted: the lines next to the other one are the list.
  if (start >= 0 && end < start) for (end = start + 1; end < head.length && own(head[end]);) end++;
  else if (start < 0 && end >= 0) for (start = end; start > 0 && own(head[start - 1]);) start--;
  const block = [CONTENTS_START, ...contentsLines(map, hasNote), CONTENTS_END];
  if (start < 0) return [...trimmed(head), "", ...block, "", content.slice(program)].join("\n");
  const typed = head.slice(start, end).filter(line => !MARKER.test(line) && !own(line));
  const rest = head.slice(end).filter(line => !MARKER.test(line));
  const next = [...head.slice(0, start), ...block, ...(typed.length ? ["", ...typed] : []), ...rest].join("\n");
  return `${next}${content.slice(program)}`;
}
function trimmed(lines: string[]): string[] {
  let end = lines.length;
  while (end && !lines[end - 1].trim()) end--;
  return lines.slice(0, end);
}

const FRONT = /^(---\r?\n)([\s\S]*?)(\r?\n---(?:\r?\n|$))/;
/** The map's title among the names Obsidian finds the file by; the title it had before goes, the user's own names stay. */
function withAlias(content: string, before: string, title: string): string {
  const front = FRONT.exec(content);
  if (!front) return content;
  let known: unknown;
  try {
    known = frontmatter(content).aliases;
  } catch {
    return content;
  }
  const names = (Array.isArray(known) ? known : known === undefined || known === null ? [] : [known]).map(String);
  const name = title.replace(/\n/g, " ").trim();
  if (!name || (names.includes(name) && (before === title || !names.includes(before)))) return content;
  const at = names.indexOf(before.replace(/\n/g, " ").trim());
  const next = [...new Set(at < 0 ? [name, ...names] : names.map((item, index) => (index === at ? name : item)))];
  const lines = stringifyYaml({ aliases: next }).trimEnd();
  // The property with the lines that belong to it, as whoever wrote it left them.
  const own = /^["']?aliases["']?[ \t]*:.*(?:\r?\n(?:[ \t]+\S.*|-(?:[ \t].*|$)))*/m;
  const props = own.test(front[2]) ? front[2].replace(own, () => lines) : `${front[2]}\n${lines}`;
  return front[1] + props + front[3] + content.slice(front[0].length);
}

/** The program's part in a comment, so a reader of the file sees the list and not the data. */
function hidden(content: string): string {
  return content.replace(
    /(^%%[ \t]*\r?\n)?(^```agent-map[ \t]*\r?\n[\s\S]*?\n```[ \t]*$)/m,
    (all, open: string | undefined, block: string) => (open ? all : `%%\n${block}\n%%`)
  );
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

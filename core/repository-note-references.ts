import { NOTE_HEADING_SETS, noteHeadingsOf, translate, type NoteLanguage } from "../i18n";
import type { MapDocument, TopicRelationKind } from "../map-model";
import { splitFrontmatter } from "./link-rewrite";
import { frontmatter } from "./repository-frontmatter";
import { aliasFallback, linkAlias } from "./repository-names";
import {
  REFERENCE_START,
  REFERENCE_END,
  section,
  splitAfterReferences,
  placeholder,
  withoutReference,
  writtenHeadingSet
} from "./repository-note-body";

const REFERENCE_LABELS = ["所屬主題", "所屬心智圖", "母議題", "子議題", "來源議題", "狀態"];
const ENGLISH_REFERENCE_LABELS = ["Topic", "Mind map", "Parent topic", "Child topics", "Source topic", "Status"];
/** The fixed text of a note's relationship lines, by note language (the labels are in the order of {@link REFERENCE_LABELS}). */
interface ReferenceText {
  readonly labels: readonly string[];
  readonly none: string;
  readonly archived: string;
  readonly unassigned: string;
  readonly image: string;
  readonly colon: string;
  readonly listSeparator: string;
  /**
   * The wording of a topic relation at each end, `[kind, start, finish]` in the order the lines are written. Start is
   * the relation's `from` end (A supports B: A reads "Supports: [[B]]", B reads "Supported by: [[A]]"); `related` has
   * no direction, so both ends read the same.
   */
  readonly relations: ReadonlyArray<readonly [TopicRelationKind, string, string]>;
}
export const REFERENCE_TEXT: Readonly<Record<NoteLanguage, ReferenceText>> = {
  "zh-TW": {
    labels: REFERENCE_LABELS,
    none: "無",
    archived: "已封存",
    unassigned: "未歸類",
    image: "原圖",
    colon: "：",
    listSeparator: "、",
    relations: [
      ["supports", "支持", "被支持"],
      ["contradicts", "反駁", "被反駁"],
      ["verifies", "驗證", "被驗證"],
      ["derives_from", "推導自", "推導出"],
      ["prerequisite", "是前置知識於", "前置知識"],
      ["related", "相關", "相關"]
    ]
  },
  en: {
    labels: ENGLISH_REFERENCE_LABELS,
    none: "None",
    archived: "Archived",
    unassigned: "Unassigned",
    image: "Image",
    colon: ": ",
    listSeparator: ", ",
    relations: [
      ["supports", "Supports", "Supported by"],
      ["contradicts", "Contradicts", "Contradicted by"],
      ["verifies", "Verifies", "Verified by"],
      ["derives_from", "Derived from", "Derives"],
      ["prerequisite", "Prerequisite for", "Prerequisites"],
      ["related", "Related", "Related"]
    ]
  }
};
/**
 * The relation lines of the topic `nodeId` in `map`: one line per wording that has any relation, in kind order with the
 * start wording first, the other ends joined like Child topics. A relation is skipped when either end is not a topic
 * of the map with a Markdown note (`hasNote`). Descriptions are never written.
 */
function topicRelationLines(
  map: MapDocument,
  nodeId: string,
  language: NoteLanguage,
  hasNote: (path: string) => boolean
): string[] {
  if (!map.topicRelations?.length) return [];
  const ref = REFERENCE_TEXT[language];
  const notes = new Map(map.nodes.filter(node => hasNote(node.path)).map(node => [node.id, node.path]));
  if (!notes.has(nodeId)) return [];
  const lines: string[] = [];
  for (const [kind, start, finish] of ref.relations) {
    const ends = (side: "from" | "to"): string[] =>
      (map.topicRelations ?? [])
        .filter(r => r.kind === kind && r[side] === nodeId)
        .map(r => notes.get(side === "from" ? r.to : r.from))
        .filter((path): path is string => path !== undefined);
    const groups =
      start === finish
        ? [[start, [...ends("from"), ...ends("to")]] as const]
        : [[start, ends("from")] as const, [finish, ends("to")] as const];
    for (const [label, paths] of groups)
      if (paths.length)
        lines.push(
          `${label}${ref.colon}${[...new Set(paths)].map(path => `[[${noteLink(path)}]]`).join(ref.listSeparator)}`
        );
  }
  return lines;
}

/**
 * The picture line of the topic `nodeId`: one `Image: [[path]]` entry listing each annotated image the topic is the
 * root of or has an anchor relation with, so a note that talks about "the picture" links back to the file. A link only,
 * never an embed. Empty when the topic has no such image.
 */
function imageReferences(map: MapDocument, nodeId: string, language: NoteLanguage): string[] {
  const ref = REFERENCE_TEXT[language];
  const paths: string[] = [];
  for (const item of map.canvasItems ?? []) {
    if (item.kind !== "annotated-image" || typeof item.path !== "string" || !item.path) continue;
    const image = item as { path: string; topicId?: string; relations?: { from: string; to: string }[] };
    const touches = image.topicId === nodeId || (image.relations ?? []).some(r => r.from === nodeId || r.to === nodeId);
    if (touches && !paths.includes(image.path)) paths.push(image.path);
  }
  return paths.length
    ? [`${ref.image}${ref.colon}${paths.map(path => `[[${noteLink(path)}]]`).join(ref.listSeparator)}`]
    : [];
}

/** Where a card stands on its map: the fixed lines, for a map whose notes say it themselves. */
export function placeReferences(
  { map, mapPath, node }: { map: MapDocument; mapPath: string; node: MapDocument["nodes"][number] },
  language: NoteLanguage
): string[] {
  const parent = node.parentId ? map.nodes.find(item => item.id === node.parentId) : undefined;
  const children = map.nodes.filter(item => item.parentId === node.id);
  const ref = REFERENCE_TEXT[language];
  const [topicLabel, mapLabel, parentLabel, childLabel] = ref.labels;
  return [
    `${topicLabel}${ref.colon}[[${noteLink(mapPath)}|${linkAlias(map.title, aliasFallback(mapPath))}]]`,
    `${mapLabel}${ref.colon}[[${noteLink(mapPath)}]]`,
    `${parentLabel}${ref.colon}${parent ? `[[${noteLink(parent.path)}]]` : ref.none}`,
    `${childLabel}${ref.colon}${
      children.length ? children.map(child => `[[${noteLink(child.path)}]]`).join(ref.listSeparator) : ref.none
    }`
  ];
}

/** The generated relationship lines after the fixed ones: topic relations, then the topic's picture file(s). */
export function relationReferences(
  map: MapDocument,
  nodeId: string,
  language: NoteLanguage,
  hasNote: (path: string) => boolean
): string[] {
  return [...topicRelationLines(map, nodeId, language, hasNote), ...imageReferences(map, nodeId, language)];
}

export function localizeReference(value: string, language: NoteLanguage): string {
  const match =
    /^(所屬主題|所屬心智圖|母議題|子議題|來源議題|狀態|Topic|Mind map|Parent topic|Child topics|Source topic|Status)[：:]\s*(?!\s)(.*)$/.exec(
      value
    );
  if (!match) return value;
  const index = (REFERENCE_LABELS.includes(match[1]) ? REFERENCE_LABELS : ENGLISH_REFERENCE_LABELS).indexOf(match[1]);
  const target = REFERENCE_TEXT[language];
  const plain =
    match[2] === "無" || match[2] === "None"
      ? target.none
      : match[2] === "已封存" || match[2] === "Archived"
        ? target.archived
        : match[2] === "未歸類" || match[2] === "Unassigned"
          ? target.unassigned
          : match[2];
  return `${target.labels[index]}${target.colon}${plain}`;
}

/**
 * The language a note's derived scaffolding (Preview heading, summary placeholder, relationship labels) is already
 * written in, or undefined when it has none. A rebuild keeps it, so changing the UI language never relabels notes.
 */
export function derivedLabelLanguage(content: string, fm: Record<string, unknown>): NoteLanguage | undefined {
  if (Array.isArray(fm["agent-map-references"]))
    for (const entry of fm["agent-map-references"]) {
      const label = /^([^：:]+)[：:]/.exec(String(entry))?.[1];
      if (label && REFERENCE_LABELS.includes(label)) return "zh-TW";
      if (label && ENGLISH_REFERENCE_LABELS.includes(label)) return "en";
    }
  if (/^(?:## |> \[!info\][+-]? )預覽[ \t]*$/m.test(content)) return "zh-TW";
  if (/^(?:## |> \[!info\][+-]? )Preview[ \t]*$/m.test(content)) return "en";
  const summary = section(content, "Current Summary");
  if (summary === placeholder("zh-TW")) return "zh-TW";
  if (summary === placeholder("en")) return "en";
  return undefined;
}

/** Where a card stands on its map: the lines a note of a map that keeps its own data does without. */
const PLACE_LINE =
  /^- (?:所屬主題|所屬心智圖|母議題|子議題|Topic|Mind map|Parent topic|Child topics)[：:]\s*(?:\[\[.*\]\]|無|None)\s*$/;
/** The one of them a note keeps when its map says so (`linksParents` in core/map-page.ts). */
const PARENT_LINE = /^- (?:母議題|Parent topic)[：:]\s*\[\[.*\]\]\s*$/;
/** Every line the program writes there: also relations, pictures, sources, and what became of a card that was set aside. One with more on it is the user's. */
const REFERENCE_LINE = new RegExp(
  `^- (?:${Object.values(REFERENCE_TEXT)
    .flatMap(({ labels, image, relations }) => [...labels, image, ...relations.flatMap(([, from, to]) => [from, to])])
    .join("|")})[：:]\\s*(?:\\[\\[.*\\]\\]|無|None|已封存|Archived|未歸類|Unassigned)\\s*$`
);
const BLOCK_TITLE = new RegExp(`^## (?:${NOTE_HEADING_SETS.map(set => set["Reference Links"]).join("|")})\\s*$`);
const isTitle = (line: string): boolean => !line.trim() || BLOCK_TITLE.test(line);
/** The first versions wrote the block as one quote, with a title of its own. */
const OLD_BLOCK_TITLE = /^> \[!abstract\][+-]? /;
/** Whether a block says nothing: only its own sign, its title and empty lines. */
const isEmpty = (lines: readonly string[]): boolean => lines.every((line, index) => !index || isTitle(line));
const isProgram = (line: string): boolean =>
  isTitle(line) || OLD_BLOCK_TITLE.test(line) || REFERENCE_LINE.test(line.replace(/^> /, ""));

/** The note with an end to its block of references, where the user took it away: behind the last line the program wrote there. */
function closed(content: string): string {
  const start = content.indexOf(REFERENCE_START);
  if (start < 0) return content;
  const end = content.indexOf(REFERENCE_END, start);
  const next = content.indexOf(REFERENCE_START, start + 1);
  if (end >= 0 && (next < 0 || end < next)) return content;
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content.slice(start).split("\n");
  const typed = lines.findIndex((line, index) => index && !isProgram(line));
  let last = typed < 0 ? lines.length : typed;
  while (last > 1 && !lines[last - 1].trim()) last--;
  const block = lines.slice(0, last).join("\n").replace(/\r$/, "");
  return `${content.slice(0, start)}${block}${eol}${REFERENCE_END}${eol}${lines.slice(last).join("\n")}`;
}
/**
 * The note before it is written anew, which writes its block of references anew too: the block has an end, and what the user typed in it
 * stands below it, as they wrote it. `known`: the entries of its properties, which are written there whatever they say.
 */
function freedReferences(note: string, known?: unknown): string {
  const content = closed(note);
  const start = content.indexOf(REFERENCE_START);
  const end = start < 0 ? -1 : content.indexOf(REFERENCE_END, start);
  if (end < 0) return content;
  const lines = content.slice(start, end).split("\n");
  const entries = new Set(Array.isArray(known) ? known.map(entry => `- ${entry}`) : []);
  const isEntry = (line: string): boolean => entries.has(line.trimEnd());
  const first = lines.findIndex((line, index) => index && !isProgram(line) && !isEntry(line));
  if (first < 0) return content;
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const linked = (line: string): boolean => isEntry(line) || REFERENCE_LINE.test(line.replace(/^> /, ""));
  const typed = lines
    .slice(first)
    .filter(line => !linked(line))
    .join("\n")
    .trimEnd();
  const block = [...lines.slice(0, first), ...lines.slice(first).filter(linked), ""].join("\n");
  const rest = content.slice(end + REFERENCE_END.length);
  return `${content.slice(0, start)}${block}${REFERENCE_END}${eol}${eol}${typed}${rest.trim() ? rest : eol}`;
}
/** The note, and the user's text behind its block of references; see {@link freedReferences}. */
export const splitReferences = (note: string, known?: unknown): { note: string; after: string } =>
  splitAfterReferences(freedReferences(note, known));
/**
 * The note with one line of those: the link to the card above, first in the block; `parent` null: with none. Without a block it gets one at
 * its end. What is put in goes out again byte for byte, and the block stays when the user typed in it. A note no link can lead to has no line.
 */
export function withParentLink(note: string, parent: string | null, fallback: NoteLanguage): string {
  const link = parent !== null && canLink(parent) ? `[[${noteLink(parent)}]]` : null;
  const content = closed(note);
  const start = content.indexOf(REFERENCE_START);
  const end = start < 0 ? -1 : content.indexOf(REFERENCE_END, start);
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const language = derivedLabelLanguage(content, {}) ?? fallback;
  const lineIn = ({ labels, colon }: ReferenceText): string => `- ${labels[2]}${colon}${link}`;
  if (end < 0) {
    if (link === null) return note;
    const title = `## ${writtenHeadingSet(content, noteHeadingsOf(fallback))["Reference Links"]}`;
    const block = [REFERENCE_START, title, "", lineIn(REFERENCE_TEXT[language]), REFERENCE_END].join(eol);
    return content.endsWith("\n") ? content + eol + block + eol : content + eol + eol + block;
  }
  const lines = content.slice(start, end).split(/\r?\n/);
  const written = lines.filter(line => PLACE_LINE.test(line));
  const left = lines.filter(line => !PLACE_LINE.test(line));
  if (link !== null) {
    const known = written.find(line => PARENT_LINE.test(line));
    const line = lineIn(REFERENCE_TEXT[known ? (known.startsWith("- P") ? "en" : "zh-TW") : language]);
    if (written.length === 1 && written[0] === line) return note;
    const first = left.findIndex((item, index) => index && !isTitle(item));
    left.splice(first < 0 ? left.length - 1 : first, 0, line);
  } else if (!written.length) return note;
  if (!isEmpty(left)) return content.slice(0, start) + left.join(eol) + content.slice(end);
  const rest = content.slice(end + REFERENCE_END.length);
  const before = content.slice(0, start);
  return rest ? before.replace(/\r?\n$/, "") + rest.replace(/^\r?\n/, "") : before.replace(/\r?\n\r?\n$/, "");
}
/** Whether a note says itself where it stands, all of it, as those of an old map do. */
export function tellsPlace(content: string): boolean {
  const start = content.indexOf(REFERENCE_START);
  const end = content.indexOf(REFERENCE_END, start);
  return start >= 0 && end >= 0 && /^- (?:所屬心智圖|Mind map)[：:]/m.test(content.slice(start, end));
}
/** The link to the card above that a note has, as it is written there: the block keeps its place while the rest is written anew. */
export function writtenParent(content: string): string[] {
  const start = content.indexOf(REFERENCE_START);
  const end = content.indexOf(REFERENCE_END, start);
  if (start < 0 || end < 0) return [];
  const lines = content.slice(start, end).split(/\r?\n/);
  return lines.filter(line => PARENT_LINE.test(line)).map(line => line.slice(2));
}
/** The note without those lines, and without the block when it holds nothing else. */
export function withoutPlaceLines(content: string): string {
  const start = content.indexOf(REFERENCE_START);
  const end = content.indexOf(REFERENCE_END, start);
  if (start < 0 || end < 0) return content;
  const lines = content.slice(start, end).split("\n");
  const left = lines.filter(line => !PLACE_LINE.test(line));
  if (left.length === lines.length) return content;
  if (!isEmpty(left)) return content.slice(0, start) + left.join("\n") + content.slice(end);
  const rest = content.slice(end + REFERENCE_END.length).trim();
  return `${content.slice(0, start).trimEnd()}\n${rest ? `\n${rest}\n` : ""}`;
}

/**
 * Whether two texts of a note are the same but for those lines. A note loses them with its next write and is not written for them alone: on
 * another computer it may be the older one, and would then replace what the user typed there.
 */
export function differOnlyInPlace(a: string, b: string): boolean {
  const parts = (content: string): [string, string] => {
    const { head, body } = splitFrontmatter(withoutPlaceLines(content));
    // The user's comments and quotes in the properties are no change: written anew they would be gone.
    return [JSON.stringify(Object.entries(frontmatter(head)).sort(([x], [y]) => (x < y ? -1 : 1))), body];
  };
  const [propsA, bodyA] = parts(a);
  const [propsB, bodyB] = parts(b);
  return bodyA === bodyB && propsA === propsB;
}

/** The lines a note's block of references has now, without its sources and where it stands but for the card above: a note of a map that keeps its own data has them nowhere else. */
function writtenReferences(body: string): string[] {
  const start = body.indexOf(REFERENCE_START);
  const end = body.indexOf(REFERENCE_END, start);
  if (start < 0 || end < 0) return [];
  const sources = (["zh-TW", "en"] as const).map(language => translate(language, "note.source_topic_label"));
  return body
    .slice(start, end)
    .split(/\r?\n/)
    .filter(
      line => REFERENCE_LINE.test(line) && line.includes("[[") && (!PLACE_LINE.test(line) || PARENT_LINE.test(line))
    )
    .map(line => line.slice(2))
    .filter(line => !sources.some(label => line.startsWith(label)));
}

/** `was`: the text with its block of references, for a note that has them nowhere else (see {@link writtenReferences}). */
export function withReferenceLinks(
  body: string,
  fm: Record<string, unknown>,
  language: NoteLanguage,
  was = ""
): string {
  const sources = Array.isArray(fm["source-notes"]) ? fm["source-notes"].map(String).filter(Boolean) : [];
  const relationships = Array.isArray(fm["agent-map-references"])
    ? fm["agent-map-references"].map(String).filter(text => text.includes("[["))
    : writtenReferences(was);
  const label = translate(language, "note.source_topic_label");
  const links = [
    ...relationships.map(value => localizeReference(value, language)),
    ...sources.map(path => `${label}[[${noteLink(path)}]]`)
  ];
  const clean = withoutReference(body).trimEnd();
  return links.length
    ? `${clean}\n\n${REFERENCE_START}\n## Reference Links\n\n${[...new Set(links)].map(link => `- ${link}`).join("\n")}\n${REFERENCE_END}\n`
    : `${clean}\n`;
}

/** No link of Obsidian can hold these. */
const UNLINKABLE = /[[\]|#^]|%%/;
export const canLink = (path: string): boolean => !UNLINKABLE.test(path);
export function noteLink(path: string): string {
  return path.replace(/\.md$/, "").replace(/\|/g, "\\|");
}

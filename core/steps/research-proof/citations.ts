import { fencedLines } from "../../../ai/markdown-blocks";
import { webUrlKey, webUrlsIn } from "../../web-sources";

/**
 * What a sentence of the note cites, read from the note's text (never from the proofreader's reply). One small resolver that gives up
 * safely: a citation it cannot place (a label with no definition, two definitions of one label, a definition with no address and no
 * document) is `unresolved`, and an unresolved citation means the sentence is not checked.
 *
 * A source is cited by: a web address in the line (inline link, bare address, autolink); a footnote mark `[^x]` (the definition's lines,
 * continuation lines included; one level only: a definition that marks or links to another definition makes the citation unresolved); a reference link `[text][label]`, `[label][]` or
 * `[label]` that has a definition; and a link to a local reference document (`[[Name]]`, `[text](Name.md)`). A document's bare name in a
 * sentence cites nothing. Labels are compared without case and with one space for any run of spaces.
 */
export interface Cited {
  /** The web addresses cited, as written. */
  urls: string[];
  /** The paths of the local reference documents cited. */
  docs: string[];
  unresolved: boolean;
}

const INLINE_CODE = /`[^`\n]*`/g;
// A bracket never starts inside a name, a label or a link target here. Every run that could scan to the end of a line without a match is bounded, so a very long line of brackets costs linear time.
const WIKILINK = /\[\[([^[\]\n]{0,300})\]\]/g;
const FOOTNOTE_MARK = /\[\^([^[\]\n]{1,100})\]/g;
const INLINE_LINK = /\[(?:[^[\]\n]|\[[^[\]\n]*\])*\]\(\s*(<[^>\n[]{0,2000}>|[^)\s[]{0,2000})(?:\s[^)\n[]{0,1000})?\)/g;
const REFERENCE_LINK = /\[((?:[^[\]\n]|\[[^[\]\n]*\])+)\]\[([^\]\n]*)\]/g;
const SHORTCUT_LINK = /\[([^[\]\n^]+)\](?![[(])/g;
const LIST_ITEM = /^\s*(?:[-*+]|\d{1,3}[.)])\s+\S/;
/** A definition line: `[^label]: …` or `[label]: …`, the colon also full-width. */
export const DEFINITION = /^ {0,3}\[(\^?)([^\]\n]+)\][:：][ \t]*(.*)$/;
/** The label of a definition at the start of a line. Only there `[x]:` is a definition; inside a sentence it is a citation followed by a colon. */
const DEFINITION_LEAD = /^ {0,3}\[\^?[^\]\n]+\][:：]/;
const label = (text: string): string => text.trim().replace(/\s+/g, " ").toLocaleLowerCase();

/** The text of every definition, by `^label` (footnote) or `label` (reference); a definition runs over the indented lines after it. */
function definitionsIn(texts: readonly string[]): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const text of texts) {
    const lines = text.replace(/\r\n?/g, "\n").split("\n");
    const code = fencedLines(lines);
    lines.forEach((line, at) => {
      const match = code[at] ? null : DEFINITION.exec(line);
      if (!match) return;
      const body = [match[3]];
      const indented = (index: number): boolean => !code[index] && /^[ \t]+\S/.test(lines[index] ?? "");
      for (let next = at + 1; next < lines.length && !DEFINITION.test(lines[next]); next++) {
        if (indented(next)) body.push(lines[next]);
        else if (lines[next].trim() || !indented(next + 1)) break;
      }
      const key = `${match[1]}${label(match[2])}`;
      found.set(key, [...(found.get(key) ?? []), body.join("\n")]);
    });
  }
  return found;
}

/** The document a link target names: its path without `.md`, or its last folder-less name, equals the target (case ignored). */
function documentOf(target: string, documents: readonly string[]): string | undefined {
  let name = target.trim().replace(/^<(.*)>$/, "$1");
  try {
    name = decodeURIComponent(name);
  } catch {
    /* Written as it is. */
  }
  name = name
    .split(/[#|]/)[0]
    .replace(/\.md$/i, "")
    .replace(/^\.?\//, "")
    .toLocaleLowerCase();
  if (!name || /^[a-z][a-z0-9+.-]*:/.test(name)) return undefined;
  return documents.find(path => {
    const own = path.replace(/\.md$/i, "").toLocaleLowerCase();
    return own === name || own.endsWith(`/${name}`);
  });
}

export interface NoteCitations {
  /** Every web address of the note, the ones its body cites first, each once. */
  urls: string[];
  /** The local reference documents the note links to. */
  docs: string[];
  /** Sources the note names but nobody can open: a footnote or an entry of its source list with no address and no document, a mark with no definition. */
  unplaced: number;
  /** Every source a sentence without a citation could rest on is in `urls` or `docs`: nothing is unplaced or unresolved, and every document the run was given is linked. */
  complete: boolean;
  /** What the lines of part `chapter` (1 = summary, 2 = detail) holding `quote` cite. */
  of(chapter: number, quote: string): Cited;
}

export interface CitationInput {
  /** The proofreader's text of the Summary and of the Detail (`proofBody`). */
  parts: readonly string[];
  /** The note's text whose sources count, sources section included (`noteSourceText`); for 「新的放上面」 the new text only. */
  notes: readonly string[];
  /** Where definitions are looked up: the whole saved note. */
  lookup: readonly string[];
  /** Paths of the local reference documents the writing run was given. */
  documents: readonly string[];
}

export function noteCitations(input: CitationInput): NoteCitations {
  const defs = definitionsIn(input.lookup);
  /** What one line writes directly (no definition followed); `refs` are the definition keys it points to, `required` if it must have one. */
  const directIn = (line: string): Cited & { refs: { key: string; required: boolean }[] } => {
    const out: Cited & { refs: { key: string; required: boolean }[] } = {
      urls: [],
      docs: [],
      unresolved: false,
      refs: []
    };
    const addDocument = (target: string): void => {
      const path = documentOf(target, input.documents);
      if (path && !out.docs.includes(path)) out.docs.push(path);
    };
    let rest = line.replace(DEFINITION_LEAD, " ").replace(INLINE_CODE, " ");
    out.urls.push(...webUrlsIn(rest));
    for (const match of rest.matchAll(WIKILINK)) addDocument(match[1]);
    rest = rest.replace(WIKILINK, " ");
    for (const match of rest.matchAll(INLINE_LINK)) addDocument(match[1]);
    rest = rest.replace(INLINE_LINK, " ");
    for (const match of rest.matchAll(FOOTNOTE_MARK)) out.refs.push({ key: `^${label(match[1])}`, required: true });
    rest = rest.replace(FOOTNOTE_MARK, " ");
    for (const match of rest.matchAll(REFERENCE_LINK))
      out.refs.push({ key: label(match[2]) || label(match[1]), required: true });
    rest = rest.replace(REFERENCE_LINK, " ");
    for (const match of rest.matchAll(SHORTCUT_LINK)) out.refs.push({ key: label(match[1]), required: false });
    return out;
  };
  // One level only: a definition counts for what it writes itself; a definition that points to another one is unresolved (its own
  // addresses still count as sources), so the work is bounded by the lines and definitions, never by how they point at each other.
  const unplaced = new Set<string>();
  const citedIn = (line: string): Cited => {
    const { refs, ...out } = directIn(line);
    const add = (from: Cited): void => {
      for (const url of from.urls) if (!out.urls.includes(url)) out.urls.push(url);
      for (const path of from.docs) if (!out.docs.includes(path)) out.docs.push(path);
    };
    for (const ref of refs) {
      const all = defs.get(ref.key);
      if (!all && !ref.required) continue;
      if (all?.length !== 1) out.unresolved = true;
      if (!all) unplaced.add(ref.key);
      for (const body of all ?? []) {
        const { refs: inner, ...own } = directIn(body);
        add(own);
        const empty = !own.urls.length && !own.docs.length;
        if (empty) unplaced.add(ref.key);
        if (empty || inner.some(item => defs.has(item.key) || item.required)) out.unresolved = true;
      }
    }
    return out;
  };
  const bodyLines = input.parts.map(part => part.split("\n"));
  const urls = new Map<string, string>();
  const docs = new Set<string>();
  let unresolved = false;
  const take = (cited: Cited): void => {
    unresolved ||= cited.unresolved;
    for (const url of cited.urls) if (!urls.has(webUrlKey(url))) urls.set(webUrlKey(url), url);
    for (const path of cited.docs) docs.add(path);
  };
  for (const lines of bodyLines) for (const line of lines) take(citedIn(line));
  // What `notes` has beyond the body is the source list and the definitions.
  const body = new Set(bodyLines.flat());
  for (const text of input.notes)
    for (const line of text.split("\n")) {
      const cited = citedIn(line);
      take(cited);
      if (LIST_ITEM.test(line) && !body.has(line) && !cited.urls.length && !cited.docs.length && !cited.unresolved)
        unplaced.add(line.trim());
    }
  return {
    urls: [...urls.values()],
    docs: [...docs],
    unplaced: unplaced.size,
    complete: !unresolved && !unplaced.size && input.documents.every(path => docs.has(path)),
    of: (chapter, quote) => {
      const found = (bodyLines[chapter - 1] ?? []).filter(line => line.includes(quote));
      if (!found.length) return { urls: [], docs: [], unresolved: true };
      const all = found.map(line => citedIn(line));
      return {
        urls: all.flatMap(item => item.urls),
        docs: all.flatMap(item => item.docs),
        unresolved: all.some(item => item.unresolved)
      };
    }
  };
}

/** The sources a citation resolves to, in order; undefined where the sources list holds nothing for it (it counts as not read). */
export function sourcesOf<T extends { url?: string; path?: string }>(
  cited: Cited,
  sources: readonly T[]
): (T | undefined)[] {
  return [
    ...cited.urls.map(url => sources.find(source => !!source.url && webUrlKey(source.url) === webUrlKey(url))),
    ...cited.docs.map(path => sources.find(source => source.path === path))
  ];
}

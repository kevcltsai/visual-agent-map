/**
 * Two sources that say different things: the book gives both, each with its source beside it. Pure. The model writes the sentence with
 * short marks ([S1], [S2]); the program turns a mark into the chapter's own footnote, or a link to the source, and takes no sentence that
 * cites fewer than two, so a book that mentions a disagreement always shows where each version comes from.
 */
import type { RawAiEdit } from "./ai-fix";
import { chapterSources, type AiFixTarget } from "./ai-proof";

/** The sources offered for one sentence: enough for any chapter seen so far, few enough for the call. */
export const BOTH_MAX_SOURCES = 20;

interface CitedSource {
  mark: string;
  title: string;
  url: string;
  /** What the mark becomes in the chapter. */
  ref: string;
}

/** A link to the source in brackets, so it never reads as a word of the sentence. */
const linkTo = (url: string, language: string): string =>
  /^zh-(?:CN|Hans)/i.test(language)
    ? `（[来源](${url})）`
    : /^zh/i.test(language)
      ? `（[來源](${url})）`
      : ` ([source](${url}))`;

/** The sources of a chapter (`detail`), then those of the other chapter it disagrees with. */
function citedSources(detail: string, other: string | undefined, language: string): CitedSource[] {
  const footnotes = [...detail.matchAll(/^\[\^([^\]\s]+)\]:[ \t]*(.*)$/gm)];
  const all = [...chapterSources(detail), ...chapterSources(other ?? "")];
  return all
    .filter((source, at) => all.findIndex(one => one.url === source.url) === at)
    .slice(0, BOTH_MAX_SOURCES)
    .map(({ title, url }, at) => {
      const label = footnotes.find(([, , target]) => target.includes(`(${url})`))?.[1];
      return { mark: `S${at + 1}`, title, url, ref: label ? `[^${label}]` : linkTo(url, language) };
    });
}

/** The marks of `replacement` as the chapter's own references, or undefined when fewer than two sources stand in the sentence. */
function cite(edit: RawAiEdit, sources: readonly CitedSource[]): RawAiEdit | undefined {
  const cites: string[] = [];
  const replacement = edit.replacement.replace(/\[(S\d+)\]/g, (whole, mark: string) => {
    const ref = sources.find(source => source.mark === mark)?.ref;
    if (!ref) return whole;
    cites.push(ref);
    return ref;
  });
  const named = sources.filter(source => replacement.includes(source.ref) || replacement.includes(`(${source.url})`));
  return named.length < 2 ? undefined : { ...edit, replacement, cites: cites.filter(ref => !edit.quote.includes(ref)) };
}

/**
 * Asks for the fixes of `targets`; one where the sources disagree goes with the sources it may cite and comes back citing two of them.
 * An answer that does not, or a chapter with fewer than two sources, gives no edit: the problem stays open. `details` are the chapters in
 * the order the targets count them.
 */
export async function fixesWithBoth<R extends { language: string; targets: readonly AiFixTarget[] }>(
  ask: (request: R) => Promise<RawAiEdit[]>,
  request: R,
  details: readonly string[]
): Promise<RawAiEdit[]> {
  const offered = new Map<string, CitedSource[]>();
  for (const target of request.targets)
    if (target.both) {
      const detail = details[(target.chapter ?? 1) - 1] ?? "";
      const other = target.otherChapter ? details[target.otherChapter - 1] : undefined;
      offered.set(target.id, citedSources(detail, other, request.language));
    }
  const targets = request.targets.flatMap(target => {
    const sources = offered.get(target.id);
    if (!sources) return [target];
    return sources.length < 2 ? [] : [{ ...target, cite: sources.map(({ mark, title }) => ({ mark, title })) }];
  });
  if (!targets.length) return [];
  const edits = await ask({ ...request, targets });
  return edits.flatMap(edit => {
    const sources = offered.get(edit.id);
    const cited = sources ? cite(edit, sources) : edit;
    return cited ? [cited] : [];
  });
}

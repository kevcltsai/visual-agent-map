/**
 * The research cards a book chapter points at (its cross-map references), as one source group for the author. The references
 * store no text (knowledge-refs.ts): the title and body are read from the original card now, so the author always sees the card's
 * latest content and the book map file does not grow by a single character. A reference that cannot be used (gone, archived,
 * unreadable) or whose note is locked for the AI is left out. Nothing is written.
 */
import { readAiLocked } from "../../note-values";
import {
  REFERENCE_BATCH_CHARACTER_LIMIT,
  type ReferenceDocument,
  type ReferenceGroup
} from "../../ai/reference-materials";
import { resolveKnowledgeRefs, visibleKnowledgeRefs, type KnowledgeRefIO } from "./knowledge-refs";

/** References of one chapter that are read at most; the rest stay in the map but are not sent. */
export const CHAPTER_REF_LIMIT = 20;

export interface ChapterRefSources {
  group: ReferenceGroup | null;
  /** References left out because the chapter has more than {@link CHAPTER_REF_LIMIT} or the text would not fit one request. */
  cut: number;
  /**
   * Which of the documents are cards already compared with their web pages (可信度 中 or 高, core/card-trust.ts): the book takes their facts
   * as they stand, and neither its author nor its proofreader looks them up again.
   */
  checked: string[];
}

export async function chapterReferenceSources(
  map: {
    id: string;
    nodes: readonly { id: string; path?: string; parentId?: string | null; treeKind?: string }[];
    knowledgeRefs?: unknown;
    topicRelations?: readonly { kind: string; from: string; to: string }[];
  },
  chapterId: string,
  io: KnowledgeRefIO,
  name: string
): Promise<ChapterRefSources> {
  const all = visibleKnowledgeRefs(map).filter(ref => ref.parentId === chapterId);
  const own = sameMapSources(map, chapterId);
  if (!all.length && !own.length) return { group: null, cut: 0, checked: [] };
  const refs = all.slice(0, CHAPTER_REF_LIMIT);
  let cut = all.length - refs.length;
  const resolved = refs.length
    ? await resolveKnowledgeRefs(refs, io, { withBody: true })
    : new Map<string, Awaited<ReturnType<typeof resolveKnowledgeRefs>> extends Map<string, infer V> ? V : never>();
  const documents: ReferenceDocument[] = [];
  const checked: string[] = [];
  let size = 0;
  // The research cards this chapter was derived from on the same map (a book tree's "derived from" link), read the same way:
  // the original card's latest text, nothing copied, a locked or unreadable card left out.
  for (const path of own) {
    const read = await Promise.resolve(io.readNote(path)).catch(() => null);
    const fm = read ? await Promise.resolve(io.noteFrontmatter(path)).catch(() => null) : null;
    if (!read || !fm || readAiLocked(fm)) continue;
    const content = [`# ${read.title}`, read.summary ?? "", read.detail ?? ""].filter(Boolean).join("\n\n");
    if (size + content.length > REFERENCE_BATCH_CHARACTER_LIMIT) {
      cut++;
      continue;
    }
    size += content.length;
    documents.push({ path, content, ...(read.revision ? { rev: read.revision } : {}) });
    if ((read.trust ?? 1) >= 2) checked.push(path);
  }
  for (const ref of refs) {
    const read = resolved.get(ref.id);
    if (!read?.ok) continue;
    const fm = await Promise.resolve(io.noteFrontmatter(read.notePath)).catch(() => null);
    if (!fm || readAiLocked(fm)) continue;
    const content = [`# ${read.title}`, read.summary ?? "", read.detail ?? ""].filter(Boolean).join("\n\n");
    if (size + content.length > REFERENCE_BATCH_CHARACTER_LIMIT) {
      cut++;
      continue;
    }
    size += content.length;
    documents.push({ path: read.notePath, content, ...(read.revision ? { rev: read.revision } : {}) });
    if ((read.trust ?? 1) >= 2) checked.push(read.notePath);
  }
  return documents.length
    ? { group: { id: `chapter-refs:${chapterId}`, name, location: "", documents }, cut, checked }
    : { group: null, cut, checked };
}

/** The most characters of researched cards the proofread of one chapter is given; a card that does not fit is left out whole. */
export const CHECKED_CARDS_MAX_CHARS = 40_000;
/** The texts of the cards linked to a chapter that were already compared with their web pages, as the proofread takes them. */
export async function checkedCardTexts(
  map: Parameters<typeof chapterReferenceSources>[0],
  chapterId: string,
  io: KnowledgeRefIO
): Promise<string[]> {
  const { group, checked } = await chapterReferenceSources(map, chapterId, io, "chapter-refs");
  let room = CHECKED_CARDS_MAX_CHARS;
  return (group?.documents ?? []).flatMap(document => {
    if (!checked.includes(document.path) || document.content.length > room) return [];
    room -= document.content.length;
    return [document.content];
  });
}

/**
 * The note paths of the cards on this same map that `chapterId` is derived from: the target of each "derived from" link that starts
 * at the chapter, and the cards below it (the research branch), parents first. A target inside a book tree is not research and is
 * skipped; so is any card without a path. At most `limit` cards (default {@link CHAPTER_REF_LIMIT}).
 */
export function sameMapSources(
  map: {
    nodes: readonly { id: string; path?: string; parentId?: string | null; treeKind?: string }[];
    topicRelations?: readonly { kind: string; from: string; to: string }[];
  },
  chapterId: string,
  limit: number = CHAPTER_REF_LIMIT
): string[] {
  const byId = new Map(map.nodes.map(node => [node.id, node]));
  const rootOf = (id: string): { treeKind?: string } | undefined => {
    const seen = new Set<string>();
    let cur = byId.get(id);
    while (cur?.parentId && !seen.has(cur.id)) {
      seen.add(cur.id);
      cur = byId.get(cur.parentId);
    }
    return cur;
  };
  const kids = new Map<string, string[]>();
  for (const node of map.nodes)
    if (node.parentId) kids.set(node.parentId, [...(kids.get(node.parentId) ?? []), node.id]);
  const out: string[] = [];
  const seen = new Set<string>();
  const visit = (id: string): void => {
    if (seen.has(id) || out.length >= limit) return;
    seen.add(id);
    const path = byId.get(id)?.path;
    if (path) out.push(path);
    for (const child of kids.get(id) ?? []) visit(child);
  };
  for (const link of map.topicRelations ?? []) {
    if (link.kind !== "derives_from" || link.from !== chapterId || !byId.has(link.to)) continue;
    if (rootOf(link.to)?.treeKind === "book") continue;
    visit(link.to);
  }
  return out;
}

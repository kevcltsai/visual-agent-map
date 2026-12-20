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
}

export async function chapterReferenceSources(
  map: { id: string; nodes: readonly { id: string }[]; knowledgeRefs?: unknown },
  chapterId: string,
  io: KnowledgeRefIO,
  name: string
): Promise<ChapterRefSources> {
  const all = visibleKnowledgeRefs(map).filter(ref => ref.parentId === chapterId);
  if (!all.length) return { group: null, cut: 0 };
  const refs = all.slice(0, CHAPTER_REF_LIMIT);
  let cut = all.length - refs.length;
  const resolved = await resolveKnowledgeRefs(refs, io, { withBody: true });
  const documents: ReferenceDocument[] = [];
  let size = 0;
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
  }
  return documents.length
    ? { group: { id: `chapter-refs:${chapterId}`, name, location: "", documents }, cut }
    : { group: null, cut };
}

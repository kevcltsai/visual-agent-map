/**
 * Saved AI cards: how they are recognised and how their Prompt is read (no Obsidian, no I/O).
 *
 * An AI card is a topic whose note has `ai-card: true` and a non-empty Prompt (a Prompt alone, as AI-expanded sub-topics carry,
 * is an ordinary card). The AI never rewrites one; it is drawn like any other card.
 */

export interface PromptNodeRef {
  id: string;
  parentId?: string | null;
}
/** What is read of a note; a note that is not loaded reads as `undefined`. */
export interface PromptNoteRef {
  prompt: string;
  aiLocked?: boolean;
  status?: string;
  researchOverview?: boolean;
  researchDepthMark?: "quick" | "full" | null;
  summary?: string;
  summaryAiHash?: string;
  summaryTextHash?: string;
  researchOutline?: boolean;
}

const SOURCE_LINE = /^[\s>]*(?:資料來源|资料来源|数据来源|sources?)\s*[:：]\s*(.*)$/i;
/**
 * The note links on the "資料來源：" line(s) of a Prompt (`[[A]]`, `[[A|alias]]`, `[[A#heading]]` give `A`). Only the line's
 * links count: a URL, a plain name or a link elsewhere in the Prompt is not a source here. Order kept, duplicates dropped.
 */
export function promptSourceLinks(prompt: string): string[] {
  const out: string[] = [];
  for (const line of prompt.split(/\r?\n/)) {
    const rest = SOURCE_LINE.exec(line)?.[1];
    if (rest === undefined) continue;
    for (const match of rest.matchAll(/\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g)) {
      const target = match[1].trim();
      if (target && !out.includes(target)) out.push(target);
    }
  }
  return out;
}

const LINK_ONLY = /^[\s、,，;；]*(?:\[\[[^\]]+\]\][\s、,，;；]*)+$/;
/**
 * Splits a Prompt into the question text and the notes of its 資料來源 line. Only a source line made of nothing but links is taken
 * out; any other line (a source line with plain words included) stays in the question, as every other "name: content" line does.
 */
export function splitPrompt(prompt: string): { question: string; sources: string[] } {
  const keep: string[] = [];
  const sources: string[] = [];
  for (const line of prompt.split(/\r?\n/)) {
    const rest = SOURCE_LINE.exec(line)?.[1];
    if (rest !== undefined && LINK_ONLY.test(rest)) {
      for (const link of promptSourceLinks(line)) if (!sources.includes(link)) sources.push(link);
    } else keep.push(line);
  }
  return { question: keep.join("\n").trim(), sources };
}

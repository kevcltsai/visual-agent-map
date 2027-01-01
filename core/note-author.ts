import {
  DETAIL_AI_HASH_KEY,
  isPureAiDetail,
  readDetailAiHash,
  readSummaryHashes,
  summaryOwner
} from "./detail-ai-hash";
import { upgradeLegacyAimText } from "./legacy-names";
import { readTags } from "./note-tags";
import { decodeCalloutSections, detailWithOpenItems, noteTitle, section } from "./repository-note-body";
import { frontmatter } from "./repository-frontmatter";
import { withoutPlanRegions } from "./research-plan-region";
import type { NoteAuthor } from "./source-pick";

/** The property an exported card says it with, in the languages it is written in. The user may change its value: that is what counts then. */
const WRITTEN_BY =
  /^["']?(?:誰寫的|谁写的|Written by)["']?[ \t]*:[ \t]*(?![ \t])["']?(.*(?=["'][ \t]*$)|.*(?<![ \t"'])|)["']?[ \t]*$/m;
const BY_AI = new Set(["AI 寫的", "AI 写的", "AI"]);
const BY_USER = new Set(["我寫的", "我写的", "Me"]);

/** True for a file that holds a mind map: the program's data, not a note. */
export const isMapFile = (content: string): boolean =>
  /^---\r?\n(?:.*\r?\n)*?visual-agent-map:[ \t]*true[ \t]*\r?\n/.test(content.slice(0, 2000));

/**
 * Who wrote a note of another vault. An exported card says so. A card of VAM's own is the AI's only while both its text and its
 * conclusion are what the AI wrote last; one the user changed is unsure. A note without any mark is the user's.
 */
export function noteAuthor(content: string): NoteAuthor {
  const yaml = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content)?.[1];
  if (!yaml) return "user";
  const said = WRITTEN_BY.exec(yaml)?.[1].trim();
  if (said) return BY_AI.has(said) ? "ai" : BY_USER.has(said) ? "user" : "unsure";
  if (!/^agent-map-node:/m.test(yaml)) return "user";
  try {
    const text = decodeCalloutSections(upgradeLegacyAimText(readTags(withoutPlanRegions(content))));
    const fm = frontmatter(text);
    const detail = detailWithOpenItems(text);
    const summary = section(text, "Current Summary") || (typeof fm.summary === "string" ? fm.summary : "");
    const owner = summaryOwner({
      title: noteTitle(text, fm, ""),
      summary,
      status: typeof fm.status === "string" ? fm.status : undefined,
      ...readSummaryHashes(fm)
    });
    const textByAi = isPureAiDetail({ detail, detailAiHash: readDetailAiHash(fm[DETAIL_AI_HASH_KEY]) });
    return textByAi && (owner === "ai" || owner === "none") ? "ai" : "unsure";
  } catch {
    return "unsure";
  }
}

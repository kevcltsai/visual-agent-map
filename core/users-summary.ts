import { readSummaryHashes, SUMMARY_MANUAL, SUMMARY_TEXT_HASH_KEY, summaryOwner } from "./detail-ai-hash";
import { readableNote } from "./moved-footnotes";
import { frontmatter, setFrontmatterKeys } from "./repository-frontmatter";
import { noteTitle, section } from "./repository-note-body";
import { readResearchMarks } from "./research-marks";

/**
 * The text of a card with `manual` on a summary that is the user's, when only the program's other records show that it is: those go to the
 * map file, and should that not be reached the note alone still says so.
 */
export function withUsersSummary(path: string, text: string): string {
  try {
    const content = readableNote(text);
    const fm = frontmatter(content);
    if (!fm["agent-map-node"] || fm[SUMMARY_TEXT_HASH_KEY] === SUMMARY_MANUAL) return text;
    const owner = summaryOwner({
      title: noteTitle(content, fm, path.slice(path.lastIndexOf("/") + 1).replace(/\.[^.]*$/, "")),
      summary: section(content, "Current Summary") || (typeof fm.summary === "string" ? fm.summary : ""),
      status: typeof fm.status === "string" ? fm.status : "",
      ...readSummaryHashes(fm),
      ...readResearchMarks(fm)
    });
    return owner === "user" ? setFrontmatterKeys(text, { [SUMMARY_TEXT_HASH_KEY]: SUMMARY_MANUAL }) : text;
  } catch {
    return text;
  }
}

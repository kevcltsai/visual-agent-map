import { readSummaryHashes, SUMMARY_MANUAL, SUMMARY_TEXT_HASH_KEY, summaryOwner } from "./detail-ai-hash";
import { readableNote } from "./moved-footnotes";
import { frontmatter, setFrontmatterKeys } from "./repository-frontmatter";
import { noteTitle, section } from "./repository-note-body";
import { readResearchMarks } from "./research-marks";

function summaryOf(path: string, text: string): { summary: string; users: boolean; marked: boolean } | null {
  const content = readableNote(text);
  const fm = frontmatter(content);
  if (!fm["agent-map-node"]) return null;
  const summary = section(content, "Current Summary") || (typeof fm.summary === "string" ? fm.summary : "");
  const hashes = readSummaryHashes(fm);
  const owner = summaryOwner({
    title: noteTitle(content, fm, path.slice(path.lastIndexOf("/") + 1).replace(/\.[^.]*$/, "")),
    summary,
    status: typeof fm.status === "string" ? fm.status : "",
    ...hashes,
    ...readResearchMarks(fm)
  });
  return { summary, users: owner === "user", marked: !!hashes.summaryTextHash };
}

/**
 * The text of a card with `manual` on a summary that is the user's, when only the program's other records show that it is: those go to the
 * map file, and should that not be reached the note alone still says so. `was` is the text before the write: a summary that was the user's
 * and stays as it is remains theirs, also when the write changes the records that showed it (a research that starts sets the status).
 */
export function withUsersSummary(path: string, text: string, was = ""): string {
  try {
    const now = summaryOf(path, text);
    if (!now || frontmatter(text.replace(/^\uFEFF/, ""))[SUMMARY_TEXT_HASH_KEY] === SUMMARY_MANUAL) return text;
    const before = !now.users && !now.marked && was ? summaryOf(path, was) : null;
    return now.users || (before?.users && before.summary === now.summary)
      ? setFrontmatterKeys(text, { [SUMMARY_TEXT_HASH_KEY]: SUMMARY_MANUAL })
      : text;
  } catch {
    return text;
  }
}

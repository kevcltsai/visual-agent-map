import { commonsFilePage, coverLinkOf } from "./book-pipeline/cover-block";
import { frontmatter, setFrontmatterKeys } from "./repository-frontmatter";

/**
 * The cover 全部研究深摘要 finds for a card: `cover: "[[file]]"`, its Wikimedia Commons file page and its credit (author and license).
 * It is shown in the preview only, never on the card (that is `topic-cover`). Pure: no I/O.
 */
export const CARD_COVER_KEY = "cover";
const SOURCE_KEY = "cover-source";
const CREDIT_KEY = "cover-credit";
const CREDIT_MAX = 160;

export interface CardCover {
  /** The vault path of the saved copy. */
  file: string;
  source: string;
  /** Author and license as the file page gives them; "" when it gives none. */
  credit: string;
}

/** The note with the cover; unchanged when it has a `cover` already (the user's, or one found before). */
export function withCardCover(content: string, cover: CardCover): string {
  if (Object.hasOwn(frontmatter(content), CARD_COVER_KEY) || !commonsFilePage(cover.source)) return content;
  const credit = cover.credit.replace(/\s+/g, " ").trim().slice(0, CREDIT_MAX);
  return setFrontmatterKeys(content, {
    [CARD_COVER_KEY]: `[[${coverLinkOf(cover.file)}]]`,
    [SOURCE_KEY]: cover.source,
    ...(credit ? { [CREDIT_KEY]: credit } : {})
  });
}
/** The note without this cover; unchanged when it shows another one by now. */
export const withoutCardCover = (content: string, cover: CardCover): string =>
  frontmatter(content)[CARD_COVER_KEY] === `[[${coverLinkOf(cover.file)}]]`
    ? setFrontmatterKeys(content, { [CARD_COVER_KEY]: null, [SOURCE_KEY]: null, [CREDIT_KEY]: null })
    : content;

/** The cover's link, page and credit from a note's frontmatter; undefined without a `cover` that is text. */
export function readCardCover(
  fm: Record<string, unknown> | null | undefined
): { link: unknown; source?: string; credit: string } | undefined {
  const link = fm?.[CARD_COVER_KEY];
  if (!link) return undefined;
  const source = typeof fm[SOURCE_KEY] === "string" ? commonsFilePage(fm[SOURCE_KEY]) : undefined;
  return {
    link,
    ...(source ? { source } : {}),
    credit: typeof fm[CREDIT_KEY] === "string" ? fm[CREDIT_KEY].slice(0, CREDIT_MAX) : ""
  };
}

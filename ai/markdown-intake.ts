import { guardInlineHtmlLinks } from "./markdown-blocks";
import { demoteUnparsableMermaid, neutralizeUnsafeMermaid, type MermaidSyntaxCheck } from "./mermaid-safety";
import { dedupeImageEmbeds, imageKeysIn } from "../core/image-keys";
import { writeTags } from "../core/note-tags";
import { dropPlaceholderPictures, type PictureCheck } from "../core/placeholder-pictures";
import { neutralizeAiMarkdown, topicLineEnds } from "./markdown-neutralize";

/**
 * The one door for AI-written Markdown on its way into a note or file: which cleanup steps run for each destination,
 * and in which order, is defined only here. Destinations without a parser check are `intakeAiMarkdown` (sync);
 * destinations that also need it are `intakeAiMarkdownChecked` (an await), so a caller keeps its stale checks and its
 * write free of an await it did not ask for.
 */
type AiMarkdownTarget =
  /**
   * guard -> drop the pictures that were only promised -> compose (sync business steps of the caller) -> drop again (what compose put back) ->
   * dedupe (images in `seenImages` and earlier in the text) -> disarm (nothing runs; web images and plain links stay).
   * `pictures: false`: the caller has its own picture rules (the book pipeline).
   */
  | {
      kind: "task-detail";
      seenImages?: Iterable<string>;
      compose?: (guarded: string) => string;
      pictures?: PictureCheck | false;
    }
  /** guard (frontmatter, inserted range [at, at + insertedLength)) -> dedupe (file, inserted range [at, length - tail)). */
  | { kind: "chat-file-edit"; at: number; insertedLength: number; tail: number };

type CheckedAiMarkdownTarget =
  /**
   * line ends -> guard -> drop the pictures that were only promised -> compose (sync business step of the caller: the research's
   * canonical Detail) -> dedupe -> neutralize -> disarm (nothing runs; web images and plain links stay) -> parser demote.
   */
  | { kind: "chat-topic-detail"; compose?: (guarded: string) => string; pictures?: PictureCheck }
  /** guard (frontmatter) -> dedupe (file) -> neutralize -> parser demote. */
  | { kind: "chat-new-file" }
  /** Only when the text mentions mermaid: neutralize -> parser demote; any other text is returned as it is. */
  | { kind: "selection-insert" };

/** The whole file with only the tags of [from, to) judged: the rest of it is the user's. */
function tagsWithin(text: string, from: number, to: number): string {
  if (to <= from) return text;
  const rest = `${text.slice(0, from)}${text.slice(to)}`;
  const [head, tail] = [text.slice(0, from), text.slice(to)];
  const whole = writeTags(text, "unsure", rest);
  return whole.startsWith(head) && whole.endsWith(tail) ? whole : text;
}

export function intakeAiMarkdown(text: string, target: AiMarkdownTarget): string {
  switch (target.kind) {
    case "task-detail": {
      const { pictures } = target;
      const real = (part: string): string => (pictures === false ? part : dropPlaceholderPictures(part, pictures));
      const guarded = real(guardInlineHtmlLinks(text));
      const composed = target.compose ? real(target.compose(guarded)) : guarded;
      const deduped = target.seenImages
        ? dedupeImageEmbeds(composed, { seen: target.seenImages })
        : dedupeImageEmbeds(composed);
      // Last: a step before may join lines (a dropped image line can put a backtick next to `= …`).
      return neutralizeAiMarkdown(deduped, { topicCard: true });
    }
    case "chat-file-edit": {
      const guarded = guardInlineHtmlLinks(text, {
        frontmatter: true,
        range: { start: target.at, end: target.at + target.insertedLength }
      });
      const deduped = dedupeImageEmbeds(guarded, {
        file: true,
        range: { start: target.at, end: guarded.length - target.tail }
      });
      return tagsWithin(deduped, target.at, deduped.length - target.tail);
    }
  }
}

export async function intakeAiMarkdownChecked(
  text: string,
  target: CheckedAiMarkdownTarget,
  check: MermaidSyntaxCheck | undefined
): Promise<string> {
  switch (target.kind) {
    case "chat-topic-detail": {
      const guarded = dropPlaceholderPictures(guardInlineHtmlLinks(topicLineEnds(text)), target.pictures);
      // Disarm after the mermaid cleanup (its `<br>` -> space can put a backtick next to `= …`); both read the same lines.
      return demoteUnparsableMermaid(
        neutralizeAiMarkdown(
          neutralizeUnsafeMermaid(dedupeImageEmbeds(target.compose ? target.compose(guarded) : guarded)),
          { topicCard: true }
        ),
        check
      );
    }
    case "chat-new-file":
      return writeTags(
        await demoteUnparsableMermaid(
          neutralizeUnsafeMermaid(dedupeImageEmbeds(guardInlineHtmlLinks(text, { frontmatter: true }), { file: true })),
          check
        ),
        "unsure"
      );
    case "selection-insert":
      return writeTags(
        /mermaid/i.test(text) ? await demoteUnparsableMermaid(neutralizeUnsafeMermaid(text), check) : text,
        "unsure"
      );
  }
}

const WIKI_PICTURE = /!\[\[([^\]|\n]{1,500})/g;
const INLINE_CODE = /`[^`\n]*`/g;
/** A tag that loads or runs something, or a query, made text by a zero-width space. */
const MADE_TEXT =
  /<\u200b(?:%|\/?(?:script|iframe|frame|object|embed|img|picture|source|video|audio|svg|style|link|form|input|button)(?=[\s/>]))|(?:`|<code\b[^>\n]*>)[\s>]*\u200b(?=\$?=)/gi;
/** The opening of a code block in any language but plain text and mermaid (which `mermaidLosses` counts). */
const CODE_LANGUAGE = /^[ \t>*+-]*(?:`{3,}|~{3,})(?!`|~)[ \t]*(?:\{[ \t]*)?(?!(?:text|mermaid)\b)[A-Za-z][^`\n]*$/gim;
const countOf = (text: string, pattern: RegExp): number => text.match(pattern)?.length ?? 0;
const picturesIn = (text: string): Set<string> => {
  const shown = text.replace(INLINE_CODE, "");
  return new Set([...imageKeysIn(shown), ...[...shown.matchAll(WIKI_PICTURE)].map(match => match[1].trim())]);
};

/**
 * What the checks above took from a text the AI wrote: how many pictures are not shown, and whether a code block or a tag became
 * plain text. `whole` is the file around an edit: a picture it already shows is not embedded twice.
 */
export function blockedParts(written: string, stored: string, whole = stored): { pictures: number; code: boolean } {
  const shown = picturesIn(whole);
  return {
    pictures: [...picturesIn(written)].filter(key => !shown.has(key)).length,
    code:
      countOf(stored, MADE_TEXT) > countOf(written, MADE_TEXT) ||
      countOf(stored, CODE_LANGUAGE) < countOf(written, CODE_LANGUAGE)
  };
}

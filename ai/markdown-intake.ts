import { guardInlineHtmlLinks } from "./markdown-blocks";
import { demoteUnparsableMermaid, neutralizeUnsafeMermaid, type MermaidSyntaxCheck } from "./mermaid-safety";
import { dedupeImageEmbeds } from "../core/image-keys";
import { neutralizeAiMarkdown, topicLineEnds } from "./markdown-neutralize";

/**
 * The one door for AI-written Markdown on its way into a note or file: which cleanup steps run for each destination,
 * and in which order, is defined only here. Destinations without a parser check are `intakeAiMarkdown` (sync);
 * destinations that also need it are `intakeAiMarkdownChecked` (an await), so a caller keeps its stale checks and its
 * write free of an await it did not ask for.
 */
type AiMarkdownTarget =
  /**
   * guard -> compose (sync business steps of the caller) -> dedupe (images in `seenImages` and earlier in the text) ->
   * disarm (nothing runs; web images and plain links stay).
   */
  | { kind: "task-detail"; seenImages?: Iterable<string>; compose?: (guarded: string) => string }
  /** guard (frontmatter, inserted range [at, at + insertedLength)) -> dedupe (file, inserted range [at, length - tail)). */
  | { kind: "chat-file-edit"; at: number; insertedLength: number; tail: number }
  /** neutralize. */
  | { kind: "argument-detail" };

type CheckedAiMarkdownTarget =
  /**
   * line ends -> guard -> compose (sync business step of the caller: the research's canonical Detail) -> dedupe ->
   * neutralize -> disarm (nothing runs; web images and plain links stay) -> parser demote.
   */
  | { kind: "chat-topic-detail"; compose?: (guarded: string) => string }
  /** guard (frontmatter) -> dedupe (file) -> neutralize -> parser demote. */
  | { kind: "chat-new-file" }
  /** Only when the text mentions mermaid: neutralize -> parser demote; any other text is returned as it is. */
  | { kind: "selection-insert" };

export function intakeAiMarkdown(text: string, target: AiMarkdownTarget): string {
  switch (target.kind) {
    case "task-detail": {
      const guarded = guardInlineHtmlLinks(text);
      const composed = target.compose ? target.compose(guarded) : guarded;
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
      return dedupeImageEmbeds(guarded, { file: true, range: { start: target.at, end: guarded.length - target.tail } });
    }
    case "argument-detail":
      return neutralizeUnsafeMermaid(text);
  }
}

export async function intakeAiMarkdownChecked(
  text: string,
  target: CheckedAiMarkdownTarget,
  check: MermaidSyntaxCheck | undefined
): Promise<string> {
  switch (target.kind) {
    case "chat-topic-detail":
      // Disarm after the mermaid cleanup (its `<br>` -> space can put a backtick next to `= …`); both read the same lines.
      return demoteUnparsableMermaid(
        neutralizeAiMarkdown(
          neutralizeUnsafeMermaid(
            dedupeImageEmbeds(
              target.compose
                ? target.compose(guardInlineHtmlLinks(topicLineEnds(text)))
                : guardInlineHtmlLinks(topicLineEnds(text))
            )
          ),
          { topicCard: true }
        ),
        check
      );
    case "chat-new-file":
      return demoteUnparsableMermaid(
        neutralizeUnsafeMermaid(dedupeImageEmbeds(guardInlineHtmlLinks(text, { frontmatter: true }), { file: true })),
        check
      );
    case "selection-insert":
      return /mermaid/i.test(text) ? await demoteUnparsableMermaid(neutralizeUnsafeMermaid(text), check) : text;
  }
}

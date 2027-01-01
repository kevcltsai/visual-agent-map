import { withoutEarlierText } from "./earlier-text";
import { withoutHiddenCallouts } from "./book-pipeline/note-sections";
import { contentHash } from "./content-hash";
import type { Note, NotePatch } from "./repository-note-types";

/**
 * Frontmatter `web-basis`: `"<kind> v1:<hex>"`, for a text with no web look-up of its own. The hash is that of Summary and Detail as the program
 * wrote them, so a later edit is seen also where no `detail-ai-hash` is kept (a merge by hand holds the user's words, and that hash would
 * let a research rewrite them). The record is never shared, exported or sent to an AI; a shared map
 * carries what the card shows of it (share-card-look.ts).
 *  cards   put together (integrated or merged) from cards that had all been looked up
 *  mixed   put together from cards of which at least one had not
 *  memory  a research that found nothing on the web
 */
export type WebBasisKind = "cards" | "mixed" | "memory";
export const WEB_BASIS_KEY = "web-basis";
const STORED = /^(cards|mixed|memory) v1:[0-9a-f]{14}$/;

type Text = Pick<Note, "summary" | "detail">;
/**
 * The words of a text: without the picture-book's hidden record and without the target of a link to a note, both of which the program or
 * Obsidian rewrites after the text was saved (the cards of a merge are moved, so a link between them changes; a card is renamed).
 */
function words(text: string): string {
  const own = text.includes("> [!") ? withoutHiddenCallouts(withoutEarlierText(text).split(/\r?\n/)).join("\n") : text;
  return own
    .replace(/\[\[[^\]|]*/g, "[[")
    .replace(/\]\((?!https?:)(?=[^)\s]*\))[^)\s]*\.md[^)\s]*\)/g, "]()")
    .replace(/(?:(?<!\s)\s+)?\n\s*/g, "\n")
    .trim();
}
const textHash = (note: Text): string => `v1:${contentHash(`${words(note.summary)}\n${words(note.detail)}`)}`;
const stamped = (kind: string, note: Text): string => `${kind} ${textHash(note)}`;

export function readWebBasis(fm: Record<string, unknown>): Pick<Note, "webBasis"> {
  const value = fm[WEB_BASIS_KEY];
  return typeof value === "string" && STORED.test(value) ? { webBasis: value } : {};
}

/** What the text now on the card was made from: "edited" when it is no longer the text the record is about, undefined with no record. */
export function webBasisNow(note: Text & Pick<Note, "webBasis">): WebBasisKind | "edited" | undefined {
  if (!note.webBasis) return undefined;
  const [kind, version] = note.webBasis.split(" ");
  return version === textHash(note) ? (kind as WebBasisKind) : "edited";
}

/** For a patch that rewrites a text whose record still holds, by a run with no look-up of its own: the same kind for the new text. */
export function keptWebBasis(note: Text & Pick<Note, "webBasis">): Pick<NotePatch, "webBasis"> {
  const kind = webBasisNow(note);
  return kind && kind !== "edited" ? { webBasis: kind } : {};
}

/**
 * Writes the record of a patch into `fm`. A kind is stamped with the saved text; a whole stored value (an undo) goes back as it was;
 * `null` removes it. A program step on the text (a chart, a proofread fix) or an AI summary of it carries a record that still held to the new text.
 */
export function patchWebBasis(
  fm: Record<string, unknown>,
  patch: NotePatch,
  before: () => Text,
  after: () => Text
): void {
  const { webBasis } = patch;
  if (webBasis === null) delete fm[WEB_BASIS_KEY];
  else if (webBasis) fm[WEB_BASIS_KEY] = STORED.test(webBasis) ? webBasis : stamped(webBasis, after());
  else if (patch.aiDetail === "follow-up" || (patch.aiDetail && patch.detail === undefined)) {
    const old = readWebBasis(fm).webBasis;
    const kind = old?.split(" ")[0];
    if (kind && old === stamped(kind, before())) fm[WEB_BASIS_KEY] = stamped(kind, after());
  }
}

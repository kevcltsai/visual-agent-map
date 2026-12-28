import { join, posix } from "node:path";
import type { App } from "obsidian";
import { authorOf, hasText, proofOf } from "../../core/note-export/author";
import { openQuestionsOf, withoutQuestions } from "../../core/open-questions";
import { PREVIEW_MANUAL } from "../../core/repository-note-body";
import { withoutEarlierText } from "../../core/user-words";
import { t } from "../../i18n";
import type { MapDocument, MapNode } from "../../map-model";
import { isPlaceholder, type Note } from "../../repository";
import { bodyParts, ownWords } from "./clean";
import { sameConclusion, type NoteWords } from "./compose";
import type { ExportSource } from "./session";
import type { ExportCard } from "./types";
import { cardStamp } from "../../core/card-vault";

export const noteWords = (): NoteWords => ({
  author: t("ui.note_export_prop_author"),
  proof: t("ui.note_export_prop_proof"),
  date: t("ui.note_export_prop_date"),
  authors: {
    ai: t("ui.note_export_author_ai"),
    edited: t("ui.note_export_author_edited"),
    user: t("ui.note_export_author_user"),
    unknown: t("ui.note_export_author_unknown")
  },
  authorUnknown: t("ui.note_export_author_unknown_long"),
  proofs: {
    matched: t("ui.note_export_proof_matched"),
    part: t("ui.note_export_proof_part"),
    unsourced: t("ui.note_export_proof_unsourced"),
    cards: t("ui.note_export_proof_cards"),
    unproofed: t("ui.note_export_proof_unproofed"),
    none: t("ui.note_export_proof_none")
  },
  comma: t("ui.note_export_comma"),
  colon: t("ui.note_export_colon"),
  brackets: text => t("ui.note_export_brackets_0", text),
  question: text => t("ui.note_export_question_0", text),
  beside: note => t("ui.note_export_beside_0", note),
  openHeading: t("ui.note_export_heading_open"),
  listHeading: t("ui.note_export_heading_below"),
  oldHeading: t("ui.note_export_heading_old"),
  index: map => t("ui.note_export_index_0", map),
  missing: file => t("ui.note_export_missing_0", file),
  titleOf: (card, map) => t("ui.note_export_name_0_1", card, map)
});

export function localDay(time: number | string | Date): string {
  const date = new Date(time);
  if (Number.isNaN(date.getTime())) return "";
  const two = (value: number): string => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** The question a prompt asks, up to its first question mark; "" for a prompt that asks none in a line of its own. */
export function questionOf(prompt: string, title: string): string {
  const asked = /^[^?？]*[?？]/.exec(prompt.trim())?.[0].replace(/\s+/g, " ") ?? "";
  return !asked || asked.length > 200 || asked === title.trim() ? "" : asked;
}

/** One card as an export reads it. `raw`: the whole text of its note; `updated`: when the note was last saved, where it says so. */
export function exportCard(
  node: Pick<MapNode, "id" | "parentId">,
  note: Note,
  raw: string,
  updated: unknown
): ExportCard {
  // The program fills an empty preview with the conclusion: that says nothing more.
  const preview = sameConclusion(note.previewSection ?? "", note.summary) ? "" : note.previewSection!;
  const detail = withoutEarlierText(note.detail);
  const written = hasText(detail) ? detail : hasText(preview) ? preview : "";
  const own = [
    ownWords(raw),
    written === detail && note.previewAutoHash === PREVIEW_MANUAL && hasText(preview) ? preview : ""
  ]
    .filter(Boolean)
    .join("\n\n");
  const more = hasText(own.replace(/!\[\[[^\]\n]*\]\]|!\[[^\]\n]*\]\([^)\n]*\)/g, ""));
  const whole = (detail: string): ExportCard["body"] =>
    bodyParts([detail, hasText(note.visualReferences) ? note.visualReferences : "", own].filter(Boolean).join("\n\n"));
  const author = authorOf(note, more);
  const date = note.researchRetrievedAt ?? (typeof updated === "string" ? updated : "");
  return {
    id: node.id,
    parentId: node.parentId,
    title: note.title,
    summary: isPlaceholder(note.summary) ? "" : note.summary.trim(),
    question: questionOf(note.prompt, note.title),
    author,
    ...(detail === note.detail ? {} : { earlier: true as const }),
    proof: proofOf(note, author, more),
    date: date ? localDay(date) : "",
    body: whole(written),
    settled: whole(withoutQuestions(written, () => true)),
    questions: openQuestionsOf(written)
  };
}

export interface MapToExport {
  app: App;
  map: MapDocument;
  notes: ReadonlyMap<string, Note>;
  /** The absolute path of the map's vault. */
  root: string;
  readText: (path: string) => Promise<string>;
}
/** Every card of the map, read once. A card that has no note file yet has what the map knows of it. */
export async function exportSource({ app, map, notes, root, readText }: MapToExport): Promise<ExportSource> {
  const nodes = map.nodes.filter(node => notes.has(node.id));
  const texts = await Promise.all(nodes.map(node => readText(node.path)));
  const byPath = new Map(nodes.map(node => [node.path, node.id]));
  const pathOf = new Map(nodes.map(node => [node.id, node.path]));
  const { metadataCache, vault } = app;
  // A map that keeps its own data writes no time in its notes: the file has one.
  const updatedAt = (path: string): unknown => {
    const written: unknown = metadataCache.getCache(path)?.frontmatter?.updated;
    const time = cardStamp(app, path) && vault.getFileByPath(path)?.stat.mtime;
    return written ?? (time ? new Date(time).toISOString() : undefined);
  };
  const find = (target: string, from: string): string | undefined => {
    const path = pathOf.get(from) ?? "";
    const near = posix.normalize(posix.join(posix.dirname(path), target));
    return metadataCache.getFirstLinkpathDest(target, path)?.path ?? vault.getFileByPath(near)?.path;
  };
  return {
    cards: nodes.map((node, at) => exportCard(node, notes.get(node.id)!, texts[at], updatedAt(node.path))),
    words: noteWords(),
    mapTitle: map.title,
    file: (ref, card) => {
      const path = find(ref, card);
      return path === undefined ? undefined : join(root, path);
    },
    cardAt: (target, from) => byPath.get(find(target, from) ?? ""),
    today: () => localDay(Date.now())
  };
}

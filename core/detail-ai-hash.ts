import type { UpdateMode } from "../ai/note-style-recipe";
import { NOTE_LANGUAGES, translate } from "../i18n";
import { contentHash } from "./content-hash";
import { isPlaceholder } from "./note-placeholder";

/** Frontmatter: the hash of the whole Detail as the AI last wrote it. Any other change to Detail leaves it, so it no longer matches. */
export const DETAIL_AI_HASH_KEY = "detail-ai-hash";
export const detailAiHash = (detail: string): string => `v1:${contentHash(detail)}`;
export const readDetailAiHash = (value: unknown): string =>
  typeof value === "string" && /^v1:[0-9a-f]{14}$/.test(value) ? value : "";

type DetailState = { detail: string; detailAiHash?: string };

export const matchesAiHash = (note: DetailState): boolean => note.detailAiHash === detailAiHash(note.detail);

/** True when Detail holds nothing of the user's: empty, only placeholders, or exactly what the AI last wrote. */
export const isPureAiDetail = (note: DetailState): boolean =>
  matchesAiHash(note) ||
  note.detail
    .split("\n")
    .map(line => line.trim())
    .every(
      line =>
        !line ||
        isPlaceholder(line) ||
        NOTE_LANGUAGES.some(language => translate(language, "note.no_new_information") === line)
    );

/** A planned run may merge only into a pure AI Detail; any other Detail stays as it is and gets the new findings on top. */
export const plannedUpdateMode = (
  mode: UpdateMode | undefined,
  planned: boolean,
  note: DetailState
): UpdateMode | undefined => (planned && (mode ?? "merge") === "merge" && !isPureAiDetail(note) ? "top" : mode);

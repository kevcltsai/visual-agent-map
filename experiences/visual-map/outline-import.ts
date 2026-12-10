import type { MapDocument, MapNode } from "../../map-model";
import type { Repository } from "../../repository";
import { arrangeMap } from "../../map-layout";
import { canonicalDetail } from "../../ai/result-utils";
import { standardTemplate, type DetailTemplate } from "../../ai/detail-templates";
import { noteLanguageOf, translate, translateNote, type ContentLanguage } from "../../i18n";

import { cleanOutlineSummary, type OutlineNode, type OutlineSource } from "./outline-parser";
import { errorMessage } from "../../core/error-message";

export * from "./outline-parser";

export interface OutlineCreateResult {
  mapPath: string;
  nodes: MapNode[];
  created: number;
  total: number;
  failure?: string;
}

function localDate(now: Date): string {
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** The outline root's import line, in the template's log section (or its first section when it has none). */
function outlineRootDetail(
  language: ContentLanguage,
  template: DetailTemplate,
  source: OutlineSource,
  now: Date
): string {
  // A file name is untrusted text: it is logged as plain words, with nothing that could form a link, embed or marker.
  const log =
    source && typeof source === "object"
      ? translateNote(
          language,
          "ui.outline_import_log_file",
          localDate(now),
          source.file.replace(/[[\]|<>`!\r\n]+/g, " ").trim()
        )
      : source
        ? translateNote(language, "ui.outline_import_log_source", localDate(now), source)
        : translateNote(language, "ui.outline_import_log", localDate(now));
  const heading = (template.sections.find(section => section.role === "log") ?? template.sections[0]).name;
  return canonicalDetail(`### ${heading}\n\n- ${log}`, noteLanguageOf(language), template);
}

/**
 * Creates one note per outline heading in `mapPath`'s topic folder, in outline order with parents by index; the
 * outline root hangs under `parentId` (null for a top-level topic). The first failure stops creation; every note
 * created so far is returned, with the failure, for the caller to keep or discard. Does not save the map.
 */
async function createOutlineNotes(
  repository: Repository,
  map: MapDocument,
  mapPath: string,
  model: string,
  nodes: OutlineNode[],
  rootDetail: string,
  parentId: string | null,
  manualModel = false
): Promise<{ created: MapNode[]; failure?: string }> {
  const created: MapNode[] = [];
  for (const node of nodes) {
    try {
      const top = node.parent === null;
      const note = await repository.createNote(
        node.title,
        model,
        map,
        mapPath,
        // A manual model marks only the top-level topic; its children inherit it and resolve to the same model.
        top && manualModel ? "manual" : top && parentId === null ? "workspace" : "inherited",
        // A topic created from an outline starts in web mode, the default (its first research, if any, is the short one).
        // A node's own note text, when the file had one, is its Detail as written; otherwise a root gets the import log.
        node.body
          ? { detail: node.body, researchMode: "research" }
          : top
            ? { detail: rootDetail, researchMode: "research" }
            : { researchMode: "research" }
      );
      // The summary goes through the same write as a chat card's (frontmatter, Current Summary and the preview together).
      note.parentId = top ? parentId : created[node.parent!].id;
      // Pushed first: if the summary write throws, the caller's rollback still finds (and removes) this note.
      created.push(note);
      const summary = cleanOutlineSummary(node.summary);
      if (summary) await repository.updateNote(note.path, { summary });
    } catch (error) {
      return { created, failure: errorMessage(error) };
    }
  }
  return { created };
}

/** Creates a new map from parsed outline nodes; never edits the source note or other maps. */
export async function createOutlineMap(
  repository: Repository,
  model: string,
  nodes: OutlineNode[],
  source: OutlineSource,
  now = new Date(),
  template?: DetailTemplate,
  manualModel = false
): Promise<OutlineCreateResult> {
  const language = repository.settings.language;
  const detailTemplate = template ?? standardTemplate(noteLanguageOf(language));
  if (!nodes.length) throw new Error(translate(language, "ui.outline_error_no_headings"));
  const mapPath = await repository.createMap(nodes[0].title, []);
  let map;
  try {
    map = await repository.readMap(mapPath);
  } catch (error) {
    // The map folder exists already; callers must not offer a retry that would create a second map.
    throw Object.assign(new Error(errorMessage(error)), { mapCreated: true });
  }
  const snapshot = JSON.stringify({ ...map, viewport: null });
  const rootDetail = outlineRootDetail(language, detailTemplate, source, now);
  const { created, failure } = await createOutlineNotes(
    repository,
    map,
    mapPath,
    model,
    nodes,
    rootDetail,
    null,
    manualModel
  );
  map.nodes = arrangeMap(created);
  try {
    await repository.saveMap(mapPath, map, {
      authorize: current => {
        if (JSON.stringify({ ...current, viewport: null }) !== snapshot)
          throw new Error(translate(language, "error.map_transaction_stale"));
      },
      preserveViewport: true
    });
  } catch (error) {
    const message = errorMessage(error);
    // The map folder and notes exist now; callers must not offer a retry that would create a second map.
    throw Object.assign(
      new Error(
        translate(
          language,
          "ui.outline_import_map_save_failed",
          `${message} (${created.map(node => node.path).join(", ")})`
        )
      ),
      { mapCreated: true }
    );
  }
  return { mapPath, nodes: map.nodes, created: created.length, total: nodes.length, ...(failure ? { failure } : {}) };
}

export interface OutlineAddResult {
  /** The created notes as map nodes (not yet in the map), outline root first. */
  created: MapNode[];
  total: number;
  failure?: string;
}

/**
 * Creates the outline's notes in an existing map's topic folder, its root under `parentId` (null for a new
 * top-level tree). The caller writes the returned nodes into the map. No style is recorded on a created topic or on the
 * map: a style chosen in the import window shapes only the root note's sections (the `template`) and the research.
 */
export async function addOutlineToMap(
  repository: Repository,
  map: MapDocument,
  mapPath: string,
  model: string,
  nodes: OutlineNode[],
  source: OutlineSource,
  parentId: string | null,
  template: DetailTemplate,
  now = new Date(),
  manualModel = false
): Promise<OutlineAddResult> {
  const language = repository.settings.language;
  if (!nodes.length) throw new Error(translate(language, "ui.outline_error_no_headings"));
  const rootDetail = outlineRootDetail(language, template, source, now);
  const { created, failure } = await createOutlineNotes(
    repository,
    map,
    mapPath,
    model,
    nodes,
    rootDetail,
    parentId,
    manualModel
  );
  return { created, total: nodes.length, ...(failure ? { failure } : {}) };
}

/** Quick explore's bounds: levels below the topic and topics in total. */
export const QUICK_OUTLINE_MAX_LEVELS = 6;
export const QUICK_OUTLINE_MAX_TOPICS = 30;

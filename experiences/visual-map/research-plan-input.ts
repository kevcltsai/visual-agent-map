import type { MapDocument } from "../../map-model";
import type { Note } from "../../core/repository-note-types";
import { isFinalQuestion } from "./question-plan";
import { isAiCard, type PromptNoteRef } from "./prompt-run";
import type { PlanNode } from "./subtree-plan";

export function isFinalQuestionOf(map: MapDocument | null, notes: ReadonlyMap<string, Note>, id: string): boolean {
  const note = notes.get(id);
  return (
    !!map &&
    map.bookPipeline === undefined &&
    isFinalQuestion(note && { ...note, aiCard: isAiCard(note) }, false) &&
    map.nodes.some(node => node.id === id && node.parentId === null)
  );
}

export function planNodesOf(map: MapDocument | null, notes: ReadonlyMap<string, Note>): PlanNode[] {
  return (map?.nodes ?? []).map(item => {
    const note = notes.get(item.id);
    return {
      id: item.id,
      parentId: item.parentId ?? null,
      title: note?.title ?? item.path,
      summary: note?.summary ?? "",
      researched: !!note && note.status !== "idea" && note.status !== "error",
      ...(note?.researchOverview ? { overview: true } : {})
    };
  });
}

export function promptNoteOf(notes: ReadonlyMap<string, Note>, id: string): PromptNoteRef | undefined {
  const note = notes.get(id);
  return note
    ? {
        prompt: note.prompt,
        ...(note.aiCard ? { aiCard: true } : {}),
        ...(note.aiLocked ? { aiLocked: true } : {})
      }
    : undefined;
}

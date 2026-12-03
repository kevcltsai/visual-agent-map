/**
 * AI cards and "run all": pure planning helpers (no Obsidian, no I/O).
 *
 * An AI card is a topic whose note has `ai-card: true` and a non-empty Prompt (a Prompt alone, as AI-expanded sub-topics carry,
 * is an ordinary card). "Run all" runs the AI cards of the map from the leaves to the root: a leaf runs the research (on the
 * web), a card with children runs the integration over its children's summaries. A locked AI card and its subtree do not run
 * (its own summary stands in). An ordinary card never runs and stops the chain (its children's results do not pass upward
 * through it, and their failure does not block its parent).
 */
import type { LivingSettlement } from "./living-node-execution";

/** "waiting": queued in this round, not reached yet. */
export type PromptRunStatus = "idle" | "waiting" | "running" | "done" | "blocked";

export interface PromptNodeRef {
  id: string;
  parentId?: string | null;
}
/** What the plan reads of a note; a note that is not loaded reads as `undefined`. */
export interface PromptNoteRef {
  prompt: string;
  aiCard?: boolean;
  aiLocked?: boolean;
}
export type PromptNoteOf = (id: string) => PromptNoteRef | undefined;

declare const __VAM_HIDE_AI_CARDS__: boolean | undefined;
/**
 * The AI card feature is hidden in the shipped build (owner 2026-12-03): no entry to make, set up or run one, and a saved
 * AI card draws as an ordinary card. Its note data is read and protected as before.
 * A build with VAM_SHOW_AI_CARDS=1 shows it again (the scripts/scenarios/kf-* runs need that).
 */
export const aiCardsHidden = (): boolean => typeof __VAM_HIDE_AI_CARDS__ !== "undefined" && __VAM_HIDE_AI_CARDS__;

export const isAiCard = (note: PromptNoteRef | undefined): boolean =>
  !!note && note.aiCard === true && (note.prompt ?? "").trim() !== "";

/** True when the map has an AI card: the toolbar button is enabled only then. */
export function hasAiCard(nodes: readonly PromptNodeRef[], noteOf: PromptNoteOf): boolean {
  return nodes.some(node => isAiCard(noteOf(node.id)));
}

/** An edge is drawn with an arrow at the parent's end when the parent is an AI card (it reads its children's summaries). */
export const isPromptEdge = (noteOf: PromptNoteOf, parentId: string): boolean =>
  !aiCardsHidden() && isAiCard(noteOf(parentId));

const SOURCE_LINE = /^[\s>]*(?:資料來源|资料来源|数据来源|sources?)\s*[:：]\s*(.*)$/i;
/**
 * The note links on the "資料來源：" line(s) of a Prompt (`[[A]]`, `[[A|alias]]`, `[[A#heading]]` give `A`). Only the line's
 * links count: a URL, a plain name or a link elsewhere in the Prompt is not a source here. Order kept, duplicates dropped.
 */
export function promptSourceLinks(prompt: string): string[] {
  const out: string[] = [];
  for (const line of prompt.split(/\r?\n/)) {
    const rest = SOURCE_LINE.exec(line)?.[1];
    if (rest === undefined) continue;
    for (const match of rest.matchAll(/\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g)) {
      const target = match[1].trim();
      if (target && !out.includes(target)) out.push(target);
    }
  }
  return out;
}

export interface PromptOutcome {
  /** Topics that ran and wrote: changed or no-change only, never reused. */
  done: number;
  /** Topics whose own run failed. */
  failed: number;
  /** Topics not run because a Prompt child failed or was stuck. */
  blocked: number;
  /** True when Stop (or closing the view) ended the batch early. */
  stopped: boolean;
  /** The no-change part of `done`. */
  noChange: number;
  /** Cancelled, or not reached in a stopped round. */
  cancelled: number;
  /** Not run in a round that was not stopped (a locked or trial card). */
  skipped: number;
  /** Already current: nothing ran. */
  reused: number;
}

export interface PromptRunEntry {
  status: PromptRunStatus;
  /** Why a topic is stuck (its own failure or the children that did not succeed). */
  reason?: string;
  /** This round's result for the card, and whether the round was stopped by then (a not-run card is then stopped). */
  settlement?: LivingSettlement;
  aborted?: boolean;
}
/** The run-all batch a view holds: live while `outcome` is unset, then the result until dismissed. */
export interface PromptBatchState {
  mapPath: string;
  controller: AbortController;
  total: number;
  /** Set once the round is planned: until then `total` is not known and no "n / N" shows. */
  planned?: boolean;
  /** Topics settled so far. */
  finished: number;
  /** The name of the topic running now. */
  current?: string;
  outcome?: PromptOutcome;
  /** This view stops following the shared run; the last view to leave cancels it. */
  leave?: () => void;
  /** Started by Run All (not Run Card): the toolbar's Run All button shows and stops this batch. */
  all?: boolean;
}

// ---- AI card records, status and question text ----------------------------------------------------------------------------
/** The card face: "pending" is a suggested card (never run, or nothing out of date to say), "stale" one that needs a rerun. */
export type AiCardStatus =
  "pending" | "waiting" | "running" | "stale" | "failed" | "blocked" | "stopped" | "skipped" | "done";

const LINK_ONLY = /^[\s、,，;；]*(?:\[\[[^\]]+\]\][\s、,，;；]*)+$/;
/**
 * Splits a Prompt into the question text and the notes of its 資料來源 line. Only a source line made of nothing but links is taken
 * out; any other line (a source line with plain words included) stays in the question, as every other "name: content" line does.
 */
export function splitPrompt(prompt: string): { question: string; sources: string[] } {
  const keep: string[] = [];
  const sources: string[] = [];
  for (const line of prompt.split(/\r?\n/)) {
    const rest = SOURCE_LINE.exec(line)?.[1];
    if (rest !== undefined && LINK_ONLY.test(rest)) {
      for (const link of promptSourceLinks(line)) if (!sources.includes(link)) sources.push(link);
    } else keep.push(line);
  }
  return { question: keep.join("\n").trim(), sources };
}
/** The Prompt text of an AI card: the question, then the 資料來源 line (its label and list separator come from the interface language; a Latin label takes the half-width colon) when there are notes. */
export function joinPrompt(question: string, sources: readonly string[], label: string, separator: string): string {
  const text = question.trim();
  if (!sources.length) return text;
  const line = `${label}${/^[ -~]*$/.test(label) ? ": " : "："}${sources.map(name => `[[${name}]]`).join(separator)}`;
  return text ? `${text}\n${line}` : line;
}
/** The name of a new AI card when the user left it blank: the question's first line, 20 characters at most, without trailing punctuation. */
export function aiCardTitle(question: string): string {
  const first = question.split(/\r?\n/).find(line => line.trim()) ?? "";
  return Array.from(first.trim())
    .slice(0, 20)
    .join("")
    .replace(/[\s\p{P}]+$/u, "");
}

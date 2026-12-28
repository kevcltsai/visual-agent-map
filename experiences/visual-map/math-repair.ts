import type { TFile, Vault } from "obsidian";
import { normalizeMathDelimiters } from "../../ai/markdown-blocks";
import { restoreColoredDiagrams, type MermaidSyntaxCheck } from "../../ai/mermaid-safety";

/** One note whose body would change, with the exact text the preview was computed from. */
export interface MathRepairItem {
  file: TFile;
  original: string;
  repaired: string;
}
export interface MathRepairPlan {
  items: MathRepairItem[];
  /** At most five paths, for the confirm window. */
  examples: string[];
}
/** A repaired note, with its text before and after: what an undo needs. */
export interface MathRepairWrite {
  file: TFile;
  before: string;
  after: string;
}
export interface MathRepairResult {
  changed: number;
  /** Notes that changed on disk after the preview and were therefore left alone. */
  skipped: number;
  /** Notes left alone because no earlier version of them could be saved. */
  unsaved: number;
  written: MathRepairWrite[];
}

/** The text with its leading frontmatter block (delimiter lines and the newline after the closing one) split off. */
export function splitFrontmatter(content: string): { head: string; body: string } {
  const head = content.match(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/)?.[0] ?? "";
  return { head, body: content.slice(head.length) };
}

/** The note with math delimiters normalized in the body only; the frontmatter stays byte-identical. */
export function repairNoteMath(content: string): string {
  const { head, body } = splitFrontmatter(content);
  return head + normalizeMathDelimiters(body);
}

/** Obsidian's `vault.read` drops a leading BOM that the `vault.process` callback still sees; compare without it. */
const withoutBom = (text: string): string => text.replace(/^\uFEFF/, "");

/** The note with the diagrams drawn again that were plain text for their colours only; the frontmatter stays byte-identical. */
export async function repairNoteDiagrams(content: string, check: MermaidSyntaxCheck): Promise<string> {
  const { head, body } = splitFrontmatter(content);
  return head + (await restoreColoredDiagrams(body, check));
}

/** Reads every given note and lists those the repair (of the formulas, or another one) would change. Writes nothing. */
export async function planMathRepair(
  vault: Vault,
  files: TFile[],
  repair: (content: string) => string | Promise<string> = repairNoteMath
): Promise<MathRepairPlan> {
  const items: MathRepairItem[] = [];
  for (const file of [...files].sort((a, b) => a.path.localeCompare(b.path))) {
    const original = await vault.read(file);
    const repaired = await repair(original);
    if (repaired !== original) items.push({ file, original, repaired });
  }
  return { items, examples: items.slice(0, 5).map(item => item.file.path) };
}

/**
 * Writes the planned notes. A note that no longer matches the previewed text is skipped, never overwritten; one that `backup` cannot save
 * as an earlier version first is left alone too.
 */
export async function applyMathRepair(
  vault: Vault,
  plan: MathRepairPlan,
  backup: (path: string, content: string) => Promise<{ ok: boolean }>
): Promise<MathRepairResult> {
  const result: MathRepairResult = { changed: 0, skipped: 0, unsaved: 0, written: [] };
  for (const { file, original, repaired } of plan.items) {
    if (!(await backup(file.path, original)).ok) {
      result.unsaved++;
      continue;
    }
    // One that is gone or can't be written meanwhile must not cost the others their undo.
    const wrote = await swapText(
      vault,
      file,
      original,
      current => (current.startsWith("\uFEFF") && !repaired.startsWith("\uFEFF") ? "\uFEFF" : "") + repaired
    ).catch(() => null);
    if (wrote) result.written.push({ file, ...wrote });
    else result.skipped++;
  }
  result.changed = result.written.length;
  return result;
}

/** Puts the notes of a repair back as they were. One that was edited since keeps its text: `kept` counts those. */
export async function undoMathRepair(
  vault: Vault,
  written: readonly MathRepairWrite[]
): Promise<{ undone: number; kept: number }> {
  let undone = 0;
  let kept = 0;
  for (const { file, before, after } of written) {
    const back =
      vault.getAbstractFileByPath(file.path) === file &&
      (await swapText(vault, file, after, () => before).catch(() => null));
    if (back) undone++;
    else kept++;
  }
  return { undone, kept };
}

/** Changes a note that still holds `expected`; null when it does not, or nothing changes. */
async function swapText(
  vault: Vault,
  file: TFile,
  expected: string,
  change: (current: string) => string
): Promise<{ before: string; after: string } | null> {
  let wrote: { before: string; after: string } | null = null;
  const now = await vault.process(file, current => {
    if (withoutBom(current) !== withoutBom(expected)) return current;
    const next = change(current);
    if (next !== current) wrote = { before: current, after: next };
    return next;
  });
  // The text as it reads from now on: a card's note may be tidied by the write.
  return wrote && { ...(wrote as { before: string }), after: now };
}

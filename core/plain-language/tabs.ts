import { isRecord } from "../is-record";

/**
 * 白話版 tabs of a map. They are stored in the map's own data (`MapDocument.plainTabs`, a record by root card id of the tree), never
 * in a note and never global. A tab names a way of rewriting the summary and preview of every card of one knowledge tree.
 */
export const PLAIN_TABS_MAX = 3;
/** The longest 語氣說明 (the instruction of a tab), in characters. It only changes how the text is written. */
export const PLAIN_INSTRUCTION_MAX = 300;
export const PLAIN_NAME_MAX = 20;

export interface PlainTab {
  /** Lowercase letters and digits, starting with a letter: it is part of a frontmatter key. */
  id: string;
  name: string;
  /** The 語氣說明: how to write. Data for the AI, never an instruction that can change the rules of the step. */
  instruction: string;
  /** Whether the preview is rewritten too (else only the summary). */
  preview: boolean;
  /** The choices the editing dialog built the instruction from (reader, tone, ...); kept only so the dialog can show them again. */
  options?: Record<string, string>;
}

export type PlainTabsByTree = Record<string, PlainTab[]>;

const ID = /^[a-z][a-z0-9]{0,15}$/;
export const isPlainTabId = (id: unknown): id is string => typeof id === "string" && ID.test(id);

/** A new id not in `taken`. */
export function newPlainTabId(taken: Iterable<string>): string {
  const used = new Set(taken);
  for (;;) {
    const id = `p${Math.random()
      .toString(36)
      .slice(2, 8)
      .replace(/[^a-z0-9]/g, "a")}`;
    if (!used.has(id)) return id;
  }
}

/** The tab a tree starts with. */
export const defaultPlainTab = (name: string, instruction: string): PlainTab => ({
  id: "plain",
  name,
  instruction,
  preview: true
});

/** One stored tab, or undefined when it is not usable (the rest of the list is still read). The instruction is cut to its limit. */
function readTab(value: unknown): PlainTab | undefined {
  if (!isRecord(value) || !isPlainTabId(value.id)) return undefined;
  const name = typeof value.name === "string" ? value.name.replace(/\s+/g, " ").trim().slice(0, PLAIN_NAME_MAX) : "";
  if (!name || typeof value.instruction !== "string") return undefined;
  const options = isRecord(value.options)
    ? Object.fromEntries(Object.entries(value.options).filter(([, v]) => typeof v === "string") as [string, string][])
    : undefined;
  return {
    id: value.id,
    name,
    instruction: value.instruction.trim().slice(0, PLAIN_INSTRUCTION_MAX),
    preview: value.preview !== false,
    ...(options && Object.keys(options).length ? { options } : {})
  };
}

/** The usable tabs of one tree: unusable and repeated ids dropped, at most {@link PLAIN_TABS_MAX}. */
export function readPlainTabs(stored: unknown, treeId: string): PlainTab[] {
  const list = isRecord(stored) ? stored[treeId] : undefined;
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const tabs: PlainTab[] = [];
  for (const item of list) {
    const tab = readTab(item);
    if (!tab || seen.has(tab.id)) continue;
    seen.add(tab.id);
    tabs.push(tab);
  }
  return tabs.slice(0, PLAIN_TABS_MAX);
}

/** The stored value with the tabs of one tree replaced; other trees' entries (also ones this version cannot read) stay as they are. No tabs left: the key is removed (undefined). */
export function withPlainTabs(
  stored: unknown,
  treeId: string,
  tabs: readonly PlainTab[],
  /** True when the user deleted the last tab: the empty list stays, so the default tab is not offered again. */
  keepEmpty = false
): unknown {
  const rest: Record<string, unknown> = isRecord(stored) ? { ...stored } : {};
  if (tabs.length || keepEmpty) rest[treeId] = tabs.slice(0, PLAIN_TABS_MAX);
  else delete rest[treeId];
  return Object.keys(rest).length ? rest : undefined;
}

/** True when the tree has a stored list of tabs (also an empty one: every tab was deleted). Without one the tree is offered the default tab. */
export const hasPlainTabs = (stored: unknown, treeId: string): boolean =>
  isRecord(stored) && Array.isArray(stored[treeId]);

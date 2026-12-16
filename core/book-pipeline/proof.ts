/**
 * The proofread verdict, decided by program, not by the model. The proofread judges the structure points of a chapter only (facts
 * belong to the independent AI proofread): the model returns one result per item, this module checks the list against the checklist
 * and decides which unmet items hold the chapter. It also keeps the stored record (appended to the research notes under a dedupe key,
 * reused when a run resumes). Pure: it never sees or changes the card's body.
 */
import { noteLanguageOf, translate, type ContentLanguage } from "../../i18n";
import type { ChecklistItem } from "./plan-text";
import { escapeMarkdownText, hashText, singleLine } from "./text";

export const PROOF_STATUSES = ["met", "unmet", "unverified"] as const;
export type ProofStatus = (typeof PROOF_STATUSES)[number];

export interface RawProofItem {
  id: string;
  status: ProofStatus;
  note: string;
}
export interface ProofItemResult {
  id: string;
  type: ChecklistItem["type"];
  status: ProofStatus;
  note: string;
  /** Empty for a structure point; a record stored while the proofread still checked facts may hold the pages it opened. */
  sources: string[];
}
export interface ProofResult {
  items: ProofItemResult[];
  /** `needs-review` only for a must-fix item ({@link isMustUnmet}); every other unmet item is a hint on a checked chapter. */
  aggregate: "checked" | "needs-review";
  /** Only in records stored while the proofread still checked facts: every fact item stayed "unverified". */
  factsUnverified?: boolean;
}

export type ProofFailureCode =
  | "unparsable"
  | "empty_list"
  | "missing_item"
  | "duplicate_item"
  | "unknown_item"
  /** No longer thrown; kept so old log lines and the reason map stay readable. */
  | "no_open_page"
  | "all_facts_unverified";
/** A whole-card failure (retry, three times, then needs-review). The message is the code only. */
export class ProofFailure extends Error {
  constructor(readonly code: ProofFailureCode) {
    super(code);
    this.name = "ProofFailure";
  }
}

/** By name, so it holds across module copies. */
export const isProofFailure = (error: unknown): error is ProofFailure =>
  !!error && typeof error === "object" && (error as { name?: unknown }).name === "ProofFailure";

/**
 * The one URL form a note may carry: https only, parsed by `new URL`, no credentials, no whitespace/control/`<>"`/backtick/
 * backslash in the text given, rebuilt from the URL object, with `()[]'` and a stray `%` percent-encoded so no Markdown
 * link or image can close or open around it. Undefined when it is not such a URL.
 */
export function safeHref(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  if (!text || text.length > 2000 || /[\s\p{Cc}<>"`\\]/u.test(text)) return undefined;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" || url.username || url.password || !url.hostname) return undefined;
  return url.href
    .replace(/%(?![0-9a-fA-F]{2})/g, "%25")
    .replace(/[()[\]']/g, ch => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
}

export function evaluateProof(raw: readonly RawProofItem[], checklist: readonly ChecklistItem[]): ProofResult {
  if (!checklist.length) throw new ProofFailure("empty_list");
  const known = new Set(checklist.map(item => item.id));
  const seen = new Set<string>();
  for (const item of raw) {
    if (!known.has(item.id)) throw new ProofFailure("unknown_item");
    if (seen.has(item.id)) throw new ProofFailure("duplicate_item");
    seen.add(item.id);
  }
  if (checklist.some(item => !seen.has(item.id))) throw new ProofFailure("missing_item");
  const items: ProofItemResult[] = checklist.map(entry => {
    const item = raw.find(candidate => candidate.id === entry.id) as RawProofItem;
    return { id: entry.id, type: entry.type, status: item.status, note: singleLine(item.note, 300), sources: [] };
  });
  return { items, aggregate: proofVerdict({ items }) };
}

/** The ids of the whole-book items the proofread adds to every chapter's checklist (`prose-checks.ts`). They never collide with a plan's `C1..Cn`. */
export const BOOK_CHECK_IDS = { names: "N1", voice: "V1", repeat: "R1", points: "P1" } as const;
const BOOK_IDS = new Set<string>(Object.values(BOOK_CHECK_IDS));
export const isBookCheckId = (id: string): boolean => BOOK_IDS.has(id);

/**
 * A must-fix item (owner 2026-12-05, book-flows): a false fact, or a planned heading the chapter leaves out. Every other unmet item
 * (the plan's other structure points, names, research voice, repetition) is a hint.
 */
export const isMustUnmet = (item: { id?: string; type: string; status: string }): boolean =>
  item.status === "unmet" && (item.type === "fact" || item.id === BOOK_CHECK_IDS.points);

/**
 * The one verdict reducer, for a new proof and a stored one alike (a cache hit is judged again): needs-review when a must-fix item is
 * unmet ({@link isMustUnmet}), when the stored proof already said needs-review or when the chapter text is empty; else checked.
 */
export function proofVerdict(
  result: {
    items: readonly { id?: string; type: string; status: string }[];
    aggregate?: string;
    factsUnverified?: boolean;
  },
  bodyEmpty = false
): "checked" | "needs-review" {
  if (bodyEmpty || result.aggregate === "needs-review") return "needs-review";
  if (result.items.some(isMustUnmet)) return "needs-review";
  return "checked";
}

export interface ProofKeyParts {
  runId: string;
  nodeId: string;
  revision: number;
  body: string;
  checklist: readonly ChecklistItem[];
}
/** `runId:card:revision:body hash:checklist hash`. */
export function proofKey(parts: ProofKeyParts): string {
  const list = hashText(JSON.stringify(parts.checklist.map(item => [item.id, item.type, item.text])));
  return `${parts.runId}:${parts.nodeId}:${parts.revision}:${hashText(parts.body)}:${list}`;
}

const RECORD = /^<!-- book-proof:v1 (\{.*\}) -->$/;
const escapeJson = (text: string): string => text.replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
const STATUS_WORDS: Record<ProofStatus, string> = { met: "達成", unmet: "未達成", unverified: "待查" };

/** The model ids a proof record keeps: the proofread model actually called and the author model of the card's last write (either may be unknown). */
export interface ProofModels {
  model?: string;
  authorModel?: string;
}
const safeModelId = (value: unknown): string =>
  typeof value === "string" ? value.replace(/[^A-Za-z0-9_.:/-]/g, "").slice(0, 60) : "";

/** Re-checked whenever a result is written: whatever it holds, the note only ever gets escaped text and inline-code https addresses. */
function cleanResult(result: ProofResult): ProofResult {
  return {
    aggregate: result.aggregate,
    ...(result.factsUnverified ? { factsUnverified: true } : {}),
    items: result.items.map(item => ({
      id: escapeMarkdownText(item.id, 20),
      type: item.type,
      status: item.status,
      note: escapeMarkdownText(item.note, 300),
      sources: item.sources.map(safeHref).filter((href): href is string => !!href)
    }))
  };
}

/** The proof line's label: 「已校」 only when the chapter has no unresolved issue (length, pictures); a clean proof beside one says so. */
const PROOF_LABEL_CHECKED = "已校";
const PROOF_LABEL_OPEN = "有問題要你看";
/**
 * A stored record's label made true for the chapter as it is now (the record itself is reused while its text is unchanged, so a
 * picture or length reason that came or went later changes only this word). Other labels (需人看, a failure) are left alone.
 */
export function relabelProofRecord(text: string, unresolved: boolean): string {
  const [from, to] = unresolved ? [PROOF_LABEL_CHECKED, PROOF_LABEL_OPEN] : [PROOF_LABEL_OPEN, PROOF_LABEL_CHECKED];
  return text.replace(new RegExp(`^(>? ?)校對（${from}）`, "m"), `$1校對（${to}）`);
}

/** The key under which an earlier version stored the partial record of a failed proof; still read for those notes. */
export const failedProofKey = (key: string): string => `${key}:failed`;

/**
 * The lines appended to the research notes for one proof: readable plain lines and one machine record. The only place the
 * note and sources are made safe (escaped text; https addresses as inline code, so nothing is clickable or loadable).
 * `models` (ids only) are kept in the machine line so a later reuse of the record can still say which model was called.
 */
export function composeProofRecord(
  key: string,
  result: ProofResult,
  models?: ProofModels,
  unresolved?: boolean
): string {
  const clean = cleanResult(result);
  const model = safeModelId(models?.model);
  const authorModel = safeModelId(models?.authorModel);
  const lines = [
    `校對（${clean.aggregate === "checked" ? (clean.factsUnverified ? "事實項目皆待查" : unresolved ? PROOF_LABEL_OPEN : PROOF_LABEL_CHECKED) : clean.factsUnverified ? "需人看；事實項目皆待查" : "需人看"}）`
  ];
  for (const item of clean.items)
    lines.push(
      `- ${item.id} ${STATUS_WORDS[item.status]}：${item.note}${item.sources.length ? `（開頁：${item.sources.map(href => `\`${href}\``).join(" ")}）` : ""}`
    );
  lines.push(
    `<!-- book-proof:v1 ${escapeJson(
      JSON.stringify({
        key,
        result: clean,
        ...(model ? { model } : {}),
        ...(authorModel ? { authorModel } : {})
      })
    )} -->`
  );
  return lines.join("\n");
}

/** The model ids stored in the record for `key` (empty fields when it holds none: a record from before they were kept), or undefined when there is no such record. */
export function findProofModels(notes: string, key: string): ProofModels | undefined {
  for (const line of notes.split(/\r?\n/)) {
    const m = RECORD.exec(line.trim());
    if (!m) continue;
    try {
      const data = JSON.parse(m[1]) as { key?: unknown; model?: unknown; authorModel?: unknown };
      if (data.key !== key) continue;
      const model = safeModelId(data.model);
      const authorModel = safeModelId(data.authorModel);
      return { ...(model ? { model } : {}), ...(authorModel ? { authorModel } : {}) };
    } catch {
      // a damaged record is just not found
    }
  }
  return undefined;
}

/** The stored result for `key` in a notes text, or undefined. */
export function findProofRecord(notes: string, key: string): ProofResult | undefined {
  for (const line of notes.split(/\r?\n/)) {
    const m = RECORD.exec(line.trim());
    if (!m) continue;
    try {
      const data = JSON.parse(m[1]) as { key?: unknown; result?: ProofResult };
      if (data.key === key && data.result && Array.isArray(data.result.items)) return data.result;
    } catch {
      // a damaged record is just not found
    }
  }
  return undefined;
}

/** Appends a proof once: the same key already stored leaves the text exactly as it is (`appended: false`). */
export function appendProofRecord(
  notes: string,
  key: string,
  result: ProofResult
): { text: string; appended: boolean } {
  if (findProofRecord(notes, key)) return { text: notes, appended: false };
  const entry = composeProofRecord(key, result);
  const base = notes.replace(/\s+$/, "");
  return { text: base ? `${base}\n\n${entry}\n` : `${entry}\n`, appended: true };
}

/** The heading of the card's proof-result section in `language`. */
export const proofSectionHeading = (language: ContentLanguage): string =>
  translate(noteLanguageOf(language), "detail.book_proof_heading");

/**
 * The body of the card's "proofread result" section (one `- ` line per item, then the two model lines; or one failure line and no model).
 * Item notes are shown only when the item is not met; `modelLabel` turns a stored model id into its display name (an id with none is shown as it is).
 */
export function composeProofSection(
  language: ContentLanguage,
  outcome: { result: ProofResult } | { failure: string },
  models: ProofModels,
  modelLabel: (id: string) => string = id => id,
  imageLine?: string
): string {
  const note = noteLanguageOf(language);
  if ("failure" in outcome)
    return `- ${translate(note, "detail.book_proof_failed_0", escapeMarkdownText(outcome.failure, 60) || "failed")}`;
  const colon = /^zh/i.test(language) ? "：" : ": ";
  const words: Record<ProofStatus, string> = {
    met: translate(note, "detail.book_proof_met"),
    unmet: translate(note, "detail.book_proof_unmet"),
    unverified: translate(note, "detail.book_proof_unverified")
  };
  const lines = cleanResult(outcome.result).items.map(
    item => `- ${item.id} ${words[item.status]}${item.status !== "met" && item.note ? `${colon}${item.note}` : ""}`
  );
  const shown = (id: string | undefined): string =>
    safeModelId(id)
      ? escapeMarkdownText(modelLabel(safeModelId(id)), 80)
      : translate(note, "detail.book_model_unrecorded");
  if (imageLine) lines.push(`- ${imageLine}`);
  lines.push(`- ${translate(note, "detail.book_proof_author_model_0", shown(models.authorModel))}`);
  lines.push(`- ${translate(note, "detail.book_proof_proof_model_0", shown(models.model))}`);
  return lines.join("\n");
}

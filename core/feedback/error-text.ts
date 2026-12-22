import { en, type TranslationKey } from "../../i18n/en";
import { t, translate } from "../../i18n";
import { classifyProviderError } from "../../ai/provider-error";
import { READER_LANGUAGE } from "./message";

/** Keys whose texts are failures VAM words itself. */
const FAILURE_KEY =
  /^(?:error|log)\.|^ui\..*(?:fail|error|cannot|could_not|not_found|unavailable|missing|exit_code|timed_out|timeout|not_ready)/;
/** Shorter fixed text ("Codex", a colon) says nothing about which message it was. */
const MIN_FIXED = 6;
const CODES = /\b(?:E[A-Z]{4,14}|HTTP [45]\d\d|(?:exit code|status) \d{1,3})\b/g;
/** Only these: any other capital-letter word could come from a note. */
const SYSTEM_CODES = new Set([
  "EACCES",
  "EPERM",
  "ENOENT",
  "EEXIST",
  "EBUSY",
  "ENOSPC",
  "EMFILE",
  "EPIPE",
  "EROFS",
  "ENOTEMPTY",
  "ENOTDIR",
  "EISDIR",
  "ENAMETOOLONG",
  "ETIMEDOUT",
  "ECONNRESET",
  "ECONNREFUSED",
  "ENOTFOUND"
]);

/** `template` as its fixed pieces, when `message` holds all of them in order. */
function matches(message: string, pieces: readonly string[]): boolean {
  let at = 0;
  for (const piece of pieces) {
    const found = message.indexOf(piece, at);
    if (found < 0) return false;
    at = found + piece.length;
  }
  return true;
}

/** Failures of the JavaScript engine: the fixed part of the message says what went wrong, the rest can quote anything. */
const ENGINE = [
  /Cannot (?:read|set) properties of (?:undefined|null)/,
  /is not (?:a function|iterable|defined|a constructor|valid JSON)/,
  /Cannot access '[^']*' before initialization/,
  /Maximum call stack size exceeded/,
  /Invalid (?:array length|time value|regular expression)/,
  /Unexpected (?:end of JSON input|token)/,
  /Failed to (?:fetch|execute)/,
  /The operation was aborted/
];
const quotesNothing = (text: string): string => text.replace(/'[^']*'/g, "…");

/** VAM's own message that `raw` (in the interface language) was made from: the longest wording that fits. */
function messageKey(raw: string): TranslationKey | null {
  let best: TranslationKey | null = null;
  let bestFixed = MIN_FIXED - 1;
  for (const key of Object.keys(en) as TranslationKey[]) {
    if (!FAILURE_KEY.test(key)) continue;
    const pieces = t(key)
      .split(/\{\d+\}/)
      .filter(piece => piece.trim());
    const fixed = pieces.join("").length;
    if (fixed <= bestFixed || !matches(raw, pieces)) continue;
    best = key;
    bestFixed = fixed;
  }
  return best;
}

/** The reader's wording of `key`. An inserted value is shown only where it is a short number (an exit code, a count). */
function worded(raw: string, key: TranslationKey): string {
  const escaped = t(key)
    .split(/\{\d+\}/)
    .map(piece => piece.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const slots = [...t(key).matchAll(/\{(\d+)\}/g)].map(match => match[1]);
  const values = new RegExp(escaped.join("(.*?)") + "$", "s").exec(raw)?.slice(1) ?? [];
  const shown = new Map(slots.map((slot, index) => [slot, values[index] ?? ""]));
  return translate(READER_LANGUAGE, key).replace(/\{(\d+)\}/g, (_, slot: string) => {
    const value = shown.get(slot) ?? "";
    return /^-?\d{1,4}$/.test(value) ? value : "…";
  });
}

/**
 * An error message in a form that is safe to send. Errors can quote a note, a file path or an AI reply, so nothing is copied
 * out of `raw`: the result is VAM's own wording of the message it recognizes with its key, every inserted value shown as
 * "…", plus engine messages, provider reasons and system error codes from fixed lists. The rest is described, not quoted.
 */
export const describeError = (raw: string): string =>
  recognizedError(raw) || `(unrecognized message, ${raw.length} characters, not included)`;

/** The same, but empty when nothing in `raw` is recognized. */
export function recognizedError(raw: string): string {
  const key = messageKey(raw);
  const engine = ENGINE.flatMap(pattern => pattern.exec(raw)?.slice(0, 1) ?? []).map(quotesNothing);
  const kind = classifyProviderError(raw);
  const codes = [...new Set(raw.match(CODES) ?? [])].filter(code => /\d/.test(code) || SYSTEM_CODES.has(code));
  const known = [
    ...(key ? [`${key}: ${worded(raw, key)}`] : []),
    ...engine,
    ...(kind ? [`provider: ${kind}`] : []),
    ...codes
  ];
  return known.join(" | ");
}

const FRAME = /^\s*at (?:(.*?) \()?(.*?):(\d+):(\d+)\)?$/;
/** Names from code; a name built from a note's text could hold anything else. */
const CODE_NAME = /^(?:async |new )*[\w$.<>#]+(?: \[as [\w$]+\])?$/;
function fileOf(place: string): string {
  if (/(?:^|[/:])visual-agent-map(?:$|[/:])/.test(place)) return "VAM";
  if (/^node:/.test(place)) return "node";
  if (/(?:^|\/)app\.js$/.test(place)) return "Obsidian";
  return "other";
}
/** The calls that led to an error, as names and positions in the code; the message and all file paths are left out. */
export function safeStack(stack: string): string[] {
  return stack.split("\n").flatMap(text => {
    const frame = FRAME.exec(text);
    if (!frame) return [];
    const [, name = "", place, row, column] = frame;
    return [`    at ${CODE_NAME.test(name) ? name : "…"} (${fileOf(place)}:${row}:${column})`];
  });
}

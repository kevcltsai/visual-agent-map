// Extracts the `summary` and `detail` string values from the incomplete JSON text of a StructuredOutput tool call
// (the accumulated input_json_delta.partial_json). Pure: no Obsidian imports, never throws.
export interface PartialFields {
  summary?: string;
  summaryComplete: boolean;
  detail?: string;
  detailComplete: boolean;
}

interface Decoded {
  value: string;
  end: number;
  complete: boolean;
}

const isHex = (text: string) => /^[0-9a-fA-F]{4}$/.test(text);
const isHigh = (code: number) => code >= 0xd800 && code <= 0xdbff;
const isLow = (code: number) => code >= 0xdc00 && code <= 0xdfff;
const SIMPLE: Record<string, string> = { '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };

// `start` is the index just after the opening quote. An incomplete trailing escape (or a high surrogate whose partner has not arrived) is dropped.
function decodeString(buffer: string, start: number): Decoded {
  let value = "";
  let i = start;
  while (i < buffer.length) {
    const char = buffer[i];
    if (char === '"') return { value, end: i + 1, complete: true };
    if (char !== "\\") {
      value += char;
      i++;
      continue;
    }
    if (i + 1 >= buffer.length) break;
    const next = buffer[i + 1];
    if (next === "u") {
      const hex = buffer.slice(i + 2, i + 6);
      if (hex.length < 4 || !isHex(hex)) {
        if (hex.length < 4 && /^[0-9a-fA-F]*$/.test(hex)) break;
        value += "u";
        i += 2;
        continue;
      }
      const code = parseInt(hex, 16);
      if (isHigh(code)) {
        const rest = buffer.slice(i + 6, i + 12);
        if (rest.length < 6) {
          if ("\\u".startsWith(rest.slice(0, 2)) && /^[0-9a-fA-F]*$/.test(rest.slice(2))) break;
          value += String.fromCharCode(code);
          i += 6;
          continue;
        }
        if (rest.startsWith("\\u") && isHex(rest.slice(2)) && isLow(parseInt(rest.slice(2), 16))) {
          value += String.fromCharCode(code, parseInt(rest.slice(2), 16));
          i += 12;
          continue;
        }
      }
      value += String.fromCharCode(code);
      i += 6;
      continue;
    }
    value += next in SIMPLE ? SIMPLE[next] : next;
    i += 2;
  }
  return { value, end: buffer.length, complete: false };
}

// Skips one JSON value starting at i; returns the index after it, or -1 when the buffer ends inside it.
function skipValue(buffer: string, start: number): number {
  let i = start;
  let depth = 0;
  while (i < buffer.length) {
    const char = buffer[i];
    if (char === '"') {
      i++;
      while (i < buffer.length && buffer[i] !== '"') i += buffer[i] === "\\" ? 2 : 1;
      if (i >= buffer.length) return -1;
      i++;
      if (depth === 0) return i;
      continue;
    }
    if (char === "{" || char === "[") depth++;
    else if (char === "}" || char === "]") {
      if (depth === 0) return i;
      depth--;
      if (depth === 0) return i + 1;
    } else if (depth === 0 && char === ",") return i;
    i++;
  }
  return -1;
}

const skipSpace = (buffer: string, from: number) => {
  let i = from;
  while (i < buffer.length && /\s/.test(buffer[i])) i++;
  return i;
};

// The requested top-level string fields of an incomplete JSON object, decoded so far. Stops at the first unfinished string, or once every
// requested key is complete; a key that appears twice counts at its first complete occurrence. Never throws.
export function partialStringFields<K extends string>(
  buffer: string,
  keys: readonly K[]
): Partial<Record<K, { value: string; complete: boolean }>> {
  const out: Partial<Record<K, { value: string; complete: boolean }>> = {};
  try {
    if (typeof buffer !== "string") return out;
    let i = skipSpace(buffer, 0);
    if (buffer[i] !== "{") return out;
    i++;
    let pending = new Set<string>(keys).size;
    while (i < buffer.length && pending > 0) {
      i = skipSpace(buffer, i);
      if (buffer[i] === ",") {
        i = skipSpace(buffer, i + 1);
      }
      if (i >= buffer.length || buffer[i] !== '"') break;
      const key = decodeString(buffer, i + 1);
      if (!key.complete) break;
      i = skipSpace(buffer, key.end);
      if (buffer[i] !== ":") break;
      i = skipSpace(buffer, i + 1);
      if (i >= buffer.length) break;
      const wanted = (keys as readonly string[]).includes(key.value) && !(out as Record<string, unknown>)[key.value];
      if (wanted && buffer[i] === '"') {
        const text = decodeString(buffer, i + 1);
        (out as Record<string, { value: string; complete: boolean }>)[key.value] = {
          value: text.value,
          complete: text.complete
        };
        if (!text.complete) break;
        pending--;
        i = text.end;
        continue;
      }
      const end = skipValue(buffer, i);
      if (end < 0) break;
      i = end;
    }
  } catch {
    /* partial text must never throw */
  }
  return out;
}

/**
 * Reads the objects of one top-level array while the JSON around them is still being written. Feed it the whole text so far: it goes
 * on from the last finished object, and starts over when the text is another one (a new attempt). Never throws.
 */
export class PartialItems {
  private seen = "";
  private at = -1;
  private items: unknown[] = [];
  constructor(private readonly key: string) {}

  /** The finished objects or strings in writing order, the text of the one being written ("" between two), and whether the array is closed. */
  read(buffer: string): { items: readonly unknown[]; open: string; ended: boolean } {
    if (!buffer.startsWith(this.seen)) {
      this.at = -1;
      this.items = [];
    }
    this.seen = buffer;
    if (this.at < 0) this.at = this.arrayStart(buffer);
    if (this.at < 0) return { items: this.items, open: "", ended: false };
    for (;;) {
      let i = skipSpace(buffer, this.at);
      if (buffer[i] === ",") i = skipSpace(buffer, i + 1);
      if (buffer[i] !== "{" && buffer[i] !== '"') return { items: this.items, open: "", ended: buffer[i] === "]" };
      const end = skipValue(buffer, i);
      if (end < 0) return { items: this.items, open: buffer.slice(i), ended: false };
      try {
        this.items = [...this.items, JSON.parse(buffer.slice(i, end))];
      } catch {
        /* a broken object is left out; the final parse judges the whole reply */
      }
      this.at = end;
    }
  }

  /** The index after the `[` of the wanted array, or -1 while it has not been written. */
  private arrayStart(buffer: string): number {
    let i = skipSpace(buffer, 0);
    if (buffer[i] !== "{") return -1;
    i++;
    while (i < buffer.length) {
      i = skipSpace(buffer, i);
      if (buffer[i] === ",") i = skipSpace(buffer, i + 1);
      if (buffer[i] !== '"') return -1;
      const key = decodeString(buffer, i + 1);
      if (!key.complete) return -1;
      i = skipSpace(buffer, key.end);
      if (buffer[i] !== ":") return -1;
      i = skipSpace(buffer, i + 1);
      if (key.value === this.key) return buffer[i] === "[" ? i + 1 : -1;
      i = skipValue(buffer, i);
      if (i < 0) return -1;
    }
    return -1;
  }
}

export function partialFields(buffer: string): PartialFields {
  const { summary, detail } = partialStringFields(buffer, ["summary", "detail"] as const);
  const out: PartialFields = { summaryComplete: summary?.complete ?? false, detailComplete: detail?.complete ?? false };
  if (summary) out.summary = summary.value;
  if (detail) out.detail = detail.value;
  return out;
}

// Accumulates one StructuredOutput tool call. A later tool_use replaces the earlier one (start), and an is_error result retracts it (reject).
export class StructuredPreview {
  private buffer = "";
  private fields: PartialFields = partialFields("");
  start(): void {
    this.buffer = "";
    this.fields = partialFields("");
  }
  append(delta: string): void {
    this.buffer += delta;
    this.fields = partialFields(this.buffer);
  }
  snapshot(): PartialFields {
    return { ...this.fields };
  }
  reject(): void {
    this.start();
  }
}

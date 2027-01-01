import type { MapDocument } from "../../map-model";
import type { SharePayload } from "./share-format";

/** Last gate before writing a share file: any forbidden string in the final HTML blocks the export (fail closed). */
export type LeakCategory =
  | "vault-path"
  | "vault-folder"
  | "external-path"
  | "map-folder"
  | "note-path"
  | "wikilink"
  | "app-url"
  | "obsidian-url"
  | "file-url"
  | "internal-field"
  | "model-name";
export interface ForbiddenString {
  category: LeakCategory;
  value: string;
}
/** Category and offset only, never the matched text. (leakExcerpt shows the text around a hit in the share dialog, on request; it never goes into the file or a log.) */
export interface LeakHit {
  category: LeakCategory;
  index: number;
}
export interface ShareVaultInfo {
  /** Absolute filesystem path of the vault, when the adapter exposes one. */
  vaultPath?: string;
  /** Informational only: a vault name alone is not a path and is no longer scanned (D-2026-10-107). */
  vaultName?: string;
  /** Vault-relative folder that holds the map. */
  mapFolder: string;
  /** Root paths (as typed and real) of this map's external data folders; they live only on this device. */
  externalPaths?: readonly string[];
  /** Vault-relative folders VAM keeps its own files in (workspace, mind maps, note styles and their backups): a path under one names vault internals. */
  internalFolders?: readonly string[];
}

export const INTERNAL_FIELD_NAMES = [
  "agent-map-references",
  "source-notes",
  "relevance-tier",
  "relevance-reason",
  "relevance-manual",
  "relevance-goal",
  "relevance-level",
  "relevance-context",
  "map-sources",
  "content-language",
  "living-node-refs",
  "living-node-region-hash",
  "living-node-ownership",
  "living-node-last-execution",
  "living-node-generation",
  "living-node-receipts",
  "living-node-input-revision",
  "living-node-success-knowledge",
  "living-node-last-attempt",
  "living-node-last-successful-check",
  "living-node-last-content-change",
  "living-node-last-change",
  "living-node-outcome",
  "living-node-reason",
  "living-node-reason-code"
] as const;

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
  lsqb: "[",
  lbrack: "[",
  rsqb: "]",
  rbrack: "]",
  sol: "/",
  colon: ":"
};

/**
 * Text as a reader sees it: named (the common ones and the brackets), decimal and hex character references turned into
 * characters. A numeric reference without its `;` counts too, as a browser reads `&#91` as `[`.
 */
export function decodeHtmlEntities(text: string): string {
  return text.replace(
    /&(?:#(\d+);?|#[xX]([0-9a-fA-F]+);?|([A-Za-z]+);)/g,
    (original, dec?: string, hex?: string, name?: string) => {
      if (name) return NAMED_ENTITIES[name] ?? original;
      const code = dec ? Number(dec) : parseInt(hex ?? "", 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : original;
    }
  );
}

/**
 * Whether the `[[` at `index` can be link text. Obsidian link targets cannot hold `[` or `]`, so only a matrix row
 * is let through: a single `]` that, after spaces, is followed by `,`, `;` or `[`, as in `[[2,0],[0,1]]` or
 * `[[1, 2]; [3, 4]]`. Everything else counts: `]]`, a cut-off `[[` (tag, line end, end of text), any other `[` or
 * `]`. A `[[[` is decided by the `[[` one place on.
 */
export function isWikilinkStart(text: string, index: number): boolean {
  if (text[index + 2] === "[") return false;
  for (let i = index + 2; i < text.length; i++) {
    const char = text[i];
    if (char === "[" || char === "<" || char === "\n" || char === "\r") return true;
    if (char === "]") {
      let next = i + 1;
      while (text[next] === " ") next++;
      return !(text[next] === "," || text[next] === ";" || text[next] === "[");
    }
  }
  return true;
}

function occurrences(text: string, category: LeakCategory, value: string, hits: LeakHit[]): void {
  // Link text is looked for at every position, so `[[[x]]]` still finds the `[[x]]` inside.
  const wikilink = category === "wikilink" && value === "[[";
  let from = 0;
  for (;;) {
    const index = text.indexOf(value, from);
    if (index < 0) break;
    if (!wikilink || isWikilinkStart(text, index)) hits.push({ category, index });
    from = index + (wikilink ? 1 : value.length);
  }
}

/** The text as a reader sees it; decoding is the costly part of a scan, so one text is decoded once for all values. */
const readerText = (html: string): string => (html.includes("&") ? decodeHtmlEntities(html) : html);

export function scanForLeaks(html: string, forbidden: readonly ForbiddenString[]): LeakHit[] {
  return scanDecoded(html, readerText(html), forbidden);
}

function scanDecoded(html: string, decoded: string, forbidden: readonly ForbiddenString[]): LeakHit[] {
  const hits: LeakHit[] = [];
  // Every value is also looked for in the text as a reader sees it: a path with `&` is `&amp;` in HTML, and `&#91;&#91;x]]` shows as `[[x]]`.
  for (const { category, value } of forbidden) {
    if (!value) continue;
    occurrences(html, category, value, hits);
    if (decoded !== html) occurrences(decoded, category, value, hits);
  }
  return hits.sort((a, b) => a.index - b.index);
}

export function forbiddenStringsFor(
  vault: ShareVaultInfo,
  map: Pick<MapDocument, "nodes">,
  notes: readonly { model?: string }[] = []
): ForbiddenString[] {
  const list: ForbiddenString[] = [];
  const add = (category: LeakCategory, value: string | undefined): void => {
    const text = value?.trim();
    if (text) list.push({ category, value: text });
  };
  add("vault-path", vault.vaultPath);
  // As a folder (`Agent Workspace/`): the bare name alone is ordinary text; a path under it is not.
  for (const folder of vault.internalFolders ?? []) {
    const name = folder.trim().replace(/^\/+|(?<!\/)\/+$/g, "");
    if (name) add("vault-folder", `${name}/`);
  }
  for (const external of vault.externalPaths ?? []) add("external-path", external);
  add("map-folder", vault.mapFolder);
  for (const node of map.nodes) add("note-path", node.path);
  add("wikilink", "[[");
  add("app-url", "app://");
  add("obsidian-url", "obsidian://");
  add("file-url", "file://");
  for (const name of INTERNAL_FIELD_NAMES) add("internal-field", name);
  for (const note of notes) add("model-name", note.model);
  const seen = new Set<string>();
  return list.filter(item => {
    const key = `${item.category}\0${item.value}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Removes `<pre>…</pre>` and `<code>…</code>` contents (any case, any attributes). Unclosed or mismatched tags stay as text. */
export function stripHtmlCode(html: string): string {
  return html.replace(
    /<(pre|code)(?=[\s>/])(?<!<\1(?=[\s>/])(?:(?!<\/(?:pre|code)\s*>)[\s\S])*?<\1)[^>]*>[\s\S]*?<\/\1\s*>/gi,
    " "
  );
}

/** The fields that hold a note as HTML: the note itself and the preview beside its card. */
const isNoteHtml = (key: string): boolean => key === "detailHtml" || key === "previewHtml";

/**
 * Scans the payload field by field. Only the wikilink category ignores code (`detailHtml` and `previewHtml` code and pre contents);
 * every other category looks at the full text of every string field, code included. The payload carries no Markdown
 * (D-2026-10-110), so no Markdown code heuristic is involved here; the real link check is the DOM gate in the exporter.
 */
export function scanPayloadForLeaks(payload: SharePayload, forbidden: readonly ForbiddenString[]): LeakHit[] {
  const hits: LeakHit[] = [];
  const scanText = (text: string, codeFree: string): void => {
    const decoded = readerText(text);
    const codeFreeDecoded = codeFree === text ? decoded : readerText(codeFree);
    for (const item of forbidden) {
      const found =
        item.category === "wikilink"
          ? scanDecoded(codeFree, codeFreeDecoded, [item])
          : scanDecoded(text, decoded, [item]);
      hits.push(...found);
    }
  };
  const visit = (value: unknown, key: string): void => {
    if (typeof value === "string") {
      const codeFree = isNoteHtml(key) ? stripHtmlCode(value) : value;
      scanText(value, codeFree);
    } else if (Array.isArray(value)) for (const item of value) visit(item, key);
    else if (value && typeof value === "object")
      for (const [name, item] of Object.entries(value)) {
        scanText(name, name);
        visit(item, name);
      }
  };
  visit(payload, "");
  return hits;
}

/**
 * Where the hits are, for the user only (shown in the dialog, never written to the file): the visible text of one payload
 * node around the forbidden values it holds, each text once. One that sits only in markup (an attribute) is an empty text.
 */
export function leakExcerpts(node: unknown, forbidden: readonly ForbiddenString[], radius = 20): string[] {
  const found = new Set<string>();
  const clean = (text: string): string => decodeHtmlEntities(text).replace(/\s+/g, " ").trim();
  const hitsIn = (text: string, item: ForbiddenString): LeakHit[] => {
    const hits: LeakHit[] = [];
    occurrences(text, item.category, item.value, hits);
    return hits;
  };
  const visit = (value: unknown, key: string): void => {
    if (typeof value === "string") {
      const parts = (html: string): { text: string; markup: string } => ({
        text: clean(html.replace(/(?<!<)<[^>]*>/g, " ")),
        markup: clean((html.match(/(?<!<)<[^>]*>/g) ?? []).join(" "))
      });
      const whole = parts(value);
      // As in the scan above: only link text is let through inside code.
      const codeFree = isNoteHtml(key) ? parts(stripHtmlCode(value)) : whole;
      for (const item of forbidden) {
        const { text, markup } = item.category === "wikilink" ? codeFree : whole;
        let shown = 0;
        for (const { index } of hitsIn(text, item)) {
          // It stands in the text shown for the one before it.
          if (index < shown) continue;
          const start = Math.max(0, index - radius);
          const end = (shown = Math.min(text.length, index + item.value.length + radius));
          found.add(`${start > 0 ? "…" : ""}${text.slice(start, end)}${end < text.length ? "…" : ""}`);
        }
        if (hitsIn(markup, item).length) found.add("");
      }
    } else if (Array.isArray(value)) for (const item of value) visit(item, key);
    else if (value && typeof value === "object") for (const [name, item] of Object.entries(value)) visit(item, name);
  };
  visit(node, "");
  return [...found];
}

/** The first of them, or undefined when the value sits only in markup. */
export const leakExcerpt = (node: unknown, forbidden: readonly ForbiddenString[]): string | undefined =>
  leakExcerpts(node, forbidden).find(Boolean);

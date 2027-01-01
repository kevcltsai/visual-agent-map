import { parseMap } from "../map-model";

/**
 * "Do not break VAM" guard for the writes a map chat reply asks for. Pure: it looks only at the target path and the old and
 * new text, never at the vault. It answers with a code; wording for the user belongs to the caller.
 */
export type MapChatGuardCode =
  | "outside_vault"
  | "config_dir"
  | "not_markdown"
  | "map_unparseable"
  | "map_file"
  | "duplicate_identity_key"
  | "topic_identity_changed"
  | "reserved_frontmatter"
  | "hypothesis_frontmatter_changed"
  | "exists"
  | "no_baseline"
  | "map_source"
  | "living_node_protected";
export type MapChatGuardResult = { ok: true } | { ok: false; code: MapChatGuardCode };

export interface MapChatWriteCheck {
  kind: "edit" | "create";
  /** The path the reply named, as written. */
  path: string;
  /** The file text before the write (edit only). */
  oldContent?: string;
  /** The file text after the write. */
  newContent: string;
  /** True when a file or folder already exists at the path (create only; the caller reads it from the vault). */
  exists?: boolean;
  /** Paths (normalised) of the Markdown files that were sent in this turn's context, with their content hash. */
  knownHashes?: Readonly<Record<string, string>>;
  /** Normalised paths of the map's data sources: read-only for the chat, a write to one is refused (edit and create alike). */
  readOnlyPaths?: readonly string[];
  /** `app.vault.configDir`, the vault's configuration folder (not always `.obsidian`). */
  configDir: string;
  /** Real raw-write callers provide the same YAML parser as Repository. */
  parseFrontmatter?: (content: string) => Record<string, unknown>;
}

/** The identity keys of a topic note; a write must leave each exactly as it was. */
export const TOPIC_IDENTITY_KEYS: readonly string[] = ["agent-map-node", "node-id", "topic-id", "agent-map-id"];

/**
 * A vault-relative path in one canonical spelling (forward slashes, no `./`, no repeated or trailing slash), or null when
 * the text cannot name a place inside the vault: empty, absolute (`/`, drive letter, `~`), or containing a `..` segment.
 */
export function normalizeVaultPath(path: string): string | null {
  if (typeof path !== "string") return null;
  const text = path.trim().replace(/\\/g, "/");
  if (!text || text.startsWith("/") || text.startsWith("~") || /^[A-Za-z]:/.test(text) || text.includes("\0"))
    return null;
  const parts: string[] = [];
  for (const part of text.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") return null;
    parts.push(part);
  }
  return parts.length ? parts.join("/") : null;
}

function frontmatterBlock(content: string): string | null {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  return match ? match[1] : null;
}

/** Every line break YAML reads (a lone `\r` too), so the guard sees the same lines as the note's parser. */
const YAML_LINE_BREAK = /\r\n|\r|\n/;

/**
 * One top-level `key: value` line: the key (a key may be wrapped in single or double quotes, `"node-id": x`; YAML reads it
 * as the same key) and the value trimmed and unquoted; null for any other line.
 */
function keyLine(line: string): { key: string; value: string } | null {
  const match = line.match(/^(?:"([A-Za-z0-9_-]+)"|'([A-Za-z0-9_-]+)'|([A-Za-z0-9_-]+))\s*:\s*(?!\s)([\s\S]*\S|)\s*$/);
  if (!match) return null;
  return { key: match[1] ?? match[2] ?? match[3], value: match[4].replace(/^(["'])(.*)\1$/, "$2") };
}

/** Top-level `key: value` lines of a front matter block, value trimmed and unquoted. Enough to compare identity keys. */
function topLevelValues(block: string | null, keys: readonly string[]): Map<string, string> {
  const found = new Map<string, string>();
  if (block === null) return found;
  for (const line of block.split(YAML_LINE_BREAK)) {
    const entry = keyLine(line);
    if (!entry || !keys.includes(entry.key) || found.has(entry.key)) continue;
    found.set(entry.key, entry.value);
  }
  return found;
}

/** The keys that make a note a hypothesis and set its strength; the chat may not add, remove or change them. */
export const HYPOTHESIS_KEYS: readonly string[] = ["topic-kind", "hypothesis-leaning", "hypothesis-strength"];

/** Every top-level occurrence of the hypothesis keys, in file order, so a duplicate or a quote-free value change shows. */
function hypothesisLines(block: string | null): string[] {
  if (block === null) return [];
  const found: string[] = [];
  for (const line of block.split(YAML_LINE_BREAK)) {
    const entry = keyLine(line);
    if (entry && HYPOTHESIS_KEYS.includes(entry.key)) found.push(`${entry.key}=${entry.value}`);
  }
  return found;
}

/** True when a top-level identity key appears more than once: which value wins is parser-dependent, so such a file is not edited. */
function hasDuplicateIdentityKey(block: string | null): boolean {
  if (block === null) return false;
  const seen = new Set<string>();
  for (const line of block.split(YAML_LINE_BREAK)) {
    const entry = keyLine(line);
    if (!entry || !TOPIC_IDENTITY_KEYS.includes(entry.key)) continue;
    if (seen.has(entry.key)) return true;
    seen.add(entry.key);
  }
  return false;
}

/** Raw Markdown actions never grant executable configuration or edit protected
 * Living Node knowledge. Parse YAML as the Repository does (including quoted
 * keys and flow mappings), rather than relying on a line-pattern allowlist. */
function protectedLivingMarkdown(content: string, parse?: MapChatWriteCheck["parseFrontmatter"]): boolean {
  if (!content) return false;
  if (content.includes("<!-- vam-living-node:")) return true;
  const block = frontmatterBlock(content);
  if (block === null) return false;
  // Conservative lexical fallback also keeps this guard independent of Obsidian.
  if (/(?:ai-card|ai-locked|ai-update-mode|ai-run-[\w-]+|living-node-[\w-]+)["']?\s*:/i.test(block)) return true;
  if (!parse) return false;
  try {
    return Object.keys(parse(content)).some(
      key =>
        key === "ai-card" ||
        key === "ai-locked" ||
        key === "ai-update-mode" ||
        key.startsWith("ai-run-") ||
        key.startsWith("living-node-")
    );
  } catch {
    // An unparseable frontmatter cannot establish that a raw write is safe.
    return true;
  }
}

const hasMapMarker = (content: string): boolean =>
  /```agent-map\s*\n/.test(content) ||
  topLevelValues(frontmatterBlock(content), ["visual-agent-map"]).has("visual-agent-map");

export function guardMapChatWrite(check: MapChatWriteCheck): MapChatGuardResult {
  const path = normalizeVaultPath(check.path);
  if (path === null) return { ok: false, code: "outside_vault" };
  const configDir = normalizeVaultPath(check.configDir);
  const lower = path.toLowerCase();
  if (check.readOnlyPaths?.some(source => source.toLowerCase() === lower)) return { ok: false, code: "map_source" };
  const inside = (dir: string | null): boolean =>
    !!dir && (lower === dir.toLowerCase() || lower.startsWith(`${dir.toLowerCase()}/`));
  if (configDir === null || inside(configDir)) return { ok: false, code: "config_dir" };
  if (!path.toLowerCase().endsWith(".md")) return { ok: false, code: "not_markdown" };
  if (check.kind === "create") {
    if (check.exists) return { ok: false, code: "exists" };
    if (
      hasMapMarker(check.newContent) ||
      topLevelValues(frontmatterBlock(check.newContent), TOPIC_IDENTITY_KEYS).size > 0
    )
      return { ok: false, code: "reserved_frontmatter" };
    if (protectedLivingMarkdown(check.newContent, check.parseFrontmatter))
      return { ok: false, code: "living_node_protected" };
    return { ok: true };
  }
  const baseline = check.knownHashes ?? {};
  if (!Object.prototype.hasOwnProperty.call(baseline, path)) return { ok: false, code: "no_baseline" };
  const before = check.oldContent ?? "";
  if (hasMapMarker(before) || hasMapMarker(check.newContent)) {
    // A map file is the plugin's own data: the chat never edits it (map changes go through the topic actions).
    try {
      parseMap(check.newContent);
    } catch {
      return { ok: false, code: "map_unparseable" };
    }
    return { ok: false, code: "map_file" };
  }
  if (hasDuplicateIdentityKey(frontmatterBlock(before)) || hasDuplicateIdentityKey(frontmatterBlock(check.newContent)))
    return { ok: false, code: "duplicate_identity_key" };
  const was = topLevelValues(frontmatterBlock(before), TOPIC_IDENTITY_KEYS);
  const now = topLevelValues(frontmatterBlock(check.newContent), TOPIC_IDENTITY_KEYS);
  for (const key of TOPIC_IDENTITY_KEYS) {
    if (was.get(key) === now.get(key)) continue;
    // A note that was not a topic must not become one.
    return { ok: false, code: was.has(key) ? "topic_identity_changed" : "reserved_frontmatter" };
  }
  if (
    hypothesisLines(frontmatterBlock(before)).join("\n") !==
    hypothesisLines(frontmatterBlock(check.newContent)).join("\n")
  )
    return { ok: false, code: "hypothesis_frontmatter_changed" };
  if (
    protectedLivingMarkdown(before, check.parseFrontmatter) ||
    protectedLivingMarkdown(check.newContent, check.parseFrontmatter)
  )
    return { ok: false, code: "living_node_protected" };
  return { ok: true };
}

/** The file text with the one exact occurrence of `find` replaced; null when `find` is empty, missing or appears more than once. */
export function applyMdEdit(content: string, find: string, replace: string): string | null {
  if (!find) return null;
  const at = content.indexOf(find);
  if (at < 0 || content.indexOf(find, at + 1) >= 0) return null;
  return content.slice(0, at) + replace + content.slice(at + find.length);
}

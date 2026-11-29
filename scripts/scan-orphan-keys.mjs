#!/usr/bin/env node
// Read-only scan: lists VAM notes (agent-map-node) that carry a VAM marker (topic-id, node-id or agent-map-references)
// but lack agent-map-id, with the missing keys. Writes nothing. Usage: node scripts/scan-orphan-keys.mjs --vault=<path> [--json]
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

export function frontmatterKeys(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) return null;
  const keys = new Map();
  for (const line of m[1].split(/\r?\n/)) {
    const k = /^["']?([A-Za-z0-9_-]+)["']?\s*:\s*(.*)$/.exec(line);
    if (k) keys.set(k[1], k[2].trim());
  }
  return keys;
}

export function scanVault(vault, skipped = []) {
  const out = [];
  const walk = dir => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch (error) {
      skipped.push({ path: relative(vault, dir), error: error.code ?? String(error) });
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const full = join(dir, entry.name);
      // Unassigned/ and Archive/ notes carry no agent-map-id by design, so they are not findings.
      if (entry.isDirectory()) {
        if (entry.name !== "Unassigned" && entry.name !== "Archive") walk(full);
      } else if (entry.name.endsWith(".md")) {
        let text;
        try {
          text = readFileSync(full, "utf8");
        } catch (error) {
          skipped.push({ path: relative(vault, full), error: error.code ?? String(error) });
          continue;
        }
        const keys = frontmatterKeys(text);
        if (!keys || !/^(true|"true"|'true')$/.test(keys.get("agent-map-node") ?? "")) continue;
        if (keys.has("agent-map-id")) continue;
        const marked = ["topic-id", "node-id", "agent-map-references"].filter(k => keys.has(k));
        if (!marked.length) continue;
        const missing = ["agent-map-id", ...(keys.has("agent-map-references") ? [] : ["agent-map-references"])];
        out.push({ path: relative(vault, full), has: marked, missing });
      }
    }
  };
  walk(vault);
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

const arg = process.argv.find(a => a.startsWith("--vault="));
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) {
  if (!arg) { process.stderr.write("usage: scan-orphan-keys.mjs --vault=<path> [--json]" + "\n"); process.exit(2); }
  const skipped = [];
  const rows = scanVault(arg.slice(8), skipped);
  for (const item of skipped) process.stderr.write(`skipped (unreadable): ${item.path} ${item.error}\n`);
  if (process.argv.includes("--json")) process.stdout.write(JSON.stringify(rows, null, 2) + "\n");
  else for (const r of rows) process.stdout.write(`${r.path}\tmissing: ${r.missing.join(",")}\n`);
}

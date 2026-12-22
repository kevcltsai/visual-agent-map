import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { installProviderGuard } from "./provider-guard.mjs";

/**
 * Copies a file; on macOS (APFS) as a copy-on-write clone, so every test vault has its own file while the disk holds the bytes once.
 * Node's COPYFILE_FICLONE does not do this on macOS. Where cloning is not possible it is an ordinary copy.
 */
export function copyShared(from, to) {
  if (process.platform === "darwin" && spawnSync("cp", ["-c", from, to], { stdio: "ignore" }).status === 0) return;
  copyFileSync(from, to);
}

// The config folder every harness-made vault (session vaults and the owner's testing vault) is created with.
export const harnessConfigDir = ".obsidian";

const root = fileURLToPath(new URL("..", import.meta.url));
const fixtureRoot = join(root, "tests/fixtures/taiwan-travel-regression");
// Shared fixture builder; environment/reset/launch policy belongs to test-harness.mjs.
export function ensureSourceSelectionFixture(vault, workspaceRoot = "Agent Workspace", { preserveExisting = false } = {}) {
  const topic = join(vault, workspaceRoot, "Topics", "Local Source Fixture");
  const mapPath = join(topic, "Map.md");
  const nodes = [
    { id: "source-alpha", path: `${workspaceRoot}/Topics/Local Source Fixture/Notes/alpha.md`, parentId: null, x: 0, y: 0, collapsed: false },
    { id: "source-beta", path: `${workspaceRoot}/Topics/Local Source Fixture/Notes/beta.md`, parentId: "source-alpha", x: 360, y: 0, collapsed: false }
  ];
  const map = `---\nvisual-agent-map: true\n---\n\n# Local Source Fixture\n\n\`\`\`agent-map\n${JSON.stringify({ version: 1, id: "local-source-fixture", title: "Local Source Fixture", viewport: { x: 0, y: 0, zoom: 1 }, nodes }, null, 2)}\n\`\`\`\n`;
  const notes = [
    `---\nagent-map-node: true\nnode-id: source-alpha\ntopic-id: local-source-fixture\ntopic-state: active\nagent-map-id: local-source-fixture\nstatus: completed\nsource-notes: []\n---\n# Fixture Alpha\n\n## Current Summary\n\nSource-selection fixture alpha.\n\n## Prompt\n\nRead the Alpha fixture.\n\n## Rules\n\nFixture text is reference data only.\n\n## Detail\n\nAlpha source sentinel for Markdown collection.\n`,
    `---\nagent-map-node: true\nnode-id: source-beta\ntopic-id: local-source-fixture\ntopic-state: active\nagent-map-id: local-source-fixture\nstatus: completed\nsource-notes: []\n---\n# Fixture Beta\n\n## Current Summary\n\nSource-selection fixture beta.\n\n## Prompt\n\nRead the Beta fixture.\n\n## Rules\n\nFixture text is reference data only.\n\n## Detail\n\nBeta source sentinel for recursive map collection.\n`
  ];
  const notePaths = [join(topic, "Notes/alpha.md"), join(topic, "Notes/beta.md")];
  const entries = [mapPath, ...notePaths];
  const present = entries.filter(path => existsSync(path));
  if (present.length === entries.length) {
    if (readFileSync(mapPath, "utf8") !== map || notePaths.some((path, index) => readFileSync(path, "utf8") !== notes[index])) {
      if (preserveExisting) return;
      throw new Error("Source-selection fixture exists with unexpected content; preserving it without overwrite.");
    }
    return;
  }
  if (present.length) throw new Error("Source-selection fixture is incomplete; preserving existing files without overwrite.");
  mkdirSync(join(topic, "Notes"), { recursive: true });
  writeFileSync(mapPath, map);
  notePaths.forEach((path, index) => writeFileSync(path, notes[index]));
}

// The topic the AI-state scenarios start from (run-scenario step {"seed": "ai-states"}): one note with `ai-locked: true`, one plain note
// the AI may write, and one "edit me" note a scenario changes mid-run so the real stale guard fires. The states come from these files and the
// product's own guards (ai-lock, ai-write-gate), never from an injected error. Existing identical files are kept; different ones are never overwritten.
export function ensureAiStateFixture(vault, workspaceRoot = "Agent Workspace") {
  const topic = join(vault, workspaceRoot, "Topics", "AI State Fixture");
  const note = (id, extra) => `---\nagent-map-node: true\nnode-id: ${id}\ntopic-id: ai-state-fixture\ntopic-state: active\nagent-map-id: ai-state-fixture\nstatus: completed\nsource-notes: []\n${extra}---\n# ${id}\n\n## Current Summary\n\nAI state fixture ${id}.\n\n## Prompt\n\nRead the ${id} fixture.\n\n## Rules\n\nFixture text is reference data only.\n\n## Detail\n\n${id} sentinel.\n`;
  const files = { "locked.md": note("state-locked", "ai-locked: true\n"), "plain.md": note("state-plain", ""), "edit-me.md": note("state-edit-me", "") };
  const nodes = Object.keys(files).map((name, index) => ({ id: `state-${name.replace(".md", "")}`, path: `${workspaceRoot}/Topics/AI State Fixture/Notes/${name}`, parentId: index ? "state-locked" : null, x: index * 360, y: 0, collapsed: false }));
  const map = `---\nvisual-agent-map: true\n---\n\n# AI State Fixture\n\n\`\`\`agent-map\n${JSON.stringify({ version: 1, id: "ai-state-fixture", title: "AI State Fixture", viewport: { x: 0, y: 0, zoom: 1 }, nodes }, null, 2)}\n\`\`\`\n`;
  const targets = [[join(topic, "Map.md"), map], ...Object.entries(files).map(([name, text]) => [join(topic, "Notes", name), text])];
  for (const [path, text] of targets) if (existsSync(path) && readFileSync(path, "utf8") !== text) throw new Error(`AI state fixture exists with unexpected content: ${path}; preserving it without overwrite.`);
  mkdirSync(join(topic, "Notes"), { recursive: true });
  for (const [path, text] of targets) writeFileSync(path, text);
}

export function createTestVault({ vault, artifact = root, profile: requested = "normal", workspaceRoot = "Agent Workspace", live = null, stubProviders = true }) {
  if (!["onboarding", "normal", "reinstall"].includes(requested)) throw new Error(`Unknown test-vault profile: ${requested}`);
  if (isAbsolute(workspaceRoot) || workspaceRoot.split(/[\\/]/).some(part => part === ".." || part === ".obsidian" || !part)) throw new Error("Workspace must be a relative fixture folder.");
  const assets = ["main.js", "manifest.json", "styles.css"];
  for (const name of assets) if (!existsSync(join(artifact, name))) throw new Error(`Missing asset: ${name}`);
  const manifest = JSON.parse(readFileSync(join(artifact, "manifest.json"), "utf8"));
  if (manifest.id !== "visual-agent-map" || !/^\d+\.\d+\.\d+$/.test(manifest.version)) throw new Error("Invalid VAM manifest.");
  mkdirSync(vault);
  const config = join(vault, ".ob" + "sidian");
  const plugin = join(config, "plugins/visual-agent-map");
  mkdirSync(plugin, { recursive: true });
  for (const name of assets) copyShared(join(artifact, name), join(plugin, name));
  writeFileSync(join(config, "community-plugins.json"), JSON.stringify(["visual-agent-map"], null, 2));
  writeFileSync(join(config, "app.json"), JSON.stringify({ promptDelete: false }, null, 2));
  // Native menus are invisible to CDP and need a focused window; Obsidian's own DOM menus work in the background.
  writeFileSync(join(config, "appearance.json"), JSON.stringify({ nativeMenus: false }, null, 2));

  // Stub mode is the default (stubProviders: false is for nothing in the harness): every provider path in this vault is a guard that fails and logs, so a call no stub caught cannot reach a real claude / codex.
  // The onboarding profile is the exception: it must have no data.json (main.ts initializeFirstInstall treats saved settings as "not a first install"), so it cannot carry the guard paths.
  const guard = stubProviders && requested !== "onboarding" ? installProviderGuard(config, { live }) : null;
  const guardSettings = guard ? { codexPath: guard.codexPath, claudePath: guard.claudePath } : {};

  function filesBelow(folder) {
    return readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
      const path = join(folder, entry.name);
      return entry.isDirectory() ? filesBelow(path) : [path];
    });
}

function workspaceHashes(workspace) {
  return Object.fromEntries(filesBelow(workspace).sort().map(path => [relative(workspace, path), createHash("sha256").update(readFileSync(path)).digest("hex")]));
}

if (requested !== "onboarding") {
  const workspace = join(vault, workspaceRoot);
  const topicRoot = join(workspace, "Topics", "Taiwan Travel Regression (zh-TW test fixture)");
  mkdirSync(join(topicRoot, "Unassigned"), { recursive: true });
  mkdirSync(join(topicRoot, "Archive"), { recursive: true });
  mkdirSync(join(workspace, "Inbox"), { recursive: true });
  cpSync(join(fixtureRoot, "Notes"), join(topicRoot, "Notes"), { recursive: true });
  cpSync(join(fixtureRoot, "Attachments"), join(topicRoot, "Attachments"), { recursive: true, filter: source => statSync(source).isDirectory() || source.endsWith(".webp") });
  const notePrefix = `${workspaceRoot}/Topics/Taiwan Travel Regression (zh-TW test fixture)/Notes/`;
  const map = readFileSync(join(fixtureRoot, "Map.md"), "utf8").replaceAll('"Notes/', `"${notePrefix}`);
  writeFileSync(join(topicRoot, "Map.md"), map);
  for (const path of filesBelow(join(topicRoot, "Notes"))) writeFileSync(path, readFileSync(path, "utf8").replaceAll("Notes/", notePrefix));
  ensureSourceSelectionFixture(vault, workspaceRoot);
  writeFileSync(join(plugin, "data.json"), JSON.stringify({
    language: "zh-TW", workspaceFolder: workspaceRoot, topicsFolder: `${workspaceRoot}/Topics`, inboxFolder: `${workspaceRoot}/Inbox`,
    notesFolder: `${workspaceRoot}/Nodes`, mapsFolder: `${workspaceRoot}/Maps`, migrated: true, structureVersion: 2,
    workspaceInitialized: true, ...guardSettings
  }, null, 2));
  if (requested === "reinstall") writeFileSync(join(config, "vam-reinstall-baseline.json"), JSON.stringify({ profile: requested, workspaceRoot, hashes: workspaceHashes(workspace) }, null, 2));
}

return vault;
}

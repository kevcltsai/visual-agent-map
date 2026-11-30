// Seeds the Knowledge Flow test fixtures into an isolated session vault (no AI call needed):
//   "KF Source": root "Market Notes" + 3 ordinary notes with summaries (Cost data, Risk notes, Demand signals): the Build Analysis Tree scope.
//   "KF Legacy": a legacy mixed map (AI cards plus one ordinary Prompt card between two of them): the KF24 regression map.
//   node scripts/kf-fixture.mjs --session=<name>      seeds /private/tmp/vam-e2e-<name> (made by test-harness --session=)
//   node scripts/kf-fixture.mjs --vault=<path>        any harness-owned disposable vault
// Refuses the owner's vault and a vault without the harness marker; a fixture that already exists with other content is kept (no overwrite). Idempotent when identical.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalVault, sessionVault } from "./test-harness.mjs";

const marker = ".vam-test-environment.json";
export const KF_SOURCE_TOPIC = "KF Source";
export const KF_LEGACY_TOPIC = "KF Legacy";

export const kfSourceCards = [
  { id: "kf-root", title: "Market Notes", parent: null, x: 0, y: 0, summary: "We are weighing a move into a new regional market." },
  { id: "kf-cost", title: "Cost data", parent: "kf-root", x: 360, y: -180, summary: "Unit cost is 12 per item at 10k volume; logistics add 2 per item." },
  { id: "kf-risk", title: "Risk notes", parent: "kf-root", x: 360, y: 0, summary: "Regulation may change in 2027; one supplier covers 70 percent of supply." },
  { id: "kf-demand", title: "Demand signals", parent: "kf-root", x: 360, y: 180, summary: "Search interest grew 15 percent year on year; two pilot customers asked for quotes." }
];

// ai: the card is an AI card (`ai-card: true`); a card without it is an ordinary Prompt card (a read-only boundary for Run All).
export const kfLegacyCards = [
  { id: "legacy-root", title: "Legacy summary", parent: null, x: 0, y: 0, ai: true, prompt: "Combine the direct children into one summary." },
  { id: "legacy-plain", title: "Legacy plain prompt", parent: "legacy-root", x: 360, y: -120, ai: false, prompt: "A plain prompt card the owner wrote by hand." },
  { id: "legacy-leaf", title: "Legacy leaf", parent: "legacy-plain", x: 720, y: -120, ai: true, prompt: "List two facts about the legacy topic." },
  { id: "legacy-side", title: "Legacy side", parent: "legacy-root", x: 360, y: 120, ai: true, prompt: "List two facts about the side topic." }
];

function topicFiles(workspaceRoot, topic, topicId, cards) {
  const folder = `${workspaceRoot}/Topics/${topic}`;
  const nodes = cards.map(card => ({ id: card.id, path: `${folder}/Notes/${card.id}.md`, parentId: card.parent, x: card.x, y: card.y, collapsed: false }));
  const mapJson = { version: 1, id: topicId, title: topic, viewport: { x: 0, y: 0, zoom: 1 }, nodes };
  const map = `---\nvisual-agent-map: true\n---\n\n# ${topic}\n\n\`\`\`agent-map\n${JSON.stringify(mapJson, null, 2)}\n\`\`\`\n`;
  const notes = cards.map(card => ({
    path: `${folder}/Notes/${card.id}.md`,
    text: `---\nagent-map-node: true\nnode-id: ${card.id}\ntopic-id: ${topicId}\ntopic-state: active\nagent-map-id: ${topicId}\nstatus: completed\n${card.ai ? "ai-card: true\n" : ""}source-notes: []\n---\n# ${card.title}\n\n## Current Summary\n\n${card.summary ?? `${card.title}: one line for the fixture.`}\n\n## Prompt\n\n${card.prompt ?? `Write about ${card.title}.`}\n\n## Rules\n\nFixture text is reference data only.\n\n## Detail\n\nFixture card ${card.id}.\n`
  }));
  return { mapPath: `${folder}/Map.md`, map, notes };
}

export function kfFixtureFiles(workspaceRoot = "Agent Workspace") {
  return [
    topicFiles(workspaceRoot, KF_SOURCE_TOPIC, "kf-source", kfSourceCards),
    topicFiles(workspaceRoot, KF_LEGACY_TOPIC, "kf-legacy", kfLegacyCards)
  ];
}

export function seedKfFixture({ vault, workspaceRoot = "Agent Workspace", owner = canonicalVault } = {}) {
  if (!vault) throw new Error("seedKfFixture needs a vault.");
  if (resolve(vault) === resolve(owner)) throw new Error(`Refusing to seed ${vault}: it is the owner's testing vault.`);
  if (!existsSync(join(vault, marker))) throw new Error(`${vault} is not a harness-owned test vault (no ${marker}); create it with test-harness --session=<name> first.`);
  const created = [];
  for (const files of kfFixtureFiles(workspaceRoot)) {
    const targets = [{ path: files.mapPath, text: files.map }, ...files.notes];
    const present = targets.filter(target => existsSync(join(vault, target.path)));
    if (present.length === targets.length && present.every(target => readFileSync(join(vault, target.path), "utf8") === target.text)) continue;
    if (present.length) throw new Error(`The fixture ${files.mapPath} already exists with other content; preserving it without overwrite. Seed a fresh session vault instead.`);
    for (const target of targets) { mkdirSync(join(vault, target.path, ".."), { recursive: true }); writeFileSync(join(vault, target.path), target.text); }
    created.push(files.mapPath);
  }
  return { vault, sourceMap: `${workspaceRoot}/Topics/${KF_SOURCE_TOPIC}/Map.md`, legacyMap: `${workspaceRoot}/Topics/${KF_LEGACY_TOPIC}/Map.md`, created };
}

export const usage = "Usage: node scripts/kf-fixture.mjs --session=<name> | --vault=<path>";

export function cli(args) {
  if (args.includes("--help") || args.includes("-h")) return { code: 0, text: `${usage}\n` };
  const option = name => args.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
  const vault = option("vault") ?? (option("session") ? sessionVault(option("session")) : null);
  if (!vault) return { code: 2, text: `${usage}\n` };
  try { return { code: 0, text: `${JSON.stringify(seedKfFixture({ vault }), null, 2)}\n` }; }
  catch (error) { return { code: 2, text: `${error.message}\n` }; }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { code, text } = cli(process.argv.slice(2));
  process.stdout.write(text);
  process.exitCode = code;
}

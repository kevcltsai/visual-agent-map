// Plan block (the stored research plan between `visual-agent-map:plan` markers): no reader or writer of a note body loses it, changes
// it, or reads it as knowledge. Small neutral fixtures only. The BASELINE table is what the code before the block existed wrote for
// notes without a block (every `updated` line normalised), so the no-block path is proved against fixed bytes, not against itself.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, TFile } = require('./support.cjs');

const P_START = '<!-- visual-agent-map:plan:start -->', P_END = '<!-- visual-agent-map:plan:end -->';
const BLOCK_LINES = ['> [!note]- Research plan', '> **This card answers**', '> How many cups break even?', '> **Points**', '> - rent', '> - price'];
const BLOCK = [P_START, ...BLOCK_LINES, P_END].join('\n');
const FM = ['---', 'agent-map-node: true', 'node-id: id-one', 'topic-id: map-a', 'topic-state: active', 'agent-map-id: map-a', 'title: Alpha', 'summary: Sum', 'preview-initialized: true', 'model: model-a', 'model-source: workspace', 'status: idea', 'cssclasses:', '  - visual-agent-map-node', 'updated: 2026-01-01T00:00:00.000Z', 'preview-auto-hash: v1:00e3dc04ba481d', '---'].join('\n') + '\n';
const REFS = '<!-- visual-agent-map:references:start -->\n> [!abstract]- References\n> - Topic: [[Agent Workspace/Topics/map-a/Map|map-a]]\n<!-- visual-agent-map:references:end -->\n';
/** The note as the plugin writes it: Detail between its markers, Prompt as a callout, Findings last. */
const SHELL = `${FM}# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n`;
const LEGACY = `${FM}# Alpha\n\n## Current Summary\n\nSum\n\n## Prompt\n\nOld style ask\n\nSecond ask line\n\n## Detail\n\nLegacy detail without markers\n\n## Working Findings\n\nFound\n`;
const WITH_REFS = SHELL + `\n${REFS}`;
const INPUTS = {
  shell: SHELL,
  legacy: LEGACY,
  refs: WITH_REFS,
  crlf: SHELL.replace(/\n/g, '\r\n'),
  bom: '﻿' + SHELL,
  tail: SHELL + '\nUser words after everything\n',
  fenced: SHELL.replace('Body text', 'Body text\n\n```\nunclosed code'),
  living: SHELL.replace('## Working Findings', '<!-- vam-living-node:begin v1 -->\n<!-- vam-living-node:end v1 -->\n\n## Working Findings'),
  tornLiving: SHELL.replace('## Working Findings', '<!-- vam-living-node:begin v1 -->\n\n## Working Findings')
};
const OWNER = { map: { id: 'map-a', title: 'map-a', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } }, mapPath: 'Agent Workspace/Topics/map-a/Map.md', node: { id: 'id-one', path: 'Agent Workspace/Topics/map-a/Notes/Alpha.md', parentId: null, x: 0, y: 0, collapsed: false } };
const PATH = OWNER.node.path;
const stamp = text => typeof text === 'string' ? text.replace(/^(\s*)updated: .*$/m, '$1updated: STAMP') : text;
const PATCHES = {
  title: { title: 'Beta' }, summary: { summary: 'New sum' }, prompt: { prompt: 'New ask' }, clearedPrompt: { prompt: '' },
  detail: { detail: 'New detail', status: 'completed' }, findings: { newFindings: 'More found' }, aiDetail: { detail: 'AI detail', aiDetail: 'rewrite' }, status: { status: 'running' }
};

/** Runs every operation on `input`; each result is the file text after it (or the error message). */
async function run(input, repoOf = () => fixture('en')) {
  const out = {};
  const fresh = async () => { const h = repoOf(); const file = new TFile(PATH); h.files.set(PATH, file); h.contents.set(PATH, input); return h; };
  const attempt = async (name, work) => { try { out[name] = stamp(await work()); } catch (error) { out[name] = `ERR ${error.message}`; } };
  for (const [name, patch] of Object.entries(PATCHES))
    await attempt(`patch:${name}`, async () => { const h = await fresh(); await h.repo.updateNote(PATH, patch); return h.contents.get(PATH); });
  await attempt('clearPrompt', async () => { const h = await fresh(); await h.repo.clearPrompt(PATH); return h.contents.get(PATH); });
  await attempt('derived', async () => { const h = await fresh(); return h.repo.derivedNoteContent(h.files.get(PATH), input, new Map([[PATH, OWNER]]), new Map()); });
  await attempt('derived-unowned', async () => { const h = await fresh(); return h.repo.derivedNoteContent(h.files.get(PATH), input, new Map(), new Map()); });
  await attempt('finalize', async () => { const h = await fresh(); await h.repo.updateNoteGuarded(PATH, { summary: 'F' }, { finalize: text => text.replace(/Body text/g, 'Cleaned') }); return h.contents.get(PATH); });
  await attempt('read', async () => { const h = await fresh(); const n = await h.repo.readNote(PATH); return JSON.stringify({ title: n.title, summary: n.summary, prompt: n.prompt, rules: n.rules, detail: n.detail, newFindings: n.newFindings, status: n.status }); });
  return out;
}

const GOLDEN = {
 "shell": {
  "patch:title": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Beta\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Beta\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n",
  "patch:summary": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: New sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:0ab64e1694b852\n---\n# Alpha\n\n## Current Summary\n\nNew sum\n\n> [!info]- Preview\n> New sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n",
  "patch:prompt": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> New ask\n\n## Working Findings\n\nFound\n",
  "patch:clearedPrompt": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n## Working Findings\n\nFound\n",
  "patch:detail": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: completed\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nNew detail\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n",
  "patch:findings": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nMore found\n",
  "patch:aiDetail": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\ndetail-ai-hash: v1:1b75f25494c8db\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nAI detail\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n",
  "patch:status": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: running\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n",
  "clearPrompt": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n## Working Findings\n\nFound\n",
  "derived": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\nagent-map-references:\n  - \"Topic: [[Agent Workspace/Topics/map-a/Map|map-a]]\"\n  - \"Mind map: [[Agent Workspace/Topics/map-a/Map]]\"\n  - \"Parent topic: None\"\n  - \"Child topics: None\"\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n\n<!-- visual-agent-map:references:start -->\n## Reference Links\n\n- Topic: [[Agent Workspace/Topics/map-a/Map|map-a]]\n- Mind map: [[Agent Workspace/Topics/map-a/Map]]\n<!-- visual-agent-map:references:end -->\n",
  "derived-unowned": null,
  "finalize": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: F\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:0a7f3a8256e561\n---\n# Alpha\n\n## Current Summary\n\nF\n\n> [!info]- Preview\n> F\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nCleaned\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n",
  "read": "{\"title\":\"Alpha\",\"summary\":\"Sum\",\"prompt\":\"Ask?\",\"rules\":\"\",\"detail\":\"Body text\",\"newFindings\":\"Found\",\"status\":\"idea\"}"
 },
 "legacy": {
  "patch:title": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Beta\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Beta\n\n## Current Summary\n\nSum\n\n## Prompt\n\nOld style ask\n\nSecond ask line\n\n## Preview\n\n\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nLegacy detail without markers\n<!-- visual-agent-map:detail:end -->\n\n## Working Findings\n\nFound\n",
  "patch:summary": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: New sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nNew sum\n\n## Prompt\n\nOld style ask\n\nSecond ask line\n\n## Preview\n\n\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nLegacy detail without markers\n<!-- visual-agent-map:detail:end -->\n\n## Working Findings\n\nFound\n",
  "patch:prompt": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n## Prompt\n\nNew ask\n\n## Preview\n\n\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nLegacy detail without markers\n<!-- visual-agent-map:detail:end -->\n\n## Working Findings\n\nFound\n",
  "patch:clearedPrompt": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n## Prompt\n\n\n\n## Preview\n\n\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nLegacy detail without markers\n<!-- visual-agent-map:detail:end -->\n\n## Working Findings\n\nFound\n",
  "patch:detail": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: completed\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n## Prompt\n\nOld style ask\n\nSecond ask line\n\n## Preview\n\n\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nNew detail\n<!-- visual-agent-map:detail:end -->\n\n## Working Findings\n\nFound\n",
  "patch:findings": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n## Prompt\n\nOld style ask\n\nSecond ask line\n\n## Preview\n\n\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nLegacy detail without markers\n<!-- visual-agent-map:detail:end -->\n\n## Working Findings\n\nMore found\n",
  "patch:aiDetail": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\ndetail-ai-hash: v1:1b75f25494c8db\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n## Prompt\n\nOld style ask\n\nSecond ask line\n\n## Preview\n\n\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nAI detail\n<!-- visual-agent-map:detail:end -->\n\n## Working Findings\n\nFound\n",
  "patch:status": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: running\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n## Prompt\n\nOld style ask\n\nSecond ask line\n\n## Preview\n\n\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nLegacy detail without markers\n<!-- visual-agent-map:detail:end -->\n\n## Working Findings\n\nFound\n",
  "clearPrompt": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n## Detail\n\nLegacy detail without markers\n\n## Working Findings\n\nFound\n",
  "derived": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\nagent-map-references:\n  - \"Topic: [[Agent Workspace/Topics/map-a/Map|map-a]]\"\n  - \"Mind map: [[Agent Workspace/Topics/map-a/Map]]\"\n  - \"Parent topic: None\"\n  - \"Child topics: None\"\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n## Prompt\n\nOld style ask\n\nSecond ask line\n\n## Preview\n\n\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nLegacy detail without markers\n<!-- visual-agent-map:detail:end -->\n\n## Working Findings\n\nFound\n\n<!-- visual-agent-map:references:start -->\n## Reference Links\n\n- Topic: [[Agent Workspace/Topics/map-a/Map|map-a]]\n- Mind map: [[Agent Workspace/Topics/map-a/Map]]\n<!-- visual-agent-map:references:end -->\n",
  "derived-unowned": null,
  "finalize": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: F\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nF\n\n## Prompt\n\nOld style ask\n\nSecond ask line\n\n## Preview\n\n\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nLegacy detail without markers\n<!-- visual-agent-map:detail:end -->\n\n## Working Findings\n\nFound\n",
  "read": "{\"title\":\"Alpha\",\"summary\":\"Sum\",\"prompt\":\"Old style ask\\n\\nSecond ask line\",\"rules\":\"\",\"detail\":\"Legacy detail without markers\",\"newFindings\":\"Found\",\"status\":\"idea\"}"
 },
 "refs": {
  "patch:title": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Beta\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Beta\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n",
  "patch:summary": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: New sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:0ab64e1694b852\n---\n# Alpha\n\n## Current Summary\n\nNew sum\n\n> [!info]- Preview\n> New sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n",
  "patch:prompt": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> New ask\n\n## Working Findings\n\nFound\n",
  "patch:clearedPrompt": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n## Working Findings\n\nFound\n",
  "patch:detail": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: completed\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nNew detail\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n",
  "patch:findings": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nMore found\n",
  "patch:aiDetail": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\ndetail-ai-hash: v1:1b75f25494c8db\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nAI detail\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n",
  "patch:status": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: running\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n",
  "clearPrompt": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n## Working Findings\n\nFound\n\n<!-- visual-agent-map:references:start -->\n> [!abstract]- References\n> - Topic: [[Agent Workspace/Topics/map-a/Map|map-a]]\n<!-- visual-agent-map:references:end -->\n",
  "derived": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\nagent-map-references:\n  - \"Topic: [[Agent Workspace/Topics/map-a/Map|map-a]]\"\n  - \"Mind map: [[Agent Workspace/Topics/map-a/Map]]\"\n  - \"Parent topic: None\"\n  - \"Child topics: None\"\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n\n<!-- visual-agent-map:references:start -->\n## Reference Links\n\n- Topic: [[Agent Workspace/Topics/map-a/Map|map-a]]\n- Mind map: [[Agent Workspace/Topics/map-a/Map]]\n<!-- visual-agent-map:references:end -->\n",
  "derived-unowned": null,
  "finalize": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: F\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:0a7f3a8256e561\n---\n# Alpha\n\n## Current Summary\n\nF\n\n> [!info]- Preview\n> F\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nCleaned\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n",
  "read": "{\"title\":\"Alpha\",\"summary\":\"Sum\",\"prompt\":\"Ask?\",\"rules\":\"\",\"detail\":\"Body text\",\"newFindings\":\"Found\",\"status\":\"idea\"}"
 },
 "crlf": {
  "patch:title": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Beta\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Beta\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n",
  "patch:summary": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: New sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:0ab64e1694b852\n---\n# Alpha\n\n## Current Summary\n\nNew sum\n\n> [!info]- Preview\n> New sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n",
  "patch:prompt": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> New ask\n\n## Working Findings\n\nFound\n",
  "patch:clearedPrompt": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n## Working Findings\n\nFound\n",
  "patch:detail": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: completed\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nNew detail\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n",
  "patch:findings": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nMore found\n",
  "patch:aiDetail": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\ndetail-ai-hash: v1:1b75f25494c8db\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nAI detail\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n",
  "patch:status": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: running\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n",
  "clearPrompt": "---\r\nagent-map-node: true\r\nnode-id: id-one\r\ntopic-id: map-a\r\ntopic-state: active\r\nagent-map-id: map-a\r\ntitle: Alpha\r\nsummary: Sum\r\npreview-initialized: true\r\nmodel: model-a\r\nmodel-source: workspace\r\nstatus: idea\r\ncssclasses:\r\n  - visual-agent-map-node\r\nupdated: STAMP\r\npreview-auto-hash: v1:00e3dc04ba481d\r\n---\r\n# Alpha\r\n\r\n## Current Summary\r\n\r\nSum\r\n\r\n> [!info]- Preview\r\n> Sum\r\n\r\n## Detail\r\n\r\n<!-- visual-agent-map:detail:start -->\r\nBody text\r\n<!-- visual-agent-map:detail:end -->\n\n## Working Findings\r\n\r\nFound\r\n",
  "derived": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\nagent-map-references:\n  - \"Topic: [[Agent Workspace/Topics/map-a/Map|map-a]]\"\n  - \"Mind map: [[Agent Workspace/Topics/map-a/Map]]\"\n  - \"Parent topic: None\"\n  - \"Child topics: None\"\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n\n<!-- visual-agent-map:references:start -->\n## Reference Links\n\n- Topic: [[Agent Workspace/Topics/map-a/Map|map-a]]\n- Mind map: [[Agent Workspace/Topics/map-a/Map]]\n<!-- visual-agent-map:references:end -->\n",
  "derived-unowned": null,
  "finalize": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: F\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:0a7f3a8256e561\n---\n# Alpha\n\n## Current Summary\n\nF\n\n> [!info]- Preview\n> F\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nCleaned\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n",
  "read": "{\"title\":\"Alpha\",\"summary\":\"Sum\",\"prompt\":\"Ask?\",\"rules\":\"\",\"detail\":\"Body text\",\"newFindings\":\"Found\",\"status\":\"idea\"}"
 },
 "bom": {
  "patch:title": "---\ncssclasses:\n  - visual-agent-map-node\ntitle: Beta\nupdated: STAMP\n---\n# Beta\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n\n---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: 2026-01-01T00:00:00.000Z\npreview-auto-hash: v1:00e3dc04ba481d\n---\n",
  "patch:summary": "---\ncssclasses:\n  - visual-agent-map-node\ntitle: Alpha\nsummary: New sum\nupdated: STAMP\npreview-auto-hash: manual\npreview-initialized: true\n---\n# Alpha\n\n## Current Summary\n\nNew sum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n\n---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: 2026-01-01T00:00:00.000Z\npreview-auto-hash: v1:00e3dc04ba481d\n---\n",
  "patch:prompt": "---\ncssclasses:\n  - visual-agent-map-node\ntitle: Alpha\nupdated: STAMP\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> New ask\n\n## Working Findings\n\nFound\n\n---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: 2026-01-01T00:00:00.000Z\npreview-auto-hash: v1:00e3dc04ba481d\n---\n",
  "patch:clearedPrompt": "---\ncssclasses:\n  - visual-agent-map-node\ntitle: Alpha\nupdated: STAMP\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n## Working Findings\n\nFound\n\n---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: 2026-01-01T00:00:00.000Z\npreview-auto-hash: v1:00e3dc04ba481d\n---\n",
  "patch:detail": "---\ncssclasses:\n  - visual-agent-map-node\ntitle: Alpha\nstatus: completed\nupdated: STAMP\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nNew detail\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n\n---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: 2026-01-01T00:00:00.000Z\npreview-auto-hash: v1:00e3dc04ba481d\n---\n",
  "patch:findings": "---\ncssclasses:\n  - visual-agent-map-node\ntitle: Alpha\nupdated: STAMP\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nMore found\n\n---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: 2026-01-01T00:00:00.000Z\npreview-auto-hash: v1:00e3dc04ba481d\n---\n",
  "patch:aiDetail": "---\ncssclasses:\n  - visual-agent-map-node\ntitle: Alpha\nupdated: STAMP\ndetail-ai-hash: v1:1b75f25494c8db\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nAI detail\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n\n---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: 2026-01-01T00:00:00.000Z\npreview-auto-hash: v1:00e3dc04ba481d\n---\n",
  "patch:status": "---\ncssclasses:\n  - visual-agent-map-node\ntitle: Alpha\nstatus: running\nupdated: STAMP\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n\n---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: 2026-01-01T00:00:00.000Z\npreview-auto-hash: v1:00e3dc04ba481d\n---\n",
  "clearPrompt": "﻿---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n## Working Findings\n\nFound\n",
  "derived": null,
  "derived-unowned": null,
  "finalize": "---\ncssclasses:\n  - visual-agent-map-node\ntitle: Alpha\nsummary: F\nupdated: STAMP\npreview-auto-hash: manual\npreview-initialized: true\n---\n# Alpha\n\n## Current Summary\n\nF\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nCleaned\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n\n---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: 2026-01-01T00:00:00.000Z\npreview-auto-hash: v1:00e3dc04ba481d\n---\n",
  "read": "{\"title\":\"Alpha\",\"summary\":\"Sum\",\"prompt\":\"Ask?\",\"rules\":\"\",\"detail\":\"Body text\",\"newFindings\":\"Found\",\"status\":\"idea\"}"
 },
 "tail": {
  "patch:title": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Beta\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Beta\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n\nUser words after everything\n",
  "patch:summary": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: New sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:0ab64e1694b852\n---\n# Alpha\n\n## Current Summary\n\nNew sum\n\n> [!info]- Preview\n> New sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n\nUser words after everything\n",
  "patch:prompt": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> New ask\n\n## Working Findings\n\nFound\n\nUser words after everything\n",
  "patch:clearedPrompt": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n## Working Findings\n\nFound\n\nUser words after everything\n",
  "patch:detail": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: completed\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nNew detail\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n\nUser words after everything\n",
  "patch:findings": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nMore found\n",
  "patch:aiDetail": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\ndetail-ai-hash: v1:1b75f25494c8db\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nAI detail\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n\nUser words after everything\n",
  "patch:status": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: running\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n\nUser words after everything\n",
  "clearPrompt": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n## Working Findings\n\nFound\n\nUser words after everything\n",
  "derived": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\nagent-map-references:\n  - \"Topic: [[Agent Workspace/Topics/map-a/Map|map-a]]\"\n  - \"Mind map: [[Agent Workspace/Topics/map-a/Map]]\"\n  - \"Parent topic: None\"\n  - \"Child topics: None\"\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n\nUser words after everything\n\n<!-- visual-agent-map:references:start -->\n## Reference Links\n\n- Topic: [[Agent Workspace/Topics/map-a/Map|map-a]]\n- Mind map: [[Agent Workspace/Topics/map-a/Map]]\n<!-- visual-agent-map:references:end -->\n",
  "derived-unowned": null,
  "finalize": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: F\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:0a7f3a8256e561\n---\n# Alpha\n\n## Current Summary\n\nF\n\n> [!info]- Preview\n> F\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nCleaned\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n\nUser words after everything\n",
  "read": "{\"title\":\"Alpha\",\"summary\":\"Sum\",\"prompt\":\"Ask?\",\"rules\":\"\",\"detail\":\"Body text\",\"newFindings\":\"Found\\n\\nUser words after everything\",\"status\":\"idea\"}"
 },
 "fenced": {
  "patch:title": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Beta\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Beta\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n\n```\nunclosed code\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n",
  "patch:summary": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: New sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:0ab64e1694b852\n---\n# Alpha\n\n## Current Summary\n\nNew sum\n\n> [!info]- Preview\n> New sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n\n```\nunclosed code\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n",
  "patch:prompt": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n\n```\nunclosed code\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> New ask\n\n## Working Findings\n\nFound\n",
  "patch:clearedPrompt": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n\n```\nunclosed code\n<!-- visual-agent-map:detail:end -->\n\n## Working Findings\n\nFound\n",
  "patch:detail": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: completed\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nNew detail\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n",
  "patch:findings": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n\n```\nunclosed code\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nMore found\n",
  "patch:aiDetail": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\ndetail-ai-hash: v1:1b75f25494c8db\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nAI detail\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n",
  "patch:status": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: running\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n\n```\nunclosed code\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n",
  "clearPrompt": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n\n```\nunclosed code\n<!-- visual-agent-map:detail:end -->\n\n## Working Findings\n\nFound\n",
  "derived": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\nagent-map-references:\n  - \"Topic: [[Agent Workspace/Topics/map-a/Map|map-a]]\"\n  - \"Mind map: [[Agent Workspace/Topics/map-a/Map]]\"\n  - \"Parent topic: None\"\n  - \"Child topics: None\"\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n\n```\nunclosed code\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n\n<!-- visual-agent-map:references:start -->\n## Reference Links\n\n- Topic: [[Agent Workspace/Topics/map-a/Map|map-a]]\n- Mind map: [[Agent Workspace/Topics/map-a/Map]]\n<!-- visual-agent-map:references:end -->\n",
  "derived-unowned": null,
  "finalize": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: F\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:0a7f3a8256e561\n---\n# Alpha\n\n## Current Summary\n\nF\n\n> [!info]- Preview\n> F\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nCleaned\n\n```\nunclosed code\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n",
  "read": "{\"title\":\"Alpha\",\"summary\":\"Sum\",\"prompt\":\"Ask?\",\"rules\":\"\",\"detail\":\"Body text\\n\\n```\\nunclosed code\",\"newFindings\":\"Found\",\"status\":\"idea\"}"
 },
 "living": {
  "patch:title": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Beta\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Beta\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n\n<!-- vam-living-node:begin v1 -->\n<!-- vam-living-node:end v1 -->\n",
  "patch:summary": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: New sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:0ab64e1694b852\n---\n# Alpha\n\n## Current Summary\n\nNew sum\n\n> [!info]- Preview\n> New sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n\n<!-- vam-living-node:begin v1 -->\n<!-- vam-living-node:end v1 -->\n",
  "patch:prompt": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> New ask\n\n## Working Findings\n\nFound\n\n<!-- vam-living-node:begin v1 -->\n<!-- vam-living-node:end v1 -->\n",
  "patch:clearedPrompt": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n## Working Findings\n\nFound\n\n<!-- vam-living-node:begin v1 -->\n<!-- vam-living-node:end v1 -->\n",
  "patch:detail": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: completed\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nNew detail\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n\n<!-- vam-living-node:begin v1 -->\n<!-- vam-living-node:end v1 -->\n",
  "patch:findings": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nMore found\n\n<!-- vam-living-node:begin v1 -->\n<!-- vam-living-node:end v1 -->\n",
  "patch:aiDetail": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\ndetail-ai-hash: v1:1b75f25494c8db\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nAI detail\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n\n<!-- vam-living-node:begin v1 -->\n<!-- vam-living-node:end v1 -->\n",
  "patch:status": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: running\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n\n<!-- vam-living-node:begin v1 -->\n<!-- vam-living-node:end v1 -->\n",
  "clearPrompt": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n<!-- vam-living-node:begin v1 -->\n<!-- vam-living-node:end v1 -->\n\n## Working Findings\n\nFound\n",
  "derived": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\nagent-map-references:\n  - \"Topic: [[Agent Workspace/Topics/map-a/Map|map-a]]\"\n  - \"Mind map: [[Agent Workspace/Topics/map-a/Map]]\"\n  - \"Parent topic: None\"\n  - \"Child topics: None\"\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n\n<!-- vam-living-node:begin v1 -->\n<!-- vam-living-node:end v1 -->\n\n<!-- visual-agent-map:references:start -->\n## Reference Links\n\n- Topic: [[Agent Workspace/Topics/map-a/Map|map-a]]\n- Mind map: [[Agent Workspace/Topics/map-a/Map]]\n<!-- visual-agent-map:references:end -->\n",
  "derived-unowned": null,
  "finalize": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: F\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:0a7f3a8256e561\n---\n# Alpha\n\n## Current Summary\n\nF\n\n> [!info]- Preview\n> F\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nCleaned\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n\n<!-- vam-living-node:begin v1 -->\n<!-- vam-living-node:end v1 -->\n",
  "read": "{\"title\":\"Alpha\",\"summary\":\"Sum\",\"prompt\":\"Ask?\",\"rules\":\"\",\"detail\":\"Body text\",\"newFindings\":\"Found\",\"status\":\"idea\"}"
 },
 "tornLiving": {
  "patch:title": "ERR The Living Node markers in this card are damaged (unpaired or duplicated), so VAM did not change the card. VAM did not repair anything; fix or remove the markers by hand.",
  "patch:summary": "ERR The Living Node markers in this card are damaged (unpaired or duplicated), so VAM did not change the card. VAM did not repair anything; fix or remove the markers by hand.",
  "patch:prompt": "ERR The Living Node markers in this card are damaged (unpaired or duplicated), so VAM did not change the card. VAM did not repair anything; fix or remove the markers by hand.",
  "patch:clearedPrompt": "ERR The Living Node markers in this card are damaged (unpaired or duplicated), so VAM did not change the card. VAM did not repair anything; fix or remove the markers by hand.",
  "patch:detail": "ERR The Living Node markers in this card are damaged (unpaired or duplicated), so VAM did not change the card. VAM did not repair anything; fix or remove the markers by hand.",
  "patch:findings": "ERR The Living Node markers in this card are damaged (unpaired or duplicated), so VAM did not change the card. VAM did not repair anything; fix or remove the markers by hand.",
  "patch:aiDetail": "ERR The Living Node markers in this card are damaged (unpaired or duplicated), so VAM did not change the card. VAM did not repair anything; fix or remove the markers by hand.",
  "patch:status": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: \"running\"\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n<!-- vam-living-node:begin v1 -->\n\n## Working Findings\n\nFound\n",
  "clearPrompt": "ERR The Living Node markers in this card are damaged (unpaired or duplicated), so VAM did not change the card. VAM did not repair anything; fix or remove the markers by hand.",
  "derived": "---\nagent-map-node: true\nnode-id: id-one\ntopic-id: map-a\ntopic-state: active\nagent-map-id: map-a\ntitle: Alpha\nsummary: Sum\npreview-initialized: true\nmodel: model-a\nmodel-source: workspace\nstatus: idea\ncssclasses:\n  - visual-agent-map-node\nupdated: STAMP\npreview-auto-hash: v1:00e3dc04ba481d\nagent-map-references:\n  - \"Topic: [[Agent Workspace/Topics/map-a/Map|map-a]]\"\n  - \"Mind map: [[Agent Workspace/Topics/map-a/Map]]\"\n  - \"Parent topic: None\"\n  - \"Child topics: None\"\n---\n# Alpha\n\n## Current Summary\n\nSum\n\n> [!info]- Preview\n> Sum\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\nBody text\n<!-- visual-agent-map:detail:end -->\n\n> [!info]- Prompt\n> Ask?\n\n## Working Findings\n\nFound\n\n<!-- vam-living-node:begin v1 -->\n\n<!-- visual-agent-map:references:start -->\n## Reference Links\n\n- Topic: [[Agent Workspace/Topics/map-a/Map|map-a]]\n- Mind map: [[Agent Workspace/Topics/map-a/Map]]\n<!-- visual-agent-map:references:end -->\n",
  "derived-unowned": null,
  "finalize": "ERR The Living Node markers in this card are damaged (unpaired or duplicated), so VAM did not change the card. VAM did not repair anything; fix or remove the markers by hand.",
  "read": "{\"title\":\"Alpha\",\"summary\":\"Sum\",\"prompt\":\"Ask?\",\"rules\":\"\",\"detail\":\"Body text\",\"newFindings\":\"\",\"status\":\"idea\"}"
 }
};

// ---- helpers -------------------------------------------------------------------------------------------------------------------
const S = require('./support.cjs');
const dom = require('./support-dom.cjs');
const region = S.load('core/research-plan-region.ts');
const living = S.load('experiences/visual-map/living-node-markdown.ts', { obsidian: S.obsidian });
const livingRegion = S.load('core/living-node-region.ts');
const detailHash = S.load('core/detail-ai-hash.ts');
const book = S.load('experiences/visual-map/book-pipeline-run.ts');
const SOURCE_NAMES = Object.keys(INPUTS);
const eolOf = input => (input.includes('\r\n') ? '\r\n' : '\n');
const blockIn = input => BLOCK.replace(/\n/g, eolOf(input));
/** The block put after the Prompt (a legacy Prompt section keeps it inside that section), blank lines around it. */
const withBlock = input => {
  const marker = input.includes('Second ask line') ? 'Second ask line' : '> Ask?';
  const at = input.indexOf('\n', input.indexOf(marker)) + 1, eol = eolOf(input);
  return input.slice(0, at) + eol + blockIn(input) + eol + input.slice(at);
};
const blocksOf = text => text.match(/<!-- visual-agent-map:plan:start -->[\s\S]*?<!-- visual-agent-map:plan:end -->/g) || [];
const hasOne = (text, input) => { const found = blocksOf(text); assert.deepEqual(found, [blockIn(input)], text); };
const fresh = input => { const h = fixture('en'); h.files.set(PATH, new TFile(PATH)); h.contents.set(PATH, input); return h; };

// ---- no block: the bytes of the code before the block existed ------------------------------------------------------------------
for (const name of SOURCE_NAMES)
  test(`no block (${name}): every write, rebuild and read gives the exact baseline bytes`, async () => {
    assert.deepEqual(await run(INPUTS[name]), GOLDEN[name]);
  });

// ---- F1, F2, F5, F6: with a block, every operation changes nothing but what it always changed ------------------------------------
for (const name of ['shell', 'legacy', 'refs', 'crlf', 'bom', 'tail', 'fenced', 'living']) {
  const input = INPUTS[name];
  test(`F1/F2/F6 (${name}): without(write(note with block)) = write(note without block), and the block stays byte for byte`, async () => {
    const written = await run(withBlock(input));
    for (const [op, text] of Object.entries(written)) {
      if (op === 'read') { assert.equal(text, GOLDEN[name][op], op); continue; }
      if (text === null || text.startsWith('ERR')) { assert.equal(text, GOLDEN[name][op], op); continue; }
      hasOne(text, input);
      assert.equal(stamp(region.withoutPlanRegions(text)), GOLDEN[name][op], `${name} ${op}`);
    }
  });
}

test('F1: a legacy Prompt section that holds the block keeps it when the prompt is cleared or changed', async () => {
  const input = withBlock(INPUTS.legacy);
  for (const work of [h => h.repo.clearPrompt(PATH), h => h.repo.updateNote(PATH, { prompt: '' }), h => h.repo.updateNote(PATH, { prompt: 'Fresh ask' })]) {
    const h = fresh(input);
    await work(h);
    hasOne(h.contents.get(PATH), INPUTS.legacy);
  }
});

test('F2: the rebuild of links is stable: a second run gives the same bytes, and a block already in place is not moved', async () => {
  for (const name of ['shell', 'refs', 'crlf']) {
    const h = fresh(withBlock(INPUTS[name]));
    const once = h.repo.derivedNoteContent(h.files.get(PATH), h.contents.get(PATH), new Map([[PATH, OWNER]]), new Map());
    const twice = h.repo.derivedNoteContent(h.files.get(PATH), once, new Map([[PATH, OWNER]]), new Map());
    assert.equal(twice, once, name);
    hasOne(once, INPUTS[name]);
    const unowned = h.repo.derivedNoteContent(h.files.get(PATH), h.contents.get(PATH), new Map(), new Map()) ?? h.contents.get(PATH);
    assert.equal(unowned, h.contents.get(PATH), `${name}: an unchanged rebuild leaves the file as it is`);
  }
});

test('F2: restoring a field (undo) keeps the block', async () => {
  const h = fresh(withBlock(INPUTS.shell));
  await h.repo.updateNote(PATH, { detail: 'AI detail', aiDetail: 'rewrite' });
  const hash = /detail-ai-hash: "?([^"\n]*)"?/.exec(h.contents.get(PATH))[1];
  await h.repo.updateNote(PATH, { detail: 'Older', detailAiHash: '' });
  await h.repo.updateNote(PATH, { detail: 'AI detail', detailAiHash: hash });
  hasOne(h.contents.get(PATH), INPUTS.shell);
});

test('F5: taking the block out gives the note as it was without it, wherever it stood', () => {
  const A = 'First paragraph\n', B = 'Second paragraph\n';
  const cases = [
    [`${A}\n${BLOCK}\n\n${B}`, `${A}\n${B}`], [`${A}${BLOCK}\n${B}`, `${A}${B}`], [`${A}\n${BLOCK}\n`, A],
    [`${BLOCK}\n\n${A}`, `\n${A}`], [`---\ntitle: x\n---\n${BLOCK}\n${A}`, `---\ntitle: x\n---\n${A}`],
    [`${A}\n${BLOCK}`, A], [`${A.replace(/\n/g, '\r\n')}${BLOCK.replace(/\n/g, '\r\n')}\r\n${B.replace(/\n/g, '\r\n')}`, `${A}${B}`.replace(/\n/g, '\r\n')]
  ];
  for (const [text, expected] of cases) {
    const taken = region.takePlanRegions(text);
    assert.equal(taken.body, expected, JSON.stringify(text));
    assert.equal(region.withoutPlanRegions(text), expected);
    assert.equal(taken.regions.length, 1);
  }
  assert.equal(region.withoutPlanRegions('No block here\n'), 'No block here\n');
});

test('F5: put after take puts the same bytes back, before the Reference Links block when there is one, else at the end', () => {
  const body = `Text\n\n<!-- visual-agent-map:references:start -->\n> refs\n<!-- visual-agent-map:references:end -->\n`;
  const { regions } = region.takePlanRegions(`Text\n\n${BLOCK}\n`);
  assert.equal(region.putPlanRegions(body, regions), `Text\n\n${BLOCK}\n\n<!-- visual-agent-map:references:start -->\n> refs\n<!-- visual-agent-map:references:end -->\n`);
  assert.equal(region.putPlanRegions('Text\n', regions), `Text\n\n${BLOCK}\n`);
  assert.equal(region.putPlanRegions('Text', regions), `Text\n\n${BLOCK}\n`);
  assert.equal(region.putPlanRegions('Text\n', []), 'Text\n');
});

test('F6: marker text in a code block is not a block; a block after an unclosed code block in Detail is still found', () => {
  const fenced = `Text\n\n\`\`\`\n${BLOCK}\n\`\`\`\n`;
  assert.equal(region.takePlanRegions(fenced).regions.length, 0);
  assert.equal(region.withoutPlanRegions(fenced), fenced);
  assert.equal(region.withoutPlanRegions(`---\nnote: "${P_START}"\n---\ntext\n`), `---\nnote: "${P_START}"\n---\ntext\n`);
  const unclosed = withBlock(INPUTS.fenced);
  assert.equal(region.takePlanRegions(unclosed).regions.length, 1);
});

// ---- F3: the Detail and its hash do not depend on the block ------------------------------------------------------------------------
test('F3: adding, changing or dragging the block into Detail changes neither the Detail nor its hash (marked and legacy notes)', async () => {
  for (const [name, edits] of [['shell', [withBlock, input => input.replace(/AI words\n/, `AI words\n\n${BLOCK}\n`)]], ['legacy', [withBlock, input => input.replace('Legacy detail without markers\n', `Legacy detail without markers\n\n${BLOCK}\n`)]]]) {
    const plainRepo = fresh(INPUTS[name]);
    if (name === 'shell') await plainRepo.repo.updateNote(PATH, { detail: 'AI words', aiDetail: 'rewrite' });
    const base = plainRepo.contents.get(PATH);
    const before = await plainRepo.repo.readNote(PATH);
    const stored = /detail-ai-hash: "?([^"\n]*)"?/.exec(base)?.[1];
    for (const edit of edits) {
      for (const changed of [edit(base), edit(base).replace('Research plan', 'Edited plan')]) {
        assert.notEqual(changed, base);
        const h = fresh(changed);
        const now = await h.repo.readNote(PATH);
        assert.equal(now.detail, before.detail, `${name}: Detail`);
        assert.equal(now.newFindings, before.newFindings);
        assert.equal(now.prompt, before.prompt);
        if (stored) assert.equal(detailHash.detailAiHash(now.detail), stored, `${name}: hash`);
      }
    }
  }
});

test('F3: a pure AI Detail still merges after the block was added: the follow-up write is allowed and keeps the block', async () => {
  const h = fresh(INPUTS.shell);
  await h.repo.updateNote(PATH, { detail: 'AI words', aiDetail: 'rewrite' });
  h.contents.set(PATH, withBlock(h.contents.get(PATH)));
  await h.repo.updateNote(PATH, { detail: 'AI words again', aiDetail: 'follow-up' });
  const hash = /detail-ai-hash: "?([^"\n]*)"?/.exec(h.contents.get(PATH))?.[1];
  assert.equal(hash, detailHash.detailAiHash((await h.repo.readNote(PATH)).detail), 'the hash follows the new AI Detail');
  hasOne(h.contents.get(PATH), INPUTS.shell);
});

// ---- F4: a damaged block loses no line ------------------------------------------------------------------------------------------
const DAMAGED = {
  'start marker missing': BLOCK.split('\n').slice(1).join('\n'),
  'end marker missing': BLOCK.split('\n').slice(0, -1).join('\n'),
  'two blocks': null
};
const damaged = (kind, input) => {
  const eol = eolOf(input);
  if (kind === 'two blocks') return withBlock(input).replace(/\n?$/, eol) + eol + BLOCK.replace('price', 'cost').replace(/\n/g, eol) + eol;
  return withBlock(input).replace(blockIn(input), DAMAGED[kind].replace(/\n/g, eol));
};
for (const kind of Object.keys(DAMAGED))
  for (const name of ['shell', 'legacy', 'refs', 'crlf']) {
    test(`F4 (${kind}, ${name}): after every write each line of the damaged block is still there`, async () => {
      const input = damaged(kind, INPUTS[name]);
      const lines = input.split(/\r?\n/).filter(line => line.includes('plan:') || line.startsWith('> ') && /point|rent|price|cost|break even|answers|plan/i.test(line));
      assert.ok(lines.length >= 4, kind);
      const written = await run(input);
      for (const [op, text] of Object.entries(written)) {
        if (op === 'read' || text === null || text.startsWith('ERR')) continue;
        const have = text.split(/\r?\n/);
        for (const line of lines) assert.ok(have.includes(line), `${kind} ${name} ${op}: lost "${line}"\n${text}`);
      }
    });
  }

test('F4: reading and updating through the repository: none, one (damaged too), two blocks are told apart; two are never written', async () => {
  const none = fresh(INPUTS.shell);
  assert.deepEqual(S.plain(await none.repo.readPlanBlock(PATH)), { kind: 'none' });
  const one = fresh(withBlock(INPUTS.shell));
  assert.deepEqual(S.plain(await one.repo.readPlanBlock(PATH)), { kind: 'one', lines: BLOCK_LINES });
  const torn = fresh(damaged('end marker missing', INPUTS.shell));
  assert.deepEqual(S.plain(await torn.repo.readPlanBlock(PATH)), { kind: 'one', lines: BLOCK_LINES });
  const lostStart = fresh(damaged('start marker missing', INPUTS.shell));
  assert.deepEqual(S.plain(await lostStart.repo.readPlanBlock(PATH)), { kind: 'one', lines: BLOCK_LINES });
  const two = fresh(damaged('two blocks', INPUTS.shell)), before = two.contents.get(PATH);
  assert.deepEqual(S.plain(await two.repo.readPlanBlock(PATH)), { kind: 'ambiguous' });
  assert.equal(await two.repo.updatePlanBlock(PATH, lines => [...lines, '> more']), 'discarded');
  assert.equal(two.contents.get(PATH), before);
  await torn.repo.updatePlanBlock(PATH, lines => [...lines, '> more']);
  assert.deepEqual(S.plain(await torn.repo.readPlanBlock(PATH)), { kind: 'one', lines: [...BLOCK_LINES, '> more'] });
  assert.equal(blocksOf(torn.contents.get(PATH)).length, 1, 'a torn block is closed with both markers');
});

// ---- updatePlanBlock: only the block, the guards of an AI writer ------------------------------------------------------------------
test('updatePlanBlock: replaces the block lines in place and changes nothing else, `updated` included; no block adds one; same lines write nothing', async () => {
  for (const name of ['shell', 'refs', 'crlf']) {
    const input = withBlock(INPUTS[name]), h = fresh(input);
    assert.equal(await h.repo.updatePlanBlock(PATH, lines => lines.map(line => line.replace('rent', 'rent (edited)'))), 'written');
    assert.equal(h.contents.get(PATH), input.replace('> - rent', '> - rent (edited)'), name);
    h.contents.set(PATH, input);
    await h.repo.updatePlanBlock(PATH, lines => lines);
    assert.equal(h.contents.get(PATH), input);
  }
  const bare = fresh(INPUTS.refs);
  await bare.repo.updatePlanBlock(PATH, () => BLOCK_LINES);
  assert.equal(bare.contents.get(PATH), INPUTS.refs.replace('\n<!-- visual-agent-map:references:start -->', `\n${BLOCK}\n\n<!-- visual-agent-map:references:start -->`), 'added before the links');
  const empty = fresh(INPUTS.shell);
  await empty.repo.updatePlanBlock(PATH, lines => lines);
  assert.equal(empty.contents.get(PATH), INPUTS.shell, 'nothing to add');
  const marked = fresh(INPUTS.shell);
  await marked.repo.updatePlanBlock(PATH, () => ['> a', `> ${P_END}`, '> b']);
  assert.equal(blocksOf(marked.contents.get(PATH)).length, 1, 'a marker in a line does not end the block');
});

test('updatePlanBlock: refuses an AI card and a stopped run, like the guarded raw write', async () => {
  const card = withBlock(INPUTS.shell).replace('agent-map-node: true', 'agent-map-node: true\nai-card: true');
  const h = fresh(card);
  await assert.rejects(h.repo.updatePlanBlock(PATH, lines => [...lines, '> more']));
  assert.equal(h.contents.get(PATH), card);
  const stopped = fresh(withBlock(INPUTS.shell)), text = stopped.contents.get(PATH);
  assert.equal(await stopped.repo.updatePlanBlock(PATH, lines => [...lines, '> more'], { authorize: () => false }), 'discarded');
  assert.equal(stopped.contents.get(PATH), text);
  const locked = fresh(withBlock(INPUTS.shell).replace('agent-map-node: true', 'agent-map-node: true\nai-locked: true'));
  assert.equal(await locked.repo.updatePlanBlock(PATH, lines => [...lines, '> more']), 'discarded');
});

// ---- F7: text of a field can never make a block ---------------------------------------------------------------------------------
test('F7: a plan marker inside any text field is cut out: no block appears, an existing block stays the only one', async () => {
  const fake = `before\n${BLOCK.replace('rent', 'FAKE')}\nafter`;
  const patch = { title: `T ${P_START}`, summary: fake, prompt: fake, rules: fake, detail: fake, newFindings: fake, thinkingOrigin: fake };
  for (const input of [INPUTS.shell, withBlock(INPUTS.shell), INPUTS.legacy]) {
    const h = fresh(input);
    await h.repo.updateNote(PATH, patch);
    const text = h.contents.get(PATH);
    assert.ok(!text.includes('FAKE') || !blocksOf(text).some(found => found.includes('FAKE')), 'no fake block');
    assert.equal(blocksOf(text).length, input.includes(P_START) ? 1 : 0, text);
    assert.equal((text.match(/visual-agent-map:plan:/g) || []).length, input.includes(P_START) ? 2 : 0, text);
    if (input.includes(P_START)) hasOne(text, INPUTS.shell);
  }
  const h = fresh(INPUTS.shell);
  await h.repo.updateNoteGuarded(PATH, { detail: fake, aiDetail: 'rewrite' }, { rejectAiCard: true });
  assert.deepEqual(S.plain(await h.repo.readPlanBlock(PATH)), { kind: 'none' });
});

// ---- readers: the block is not knowledge ------------------------------------------------------------------------------------------
test('reader: readNote keeps the block out of Prompt, Rules, Findings and Detail, for a legacy note without Detail markers too', async () => {
  const rules = INPUTS.legacy.replace('## Working Findings', '## Rules\n\nRule text\n\n## Working Findings');
  for (const input of [INPUTS.shell, INPUTS.legacy, rules]) {
    const all = [input, ...['Rule text', 'Found', 'Second ask line', '> Ask?'].filter(m => input.includes(m)).map(marker => {
      const at = input.indexOf('\n', input.indexOf(marker)) + 1;
      return input.slice(0, at) + `${BLOCK}\n` + input.slice(at);
    })];
    const expected = await fresh(input).repo.readNote(PATH);
    for (const changed of all.slice(1)) {
      const now = await fresh(changed).repo.readNote(PATH);
      for (const key of ['title', 'summary', 'prompt', 'rules', 'detail', 'newFindings', 'preview', 'thinkingOrigin'])
        assert.equal(now[key], expected[key], `${key}\n${changed}`);
    }
  }
});

test('living-node-region: livingNoteWithoutManaged and livingNoteForModel drop the block: map sources, chat, research sources, revisions, AI-card sources', () => {
  const plain = INPUTS.shell, withPlan = withBlock(plain);
  assert.equal(livingRegion.livingNoteWithoutManaged(withPlan), plain);
  assert.equal(living.livingNoteForModel(withPlan), plain);
  const body = '---\nagent-map-node: true\nai-card: true\n---\n# R\n\n## Detail\n\ntext\n\n' + ['<!-- vam-living-node:begin v1 -->', '', '## Living Node', '', '### Current output', '- Ownership: "ai"', '', '> an answer', '', '<!-- vam-living-node:end v1 -->'].join('\n') + '\n';
  const livingWithPlan = body.replace('text\n', `text\n\n${BLOCK}\n`);
  const view = living.livingNoteForModel(body);
  assert.equal(living.livingNoteForModel(livingWithPlan), view.replace(/^/, ''), 'a Living note is read the same with or without the block');
  assert.ok(!living.livingNoteForModel(livingWithPlan).includes('plan:') && !living.livingNoteForModel(livingWithPlan).includes('Research plan'));
  const { sourceRevision } = S.load('ai/reference-materials.ts', { obsidian: S.obsidian });
  assert.equal(sourceRevision(living.livingNoteForModel(withPlan)), sourceRevision(living.livingNoteForModel(plain)));
  for (const torn of [`${withPlan}\n<!-- vam-living-node:begin v1 -->\nx`, `${withPlan}\n<!-- vam-living-node:end v1 -->\n`])
    assert.ok(!livingRegion.livingNoteWithoutManaged(torn).includes('Research plan'));
});

test('reader: the Living reader\'s official tab shows no plan block', async () => {
  const rendered = [];
  const view = require('./support-replay.cjs').loadSource(`
export { LivingReaderView } from "./experiences/visual-map/living-node-reader";
export { setUiLanguage } from "./i18n";
`, { obsidian: { ...S.obsidian, Component: class { load() {} unload() {} }, ItemView: class { constructor() { this.contentEl = dom.element('div'); this.app = { vault: { read: async () => INPUTS.shell + `\n${BLOCK}\n` } }; } }, MarkdownRenderer: { render: async (_app, text) => { rendered.push(text); } } } });
  const reader = new view.LivingReaderView({});
  await reader.show({ path: 'a.md' }, 'preview', 'owner');
  reader.tab = 'official';
  await reader.paint();
  const shown = rendered.at(-1);
  assert.ok(shown.includes('Body text'), shown);
  assert.ok(!shown.includes('Research plan') && !shown.includes('plan:start') && !shown.includes('break even'), shown);
});

test('share exporter: a note embedded from outside the map is read without the plan block', async () => {
  class FileSystemAdapter { getBasePath() { return '/Users/me/Vault'; } }
  const module = S.load('experiences/sharing/share-exporter.ts', { obsidian: { ...S.obsidian, FileSystemAdapter, Component: class { load() {} unload() {} addChild() {} removeChild() {} } } });
  const files = { 'Folder/Ordinary.md': { path: 'Folder/Ordinary.md', extension: 'md', text: `---\nagent-map-node: true\nvisual-agent-map: other\n---\nPUBLIC-BODY\n\n${BLOCK}\n\nPUBLIC-TAIL` } };
  const app = { vault: { adapter: new FileSystemAdapter(), getName: () => 'V', cachedRead: async file => file.text }, metadataCache: { getFirstLinkpathDest: ref => files[`Folder/${ref}.md`] ?? null } };
  const node = { id: 'a', path: 'Folder/A.md', parentId: null, x: 0, y: 0, collapsed: false };
  const map = { id: 'm', title: 'M', outputLanguage: 'en', viewport: { x: 0, y: 0, zoom: 1 }, nodes: [node] };
  const exporter = new module.ShareExporter(app, { map, notes: new Map(), mapPath: 'Maps/M/Map.md' }, { vamVersion: '1', language: 'en' });
  const embeds = await exporter.readEmbeds('![[Ordinary]]', 'Folder/A.md', 'a', 0);
  const shown = embeds.get('Ordinary');
  assert.ok(shown.includes('PUBLIC-BODY') && shown.includes('PUBLIC-TAIL'), shown);
  assert.ok(!shown.includes('Research plan') && !shown.includes('break even') && !shown.includes('rent'), shown);
});

test('Live Preview: the plan marker lines are hidden like the other machine markers', () => {
  const { INTERNAL_MARKER_LINE } = S.load('experiences/markdown-context/internal-markers.ts', { obsidian: { ...S.obsidian, editorLivePreviewField: {} } });
  assert.ok(INTERNAL_MARKER_LINE.test(P_START) && INTERNAL_MARKER_LINE.test(P_END));
  assert.equal(INTERNAL_MARKER_LINE.test('<!-- visual-agent-map:plan:middle -->'), false);
});

// ---- F8: the book pipeline neither mangles nor refuses the block ---------------------------------------------------------------------
test('F8: the book clean-up keeps the block markers, and the exit check does not refuse a chapter that holds a block', () => {
  const chapter = withBlock(INPUTS.shell);
  assert.equal(book.replaceBodyImages(chapter, new Map()), chapter, 'the rebuild leaves the markers as they are');
  assert.equal(book.unsafeBody(chapter, new Set()), false);
  assert.equal(book.unsafeBody(chapter.replace(P_END, '<!-- visual-agent-map:plan:middle -->'), new Set()), true, 'only the exact markers are allowed');
});

test('F8: a chapter written through the guarded commit with the book clean-up keeps the block and is not refused', async () => {
  const h = fresh(withBlock(INPUTS.shell));
  const outcome = await h.repo.updateNoteGuarded(PATH, { detail: 'New chapter text' }, { finalize: text => (book.unsafeBody(book.replaceBodyImages(text, new Map()), new Set()) ? null : book.replaceBodyImages(text, new Map())) });
  assert.equal(outcome, 'written');
  hasOne(h.contents.get(PATH), INPUTS.shell);
});

// ---- nested markers and a region that was not in the file ----------------------------------------------------------------------------
test('F7: markers nested inside markers, two levels deep, never leave a working marker or make a block', async () => {
  const nest = marker => marker.replace('-->', '<!-- visual-agent-map:plan:end -->-->').replace('<!--', '<!--<!-- visual-agent-map:plan:start -->');
  const deep = nest(nest(P_START)), deepEnd = nest(nest(P_END));
  const hostile = `a\n${deep}\n> [!note]- FAKE\n${deepEnd}\nb\n${P_START.slice(0, 10)}${P_START}${P_START.slice(10)}`;
  assert.ok(!/visual-agent-map:plan:(?:start|end)/.test(region.withoutPlanMarkers(hostile)), region.withoutPlanMarkers(hostile));
  assert.equal(region.withoutPlanMarkers('plain <!-- other --> text'), 'plain <!-- other --> text');
  for (const field of ['detail', 'summary', 'newFindings']) {
    const h = fresh(INPUTS.shell);
    await h.repo.updateNote(PATH, { [field]: hostile });
    assert.deepEqual(S.plain(await h.repo.readPlanBlock(PATH)), { kind: 'none' }, field);
    assert.equal(/visual-agent-map:plan:/.test(h.contents.get(PATH)), false, field);
  }
});

test('finalize: a region that first appears in the patched text goes through finalize; one the file already had is exempt', () => {
  const { repo } = fresh(INPUTS.shell);
  const clean = text => text.replace(/<!--/g, '&lt;!--');
  const known = withBlock(INPUTS.shell), fake = known.replace('rent', 'FAKE').replace('Body text', `Body text\n\n${BLOCK.replace('rent', 'FAKE2')}`);
  const out = repo.finalizedWithPlan(known, fake, clean);
  assert.ok(out.includes(BLOCK), 'the known block is intact');
  assert.ok(out.includes('&lt;!-- visual-agent-map:plan:start -->') && out.includes('FAKE2'), 'the new region was cleaned like text');
  assert.equal(blocksOf(out).length, 1);
  assert.equal(repo.finalizedWithPlan(known, known, text => (text.includes('<!--') ? clean(text) : text)).includes(BLOCK), true);
  assert.equal(repo.finalizedWithPlan(known, known, () => null), null);
});

// ---- packet C gaps: reference text, the book read-through edit ------------------------------------------------------------------------
test('0a: a VAM note used as reference text does not carry its plan block; a note without one is byte-identical', async () => {
  const api = S.load('ai/reference-materials.ts', { obsidian: S.obsidian });
  const read = text => api.readMarkdownFile({ vault: { read: async () => text } }, { extension: 'md', path: 'Note.md' });
  const noted = withBlock(INPUTS.shell);
  const { content } = await read(noted);
  assert.equal(content, region.withoutPlanRegions(noted));
  assert.equal(/visual-agent-map:plan:|Research plan|- rent/.test(content), false);
  for (const [name, text] of Object.entries(INPUTS)) assert.equal((await read(text)).content, text, name);
});

test('0b: the book read-through edit cannot touch or send a plan block that sits in Detail', () => {
  const aiFix = S.load('core/book-pipeline/ai-fix.ts');
  const notes = S.load('core/book-pipeline/note-sections.ts');
  const raw = INPUTS.shell.replace('Body text\n', `Body text. Filler sentence here.\n\n${BLOCK}\n`);
  const detail = notes.detailBlockOf(raw);
  assert.ok(detail.includes(BLOCK), 'the block really sits in Detail');
  // What the model is shown comes from the parsed card, which has no block (see F3).
  const shown = region.withoutPlanRegions(raw);
  assert.equal(shown.includes('visual-agent-map:plan'), false);
  const cut = (quote, text = detail) => aiFix.applyAiEdits(text, [{ id: 'R1' }], [{ id: 'R1', quote, replacement: '' }], { shown: notes.detailBlockOf(shown), cutOnly: true });
  const ok = cut(' Filler sentence here.');
  assert.equal(ok.applied, 1);
  assert.ok(ok.text.includes(BLOCK), 'the block is byte for byte after a cut elsewhere');
  const inBlock = cut('rent');
  assert.equal(inBlock.applied, 0, 'a quote that is only in the block is refused: the model never saw it');
  assert.equal(notes.replaceDetailBlock(raw, ok.text).includes(BLOCK), true);
});

// ---- review round 7, B3: a block without a start marker must not be put back directly under a quote ---------------------------------
test('B3: a region with no start marker is put back with a blank line above it, so the quote above is not read into it', () => {
  const text = `# A\n\n## Detail\n> [!note]- Research plan\n> - x\n${P_END}\n\n> [!info]- Prompt\n> ask\n`;
  const { body, regions } = region.takePlanRegions(text);
  assert.equal(regions.length, 1);
  const back = region.putPlanRegions(body, regions);
  const again = region.takePlanRegions(back);
  assert.deepEqual(again.regions.map(item => item.text.trim()), regions.map(item => item.text.trim()));
  assert.equal(again.body, body);
  assert.equal(back.includes('> ask\n> [!note]'), false);
});

test('B3: seeded fuzz: every writer keeps every plan region and treats the rest as if the regions were not there, and the regions read back the same', async () => {
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const pick = list => list[Math.floor(rnd() * list.length)];
  let n = 0;
  const user = () => `user line ${++n}.`;
  const fence = '`'.repeat(3);
  const head = FM.replace(/model-source: workspace\n|cssclasses:\n {2}- visual-agent-map-node\n|updated: .*\n|preview-auto-hash: .*\n/g, '');
  const blockOf = kind => {
    const quote = ['> [!note]- Research plan', '> **Points**', `> - ${user()}`, `> ${user()}`];
    return { ok: [P_START, ...quote, P_END], nostart: [...quote, P_END], noend: [P_START, ...quote], two: [P_START, ...quote, P_END, '', P_START, `> ${user()}`, P_END], free: [P_START, ...quote, user(), '', user(), P_END], endonly: [P_END], endq: [`> ${user()}`, P_END], startonly: [P_START] }[kind];
  };
  const ops = {
    title: { title: 'Beta' }, summary: { summary: 'NS' }, prompt: { prompt: 'NP' }, clear: { prompt: '' }, detail: { detail: 'ND', aiDetail: 'rewrite' },
    find: { newFindings: 'NF' }, status: { status: 'running' }, rules: { rules: 'NR' }
  };
  const blanks = text => text.replace(/updated: .*/, 'updated: X').replace(/\r\n/g, '\n').replace(/\n{2,}/g, '\n\n').trimEnd();
  const apply = async (text, op) => {
    const h = fresh(text);
    if (op === 'clearPrompt') await h.repo.clearPrompt(PATH);
    else if (op === 'derived') return h.repo.derivedNoteContent(h.files.get(PATH), text, new Map([[PATH, OWNER]]), new Map());
    else await h.repo.updateNote(PATH, ops[op]);
    return h.contents.get(PATH);
  };
  const breaches = [];
  for (let i = 0; i < 240; i++) {
    const legacy = rnd() < 0.3;
    const code = rnd() < 0.25 ? [fence + 'js', P_START, `x ${user()}`, P_END, ...(rnd() < 0.5 && !legacy ? [] : [fence])] : [];
    const detail = [user(), '', ...code, user()];
    const base = ['# Alpha', '', '## Current Summary', '', 'Sum', '', ...(legacy ? ['## Prompt', '', user(), ''] : []), '## Detail', '', ...(legacy ? detail : ['<!-- visual-agent-map:detail:start -->', ...detail, '<!-- visual-agent-map:detail:end -->']), '', ...(legacy ? [] : ['> [!info]- Prompt', `> ${user()}`, '']), '## Rules', '', user(), '', '## Working Findings', '', user(), '', ...(rnd() < 0.5 ? ['## My own', '', user(), `> ${user()}`, ''] : []), ...(rnd() < 0.5 ? [REFS.trim()] : []), ...(rnd() < 0.3 ? ['', fence, user()] : [])];
    const kind = pick(['ok', 'nostart', 'noend', 'two', 'free', 'nostart', 'nostart', 'endonly', 'endq', 'startonly', 'endonly']);
    const at = Math.floor(rnd() * (base.length + 1));
    const pad = pick([0, 1, 2, 3]);
    const lines = [...base.slice(0, at), ...(pad & 1 ? [''] : []), ...blockOf(kind), ...(pad & 2 ? [''] : []), ...base.slice(at)];
    const eol = rnd() < 0.25 ? '\r\n' : '\n';
    const input = head + lines.join(eol) + (rnd() < 0.3 ? '' : eol);
    const taken = region.takePlanRegions(input);
    for (const op of [...Object.keys(ops), 'derived', 'clearPrompt']) {
      const out = await apply(input, op);
      if (out === null) continue;
      const again = region.takePlanRegions(out);
      const same = JSON.stringify(again.regions.map(item => item.text.trim())) === JSON.stringify(taken.regions.map(item => item.text.trim()));
      const plain = blanks(region.withoutPlanRegions(out)) === blanks(await apply(taken.body, op));
      if (!same || !plain) breaches.push({ op, kind, same, plain });
    }
  }
  assert.deepEqual(breaches, []);
});

// ---- review round 8, R8-3: putPlanRegions checks its own result ------------------------------------------------------------------------
test('R8-3: regions put back always read back as the same regions and the same body (end marker only, open code block after)', () => {
  const tick = '`'.repeat(3);
  const cases = {
    'end marker only, open code block at the end': { body: `# A\n\ntext\n\n${tick}\ncode\n`, text: `${P_END}\n` },
    'end marker only under a quote': { body: `# A\n\n> quote\n`, text: `${P_END}\n` },
    'start marker only before a quote': { body: `# A\n\n> quote\n`, text: `${P_START}\n` },
    'quote and end marker, body ends in an open code block': { body: `# A\n\ntext\n${tick}js\n${REFS}`, text: `> q\n${P_END}\n` },
    'no newline at the end': { body: '# A\n> quote', text: `${P_END}\n` },
    'two damaged regions in a row': { body: `# A\n\ntext\n${tick}\ncode\n`, text: `> a\n${P_END}\n`, second: `\n> b\n${P_END}\n` }
  };
  for (const [name, one] of Object.entries(cases)) {
    const regions = [{ text: one.text, complete: false }, ...(one.second ? [{ text: one.second, complete: false }] : [])];
    const back = region.putPlanRegions(one.body, regions);
    const again = region.takePlanRegions(back);
    assert.deepEqual(S.plain(again.regions.map(item => item.text.trim())), regions.map(item => item.text.trim()), name);
    const lines = text => text.split(/\r?\n/).filter(line => line.trim());
    assert.deepEqual(S.plain(lines(again.body)), lines(one.body), name);
  }
});

// ---- review round 9, R9-2: taking regions out and putting them back a second time changes nothing ------------------------------------------
test('R9-2: a note ending in an open code block: take out and put back twice gives the same bytes, on the function and through updateNote (LF and CRLF)', async () => {
  const tick = '`'.repeat(3);
  for (const eolName of ['LF', 'CRLF']) {
    const fix = text => (eolName === 'CRLF' ? text.replace(/\n/g, '\r\n') : text);
    const base = fix(`# A\n\n## My notes\n\n${tick}\nopen code\n`);
    const block = fix(`\n${BLOCK}\n`);
    let text = region.putPlanRegions(base, [{ text: block, complete: true }]);
    const cycle = current => { const out = region.takePlanRegions(current); return region.putPlanRegions(out.body, out.regions); };
    const once = cycle(text), twice = cycle(once);
    assert.equal(twice, once, `${eolName}: function, second cycle`);
    assert.equal(cycle(twice), once, `${eolName}: function, third cycle`);
    assert.equal(region.takePlanRegions(once).regions.map(item => item.text.trim()).join('|'), BLOCK.replace(/\n/g, fix('\n')) , `${eolName}: region text kept`);
    assert.equal(region.withoutPlanRegions(once).split(/\r?\n/).filter(line => line.trim()).join('\n'), base.split(/\r?\n/).filter(line => line.trim()).join('\n'), `${eolName}: body kept`);
    // Through the real repository save: the same patch again must not move a line.
    const h = fixture('en'); const file = new TFile(PATH); h.files.set(PATH, file);
    h.contents.set(PATH, fix(SHELL.replace('Body text', 'Body text\n\n## My notes\n\n```\nopen code')));
    await h.repo.updateNote(PATH, { summary: 'S' });
    h.contents.set(PATH, region.putPlanRegions(h.contents.get(PATH), [{ text: block, complete: true }]));
    const saved = [];
    for (let i = 0; i < 4; i++) { await h.repo.updateNote(PATH, { summary: 'S' }); saved.push(stamp(h.contents.get(PATH))); }
    assert.deepEqual(saved.map(item => item.split(/\r?\n/).length), Array(4).fill(saved[0].split(/\r?\n/).length), `${eolName}: line count stays`);
    assert.ok(saved.every(item => item === saved[0]), `${eolName}: bytes stay`);
    assert.ok(saved[0].includes(BLOCK.replace(/\n/g, fix('\n'))), `${eolName}: block kept`);
  }
});

// ---- review round 7, M1: a one-line code span is not a fence --------------------------------------------------------------------------
test('M1: a one-line code span at the start of a line (backticks around text) does not open a fence; a real fence still does', () => {
  const tick = '`'.repeat(3);
  const block = `${P_START}\n${BLOCK_LINES.join('\n')}\n${P_END}\n`;
  const span = `# A\n\n${tick}npm i${tick}\n\n${block}`;
  assert.equal(region.readPlanLines(span).kind, 'one');
  assert.equal(region.takePlanRegions(span).regions.length, 1);
  assert.equal(region.readPlanLines(`# A\n\n${tick}js a\`b\n\n${block}`).kind, 'one', 'an info text with a backtick does not open a fence');
  assert.equal(region.readPlanLines(`# A\n\n${tick}js\ncode\n\n${block}`).kind, 'none', 'a real fence hides the markers');
  assert.equal(region.readPlanLines(`# A\n\n~~~ x\`y\ncode\n${block}`).kind, 'none', 'a tilde fence may have a backtick in its info text');
});

// ---- review round 7, M2: a new note's first text cannot carry a marker ---------------------------------------------------------------
test('M2: createNote: markers in the first detail, summary or origin never make a block; text without markers is byte-identical', async () => {
  const P = require('./support-research-plan.cjs');
  const h = await P.harness({ plan: P.goodPlan });
  const forged = `Real text\n\n${P_START}\n> **Points**\n> - forged\n${P_END}\n\nMore`;
  const make = (title, initial) => h.repo.createNote(title, 'm', h.view.map, P.MAP, 'workspace', initial);
  for (const [field, initial] of [['detail', { detail: forged }], ['summary', { summary: forged }], ['origin', { thinkingOrigin: forged }]]) {
    const note = await make(`Forged ${field}`, initial);
    const text = h.contents.get(note.path);
    assert.equal(/visual-agent-map:plan:/.test(text), false, field);
    assert.deepEqual(S.plain(await h.repo.readPlanBlock(note.path)), { kind: 'none' }, field);
  }
  const clean = await make('Clean', { detail: 'plain <!-- other --> text', summary: 'plain summary' });
  assert.equal(h.contents.get(clean.path).includes('plain <!-- other --> text'), true);
  assert.equal((await h.repo.readNote(clean.path)).detail, 'plain <!-- other --> text');
});

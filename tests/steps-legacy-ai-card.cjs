// The AI card (Living Node) feature was removed. A note it left behind opens as an ordinary card, stays locked against AI
// writes, and is never rewritten by reading it; its managed parts never reach a provider.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const support = require('./support.cjs');

const MAP = 'Agent Workspace/Topics/map-old/Map.md';
const REGION = '<!-- vam-living-node:begin v1 -->\nGenerated body\n<!-- vam-living-node:end v1 -->';

async function oldVault() {
  const { repo, app, contents } = support.fixture('en', { linkIndex: true });
  repo.settings = { ...support.DEFAULT_SETTINGS, language: 'en', cliModel: 'gpt-6-luna' };
  const map = { id: 'map-old', title: 'Old', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-old');
  const node = await repo.createNote('Old AI card', 'gpt-6-luna', map, MAP, 'workspace', { summary: 'Kept summary' });
  Object.assign(node, { parentId: null, x: 0, y: 0 });
  map.nodes.push(node);
  const text = contents.get(node.path).replace(/^(---\n)/, '$1ai-card: true\nliving-node-refs:\n  - "card:x"\nliving-node-region-hash: abc\n') + '\n' + REGION + '\n';
  contents.set(node.path, text);
  return { repo, app, contents, node, map, text };
}

test('a saved AI card opens as an ordinary, AI-locked card and reading it changes no byte', async () => {
  const h = await oldVault();
  const note = await h.repo.readNote(h.node.path, h.map);
  assert.equal(note.title, 'Old AI card');
  assert.equal(note.summary, 'Kept summary');
  assert.equal(note.aiLocked, true);
  assert.equal('aiCard' in note, false);
  assert.equal(h.contents.get(h.node.path), h.text, 'reading is a no-op');
  await h.repo.readNote(h.node.path, h.map);
  assert.equal(h.contents.get(h.node.path), h.text, 'and idempotent');
});

test('legacy markers: the managed parts are cut for a provider, other text and a second pass are unchanged', () => {
  const L = support.load('core/legacy-ai-card.ts');
  const text = '---\nai-card: true\nliving-node-refs: [a]\ntitle: T\n---\nBefore\n' + REGION + '\nAfter\n';
  assert.equal(L.isLegacyAiCard(text, { 'ai-card': true }), true);
  assert.equal(L.isLegacyAiCard('---\ntitle: T\n---\nplain\n', {}), false);
  const cut = L.legacyNoteWithoutManaged(text);
  assert.equal(cut, '---\nai-card: true\ntitle: T\n---\nBefore\n\nAfter\n');
  assert.equal(L.legacyNoteWithoutManaged(cut), cut);
  const plain = '---\ntitle: T\n---\nplain `code` [[link]]\n';
  assert.equal(L.legacyNoteWithoutManaged(plain), plain, 'a note with none of it is returned as it is');
  assert.equal(L.legacyAiCardText(text, y => ({ 'ai-card': true })), true);
});

test('a rebuild of derived data and an owner edit keep the legacy region byte for byte; a second pass changes nothing', async () => {
  const h = await oldVault();
  const region = REGION;
  await h.repo.rebuildDerivedData();
  const afterRebuild = h.contents.get(h.node.path);
  assert.ok(afterRebuild.includes(region), 'the region is intact after a rebuild');
  await h.repo.rebuildDerivedData();
  assert.equal(h.contents.get(h.node.path), afterRebuild, 'idempotent');
  await h.repo.updateNote(h.node.path, { summary: 'Edited by the owner' });
  const edited = h.contents.get(h.node.path);
  assert.ok(edited.includes(region), 'the region survives an ordinary edit');
  assert.match(edited, /Edited by the owner/);
  assert.equal(edited.split('vam-living-node:begin').length, 2, 'one region, not duplicated');
});

test('withLegacyRegionHeld: the region comes back untouched wherever the rewrite puts it, and is never lost', () => {
  const L = support.load('core/legacy-ai-card.ts');
  const text = 'A\n' + REGION + '\nB\n';
  assert.equal(L.withLegacyRegionHeld(text, t => t), text);
  assert.equal(L.withLegacyRegionHeld(text, t => t.toUpperCase().replace('<!-- VAM-LEGACY-REGION-HELD -->', '<!-- vam-legacy-region-held -->')), 'A\n' + REGION + '\nB\n'.toUpperCase());
  assert.ok(L.withLegacyRegionHeld(text, () => 'gone\n').includes(REGION), 'a rewrite that drops the place still keeps the region');
  const torn = 'x\n<!-- vam-living-node:begin v1 -->\ny\n';
  assert.equal(L.withLegacyRegionHeld(torn, t => t + 'z'), torn + 'z', 'a torn pair is passed on as it is');
});

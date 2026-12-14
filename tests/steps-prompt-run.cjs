// Saved AI cards: how their Prompt is read (experiences/visual-map/prompt-run.ts) and the `ai-card` / `ai-run-*` /
// `ai-update-mode` frontmatter keys, which stay in existing notes.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const { fixture, obsidian } = S;

const pr = S.load('experiences/visual-map/prompt-run.ts');
const values = S.load('note-values.ts');
// Values from the vm-loaded modules carry another realm's prototypes: compare them as JSON.
const eq = (actual, expected, message) => assert.deepEqual(JSON.parse(JSON.stringify(actual === undefined ? null : actual)), expected, message);

const P = (extra = {}) => ({ prompt: 'p', aiCard: true, ...extra });

/** One new note in a fresh vault, under the name the tests use for it. */
async function harness(key) {
  const { repo, app, contents } = fixture('en');
  const MAP = 'Agent Workspace/Topics/map-a/Map.md';
  const mapDoc = { id: 'map-a', title: 'map-a', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-a');
  await app.vault.create(MAP, S.core.serializeMap(mapDoc));
  const created = await repo.createNote(key, 'gpt-6-luna', mapDoc, MAP, 'workspace');
  await repo.updateNote(created.path, { prompt: `Prompt ${key}` });
  return { repo, app, node: () => created, raw: () => contents.get(created.path) };
}
const updatedOf = h => key => h.raw(key).match(/^updated:.*$/m)?.[0];

test('an AI card is `ai-card: true` and a non-empty Prompt; a Prompt alone (an AI-expanded child) is an ordinary card', () => {
  assert.equal(pr.isAiCard(P({ prompt: '\n ' })), false);
  assert.equal(pr.isAiCard({ prompt: 'p' }), false);
  assert.equal(pr.isAiCard({ prompt: '', aiCard: true }), false);
  assert.equal(pr.isAiCard(P()), true);
  assert.equal(pr.isAiCard(undefined), false);
});

test('promptSourceLinks: only the source line; alias and heading forms; URL and plain names are skipped; duplicates dropped', () => {
  const prompt = ['Compare [[Not a source]]', '資料來源：[[A]]、[[B|alias]] [[C#Heading]] https://example.com [[A]]', '> sources: [[D]]', 'Sources：Plain name', '数据来源: [[E]]'].join('\n');
  eq(pr.promptSourceLinks(prompt), ['A', 'B', 'C', 'D', 'E']);
  eq(pr.promptSourceLinks('資料來源：https://example.com/x'), []);
  eq(pr.promptSourceLinks(''), []);
});

test('splitPrompt: the question and the source notes come apart; other "name: content" lines stay in the question', () => {
  eq(pr.splitPrompt('Why?\n資料來源：[[A]]、[[B]]'), { question: 'Why?', sources: ['A', 'B'] });
  eq(pr.splitPrompt('Why?\nFormat: bullets\nSources: [[A]], [[B|x]]'), { question: 'Why?\nFormat: bullets', sources: ['A', 'B'] });
  eq(pr.splitPrompt('Why?\n资料来源: [[A]]\n資料來源：[[A]]'), { question: 'Why?', sources: ['A'] }, 'a repeated link once');
  eq(pr.splitPrompt('Why?\nSources: Plain name'), { question: 'Why?\nSources: Plain name', sources: [] }, 'a source line with words stays');
  eq(pr.splitPrompt('Why?\n資料來源：https://e.com'), { question: 'Why?\n資料來源：https://e.com', sources: [] });
  eq(pr.splitPrompt(''), { question: '', sources: [] });
});

test('keys: `ai-card` / `ai-run-*` / `ai-update-mode` readers accept only valid values; `reuse-last-result` is not read', () => {
  for (const v of [undefined, false, 'true', 1, null]) assert.equal(values.readAiCard({ 'ai-card': v }), false, String(v));
  assert.equal(values.readAiCard({ 'ai-card': true }), true);
  eq(values.readAiRun({ 'ai-run-at': 't', 'ai-run-result': 'ok', 'ai-run-input': 'k' }), { at: 't', result: 'ok', input: 'k' });
  eq(values.readAiRun({ 'ai-run-at': 't', 'ai-run-result': 'failed' }), { at: 't', result: 'failed' });
  for (const bad of [{}, { 'ai-run-at': 't' }, { 'ai-run-result': 'ok' }, { 'ai-run-at': '', 'ai-run-result': 'ok' }, { 'ai-run-at': 't', 'ai-run-result': 'done' }]) assert.equal(values.readAiRun(bad), undefined);
  assert.equal(values.readAiUpdateMode({ 'ai-update-mode': 'fresh' }), 'fresh');
  for (const v of [undefined, 'top', 'merge', true]) assert.equal(values.readAiUpdateMode({ 'ai-update-mode': v }), undefined, String(v));
  assert.equal(values.readReuseLastResult, undefined);
});

test('keys: writers add and remove their keys, `updated` unchanged, byte round trip; a note with `reuse-last-result` is read as an ordinary card and the key stays', async () => {
  const h = await harness('A');
  const before = h.raw('A');
  await h.repo.writeAiCard(h.node('A').path, true);
  assert.match(h.raw('A'), /^ai-card: true$/m);
  assert.equal((await h.repo.readNote(h.node('A').path)).aiCard, true);
  assert.equal(updatedOf(h)('A'), before.match(/^updated:.*$/m)[0], 'updated is not bumped');
  assert.equal(h.raw('A').replace(/^ai-card: true\n/m, ''), before, 'no other byte changes');
  const on = h.raw('A');
  await h.repo.writeAiCard(h.node('A').path, true);
  assert.equal(h.raw('A'), on, 'already on: byte for byte');
  await h.repo.writeAiUpdateMode(h.node('A').path, 'fresh');
  await h.repo.writeAiCard(h.node('A').path, false);
  assert.match(h.raw('A'), /ai-update-mode: "fresh"/, 'legacy mode survives conversion without controlling new execution');
  assert.equal(h.raw('A').replace(/^ai-update-mode: "fresh"\n/m, ''), before);
  await h.repo.writeAiUpdateMode(h.node('A').path, 'fresh');
  assert.match(h.raw('A'), /^ai-update-mode: "fresh"$/m);
  assert.equal((await h.repo.readNote(h.node('A').path)).aiUpdateMode, 'fresh');
  await h.repo.writeAiUpdateMode(h.node('A').path, 'top');
  assert.equal(h.raw('A'), before, 'keeping old data removes the key');
  await h.repo.writeAiRunStamp(h.node('A').path, { at: '2026-01-02T03:04:05.000Z', result: 'ok', input: 'abc12345' });
  eq((await h.repo.readNote(h.node('A').path)).aiRun, { at: '2026-01-02T03:04:05.000Z', result: 'ok', input: 'abc12345' });
  await h.repo.writeAiRunStamp(h.node('A').path, { at: '2026-01-03T00:00:00.000Z', result: 'failed' });
  eq((await h.repo.readNote(h.node('A').path)).aiRun, { at: '2026-01-03T00:00:00.000Z', result: 'failed', input: 'abc12345' }, 'a failure keeps the last input');
  assert.equal(updatedOf(h)('A'), before.match(/^updated:.*$/m)[0]);
  // A V1 note: the key is neither read nor written, and stays as it is.
  const g = await harness('B');
  await g.app.vault.process(g.app.vault.getAbstractFileByPath(g.node('B').path), c => c.replace(/^(---\n)/, '$1reuse-last-result: true\n'));
  const note = await g.repo.readNote(g.node('B').path);
  assert.equal(note.aiCard, undefined); assert.equal(note.reuseLastResult, undefined);
  await g.repo.writeAiCard(g.node('B').path, true);
  await g.repo.writeAiRunStamp(g.node('B').path, { at: 't', result: 'ok', input: 'k' });
  assert.match(g.raw('B'), /^reuse-last-result: true$/m);
});

test('removeSection("Prompt") leaves a Prompt-looking callout inside a code fence alone', () => {
  const body = S.load('core/repository-note-body.ts', { obsidian });
  const note = [
    '## Current Summary', '', 'S', '',
    '```md', '> [!info]- Prompt', '> example in a code block', '```', '',
    '> [!info]- Prompt', '> Real question', ''
  ].join('\n');
  const out = body.removeSection(note, 'Prompt');
  assert.match(out, /```md\n> \[!info\]- Prompt\n> example in a code block\n```/);
  assert.equal(out.includes('Real question'), false);
});

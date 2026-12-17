// A note written in an output-only language (Japanese…) gets that language's note structure from the language registry:
// English fixed headings and labels, the text as the AI wrote it. Interface languages and existing notes keep theirs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, topicNote, load } = require('./support.cjs');

const { outputStructure } = load('i18n.ts');

const JA = {
  summary: '羅勒と迷迭香はどちらも水はけのよい土を好む。',
  preview: '羅勒と迷迭香はどちらも日当たりと水はけが大切である。',
  detail: '### 主な結論\n\n両方とも日当たりを好む。'
};
const CHINESE_LABELS = /目前摘要|詳細內容|預覽|關聯連結|所屬主題|母議題/;
const body = text => text.replace(/^---\n[\s\S]*?\n---\n/, '');
const previews = text => (body(text).match(/^> \[!info\][+-]? (?:Preview|預覽)\s*$/gm) ?? []).length;

test('a Japanese write gives a Chinese note the English structure, and later plain writes keep it', async () => {
  const h = fixture('zh-TW');
  const node = await topicNote(h.repo, '羅勒');
  assert.match(h.contents.get(node.path), /## 目前摘要/);
  await h.repo.updateNote(node.path, { ...JA, status: 'completed' }, { structure: outputStructure('ja') });
  const written = h.contents.get(node.path);
  assert.doesNotMatch(body(written), CHINESE_LABELS, written);
  assert.match(written, /^## Current Summary$/m);
  assert.match(written, /^> \[!info\]- Preview$/m);
  assert.match(written, /^## Detail$/m);
  assert.equal(previews(written), 1, written);
  for (const text of [JA.summary, JA.preview, '### 主な結論', '両方とも日当たりを好む。']) assert.ok(written.includes(text), text);
  // A run state and a second write in Japanese change nothing more.
  await h.repo.updateNote(node.path, { status: 'completed' }, { keepUpdated: true });
  assert.equal(h.contents.get(node.path), written);
  await h.repo.updateNote(node.path, JA, { structure: outputStructure('ja'), keepUpdated: true });
  assert.equal(body(h.contents.get(node.path)), body(written));
  const read = await h.repo.readNote(node.path);
  assert.equal(read.summary, JA.summary);
  assert.match(read.detail, /主な結論/);
});

test('a note created in Japanese is written with the English structure from the start', async () => {
  const h = fixture('zh-TW');
  const map = { id: 'm', title: 'm', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await h.repo.ensureTopicFolders('Agent Workspace/Topics/m');
  const node = await h.repo.createNote('整合', 'model-a', map, 'Agent Workspace/Topics/m/Map.md', 'workspace', {
    complete: { patch: { ...JA, status: 'completed' }, options: { structure: outputStructure('ja') } }
  });
  const written = h.contents.get(node.path);
  assert.doesNotMatch(body(written), CHINESE_LABELS, written);
  assert.match(written, /^## Current Summary$/m);
  assert.equal(previews(written), 1, written);
});

test('an interface language or "same as the input" writes the note exactly as before', async () => {
  for (const [ui, output] of [['zh-TW', 'zh-TW'], ['zh-TW', 'en'], ['zh-TW', 'zh-CN'], ['en', 'zh-TW'], ['zh-CN', 'en'], ['zh-TW', 'same-as-input']]) {
    const plain = fixture(ui), told = fixture(ui);
    const a = await topicNote(plain.repo, 'T'), b = await topicNote(told.repo, 'T');
    await plain.repo.updateNote(a.path, { ...JA, status: 'completed' }, { keepUpdated: true });
    await told.repo.updateNote(b.path, { ...JA, status: 'completed' }, { keepUpdated: true, structure: outputStructure(output) });
    assert.equal(body(told.contents.get(b.path)), body(plain.contents.get(a.path)), `${ui} / ${output}`);
  }
});

test('only an output-only language has a structure of its own: English, from the registry', () => {
  for (const id of ['ja', 'ko', 'es', 'fr', 'de', 'pt', 'ru', 'ar', 'th', 'vi']) assert.equal(outputStructure(id), 'en', id);
  for (const id of ['zh-TW', 'zh-CN', 'en', 'same-as-input', undefined]) assert.equal(outputStructure(id), undefined, String(id));
});

test('undo of a Japanese write gives the Chinese note its own headings back, and redo the English ones', async () => {
  const { noteUndoStep } = load('experiences/visual-map/note-undo.ts', { obsidian: require('./support.cjs').obsidian });
  const h = fixture('zh-TW');
  const node = await topicNote(h.repo, '羅勒');
  const clock = text => body(text).replace(/^updated: .*$/m, '');
  const was = clock(h.contents.get(node.path)), before = await h.repo.readNote(node.path);
  await h.repo.updateNote(node.path, { ...JA, status: 'completed' }, { structure: outputStructure('ja') });
  const now = clock(h.contents.get(node.path)), after = await h.repo.readNote(node.path);
  const step = noteUndoStep({ repo: h.repo, path: node.path, before, after, label: 'x' });
  await step.undo();
  assert.equal(clock(h.contents.get(node.path)), was);
  await step.redo();
  assert.equal(clock(h.contents.get(node.path)), now);
});

test('an old note that mixes English headings with a Chinese Preview label is not relabelled, and undo gives it back byte for byte', async () => {
  const { noteUndoStep } = load('experiences/visual-map/note-undo.ts', { obsidian: require('./support.cjs').obsidian });
  const h = fixture('zh-TW');
  const node = await topicNote(h.repo, 'Old');
  const mixed = h.contents.get(node.path)
    .replace(/^## 目前摘要$/m, '## Current Summary').replace(/^## 詳細內容$/m, '## Detail')
    .replace(/^(## Current Summary\n\n.*\n)/m, '$1\n> [!info]- 預覽\n> Old preview\n');
  h.contents.set(node.path, mixed);
  const clock = text => body(text).replace(/^updated: .*$/m, '');
  const before = await h.repo.readNote(node.path);
  assert.equal(before.headingLanguage, undefined);
  await h.repo.updateNote(node.path, { ...JA, status: 'completed' }, { structure: outputStructure('ja') });
  const written = h.contents.get(node.path);
  assert.match(written, /^## Current Summary$/m);
  assert.match(written, /^> \[!info\]- 預覽$/m, 'an old mixed note keeps its own labels');
  assert.equal(previews(written), 1, written);
  const step = noteUndoStep({ repo: h.repo, path: node.path, before, after: await h.repo.readNote(node.path), label: 'x' });
  await step.undo();
  assert.equal(clock(h.contents.get(node.path)), clock(mixed));
});

// The text of a tab is never a source: not sent to the AI, and no revision of a source changes with it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');
const store = load('core/plain-language/note-store.ts', { obsidian });
const refs = load('ai/reference-materials.ts', { obsidian });
const { legacyNoteWithoutManaged } = load('core/legacy-ai-card.ts', { obsidian });
const { contentHash } = load('core/content-hash.ts', { obsidian });

const NOTE = '---\ntitle: T\nsummary: 原文摘要\n---\n# T\n\n## Current Summary\n\n原文摘要\n\n## Detail\n\n原文內容\n';
const rewritten = () => {
  let note = store.writePlain(NOTE, 'pabc', { summary: '分頁摘要', preview: '分頁預覽', source: 'v1:a', hash: 'v1:b' }, '朋友 · Preview');
  note = store.writePlainDetail(note, 'pabc', { text: '分頁內容', source: 'v1:c', hash: 'v1:d' }, '朋友 · Detail');
  return store.writePlain(note, 'pxyz', { summary: '另一頁摘要', preview: '另一頁預覽', source: 'v1:a', hash: 'v1:b' }, '寓言 · Preview');
};

test('a note read for the AI holds nothing of its tabs', () => {
  const note = rewritten();
  assert.match(note, /分頁摘要[\s\S]*另一頁/);
  const read = legacyNoteWithoutManaged(note);
  assert.doesNotMatch(read, /分頁|另一頁|vam-plain|plain-summary/);
  assert.match(read, /原文內容/);
  assert.equal(legacyNoteWithoutManaged(NOTE), NOTE);
});

test('a file read as a source holds nothing of its tabs', async () => {
  const note = rewritten();
  const read = await refs.readMarkdownFile({ vault: { read: async () => note } }, { path: 'Notes/T.md', extension: 'md' });
  assert.doesNotMatch(read.content, /分頁|另一頁|vam-plain/);
});

test('writing and deleting a tab keep the revision of the source; a change of the original does not', () => {
  const note = rewritten();
  const rev = refs.sourceRevision(NOTE);
  assert.equal(refs.sourceRevision(note), rev);
  assert.equal(refs.sourceRevision(store.removePlainTab(note, 'pabc')), rev);
  assert.notEqual(refs.sourceRevision(note.replace('原文內容', '新的內容')), rev);
});

test('a citation stored with the revision of the whole note, tabs and all, is not turned into a changed source', () => {
  const note = rewritten();
  const old = contentHash(note.replace(/^---\n[\s\S]*?\n---(?:\n|$)/, '').trimEnd()).slice(-8);
  const target = `[[Notes/T.md|T]]%%vam-src:-:${old}%%`;
  assert.equal(refs.compareCitation(target, [{ path: 'Notes/T.md', content: note }]).status, 'same');
  assert.equal(refs.compareCitation(target, [{ path: 'Notes/T.md', content: note.replace('原文內容', '新的內容') }]).status, 'changed');
});

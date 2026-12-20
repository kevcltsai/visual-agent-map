// 查不到來源: the card mark the proofread of a 完整研究 leaves when a claim has no source (core/research-unsourced.ts).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');

const { unsourcedCount, readUnsourced, shownUnsourced, patchUnsourced, unsourcedHash, UNSOURCED_KEY } = load('core/research-unsourced.ts', { obsidian });
const outcome = extra => ({ fixed: 0, unverified: 0, unreadable: 0, unchanged: 0, noSources: false, ...extra });
const note = { summary: '咖啡店租金約每坪 3,000 元。', detail: '## 租金\n台北市區店面租金每坪 3,000 元[^1]。\n\n![門口](cafe.jpg)' };

test('only a finished proofread that found unconfirmed claims, or opened none of the cited sources, marks the card', () => {
  assert.equal(unsourcedCount(outcome({ unverified: 2 })), 2);
  assert.equal(unsourcedCount(outcome({ unverified: 2, skipped: { phase: 'fix', reason: 'refused' } })), 2);
  assert.equal(unsourcedCount(outcome({ noSources: true, unreadable: 3 })), 0);
  assert.equal(unsourcedCount(outcome({})), undefined);
  assert.equal(unsourcedCount(outcome({ unreadable: 1 })), undefined, 'some sources unread, every claim confirmed: no mark');
  assert.equal(unsourcedCount(outcome({ noSources: true, unreadable: 0 })), undefined, 'no sources at all (web off): no mark');
  assert.equal(unsourcedCount(outcome({ unverified: 2, skipped: { phase: 'proof', reason: 'timeout' } })), undefined);
});

test('the mark shows only while the prose is what the proofread judged; pictures and charts added later do not hide it', () => {
  const fm = {};
  patchUnsourced(fm, { researchUnsourced: { count: 2 } }, () => note, () => note);
  const read = { ...note, ...readUnsourced(fm) };
  assert.equal(shownUnsourced(read), 2);
  assert.equal(shownUnsourced({ ...read, detail: `${note.detail}\n\n![圖](more.jpg)\n\n\`\`\`mermaid\npie\n\`\`\`` }), 2);
  assert.equal(shownUnsourced({ ...read, detail: note.detail.replace('3,000', '3,500') }), undefined, 'the user changed the text');
  assert.equal(shownUnsourced(note), undefined);
});

test('a program step on AI text carries a shown mark; a user write does not; null removes it', () => {
  const fm = { [UNSOURCED_KEY]: `1 ${unsourcedHash(note)}` };
  const after = { ...note, detail: `${note.detail}\n補一句。` };
  patchUnsourced(fm, { aiDetail: 'follow-up' }, () => note, () => after);
  assert.equal(shownUnsourced({ ...after, ...readUnsourced(fm) }), 1);
  const kept = fm[UNSOURCED_KEY];
  patchUnsourced(fm, { detail: 'x' }, () => after, () => ({ ...after, detail: 'x' }));
  assert.equal(fm[UNSOURCED_KEY], kept, 'a user write leaves the key; the hash no longer matches');
  patchUnsourced(fm, { researchUnsourced: null }, () => after, () => after);
  assert.equal(fm[UNSOURCED_KEY], undefined);
});

test('a malformed stored value is no mark', () => {
  assert.equal(readUnsourced({ [UNSOURCED_KEY]: 'two v1:abc' }).researchUnsourced, undefined);
  assert.equal(readUnsourced({ [UNSOURCED_KEY]: 3 }).researchUnsourced, undefined);
});

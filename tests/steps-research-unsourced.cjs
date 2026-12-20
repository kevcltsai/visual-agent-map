// 查不到來源: the card mark the proofread of a 完整研究 leaves when a claim has no source (core/research-unsourced.ts).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');

const { unsourcedCount, readUnsourced, shownUnsourced, patchUnsourced, unsourcedHash, UNSOURCED_KEY } = load('core/research-unsourced.ts', { obsidian });
const outcome = extra => ({ fixed: 0, unverified: 0, unreadable: 0, unchanged: 0, noSources: false, ...extra });
const note = { summary: '咖啡店租金約每坪 3,000 元。', detail: '## 租金\n台北市區店面租金每坪 3,000 元[^1]。\n\n![門口](cafe.jpg)' };

test('only a finished proofread that found unconfirmed claims, or opened none of the cited sources, marks the card', () => {
  assert.equal(unsourcedCount(outcome({ unverified: 3 })), 3);
  assert.equal(unsourcedCount(outcome({ unverified: 6, skipped: { phase: 'fix', reason: 'refused' } })), 6);
  assert.equal(unsourcedCount(outcome({ unverified: 2 })), undefined, 'one or two unconfirmed claims are below the bar (9 and 12 of 14 cards marked at one)');
  assert.equal(unsourcedCount(outcome({ noSources: true, unreadable: 3 })), 0);
  assert.equal(unsourcedCount(outcome({})), undefined);
  assert.equal(unsourcedCount(outcome({ unreadable: 1 })), undefined, 'some sources unread, every claim confirmed: no mark');
  assert.equal(unsourcedCount(outcome({ noSources: true, unreadable: 0 })), undefined, 'no sources at all (web off): no mark');
  assert.equal(unsourcedCount(outcome({ unverified: 5, skipped: { phase: 'proof', reason: 'timeout' } })), undefined);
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

test('a program step on AI text carries a shown mark; a user write does not; null removes every mark', () => {
  const fm = { [UNSOURCED_KEY]: [`1 ${unsourcedHash(note)}`] };
  const after = { ...note, detail: `${note.detail}\n補一句。` };
  patchUnsourced(fm, { aiDetail: 'follow-up' }, () => note, () => after);
  assert.equal(shownUnsourced({ ...after, ...readUnsourced(fm) }), 1);
  const kept = JSON.stringify(fm[UNSOURCED_KEY]);
  patchUnsourced(fm, { detail: 'x' }, () => after, () => ({ ...after, detail: 'x' }));
  assert.equal(JSON.stringify(fm[UNSOURCED_KEY]), kept, 'a user write leaves the key; the hash no longer matches');
  patchUnsourced(fm, { researchUnsourced: null }, () => after, () => after);
  assert.equal(fm[UNSOURCED_KEY], undefined);
});

test('a later research keeps the earlier text\'s mark, so undoing it to the earlier text shows that mark again', () => {
  const fm = {};
  patchUnsourced(fm, { researchUnsourced: { count: 2 } }, () => note, () => note);
  const next = { summary: '新的摘要。', detail: '全部查到了。' };
  patchUnsourced(fm, { summary: next.summary, detail: next.detail, aiDetail: 'result' }, () => note, () => next);
  assert.equal(shownUnsourced({ ...next, ...readUnsourced(fm) }), undefined, 'a clean result shows nothing');
  assert.equal(shownUnsourced({ ...note, ...readUnsourced(fm) }), 2, 'undo to the old text');
  patchUnsourced(fm, { researchUnsourced: { count: 1 } }, () => next, () => next);
  assert.equal(shownUnsourced({ ...next, ...readUnsourced(fm) }), 1);
  assert.equal(shownUnsourced({ ...note, ...readUnsourced(fm) }), 2);
  for (let n = 0; n < 8; n++) patchUnsourced(fm, { researchUnsourced: { count: n } }, () => note, () => ({ summary: `s${n}`, detail: 'd' }));
  assert.equal(fm[UNSOURCED_KEY].length, 5, 'only the newest few are kept');
});

test('a malformed stored value is no mark', () => {
  assert.equal(readUnsourced({ [UNSOURCED_KEY]: 'two v1:abc' }).researchUnsourced, undefined);
  assert.equal(readUnsourced({ [UNSOURCED_KEY]: 3 }).researchUnsourced, undefined);
  assert.equal(readUnsourced({ [UNSOURCED_KEY]: `2 ${unsourcedHash(note)}` }).researchUnsourced.length, 1, 'a single string reads as one');
});

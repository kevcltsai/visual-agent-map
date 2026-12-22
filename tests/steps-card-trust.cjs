// 可信度 1/2/3 of a card (core/card-trust.ts, core/research-checked.ts): the level is the program's, from the stored records.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');

const { trustLevel, allMatched, editedSinceAi } = load('core/card-trust.ts', { obsidian });
const { patchChecked, readChecked, shownChecked, CHECKED_KEY } = load('core/research-checked.ts', { obsidian });
const { detailAiHash, summaryTextHash } = load('core/detail-ai-hash.ts', { obsidian });
const { unsourcedHash } = load('core/research-unsourced.ts', { obsidian });

const prose = { title: '租金', summary: '台北市區店面租金每坪 3,000 元。', detail: '## 租金\n台北市區店面租金每坪 3,000 元[^1]。' };
const researched = (extra = {}) => ({
  ...prose,
  status: 'completed',
  researchMode: 'research',
  detailAiHash: detailAiHash(prose.detail),
  summaryTextHash: summaryTextHash(prose.summary),
  ...extra
});
const checked = note => {
  const fm = {};
  patchChecked(fm, { researchChecked: true }, () => note);
  return { ...note, ...readChecked(fm) };
};
const outcome = extra => ({ fixed: 0, unverified: 0, unreadable: 0, unchanged: 0, noSources: false, claimsChecked: 4, uncovered: 0, ...extra });

test('a map built by the AI, or researched without the web, is 1', () => {
  assert.equal(trustLevel({ ...prose, status: 'idea', researchMode: 'local', summaryTextHash: summaryTextHash(prose.summary) }), 1);
  assert.equal(trustLevel(researched({ researchMode: 'local' })), 1, 'web off: the AI wrote it from its own knowledge');
  assert.equal(trustLevel(researched({ status: 'idea' })), 1);
  assert.equal(trustLevel(researched({ researchOutline: true })), 1, 'a deep-summary sentence is not a research');
});

test('a quick research is 2; a full research with no record of its proofread (an old card) is 2', () => {
  assert.equal(trustLevel(researched({ researchOverview: true })), 2);
  assert.equal(trustLevel(researched()), 2);
});

test('3 needs the proofread record for exactly this text; the record never lifts a quick research', () => {
  assert.equal(trustLevel(checked(researched())), 3);
  assert.equal(trustLevel(checked(researched({ researchOverview: true }))), 2);
});

test('a full research whose proofread left no check record stays 2 (numbers nothing holds), not 1', () => {
  assert.equal(trustLevel(researched()), 2);
  assert.equal(allMatched(outcome({ uncovered: 2 })), false, 'uncovered numbers: no 3, the level stays 2');
});

test('a card showing 查不到來源 is 1, also beside a check record; a mark for other text is not shown and the card is judged as before', () => {
  const mark = { researchUnsourced: [{ count: 3, hash: unsourcedHash(prose) }] };
  assert.equal(trustLevel({ ...researched(), ...mark }), 1, 'full research, mark shown');
  assert.equal(trustLevel({ ...checked(researched()), ...mark }), 1, 'a record of the same text does not lift it');
  const stale = { researchUnsourced: [{ count: 3, hash: unsourcedHash({ summary: '別的字', detail: '別的字' }) }] };
  assert.equal(trustLevel({ ...researched(), ...stale }), 2, 'mark of other text: the full research reads 2');
  assert.equal(trustLevel({ ...checked(researched()), ...stale }), 3, 'a 3 is not touched by a mark that does not show');
  assert.equal(trustLevel({ ...researched({ researchOverview: true }), ...stale }), 2);
  const none = { count: 0, hash: unsourcedHash(prose) };
  assert.equal(trustLevel({ ...researched(), researchUnsourced: [none] }), 1, 'no source could be opened (count 0) is marked too');
});

test('an edit hides the mark and the card falls to 1 by the edit rule; the undo brings the mark and 1 back', () => {
  const marked = { ...researched(), researchUnsourced: [{ count: 3, hash: unsourcedHash(prose) }] };
  assert.equal(trustLevel({ ...marked, detail: marked.detail.replace('3,000', '3,500') }), 1);
  assert.equal(trustLevel(marked), 1);
});

test('text the user changed after the research goes back to 1, and an undo that brings the text back brings the level back', () => {
  const done = checked(researched());
  const editedDetail = { ...done, detail: done.detail.replace('3,000', '3,500') };
  assert.equal(editedSinceAi(editedDetail), true);
  assert.equal(trustLevel(editedDetail), 1);
  assert.equal(trustLevel({ ...done, summary: '我自己寫的摘要' }), 1);
  assert.equal(trustLevel({ ...researched({ researchOverview: true }), detail: 'my own text' }), 1);
  assert.equal(trustLevel({ ...editedDetail, detail: done.detail }), 3);
});

test('a card the user wrote and never researched is 1: no web check was ever done', () => {
  assert.equal(trustLevel({ title: '我的想法', summary: '我自己打的', detail: '', status: 'idea', researchMode: 'local', summaryNeverWritten: true }), 1);
  assert.equal(trustLevel({ title: '我的想法', summary: '我自己打的', detail: '我寫的內文', status: 'idea', researchMode: 'local' }), 1);
  assert.equal(trustLevel(undefined), undefined, 'no note, no number');
});

test('one changed word of a researched card, 2 or 3, drops to 1 (the level is about the words now on the card); the undo brings it back', () => {
  const quick = researched({ researchOverview: true });
  assert.equal(trustLevel(quick), 2);
  assert.equal(trustLevel({ ...quick, detail: quick.detail.replace('3,000', '3,001') }), 1);
  const done = checked(researched());
  assert.equal(trustLevel({ ...done, summary: done.summary.replace('台北', '新北') }), 1);
});

test('pictures, charts and sources added after the proofread do not lower a 3', () => {
  const done = checked(researched());
  const more = `${done.detail}\n\n![圖](more.jpg)\n\n\`\`\`mermaid\npie\n\`\`\``;
  assert.equal(shownChecked({ ...done, detail: more }), true);
});

test('the record keeps the newest few texts and null removes them', () => {
  const fm = {};
  for (let n = 0; n < 8; n++) patchChecked(fm, { researchChecked: true }, () => ({ summary: `s${n}`, detail: 'd' }));
  assert.equal(fm[CHECKED_KEY].length, 5);
  patchChecked(fm, {}, () => prose);
  assert.equal(fm[CHECKED_KEY].length, 5, 'a patch that says nothing leaves the record');
  patchChecked(fm, { researchChecked: null }, () => prose);
  assert.equal(fm[CHECKED_KEY], undefined);
  assert.equal(JSON.stringify(readChecked({ [CHECKED_KEY]: ['nope', 7] })), '{}');
});

test('all matched: a finished proofread, every page read and held, nothing left unfixed, and the number check counted none unheld', () => {
  assert.equal(allMatched(outcome({})), true);
  assert.equal(allMatched(outcome({ fixed: 2 })), true, 'a fixed sentence now matches');
  assert.equal(allMatched(outcome({ unverified: 1 })), false);
  assert.equal(allMatched(outcome({ unreadable: 1 })), false);
  assert.equal(allMatched(outcome({ unchanged: 1 })), false);
  assert.equal(allMatched(outcome({ noSources: true })), false);
  assert.equal(allMatched(outcome({ skipped: { phase: 'fix', reason: 'refused' } })), false);
  assert.equal(allMatched(outcome({ uncovered: 2 })), false, 'numbers nothing holds (PR 681)');
  assert.equal(allMatched(outcome({ uncovered: undefined })), false, 'no number check ran: untagged numbers are unknown');
  assert.equal(allMatched(outcome({ claimsChecked: 0 })), false, 'no tagged claim was held against a page');
  assert.equal(allMatched(outcome({ claimsChecked: undefined })), false, 'the claim check did not run');
});

test('legend: level 1 line stands alone, one word for checking; nothing is drawn on the card', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const root = path.join(__dirname, '..');
  const zh = fs.readFileSync(path.join(root, 'i18n/zh-TW.ts'), 'utf8');
  const legend = zh.split('\n').filter((l, i, a) => /ui\.trust_/.test(l) || /ui\.trust_level_1_text/.test(a[i - 1] || ''));
  const text = legend.join('\n');
  assert.ok(!text.includes('查證'), 'the legend says 核對, never 查證');
  assert.ok(text.includes('不一定錯，只是還沒核對。"'), 'level 1 ends at 還沒核對');
  assert.ok(!/ui\.trust_level_1_text":\s*"[^"]*改了內容/.test(zh), 'the edit rule is its own line, not part of level 1');
  assert.ok(/ui\.trust_raise_edit": "研究過的卡片，你改了內容就回到 1/.test(zh));
  const css = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
  for (const key of ['trust_level_3_text', 'trust_raise', 'trust_raise_edit']) {
    const line = zh.split('\n').find((l) => l.includes(`ui.${key}"`));
    assert.ok(line.length - line.indexOf(': "') - 5 <= 42, `${key} stays short enough to fit one or two full lines in the legend`);
  }
  assert.ok(/\.modal\.vam-trust-modal \{ width: 640px/.test(css), 'the legend window is wider than the default');
  assert.ok(/\.vam-trust-info dd, \.vam-trust-info p \{ text-wrap: pretty/.test(css));
  const face = fs.readFileSync(path.join(root, 'experiences/visual-map/card-trust.ts'), 'utf8');
  const paint = face.slice(face.indexOf('export function paintCardTrust'), face.indexOf('export class TrustInfoModal'));
  assert.ok(/dataset\.trust/.test(paint) && !/create(Span|Div|El)|setText|textContent/.test(paint), 'a card is for reading: the level adds nothing to its face');
  assert.ok(!/\.vam-node > \.vam-trust/.test(css), 'no digit on the card');
});

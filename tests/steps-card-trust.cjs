// 可信度 1/2/3 of a card (core/card-trust.ts, core/research-checked.ts): the level is the program's, from the stored records.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');
const dom = require('./support-dom.cjs');
const btns = root => dom.findAll(root, el => el.tag === 'button');

const { trustLevel, allMatched, comparedWithPages, editedSinceAi, basisLookedUp, webBasisOf, noWebSource } = load('core/card-trust.ts', { obsidian });
const { patchChecked, readChecked, shownChecked, CHECKED_KEY } = load('core/research-checked.ts', { obsidian });
const { detailAiHash, summaryTextHash } = load('core/detail-ai-hash.ts', { obsidian });
const { unsourcedHash } = load('core/research-unsourced.ts', { obsidian });

const { keptWebBasis, patchWebBasis, readWebBasis } = load('core/web-basis.ts', { obsidian });

const prose = { title: '租金', summary: '台北市區店面租金每坪 3,000 元。', detail: '## 租金\n台北市區店面租金每坪 3,000 元[^1]。' };
const researched = (extra = {}) => ({
  ...prose,
  status: 'completed',
  researchMode: 'research',
  researchRetrievedAt: '2026-12-22T10:00:00.000Z',
  detailAiHash: detailAiHash(prose.detail),
  summaryTextHash: summaryTextHash(prose.summary),
  ...extra
});
const checked = (note, researchChecked = true) => {
  const fm = {};
  patchChecked(fm, { researchChecked }, () => note, () => note);
  return { ...note, ...readChecked(fm) };
};
/** A full research that was compared with its pages and keeps a number nobody found. */
const compared = extra => checked(researched(extra), 'part');
const outcome = extra => ({ fixed: 0, unverified: 0, unreadable: 0, unchanged: 0, noSources: false, claimsChecked: 4, uncovered: 0, ...extra });

test('no web source is not the same as 1: a card that was looked up and then edited, or whose sources did not hold, had one', () => {
  const edited = researched({ detail: `${prose.detail} 我加的字。` });
  const marked = researched({ researchUnsourced: { count: 1, hash: unsourcedHash(researched()) } });
  assert.equal(trustLevel(edited), 1);
  for (const note of [edited, marked, researched(), based('cards')]) assert.equal(noWebSource(note), false);
  for (const note of [based('mixed'), based('memory'), researched({ researchRetrievedAt: undefined }), researched({ researchMode: undefined })]) assert.equal(noWebSource(note), true);
});

test('a researched card that kept a sentence of the user is as good as without it; what the user changes after the research is not', () => {
  const { mixedDetailHash } = load('core/detail-ai-hash.ts', { obsidian });
  const detail = `${prose.detail}\n\n> [!note] 你寫的內容\n> 我的底線是每坪 2,500 元。`;
  const note = checked(researched({ detail, detailAiHash: mixedDetailHash(detail) }));
  assert.equal(trustLevel(note), 3);
  assert.equal(trustLevel({ ...note, detail: detail.replace('3,000', '4,000') }), 1);
});

test('a map built by the AI, or researched without the web, is 1', () => {
  assert.equal(trustLevel({ ...prose, status: 'idea', researchMode: 'local', summaryTextHash: summaryTextHash(prose.summary) }), 1);
  assert.equal(trustLevel(researched({ researchMode: 'local' })), 1, 'web off: the AI wrote it from its own knowledge');
  assert.equal(trustLevel(researched({ status: 'idea' })), 1);
  assert.equal(trustLevel(researched({ researchOutline: true })), 1, 'a deep-summary sentence is not a research');
});

test('a finished card in web mode that never used the web is 1; an older research, from before the time stamp, is told by its web addresses', () => {
  // A new card is in web mode from the start, so an integration alone made it look researched.
  const never = researched({ researchRetrievedAt: undefined });
  assert.equal(trustLevel(never), 1);
  assert.equal(trustLevel({ ...never, researchOverview: true }), 1);
  const detail = `${prose.detail}\n\n[^1]: https://example.com/rent`;
  assert.equal(noWebSource({ ...never, detail, detailAiHash: detailAiHash(detail) }), false);
  assert.equal(trustLevel({ ...never, detail, detailAiHash: detailAiHash(detail) }), 1, 'it was never compared with that page');
});

const based = (kind, extra = {}) => {
  const note = researched(extra), fm = {};
  patchWebBasis(fm, { webBasis: kind }, () => note, () => note);
  return { ...note, ...readWebBasis(fm) };
};

test('a text with no look-up of its own is as good as the weakest card it was made from, whatever mode the card is in and whatever an older research left', () => {
  for (const researchMode of ['research', 'local'])
    for (const [kind, level] of [['cards', 2], ['mixed', 1], ['memory', 1]])
      assert.equal(trustLevel(based(kind, { researchMode })), level, `${kind} ${researchMode}`);
  const link = '內文 https://example.com/rent';
  assert.equal(trustLevel(based('memory', { detail: link })), 1, 'an address the AI wrote is no look-up');
  assert.equal(trustLevel(checked(based('memory'))), 3, 'the proofread opened the pages of exactly this text');
  assert.equal(trustLevel({ ...based('cards'), detail: '改過' }), 1);
  assert.equal(trustLevel(based('cards', { detailAiHash: undefined })), 2, 'a merge keeps no AI hash');
  assert.equal(trustLevel({ ...based('cards', { detailAiHash: undefined }), detail: '改過' }), 1, 'an edit is still seen');
  assert.equal(trustLevel(based('cards', { detailAiHash: detailAiHash('older text') })), 2, 'the hash of the text before a merge');
});

test('what a text is made from is judged by the texts, not by how the last run ended', () => {
  const idea = { ...prose, status: 'idea', researchMode: 'research' };
  const empty = { ...idea, summary: '', detail: '' };
  assert.equal(webBasisOf([compared(), empty]), 'cards', 'a card with nothing to give does not count');
  assert.equal(webBasisOf([compared(), idea]), 'mixed');
  assert.equal(webBasisOf([compared(), researched({ researchOverview: true })]), 'mixed', 'a quick research was not compared with a page');
  assert.equal(webBasisOf([empty]), 'mixed');
  assert.equal(webBasisOf([compared({ status: 'error' })]), 'cards', 'the text of the research before the failed one');
  assert.equal(webBasisOf([{ ...idea, status: 'error' }]), 'mixed');
  for (const status of ['error', 'running'])
    assert.equal(webBasisOf([{ ...idea, status, detailAiHash: undefined, detail: '看 https://example.com/rent' }]), 'mixed', `a link the user pasted, first research ${status}`);
  const old = researched({ researchRetrievedAt: undefined });
  const from = extra => basisLookedUp({ cards: [compared()], fresh: true, ...extra });
  assert.equal(from({ own: { ...idea, detail: '' } }), true);
  assert.equal(from({ own: old }), false, 'its own old text is sent to the AI too');
  assert.equal(from({ own: compared({ status: 'error' }) }), true, 'the retry of a failed integration');
  assert.equal(from({ own: based('mixed') }), true, 'integrated before its cards were researched, now written anew');
  assert.equal(from({ own: based('mixed'), fresh: false }), false, 'a merge keeps the old text');
  assert.equal(from({ own: based('memory') }), false);
  assert.equal(from({ own: { ...based('mixed'), detail: '我改過' } }), false);
  assert.equal(from({ cards: [], staged: { lookedUp: true } }), true, 'written from the look-ups of the cards below');
  assert.equal(from({ staged: { lookedUp: false } }), false);
  assert.equal(from({ cards: [idea], staged: { lookedUp: true } }), false);
});

test('a record does not cover a summary the user typed, and is not broken by what the program or Obsidian rewrites', () => {
  assert.equal(trustLevel(based('cards', { summaryTextHash: 'manual' })), 1);
  const detail = '內文，見 [[Kid2]] 和 [另一張](Kid3.md)。';
  const note = based('cards', { detail, detailAiHash: undefined });
  const now = text => trustLevel({ ...note, detail: text });
  assert.equal(now('內文，見 [[Maps/Unassigned/Kid2]] 和 [另一張](Unassigned/Kid3.md)。'), 2, 'a linked card moved');
  assert.equal(now(`${detail}\n\n> [!vam-book]- Work record\n> <!-- book-body:v1 {"fp":"a"} -->`), 2, 'the record of the picture-book');
  assert.equal(now(`${detail}\n\n> 我加的一句`), 1);
  assert.equal(now(detail.replace('內文', '改過')), 1);
  assert.equal(now(`${detail} [[Kid4]]`), 1, 'a link the user added');
});

test('an AI summary, and a picture-book fix with no look-up, keep a record that still holds', () => {
  const note = based('cards', { summaryTextHash: undefined, summaryAiHash: undefined }), next = { ...note, summary: 'AI 的新摘要' };
  const write = (patch, before, after) => { const fm = { 'web-basis': before.webBasis }; patchWebBasis(fm, patch, () => before, () => after); return trustLevel({ ...after, ...readWebBasis(fm) }); };
  assert.equal(write({ summary: next.summary, aiDetail: 'result' }, note, next), 2);
  assert.equal(write({ summary: next.summary, aiDetail: 'result' }, { ...note, detail: '改過' }, { ...next, detail: '改過' }), 1);
  assert.equal(write({ summary: next.summary }, note, next), 1, 'the user typed it');
  assert.deepEqual({ ...keptWebBasis(note) }, { webBasis: 'cards' });
  assert.deepEqual({ ...keptWebBasis({ ...note, detail: '改過' }) }, {});
  assert.deepEqual({ ...keptWebBasis(researched()) }, {});
});

test('a program step (a chart, a proofread fix) carries the record to the new text, but not over an edit; an undo puts the stored one back', () => {
  const note = based('cards'), next = { ...note, detail: `${note.detail} 補一句。` };
  const step = before => { const fm = { 'web-basis': note.webBasis }; patchWebBasis(fm, { aiDetail: 'follow-up' }, () => before, () => next); return trustLevel({ ...next, ...readWebBasis(fm) }); };
  assert.equal(step(note), 2 );
  assert.equal(step({ ...note, detail: '改過' }), 1);
  const fm = {};
  patchWebBasis(fm, { webBasis: note.webBasis }, () => next, () => next);
  assert.equal(fm['web-basis'], note.webBasis);
  patchWebBasis(fm, { webBasis: null }, () => next, () => next);
  assert.deepEqual(fm, {});
});

test('a quick research nobody had proofread is 1, and so is a full research with no record of its proofread (an old card): nobody compared it with a page', () => {
  assert.equal(trustLevel(researched({ researchOverview: true })), 1);
  assert.equal(trustLevel(researched()), 1);
});

test('3 needs the proofread record for exactly this text; a quick research the user had proofread goes by the same record', () => {
  assert.equal(trustLevel(checked(researched())), 3);
  assert.equal(trustLevel(checked(researched({ researchOverview: true }))), 3);
  assert.equal(trustLevel(compared({ researchOverview: true })), 2);
  assert.equal(trustLevel({ ...checked(researched({ researchOverview: true })), detail: 'other words' }), 1);
});

test('a full research that was compared and keeps a number nobody found is 2; a fix between cards keeps it so, an edit does not', () => {
  assert.equal(trustLevel(compared()), 2);
  const note = checked(researched());
  const next = { ...note, detail: note.detail.replace('3,000', '3,500') };
  next.detailAiHash = detailAiHash(next.detail);
  const write = patch => { const fm = { [CHECKED_KEY]: [...note.researchChecked] }; patchChecked(fm, patch, () => note, () => next); return trustLevel({ ...next, ...readChecked(fm) }); };
  assert.equal(write({ aiDetail: 'follow-up' }), 2, 'the new words were not compared');
  assert.equal(write({}), 1);
  assert.equal(comparedWithPages(outcome({})), true);
  assert.equal(comparedWithPages(outcome({ noSources: true })), false, 'no page could be read');
  assert.equal(comparedWithPages(outcome({ skipped: { phase: 'proof', reason: 'timeout' } })), false);
  assert.equal(allMatched(outcome({ uncovered: 2 })), false, 'uncovered numbers: no 3, the level stays 2');
});

test('a card showing 查不到來源 is 1, also beside a check record; a mark for other text is not shown and the card is judged as before', () => {
  const mark = { researchUnsourced: [{ count: 3, hash: unsourcedHash(prose) }] };
  assert.equal(trustLevel({ ...researched(), ...mark }), 1, 'full research, mark shown');
  assert.equal(trustLevel({ ...checked(researched()), ...mark }), 1, 'a record of the same text does not lift it');
  const stale = { researchUnsourced: [{ count: 3, hash: unsourcedHash({ summary: '別的字', detail: '別的字' }) }] };
  assert.equal(trustLevel({ ...compared(), ...stale }), 2, 'mark of other text: the full research reads 2');
  assert.equal(trustLevel({ ...checked(researched()), ...stale }), 3, 'a 3 is not touched by a mark that does not show');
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
  const mid = compared();
  assert.equal(trustLevel(mid), 2);
  assert.equal(trustLevel({ ...mid, detail: mid.detail.replace('3,000', '3,001') }), 1);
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
  for (let n = 0; n < 8; n++) patchChecked(fm, { researchChecked: true }, () => prose, () => ({ summary: `s${n}`, detail: 'd' }));
  assert.equal(fm[CHECKED_KEY].length, 5);
  patchChecked(fm, {}, () => prose, () => prose);
  assert.equal(fm[CHECKED_KEY].length, 5, 'a patch that says nothing leaves the record');
  patchChecked(fm, { researchChecked: null }, () => prose, () => prose);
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

test('the level draws nothing on a card; what it means stands in the legend', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const root = path.join(__dirname, '..');
  const zh = fs.readFileSync(path.join(root, 'i18n/zh-TW.ts'), 'utf8');
  const trust = zh.split('\n').filter(line => /ui\.trust_/.test(line)).join('\n');
  assert.ok(!trust.includes('查證'), 'one word for it: 核對, never 查證');
  // The map and the exported page both set it here.
  const paint = fs.readFileSync(path.join(root, 'experiences/visual-map/trust-frame.ts'), 'utf8');
  assert.ok(/dataset\.trust/.test(paint) && !/create(Span|Div|El)|setText|textContent/.test(paint), 'a card is for reading: the level adds nothing to its face');
  assert.ok(!/\.vam-node > \.vam-trust/.test(fs.readFileSync(path.join(root, 'styles.css'), 'utf8')), 'no digit on the card');
});

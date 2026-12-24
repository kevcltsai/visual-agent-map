// How far a book's sources are checked: a card the reader already had researched is taken as it stands, a claim no opened page states is
// taken out, a page that could not be opened leaves the sentence with a mark, and nothing is removed on the word of a check that read nothing.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');
const { loadWithAiCalls } = require('./support-ai-calls.cjs');

const proof = load('core/book-pipeline/ai-proof.ts');
const marks = load('core/book-pipeline/source-marks.ts');
const fix = load('core/book-pipeline/ai-fix.ts');
const round = load('core/book-pipeline/ai-round.ts');
const refs = load('experiences/visual-map/chapter-ref-sources.ts');
const settings = load('core/book-pipeline/settings.ts');
const proofStep = loadWithAiCalls('core/steps/book-pipeline/ai-proof.ts');
const fixStep = loadWithAiCalls('core/steps/book-pipeline/ai-fix.ts');

const A = 'https://a.example/1';
const SAID = '冰島每年出口 9,870 噸羊毛。';
const MARK = '（這個來源沒讀到）';
const raw = (over = {}) => ({ id: 'P1', kind: 'number', quote: SAID, verdict: 'problem', problem: '沒有網頁這樣寫', fixable: true, why: 'not_in_source', suggestion: '', sources: [], ...over });
const review = (over, input = {}) => proof.reviewAiProof({ checks: [raw(over)], prior: [] }, { body: SAID, bothVersions: true, allowedSources: [A], openedUrls: [A], ...input }).checks[0];
const absent = { id: 'P1', quote: SAID, absent: true };
const cut = (text, replacement = '', quote = SAID, guard = {}) =>
  fix.applyAiEdits(text, [{ ...absent, quote }], [{ id: 'P1', quote, replacement }], { ...fix.bookFixGuard(undefined), ...guard });

test('a claim no opened page states is taken out; the same verdict from a check that opened nothing is only "could not read"', () => {
  const found = review({ fixable: false });
  assert.equal(proof.checkState(found), 'fixable');
  assert.equal(proof.fixTargetsOf([found])[0].absent, true);
  const blind = review({}, { openedUrls: [] });
  assert.deepEqual([blind.verdict, blind.why, blind.absent, blind.fixable], ['unverifiable', 'source_unreachable', undefined, false]);
  // A caller that does not follow which pages were opened (the whole book, a note) takes nothing out.
  assert.equal(review({}, { openedUrls: undefined }).absent, undefined);
});

test('what a researched card states is never taken out or marked, but a wrong figure still is a problem', () => {
  const cards = ['# 羊毛\n\n冰島每年出口 9870 噸羊毛。'];
  for (const over of [{}, { verdict: 'unverifiable', why: 'source_unreachable' }])
    assert.equal(review(over, { cards }).verdict, 'ok');
  assert.equal(review({}, { cards: ['出口 9871 噸'] }).absent, true);
  assert.equal(review({ why: '', problem: '卡片寫的是進口' }, { cards }).verdict, 'problem');
  // The number inside a link's address is not a number the sentence states.
  assert.equal(marks.heldByCards('[甲](https://a.example/77)說 12 年', ['12 年']), true);
  assert.equal(marks.heldByCards('沒有數字的句子。', cards), false);
});

test('a chapter of researched cards only, with no page listed: "ok" stands', () => {
  const ok = { verdict: 'ok', why: '', problem: '' };
  assert.equal(review(ok, { allowedSources: [] }).verdict, 'unverifiable');
  assert.equal(review(ok, { allowedSources: [], cards: ['x'] }).verdict, 'ok');
});

test('taking a claim out: the rest stays, a line or list item left empty goes, a cell becomes a dash, nothing is left hanging', () => {
  assert.equal(cut(`羊很多。${SAID}毛很暖。`).text, '羊很多。毛很暖。');
  assert.equal(cut(`羊很多。${SAID}${MARK}毛很暖。`).text, '羊很多。毛很暖。');
  assert.equal(cut(`前文。\n\n${SAID}\n\n後文。`).text, '前文。\n\n後文。');
  assert.equal(cut(`- 甲\n- ${SAID}\n- 乙`).text, '- 甲\n- 乙');
  assert.equal(cut('| 甲 | 9,870 噸 |', '', '9,870 噸').text, '| 甲 | — |');
  assert.equal(cut(`羊很多。${SAID}`, '冰島出口羊毛。').text, '羊很多。冰島出口羊毛。');
  for (const text of [`## ${SAID}`, `**${SAID}**後文`, `「${SAID}」後文`]) {
    const refused = cut(text);
    assert.deepEqual([refused.applied, refused.text], [0, text]);
  }
});

test('the link that did not hold the claim goes with it; no new link comes in, and an ordinary fix still may not delete', () => {
  const linked = `冰島出口 9,870 噸（[甲](${A})）。`;
  assert.equal(cut(`前。${linked}後。`, '', linked).text, '前。後。');
  assert.equal(cut(`前。${linked}後。`, '冰島出口羊毛。', linked).text, '前。冰島出口羊毛。後。');
  assert.equal(cut(`前。${linked}後。`, '見（[乙](https://b.example)）。', linked).applied, 0);
  assert.equal(fix.applyAiEdits(`前。${SAID}`, [{ id: 'P1' }], [{ id: 'P1', quote: SAID, replacement: '' }]).applied, 0);
  // Most of a chapter never goes, whatever the check says.
  assert.equal(cut(`前。${SAID}`, '', SAID, { length: { unit: '字', min: 10 } }).applied, 0);
});

const unread = (quote, over = {}) => ({ id: 'P1', kind: 'number', quote, verdict: 'unverifiable', why: 'source_unreachable', problem: '', fixable: false, suggestion: '', sources: [], ...over });
test('a page that could not be opened: the sentence says so once, after its reference, and the mark goes when the page could be read', () => {
  const text = `前。冰島出口 9,870 噸[^1]。後。`;
  const once = marks.markUnreadChecks(text, [unread('冰島出口 9,870 噸')], 'zh-TW').text;
  assert.equal(once, `前。冰島出口 9,870 噸[^1]。${MARK}後。`);
  assert.equal(marks.markUnreadChecks(once, [unread('冰島出口 9,870 噸[^1]。')], 'zh-TW').text, once);
  assert.equal(marks.markUnreadChecks(once, [unread(`冰島出口 9,870 噸[^1]。${MARK}`)], 'zh-TW').text, once);
  assert.equal(marks.markUnreadChecks(once, [unread('冰島出口 9,870 噸[^1]。', { verdict: 'ok', why: undefined })], 'zh-TW').text, text);
  // A mark in another language is known too.
  assert.equal(marks.markUnreadChecks(once, [unread('冰島出口 9,870 噸[^1]。')], 'en').text, once);
});

test('a sentence the writing step already marked as not verified gets no second note', () => {
  for (const [quote, text] of [['出口 9,870 噸[甲](https://a.example/1)（來源未驗證）。', '出口 9,870 噸[甲](https://a.example/1)（來源未驗證）。後。'], ['Wool: 9,870 t [a](https://a.example/1)', 'Wool: 9,870 t [a](https://a.example/1) (source not verified). Next.']]) {
    const got = marks.markUnreadChecks(text, [unread(quote)], 'zh-TW');
    assert.deepEqual([got.text, got.missed.length], [text, 0]);
  }
});

test('a sentence that stands twice, is gone or carries the reader\'s note is not touched, and is named', () => {
  for (const text of [`${SAID}${SAID}`, '別的。', `==${SAID}==%%備註#1：我的%%`]) {
    const got = marks.markUnreadChecks(text, [unread(SAID)], 'zh-TW');
    assert.equal(got.text, text);
    assert.equal(got.missed.length, 1);
  }
});

test('one hundred sentences: every one marked once, a second pass changes nothing', () => {
  const said = Array.from({ length: 100 }, (_, i) => `第 ${i + 1000} 號羊跑了。`);
  const checks = said.map((quote, i) => unread(quote, { id: `P${i}` }));
  const text = marks.markUnreadChecks(said.join(''), checks, 'zh-TW').text;
  assert.equal(text.split(MARK).length, 101);
  assert.equal(marks.markUnreadChecks(text, checks, 'zh-TW').text, text);
  assert.equal(marks.markUnreadChecks(text, checks.map(check => ({ ...check, verdict: 'ok' })), 'zh-TW').text, said.join(''));
});

test('prompts: the cards and the rule to take out go only where they are needed', () => {
  const base = { language: 'zh-TW', model: 'm', reasoning: 'low' };
  const ask = extra => proofStep.aiProofStep.render({ ...base, title: 't', body: SAID, sources: [{ url: A, title: 'a' }], ...extra });
  assert.match(ask(), /One page that states the claim is enough/);
  assert.doesNotMatch(ask(), /Research cards|\{\{/);
  assert.match(ask({ cards: ['卡片全文'] }), /Research cards[\s\S]*卡片全文/);
  const target = { id: 'P1', quote: SAID, problem: 'x', suggestion: '' };
  const repair = targets => fixStep.aiFixStep.render({ ...base, chapters: [{ number: 1, title: 't', text: SAID }], targets });
  assert.doesNotMatch(repair([target]), /"absent"|\{\{/);
  assert.match(repair([{ ...target, absent: true }]), /for these problems you may delete a claim[\s\S]*"absent":true/);
  assert.match(settings.bookCheckedCardsRule(['a.md']), /Do not look them up again/);
});

test('one more round over what is left still knows which claim has to go', () => {
  const open = round.withOpen([], [{ id: 'P1', quote: SAID, problem: 'p', suggestion: '', absent: true }], () => 'fix_failed')[0];
  assert.deepEqual([open.absent, round.fixable(open)], [true, true]);
});

test('only cards compared with their pages count as researched; the proofread gets them whole or not at all', async () => {
  const big = 'x'.repeat(refs.CHECKED_CARDS_MAX_CHARS);
  const notes = { 'high.md': { trust: 3, detail: '高' }, 'mid.md': { trust: 2, detail: '中' }, 'low.md': { trust: 1, detail: '低' }, 'none.md': { detail: '舊' }, 'big.md': { trust: 3, detail: big } };
  const names = Object.keys(notes);
  const io = { mapPaths: async () => [], readMap: async () => null, noteFrontmatter: async () => ({}), readNote: async path => ({ title: path, summary: '', ...notes[path] }) };
  const map = { id: 'm', nodes: [{ id: 'c' }, ...names.map(path => ({ id: path, path }))], topicRelations: names.map(path => ({ kind: 'derives_from', from: 'c', to: path })) };
  const got = await refs.chapterReferenceSources(map, 'c', io, 'n');
  assert.equal(JSON.stringify(got.checked), JSON.stringify(['high.md', 'mid.md', 'big.md']));
  assert.equal(JSON.stringify(await refs.checkedCardTexts(map, 'c', io)), JSON.stringify(['# high.md\n\n高', '# mid.md\n\n中']));
});

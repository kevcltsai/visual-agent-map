// Two sources that say different things: the book gives both, each with its source (item 9). The proofread makes it a fix, the fix may
// only write marks the program turns into the chapter's own footnotes or links, and an answer with one version is not written.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');
const { loadWithAiCalls } = require('./support-ai-calls.cjs');

const proof = load('core/book-pipeline/ai-proof.ts');
const both = load('core/book-pipeline/both-versions.ts');
const fix = load('core/book-pipeline/ai-fix.ts');
const step = loadWithAiCalls('core/steps/book-pipeline/ai-fix.ts');
const plain = value => JSON.parse(JSON.stringify(value));

const A = 'https://a.example/1';
const B = 'https://b.example/2';
const SAID = '這幅畫完成於 1503 年。';
const LINKED = `${SAID}後面還有說明。\n\n## 來源\n\n- [甲站](${A})\n- [乙站](${B})`;
const NOTED = `這幅畫完成於 1503 年[^1]。後面還有說明[^2]。\n\n## 來源\n\n[^1]: [甲站](${A})\n[^2]: [乙站](${B})`;
const raw = (over = {}) => ({ id: 'P1', kind: 'fact', quote: SAID, verdict: 'problem', problem: '甲站寫 1503，乙站寫 1506', fixable: true, why: 'sources_conflict', suggestion: '', sources: [], ...over });
const review = (over, input = {}) => proof.reviewAiProof({ checks: [raw(over)], prior: [] }, { body: SAID, bothVersions: true, allowedSources: [A, B], ...input }).checks[0];
const target = { id: 'P1', quote: SAID, problem: 'x', suggestion: '', both: true };
async function write(detail, replacement, { quote = SAID, targets = [{ ...target, quote }], details = [detail], language = 'zh-TW' } = {}) {
  const seen = [];
  const edits = await both.fixesWithBoth(async request => { seen.push(request); return [{ id: 'P1', chapter: 1, quote, replacement }]; }, { language, targets }, details);
  return { seen, edits, ...fix.applyAiEdits(detail, targets, edits, { ...fix.bookFixGuard(undefined), shown: detail }) };
}

test('a book: sources that disagree are a fix that gives both, also when the model still says it cannot be fixed; a note keeps its own rule', () => {
  for (const fixable of [true, false]) {
    const check = review({ fixable });
    assert.equal(proof.checkState(check), 'fixable');
    assert.deepEqual(plain(proof.fixTargetsOf([check]))[0].both, true);
  }
  assert.equal(proof.checkState(review({}, { bothVersions: false })), 'unfixable');
  assert.equal(proof.checkState(review({}, { allowedSources: [A] })), 'unfixable', 'one listed source is no second version to cite');
});

test('both versions are written, each with its source: a link where the chapter lists links, its own footnote where it has them', async () => {
  const linked = await write(LINKED, '這幅畫一說完成於 1503 年[S1]，另一說 1506 年[S2]。');
  assert.ok(linked.text.startsWith(`這幅畫一說完成於 1503 年（[來源](${A})），另一說 1506 年（[來源](${B})）。後面`), linked.text);
  assert.deepEqual(plain(linked.seen[0].targets[0].cite), [{ mark: 'S1', title: '甲站' }, { mark: 'S2', title: '乙站' }]);
  const noted = await write(NOTED, '這幅畫一說完成於 1503 年[S1]，另一說 1506 年[S2]。', { quote: '這幅畫完成於 1503 年[^1]。' });
  assert.ok(noted.text.startsWith('這幅畫一說完成於 1503 年[^1]，另一說 1506 年[^2]。後面'), noted.text);
});

test('an answer that gives one version, an unknown mark or a link of its own is not written', async () => {
  for (const bad of ['這幅畫完成於 1506 年[S2]。', '這幅畫完成於 1506 年。', '一說 1503 年[S1]，另一說 1506 年[S9]。', '一說 1503 年[S1]，另一說 1506 年[S2]，[別處](https://c.example/3)。']) {
    const r = await write(LINKED, bad);
    assert.equal(r.applied, 0, bad);
    assert.equal(r.text, LINKED);
  }
});

test('a chapter with one source is not asked, and nothing is chosen for the reader', async () => {
  const one = `${SAID}\n\n## 來源\n\n- [甲站](${A})`;
  const r = await write(one, 'x');
  assert.equal(r.seen.length, 0);
  assert.equal(r.text, one);
});

test('two chapters that each have their own source: the second source comes from the other chapter', async () => {
  const first = `${SAID}\n\n## 來源\n\n- [甲站](${A})`;
  const r = await write(first, '一說 1503 年[S1]，另一說 1506 年[S2]。', { targets: [{ ...target, chapter: 1, otherChapter: 2 }], details: [first, `第二章說 1506 年。\n\n## 來源\n\n- [乙站](${B})`], language: 'en' });
  assert.ok(r.text.startsWith(`一說 1503 年 ([source](${A}))，另一說 1506 年 ([source](${B}))。`), r.text);
});

test('only a call with such a problem carries the rule for it', () => {
  const request = targets => ({ language: 'zh-TW', model: 'm', reasoning: 'low', chapters: [{ number: 1, title: 't', text: SAID }], targets });
  assert.doesNotMatch(step.aiFixStep.render(request([{ ...target, both: undefined }])), /cite list|\{\{/);
  assert.match(step.aiFixStep.render(request([{ ...target, cite: [{ mark: 'S1', title: '甲站' }] }])), /cite list/);
});

test('one more round over an older book takes the sources that disagreed along, to write both', () => {
  const round = load('core/book-pipeline/ai-round.ts');
  assert.equal(round.fixable({ id: '1', quote: 'q', problem: 'p', reason: 'sources_conflict' }), true);
  assert.deepEqual(plain(round.bothOf({ reason: 'sources_conflict' })), { both: true });
  const open = round.withOpen([], [target], () => 'not_fixed')[0];
  assert.deepEqual([open.reason, open.both], ['sources_conflict', true]);
  assert.equal(round.withOpen([], [target], () => 'hand_edited')[0].reason, 'hand_edited');
});

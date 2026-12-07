// Chapter read-through (book-chapter-scope T4a): the step's prompt and parser, the cut-only rule of applyAiEdits, the page-vs-sections
// overlap measure (never a gate) and the estimate. The flow that calls it is tested with the runner.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');
const { loadWithAiCalls } = require('./support-ai-calls.cjs');

const fix = load('core/book-pipeline/ai-fix.ts');
const overlap = load('core/book-pipeline/chapter-overlap.ts');
const step = loadWithAiCalls('core/steps/book-pipeline/chapter-read.ts');
const plain = value => JSON.parse(JSON.stringify(value));

const base = { language: 'zh-TW', model: 'm', reasoning: 'low' };
const card = (number, role, text, extra = {}) => ({ number, title: `T${number}`, role, owns: [`own ${number}`], leaves: [], text, ...extra });

test('parser: edits keep id, card (as chapter), quote and replacement; a missing id is numbered; an empty replacement is kept; wrong shapes throw', () => {
  const edits = plain(step.parseChapterRead(JSON.stringify({ edits: [{ id: 'E1', card: 2, quote: ' a ', replacement: ' b ' }, { card: 1, quote: 'c', replacement: '' }, { id: 'E3', card: 'x', quote: 1, replacement: null }] })));
  assert.deepEqual(edits, [{ id: 'E1', chapter: 2, quote: 'a', replacement: 'b' }, { id: 'E2', chapter: 1, quote: 'c', replacement: '' }, { id: 'E3', quote: '', replacement: '' }]);
  assert.deepEqual(plain(step.parseChapterRead('{"edits":[]}')), []);
  assert.throws(() => step.parseChapterRead('not json'));
  assert.throws(() => step.parseChapterRead('{"edits":"x"}'));
  assert.equal(step.parseChapterRead(JSON.stringify({ edits: Array.from({ length: 50 }, (_, i) => ({ id: `E${i}`, card: 1, quote: 'q', replacement: '' })) })).length, step.CHAPTER_READ_MAX_EDITS);
});

test('prompt: the cards with role, owns and leaves reach the prompt; a read-through of one card or no text is refused', () => {
  const request = { ...base, cards: [card(1, 'page', '章頁文字。', { leaves: [{ topic: '細節', to: 'T2' }] }), card(2, 'section', '小節文字。')] };
  const prompt = step.chapterReadStep.render(request);
  assert.ok(prompt.includes('"role":"page"') && prompt.includes('"role":"section"') && prompt.includes('細節 -> T2') && prompt.includes('own 2'));
  assert.ok(prompt.includes('replacement must be shorter than quote'));
  assert.doesNotThrow(() => step.chapterReadStep.policy(prompt, request));
  assert.throws(() => step.chapterReadStep.policy(prompt, { ...request, cards: [request.cards[0]] }));
  assert.throws(() => step.chapterReadStep.policy(prompt, { ...request, cards: [card(1, 'page', ' '), card(2, 'section', '')] }));
});

const S1 = '布魯內萊斯基在 1415 年用鏡子做了實驗。';
const S2 = '這個實驗讓畫家理解消失點。';
const IMG = '![圖](https://upload.wikimedia.org/a.png)';
const TEXT = `${S1}${S2}\n\n${IMG}\n圖說：實驗\n\n後面還有一段很長的說明文字，不會被動到。`;
const cut = (edits, guard = {}, text = TEXT) => fix.applyAiEdits(text, edits.map(e => ({ id: e.id })), edits, { cutOnly: true, ...guard });
const e = (id, quote, replacement) => ({ id, quote, replacement });

test('cutOnly: a sentence can be deleted or shortened; a longer or equal-length replacement is refused; no change otherwise', () => {
  const deleted = cut([e('E1', S1, '')]);
  assert.equal(deleted.applied, 1); assert.equal(deleted.text, TEXT.replace(S1, ''));
  const shorter = cut([e('E1', S1, '前一節談過這個實驗。')]);
  assert.equal(shorter.applied, 1); assert.equal(shorter.text, TEXT.replace(S1, '前一節談過這個實驗。'));
  const longer = cut([e('E1', S2, `${S2}而且還有更多。`)]);
  assert.deepEqual(plain(longer.outcomes), [{ id: 'E1', applied: false, reason: 'fix_refused_length' }]); assert.equal(longer.text, TEXT);
  const same = cut([e('E1', S1, '布魯內萊斯基在 1451 年用鏡子做了實驗。')]);
  assert.equal(S1.length, '布魯內萊斯基在 1451 年用鏡子做了實驗。'.length);
  assert.deepEqual(plain(same.outcomes), [{ id: 'E1', applied: false, reason: 'fix_refused_length' }], 'an equal-length replacement (a changed number) is refused'); assert.equal(same.text, TEXT);
  assert.equal(cut([e('E1', S2, S2)]).applied, 0, 'identical text is not a cut either');
});

test('cutOnly: a deleted line leaves no empty line; pictures, links and reader notes are never touched; the length floor holds', () => {
  const lines = '第一段。\n\n要刪掉的整段文字。\n\n第三段。';
  assert.equal(cut([e('E1', '要刪掉的整段文字。', '')], {}, lines).text, '第一段。\n\n第三段。');
  assert.equal(cut([e('E1', IMG, '')]).outcomes[0].reason, 'fix_refused_picture');
  assert.equal(cut([e('E1', '圖說：實驗', '')]).applied, 1, 'a caption is text; only the picture line is protected');
  const linked = '看這裡 [說明](https://x.example/a) 的內容。後文。';
  assert.equal(cut([e('E1', '看這裡 [說明](https://x.example/a) 的內容。', '')], {}, linked).outcomes[0].reason, 'fix_forbidden_syntax');
  const note = '種子約三天發芽。==這句我標了==%%備註#1：我的備註%%。後文。';
  assert.equal(cut([e('E1', '這句我標了', '')], {}, note).outcomes[0].reason, 'hand_edited');
  const long = `${'好'.repeat(650)}。${'壞'.repeat(100)}。`;
  assert.equal(cut([e('E1', `${'壞'.repeat(100)}。`, '')], { length: { unit: '字', min: 600 } }, long).applied, 1, 'still above the floor');
  assert.equal(cut([e('E1', `${'好'.repeat(650)}。`, '')], { length: { unit: '字', min: 600 } }, long).outcomes[0].reason, 'fix_refused_length', 'would end below the floor');
});

test('without cutOnly applyAiEdits is as before: an empty replacement is refused and a longer one is allowed', () => {
  const noCut = (edits) => fix.applyAiEdits(TEXT, edits.map(x => ({ id: x.id })), edits, {});
  assert.equal(noCut([e('E1', S1, '')]).outcomes[0].reason, 'fix_forbidden_syntax');
  assert.equal(noCut([e('E1', S2, `${S2}而且還有更多。`)]).applied, 1);
});

test('chapterOverlap: a page that copies its sections reads high, a guide that points at them low; zh and en; empty input is zero', () => {
  const sec1 = '布魯內萊斯基在一四一五年拿著一面鏡子站在大教堂門口，畫下洗禮堂的正面，再用鏡子對照。\n\n這個實驗讓畫家第一次看清楚，所有平行的線都會在地平線上的同一個點相遇。';
  const sec2 = '消失點的想法很快傳到威尼斯，工坊裡的學徒把它畫進了祭壇畫與壁畫，連商人的帳本也開始出現透視。';
  const copy = '布魯內萊斯基在一四一五年拿著一面鏡子站在大教堂門口，畫下洗禮堂的正面，再用鏡子對照。\n\n這個實驗讓畫家第一次看清楚，所有平行的線都會在地平線上的同一個點相遇。';
  const guide = '這一章問一個問題：畫家如何讓平面看起來有深度？下面兩節先談方法，再談它怎麼傳開。\n\n讀完你會知道為什麼這個發明改變了歐洲的視覺習慣。';
  const high = overlap.chapterOverlap(copy, [sec1, sec2]);
  const low = overlap.chapterOverlap(guide, [sec1, sec2]);
  assert.equal(high.paragraphs, 2); assert.equal(high.traced, 2); assert.equal(high.traceRate, 1); assert.ok(high.gramRate > 0.9);
  assert.equal(low.traced, 0); assert.ok(low.gramRate < 0.1);
  const en = overlap.chapterOverlap('Brunelleschi held a mirror up to the baptistery and painted what he saw in it.', ['Brunelleschi held a mirror up to the baptistery and painted what he saw in it, then checked it.']);
  assert.equal(en.traced, 1);
  assert.deepEqual(plain(overlap.chapterOverlap('', [sec1])), { paragraphs: 0, traced: 0, traceRate: 0, gramRate: 0 });
  assert.deepEqual(plain(overlap.chapterOverlap(copy, [])), { paragraphs: 2, traced: 0, traceRate: 0, gramRate: 0 });
  assert.equal(overlap.chapterOverlap('### 標題\n\n短。', [sec1]).paragraphs, 0, 'headings and very short lines are not measured');
});

test('read-through before and after: cutting the retold sentences lowers the measure', () => {
  const sec = '布魯內萊斯基在一四一五年拿著一面鏡子站在大教堂門口，畫下洗禮堂的正面，再用鏡子對照。這個實驗讓畫家第一次看清楚消失點。';
  const page = `本章談透視。\n\n布魯內萊斯基在一四一五年拿著一面鏡子站在大教堂門口，畫下洗禮堂的正面，再用鏡子對照。\n\n這一章問畫家如何讓平面看起來有深度，下面兩節回答。`;
  const before = overlap.chapterOverlap(page, [sec]);
  const quote = '布魯內萊斯基在一四一五年拿著一面鏡子站在大教堂門口，畫下洗禮堂的正面，再用鏡子對照。';
  const after = overlap.chapterOverlap(fix.applyAiEdits(page, [{ id: 'E1' }], [{ id: 'E1', quote, replacement: '' }], { cutOnly: true }).text, [sec]);
  assert.ok(before.traceRate > after.traceRate && before.gramRate > after.gramRate);
});

test('estimate: the whole-book layer adds one call per possible chapter page, floor((cards - 1) / 2)', () => {
  const { bookWholeCalls, bookEstimatedCalls } = load('core/book-pipeline/estimate.ts');
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7].map(n => bookWholeCalls(n)), [1, 1, 6, 8, 8, 9, 9, 10]);
  assert.equal(bookEstimatedCalls(5) - bookEstimatedCalls(4), 23, 'the fifth card adds its own 18 calls and the second possible page (19), a fifth more for retries: 19 x 1.2 = 22.8, 23 after rounding the two estimates');
});

// 深摘要: one paragraph up to the user's limit, no points; a summary far over it keeps its first whole sentences.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');
const { researchOutlineStep, deepSummaryParagraph, RESEARCH_OUTLINE_SCHEMA } = load('core/steps/research-outline/step.ts', { obsidian });

const request = { title: 'T', language: 'zh-TW', cards: [{ id: 'a', title: 'A', parentId: null, summary: '' }], write: ['a'], findings: '', covers: false, today: '2026-12-18', summaryMax: 200 };
const parse = row => researchOutlineStep.parse(JSON.stringify({ cards: [{ card: 'n1', preview: '第一段預覽。', cover: 'none', ...row }] }), request);

test('the points are a field of their own and the card text is one paragraph, as it came', () => {
  assert.ok(RESEARCH_OUTLINE_SCHEMA.properties.cards.items.required.includes('points'));
  const text = '塞車不是車太多，而是前面一輛車煞車，後面每輛都要多煞一點，壓力往後放大。所以只要有一點干擾，後面就停下。';
  assert.equal(parse({ summary: text }).get('a').summary, text);
});

test('points of another form are not written, and the card has its text all the same', () => {
  const { summary, points } = parse({ summary: '一句話。', points: ['甲', '乙', '丙'] }).get('a');
  assert.deepEqual([summary, points], ['一句話。', undefined]);
});

test('a paragraph up to a fifth over the limit stays whole; further over, whole sentences go from the end', () => {
  const sentence = '這是一句有十五個字的完整句子。'; // 15 characters
  assert.equal(deepSummaryParagraph(sentence.repeat(8), 100), sentence.repeat(8)); // 120 = 100 + 20%
  assert.equal(deepSummaryParagraph(sentence.repeat(9), 100), sentence.repeat(8));
  assert.equal(deepSummaryParagraph(sentence.repeat(24), 300), sentence.repeat(24)); // 360
  assert.equal(parse({ summary: sentence.repeat(20) }).get('a').summary, sentence.repeat(16)); // the request's 200
  const giant = '很長'.repeat(200) + '。';
  assert.equal(deepSummaryParagraph(giant, 50), giant);
});

test('a paragraph in English is measured in words, 0.6 of the number', () => {
  const sentence = 'This sentence has exactly ten words in it for sure. ';
  const text = sentence.repeat(30).trim();
  assert.equal(deepSummaryParagraph(text, 100), sentence.repeat(7).trim()); // 60 words + 20% = 72
  assert.equal(deepSummaryParagraph(text, 300), sentence.repeat(21).trim()); // 216 words, past 600 characters
});

test('the limit reaches the prompt as a ceiling, and an old summary of 360 characters is sent whole', () => {
  const old = '舊'.repeat(360);
  for (const [language, said] of [['zh-TW', '最多 150 字'], ['en', 'at most 90 words']]) {
    const prompt = researchOutlineStep.render({ ...request, language, summaryMax: 150, cards: [{ ...request.cards[0], summary: old }] });
    const text = JSON.stringify(prompt);
    assert.ok(text.includes(said), `${language} prompt says ${said}`);
    assert.ok(text.includes(old));
    assert.ok(!text.includes('約 100 字') && !text.includes('about 60 words'));
  }
});

test('a list mark in front is removed and line breaks become one line', () => {
  assert.equal(deepSummaryParagraph('- 第一句。\n第二句。', 200), '第一句。第二句。');
});

test('the preview does not say the summary again', () => {
  const text = '這是摘要的一句話。';
  const out = parse({ summary: text, preview: `${text}另一句預覽。` }).get('a');
  assert.equal(out.preview, '另一句預覽。');
});

test('the deep summary prompt gives no tone: the same voice as the ordinary summary, only longer', () => {
  for (const language of ['zh-TW', 'en']) {
    const prompt = JSON.stringify(researchOutlineStep.render({ ...request, language, model: 'm', reasoning: 'low' }));
    for (const word of ['口語', '朋友', '不懂的人', '白話', 'spoken', 'friend', 'knows nothing', 'everyday language']) {
      assert.ok(!prompt.includes(word), `${language} prompt has the tone word ${word}`);
    }
  }
});

test('the setting: 200 by default, kept within 50–250 when the data is read', () => {
  const { settingsFromSaved } = load('settings-from-saved.ts', { obsidian });
  assert.equal(settingsFromSaved(null).deepSummaryMax, 200);
  assert.equal(settingsFromSaved({ deepSummaryMax: 120 }).deepSummaryMax, 120);
  assert.equal(settingsFromSaved({ deepSummaryMax: 10 }).deepSummaryMax, 50);
  assert.equal(settingsFromSaved({ deepSummaryMax: 999 }).deepSummaryMax, 250);
  assert.equal(settingsFromSaved({ deepSummaryMax: '120' }).deepSummaryMax, 200);
});

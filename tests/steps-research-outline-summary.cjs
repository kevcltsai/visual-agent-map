// 深摘要: one paragraph of about 100 characters, no points; a summary that runs long keeps its first whole sentences.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');
const { researchOutlineStep, deepSummaryParagraph, DEEP_SUMMARY_MAX_CHARS, RESEARCH_OUTLINE_SCHEMA } = load('core/steps/research-outline/step.ts', { obsidian });

const request = { title: 'T', language: 'zh-TW', cards: [{ id: 'a', title: 'A', parentId: null, summary: '' }], write: ['a'], findings: '', covers: false, today: '2026-12-18' };
const parse = row => researchOutlineStep.parse(JSON.stringify({ cards: [{ card: 'n1', preview: '第一段預覽。', cover: 'none', ...row }] }), request);

test('the schema has no points and the card text is one paragraph, as it came', () => {
  assert.ok(!('points' in RESEARCH_OUTLINE_SCHEMA.properties.cards.items.properties));
  const text = '塞車不是車太多，而是前面一輛車煞車，後面每輛都要多煞一點，壓力往後放大。所以只要有一點干擾，後面就停下。';
  assert.equal(parse({ summary: text }).get('a').summary, text);
});

test('an old reply with points still parses, and the points are not written', () => {
  const text = parse({ summary: '一句話。', points: ['甲', '乙', '丙'] }).get('a').summary;
  assert.equal(text, '一句話。');
});

test('a paragraph over the limit keeps whole sentences only; the first sentence stays whatever its length', () => {
  const sentence = '這是一句完整的話，說明一個道理並講清楚原因。';
  const long = sentence.repeat(10);
  const cut = deepSummaryParagraph(long);
  assert.ok(cut.length <= DEEP_SUMMARY_MAX_CHARS && cut.endsWith('。') && cut.length >= sentence.length);
  const giant = '很長'.repeat(100) + '。';
  assert.equal(deepSummaryParagraph(giant), giant);
});

test('a list mark in front is removed and line breaks become one line', () => {
  assert.equal(deepSummaryParagraph('- 第一句。\n第二句。'), '第一句。 第二句。'.replace(' ', ''));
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

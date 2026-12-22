// Partial StructuredOutput JSON: summary/detail extraction from an incomplete buffer. Fixtures are synthetic.
const assert = require('node:assert/strict');
const { test, load } = require('../support.cjs');

const { partialFields, partialStringFields, StructuredPreview } = load('ai/partial-structured.ts');
const fields = buffer => JSON.parse(JSON.stringify(partialFields(buffer)));

test('partial structured: complete and in-progress strings report completeness', () => {
  assert.deepEqual(fields('{"summary":"Alpha","detail":"Beta'), { summary: 'Alpha', summaryComplete: true, detail: 'Beta', detailComplete: false });
  assert.deepEqual(fields('{"summary":"Alpha","detail":"Beta"}'), { summary: 'Alpha', summaryComplete: true, detail: 'Beta', detailComplete: true });
  assert.deepEqual(fields(''), { summaryComplete: false, detailComplete: false });
  assert.deepEqual(fields('{'), { summaryComplete: false, detailComplete: false });
});

test('partial structured: decodes JSON string escapes', () => {
  const text = fields('{"summary":"line1\\nline2 \\"q\\" back\\\\slash \\u00e9 \\ud83d\\ude00 tab\\t"}');
  assert.equal(text.summary, 'line1\nline2 "q" back\\slash é \u{1F600} tab\t');
  assert.equal(text.summaryComplete, true);
});

test('partial structured: a cut inside an escape drops the incomplete tail', () => {
  assert.equal(fields('{"summary":"ab\\u00').summary, 'ab');
  assert.equal(fields('{"summary":"ab\\u').summary, 'ab');
  assert.equal(fields('{"summary":"ab\\').summary, 'ab');
  assert.equal(fields('{"summary":"ab\\ud83d').summary, 'ab', 'a lone high surrogate waits for its partner');
  assert.equal(fields('{"summary":"ab\\ud83d\\').summary, 'ab');
  assert.equal(fields('{"summary":"ab\\ud83d\\ude').summary, 'ab');
  assert.equal(fields('{"summary":"ab\\ud83d\\ude00').summary, 'ab\u{1F600}');
  assert.equal(fields('{"summary":"ab\\ud83d\\ude00').summaryComplete, false);
  assert.equal(fields('{"summary":"ab\\n').summary, 'ab\n');
});

test('partial structured: key order is free and keys may be absent', () => {
  const reversed = fields('{"detail":"D","suggestions":[],"summary":"S');
  assert.equal(reversed.detail, 'D');
  assert.equal(reversed.detailComplete, true);
  assert.equal(reversed.summary, 'S');
  assert.equal(reversed.summaryComplete, false);
  const noDetail = fields('{"summary":"S","suggestions":[{"title":"t"}]}');
  assert.equal(noDetail.summary, 'S');
  assert.equal(noDetail.detail, undefined);
  assert.equal(noDetail.detailComplete, false);
});

test('partial structured: nested keys and values that mention summary or detail are ignored', () => {
  const nested = fields('{"suggestions":[{"summary":"nested","detail":"nested","x":"\\"summary\\":\\"no\\""}],"meta":{"detail":"deep"},"note":"summary","summary":"real","detail":"real detail"}');
  assert.equal(nested.summary, 'real');
  assert.equal(nested.detail, 'real detail');
  const open = fields('{"suggestions":[{"summary":"nested"');
  assert.equal(open.summary, undefined);
});

test('partial structured: malformed input never throws', () => {
  for (const input of ['not json', '[1,2]', '{"summary"', '{"summary":', '{"summary" 3}', '{"a":{"b":[', '{"summary":12,"detail":"d"}', null, undefined, 42])
    assert.doesNotThrow(() => partialFields(input), String(input));
  assert.equal(fields('{"summary":12,"detail":"d"}').detail, 'd');
});

test('StructuredPreview: append accumulates, start replaces, reject retracts', () => {
  const preview = new StructuredPreview();
  preview.start();
  preview.append('{"summary":"One","det');
  preview.append('ail":"First');
  assert.deepEqual(JSON.parse(JSON.stringify(preview.snapshot())), { summary: 'One', summaryComplete: true, detail: 'First', detailComplete: false });
  preview.reject();
  assert.deepEqual(JSON.parse(JSON.stringify(preview.snapshot())), { summaryComplete: false, detailComplete: false });
  preview.start();
  preview.append('{"summary":"Two"}');
  assert.equal(preview.snapshot().summary, 'Two');
  preview.start();
  assert.equal(preview.snapshot().summary, undefined, 'a new StructuredOutput call replaces the previous one');
  const copy = preview.snapshot();
  copy.summary = 'mutated';
  assert.equal(preview.snapshot().summary, undefined, 'snapshot is a copy');
});

test('partialStringFields: holds a lone escaped high surrogate until its partner arrives', () => {
  const r = buffer => JSON.parse(JSON.stringify(partialStringFields(buffer, ['reply'])));
  assert.deepEqual(r('{"reply":"ab\\ud83d'), { reply: { value: 'ab', complete: false } });
  assert.deepEqual(r('{"reply":"ab\\ud83d\\ude00'), { reply: { value: 'ab\u{1F600}', complete: false } });
  assert.equal(r('{"reply":"ab\\ud83d\\u0041').reply.value, 'ab\ud83dA');
});

test('partialStringFields: escaped emoji cut at every index yields growing prefixes with no lone surrogate', () => {
  const full = '{"reply":"x\\ud83d\\ude00y\\u4e2dz"}';
  let last = '';
  for (let i = 0; i <= full.length; i++) {
    const value = (partialStringFields(full.slice(0, i), ['reply']).reply || { value: '' }).value;
    assert.ok(value.startsWith(last), `prefix at ${i}`);
    assert.ok(!/[\ud800-\udbff]$/.test(value) && !/^[\udc00-\udfff]/.test(value), `no lone surrogate at ${i}`);
    last = value;
  }
  assert.equal(last, 'x\u{1F600}y\u4e2dz');
});

test('partialStringFields: first complete duplicate key wins, non-string values are skipped, order is free, never throws', () => {
  assert.equal(partialStringFields('{"reply":"one","reply":"two"}', ['reply']).reply.value, 'one');
  assert.equal(fields('{"summary":"one","summary":"two","detail":"d"}').summary, 'one');
  assert.deepEqual(JSON.parse(JSON.stringify(partialStringFields('{"reply":{"a":"x"},"n":1,"b":"B","reply":"R', ['b', 'reply']))), { b: { value: 'B', complete: true }, reply: { value: 'R', complete: false } });
  assert.deepEqual({ ...partialStringFields(null, ['a']) }, {});
  assert.deepEqual({ ...partialStringFields('[1]', ['a']) }, {});
  assert.deepEqual({ ...partialStringFields('{"a":"x"', []) }, {});
});

const { GrowingCardReader } = load('core/growing-cards.ts');
const plain = value => JSON.parse(JSON.stringify(value));
const REPLY = JSON.stringify({ reply: '好 [{"', changeRequested: true, actions: [
  { kind: 'add_child', parentId: '', ref: 'n1', title: '手沖 "酸" }]', summary: 's\n1' },
  { kind: 'rename_map', title: '咖啡' },
  { kind: 'add_child', parentId: 'new:n1', ref: 'n2', title: '粗細 \\', summary: '' }
], note: 'x' });

test('growing cards: cut at every character, cards only ever get added, whole, and the final list is the reply\'s own', () => {
  const reader = new GrowingCardReader();
  let last = [];
  const writing = new Set();
  for (let i = 0; i <= REPLY.length; i++) {
    const seen = plain(reader.read(REPLY.slice(0, i)));
    assert.deepEqual(seen.cards.slice(0, last.length), last, `card changed at ${i}`);
    assert.deepEqual(seen, plain(new GrowingCardReader().read(REPLY.slice(0, i))), `resuming differs from a fresh read at ${i}`);
    if (seen.writing) writing.add(seen.writing.parentId);
    last = seen.cards;
  }
  assert.deepEqual(last.map(c => [c.ref, c.parentId, c.title]), [['n1', '', '手沖 "酸" }]'], ['n2', 'new:n1', '粗細 \\']]);
  assert.deepEqual([...writing], ['', 'new:n1']);
  assert.equal(reader.read(REPLY).ended, true);
  assert.equal(new GrowingCardReader().read(REPLY.slice(0, REPLY.indexOf(']') - 1)).ended, false);
});

test('growing cards: the titles listed before the cards come one by one, whole, and are no cards', () => {
  const json = JSON.stringify({ reply: 'x', firstLevel: ['手沖 "酸"', '粗細]', ''], actions: [] }); const seen = [];
  const reader = new GrowingCardReader();
  for (let i = 0; i <= json.length; i++) { const { titles, cards } = plain(reader.read(json.slice(0, i))); assert.equal(cards.length, 0); if (titles.length !== (seen.at(-1)?.length ?? 0)) seen.push(titles); }
  assert.deepEqual(seen, [['手沖 "酸"'], ['手沖 "酸"', '粗細]']]);
  assert.deepEqual(plain(new GrowingCardReader().read(REPLY).titles), []);
});

test('growing cards: cards for another new map are not shown on this one', () => {
  const seen = plain(new GrowingCardReader().read(REPLY.replace('"actions":[', '"actions":[{"kind":"create_map","title":"T"},')));
  assert.deepEqual([seen.cards, seen.titles, seen.writing, seen.actions[0].kind], [[], [], null, 'create_map']);
});

test('growing cards: a reply that starts over forgets the cards of the first one', () => {
  const reader = new GrowingCardReader();
  assert.equal(reader.read(REPLY).cards.length, 2);
  assert.equal(reader.read('').cards.length, 0);
  assert.equal(reader.read(REPLY.replace('n1', 'm1')).cards[0].ref, 'm1');
});

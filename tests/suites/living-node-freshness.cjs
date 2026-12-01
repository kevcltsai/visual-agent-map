const assert = require('node:assert/strict');
const S = require('../support.cjs');
const F = S.load('experiences/visual-map/living-node-freshness.ts');

// Tested through the module's interface only: what the writer marks, and what the reader then counts.
const CHART = '```mermaid\nflowchart TD\n  A --> B\n```';
const OUTPUT = 'Result: the answer';
// What a card's frontmatter holds after the writer's marks.
const note = keys => ({ 'ai-card': true, ...keys });
const asJson = value => JSON.parse(JSON.stringify(value));

S.test('freshness: a summary the AI wrote is not the card\'s own material; one the user wrote is', () => {
  const written = note(F.livingSummaryMark('  AI summary \n'));
  assert.equal(F.livingSelfMaterial({ summary: 'AI summary' }, written, OUTPUT).summary, '');
  assert.equal(F.livingSelfMaterial({ summary: 'Mine' }, written, OUTPUT).summary, 'Mine');
  // A summary that is the card's own output is not material either, even without a mark.
  assert.equal(F.livingSelfMaterial({ summary: OUTPUT }, note({}), OUTPUT).summary, '');
  const plain = { summary: 'Mine', detail: 'kept' };
  assert.equal(F.livingSelfMaterial(plain, note({}), OUTPUT), plain, 'material is passed through as it is');
  assert.equal(F.livingSummaryIsAiWritten({}, 'AI summary'), false);
});

S.test('freshness: the diagrams the chart step added do not change what a card reads as', () => {
  const charted = OUTPUT + '\n\n' + CHART;
  const marked = note(F.livingChartsMark(OUTPUT, charted));
  // The card's own summary that is its output, before the chart step, still matches the charted output.
  assert.equal(F.livingSelfMaterial({ summary: OUTPUT }, marked, charted).summary, '');
  const view = { revision: 'r1', records: [], output: { text: OUTPUT } };
  const before = F.livingSourceRevisionText(note({}), 'own', view);
  assert.equal(F.livingSourceRevisionText(marked, 'own', { ...view, revision: 'r2', output: { text: charted } }), before);
  // A diagram the AI wrote itself (not marked) still counts, and so does a change in the card's own text.
  assert.notEqual(F.livingSourceRevisionText(note({}), 'own', { ...view, output: { text: charted } }), before);
  assert.notEqual(F.livingSourceRevisionText(note({}), 'own edited', view), before);
});

S.test('freshness: chart marks list only the added diagrams; a new output clears them', () => {
  assert.deepEqual(asJson(F.livingChartsMark(OUTPUT, OUTPUT)), { 'living-node-chart-blocks': null });
  const mark = F.livingChartsMark(OUTPUT + '\n' + CHART, OUTPUT + '\n' + CHART + '\n' + CHART.replace('B', 'C'));
  assert.equal(mark['living-node-chart-blocks'].length, 1);
  assert.match(mark['living-node-chart-blocks'][0], /^[0-9a-f]{64}$/);
  assert.deepEqual(asJson(F.livingChartsCleared()), { 'living-node-chart-blocks': null });
});

S.test('freshness: validity is none without knowledge, valid only for the inputs and knowledge of the last success', () => {
  const fm = { 'living-node-input-revision': 'in', 'living-node-success-knowledge': 'kn' };
  const card = { hasKnowledge: true, baseRevision: 'kn', inputRevision: 'in' };
  assert.equal(F.livingValidity(fm, card), 'valid');
  assert.equal(F.livingValidity(fm, { ...card, hasKnowledge: false }), 'none');
  assert.equal(F.livingValidity(fm, { ...card, baseRevision: 'empty' }), 'stale');
  assert.equal(F.livingValidity(fm, { ...card, inputRevision: 'other' }), 'stale', 'a source changed');
  assert.equal(F.livingValidity(fm, { ...card, baseRevision: 'other' }), 'stale', 'the knowledge changed');
  assert.equal(F.livingValidity(fm, { ...card, pending: true }), 'stale', 'an upstream card is not valid');
  assert.equal(F.livingValidity({}, card), 'stale', 'never succeeded');
});

S.test('freshness: damaged knowledge shows as stale whatever the inspection said', () => {
  assert.equal(F.livingShownValidity('valid', true), 'stale');
  assert.equal(F.livingShownValidity(undefined, true), 'stale');
  assert.equal(F.livingShownValidity('valid', false), 'valid');
  assert.equal(F.livingShownValidity('none', undefined), 'none');
  assert.equal(F.livingShownValidity(undefined, undefined), undefined);
});

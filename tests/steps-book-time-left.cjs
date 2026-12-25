// The time a running book still needs: shown from the first second, corrected by the run's own speed, counting down between two paints.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const { loadSource } = require('./support-replay.cjs');
const time = S.load('core/book-pipeline/run-time.ts');
const ticks = [];
const { bookEtaText, setUiLanguage, ResearchStageClock } = loadSource(`
export { bookEtaText } from "./experiences/visual-map/book-foot";
export { ResearchStageClock } from "./experiences/visual-map/research-stage-clock";
export { setUiLanguage } from "./i18n";
`, {}, { window: { setInterval: fn => ticks.push(fn), clearInterval() {} } });

test('one card takes the expected time until the run has measured cards of its own; from five on only the measured time counts', () => {
  assert.equal(time.blendedSeconds(20, []), 20);
  assert.equal(time.blendedSeconds(20, [70_000]), 30, 'one measured, four expected');
  assert.equal(time.blendedSeconds(20, [60_000, 60_000, 60_000, 60_000, 60_000]), 60);
  assert.equal(time.blendedSeconds(20, Array(9).fill(10_000)), 10);
});
test('a job in work counts what it still needs, and goes up when it is late instead of staying at "almost done"', () => {
  assert.equal(time.leftOf(100), 100);
  assert.equal(time.leftOf(100, 40), 60);
  assert.equal(time.leftOf(100, 90), 25);
  assert.equal(time.leftOf(100, 400), 300);
});
test('jobs side by side never take less than the longest one', () => {
  assert.equal(time.sideBySide([], 8), 0);
  assert.equal(time.sideBySide([60], 8), 60);
  assert.equal(time.sideBySide(Array(16).fill(60), 8), 120);
});
test('the parts follow the size and kind of the book', () => {
  const small = time.bookPartSeconds(1);
  assert.equal(small.planEdit, 0); assert.equal(small.bookProof, 0);
  const book = time.bookPartSeconds(6);
  assert.ok(book.bookProof > 0 && book.write > book.plan);
  assert.ok(time.bookPartSeconds(4, undefined, 60).write > time.bookPartSeconds(4, undefined, 10).write, 'a longer reading time takes longer');
});
test('while planning the line says when the owner is needed; while writing how long the book still takes', () => {
  setUiLanguage('zh-TW');
  assert.equal(bookEtaText(130, true), '約 2 分鐘後等你確認');
  assert.equal(bookEtaText(20, true), '不到 1 分鐘後等你確認');
  assert.equal(bookEtaText(130), '約剩 2 分鐘');
  setUiLanguage('en');
});
test('the time line is refreshed by the one-second tick, and left alone while there is nothing to say', () => {
  const clock = new ResearchStageClock({ closed: () => false, session: () => ({}), plugin: () => ({}), mapCanvas: () => ({}) });
  const line = { isConnected: true, textContent: '約剩 2 分鐘', setText(text) { this.textContent = text; } };
  let text = '約剩 1 分鐘';
  clock.trackText(line, () => text);
  assert.equal(ticks.length, 1);
  ticks[0]();
  assert.equal(line.textContent, '約剩 1 分鐘');
  text = null;
  ticks[0]();
  assert.equal(line.textContent, '約剩 1 分鐘');
});

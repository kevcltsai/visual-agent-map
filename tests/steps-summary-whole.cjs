// A 詳細摘要 that a research updates is never left with half of its last sentence.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');

const context = summary => ({ title: '煮飯', summary, rules: '', detail: '', task: 'x', ancestors: '', workingFindings: '', sourceContext: '', mode: 'task', researchMode: 'local', researchDepth: 'normal', visualMode: 'off', notePreview: true, extraRequest: true });
const summaryOf = (reply, before) => load('core/steps/task/step.ts', { obsidian }).createTaskStep('task.run', {})
  .parse(JSON.stringify({ summary: reply, detail: 'D', suggestions: [] }), { context: context(before), language: 'zh-TW', providerLabel: 'x' }).summary;

const BEFORE = '米先洗兩次，再泡三十分鐘，水和米一樣多。大火煮滾之後轉小火，蓋子不要打開。最後關火燜十分鐘，飯粒才會熟透而且不黏在鍋底，吃起來也比較鬆軟好入口。放涼的飯隔天拿來炒，會比剛煮好的更粒粒分明。';
const FIRST = '米先洗兩次，再泡三十分鐘，水和米一樣多。大火煮滾之後轉小火，蓋子不要打開。最後關火燜十分鐘，飯粒才會熟透。';
const LAST = '鍋子太薄的話火要更小，底部才不會先焦掉；換成厚鍋時，先照原來的時間煮一次，再看要不要減少兩分鐘。';

test('an updated paragraph finishes its last sentence, and what is cut never ends in a semicolon', () => {
  assert.equal(summaryOf(FIRST + LAST, BEFORE), FIRST + LAST);
  const { truncateSummary } = load('ai/result-utils.ts', { obsidian });
  assert.equal(truncateSummary(LAST, 25), '鍋子太薄的話火要更小，底部才不會先焦掉。');
});

test('it still does not grow without end: past half as long again, whole sentences go', () => {
  const long = summaryOf(FIRST + LAST + LAST.repeat(6), BEFORE);
  assert.ok(long.length <= BEFORE.length * 1.5 + 1, `${long.length}`);
  assert.match(long, /。$/);
});

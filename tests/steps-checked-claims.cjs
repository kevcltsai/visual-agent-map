// A research note is written before the program compares it with its pages: no writer's reply may say its data was checked.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');

const { withoutCheckedClaims } = load('core/checked-claims.ts');
const { createTaskStep } = load('core/steps/task/step.ts');

const context = (extra = {}) => ({ title: '怎麼切比較不會流淚', summary: '', rules: '', detail: '', task: '', ancestors: '', researchMode: 'research', ...extra });
const parse = (reply, extra) => createTaskStep('task.run', {}).parse(JSON.stringify({ summary: 's', suggestions: [], visualReferences: [], ...reply }), { context: context(extra), language: 'zh-TW', providerLabel: 'Claude Code' });

test('the words that say data was checked go, in the forms real notes had them', () => {
  for (const [said, left] of [
    // The onion note of 2026-12-23: both pages had not been read by the program.
    ['目前只有「利刀」與「慢切」找到已核對的數據，且都是預印本。', '目前只有「利刀」與「慢切」找到數據，且都是預印本。'],
    ['現有已核對資料僅涵蓋 USDA。', '現有資料僅涵蓋 USDA。'],
    ['### 已核對的交通事實', '### 交通事實'],
    ['### 已查證事實', '### 事實'],
    ['只有三项已核对的数据。', '只有三项数据。'],
    ['Only checked data on chilling.', 'Only data on chilling.'],
    ['沒有醋的部分，但有已核對的資料。', '沒有醋的部分，但有資料。']
  ]) assert.equal(withoutCheckedClaims(said), left);
});

test('what was not checked, and somebody else checking, stay', () => {
  for (const said of ['頁面打不開，無法核對。', '這些數字還沒核對。', '作者已核對數據兩次。', '| 冷藏／冷凍 | 無已核對來源 | 資料不足 |', '沒有找到已核對的證據。', 'There is no checked data on chilling.', '已核對的發票要歸檔。', '帳目要先核對來源。', 'The authors checked sources twice.', 'fact-checked data'])
    assert.equal(withoutCheckedClaims(said), said);
});

test('summary, text, preview and tagged claims of a research reply lose them together', () => {
  const said = '找到已核對的數據：40 倍';
  const result = parse({ summary: said, detail: `### 結論\n\n${said}`, preview: said, claims: [{ text: said, url: 'https://a.example/x', basis: 'source', from: [] }] });
  assert.equal(result.summary, '找到數據：40 倍');
  assert.equal(result.detail, '### 結論\n\n找到數據：40 倍');
  assert.equal(result.preview, '找到數據：40 倍');
  assert.equal(result.claims[0].text, '找到數據：40 倍');
});

test('the note as it was, a heading of the format, a card about checking and a task without the web keep them', () => {
  const line = '這是使用者寫的：已核對的資料。';
  assert.equal(parse({ detail: `${line}\n\n新的已核對的資料。` }, { detail: line }).detail, `${line}\n\n新的資料。`);
  const heading = '### 已核對的事實';
  assert.equal(parse({ detail: `${heading}\n\n一。` }, { detailTemplate: { sections: [{ title: '已核對的事實' }] } }).detail, `${heading}\n\n一。`);
  assert.equal(parse({ detail: line }, { title: '已核對的資料怎麼管理' }).detail, line);
  assert.equal(parse({ detail: line }, { researchMode: 'local' }).detail, line);
});

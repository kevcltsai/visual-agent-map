// A section that only says nothing was found loses its heading; the sentence stays, at the end of the section before it. Unit level, pure function.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./support-replay.cjs');

const { foldEmptySections: fold } = loadSource('export { foldEmptySections } from "./ai/empty-sections";');
const note = (...sections) => sections.map(([name, body]) => `### ${name}\n\n${body}`).join('\n\n');
const ANSWER = ['核心結論', '**它怎麼運作？**\n細胞照指令做出蛋白。'];
const LOG = ['來源', '- [NHGRI](https://www.genome.gov/x)'];

test('the two sections of the 2026-12-23 full researches fold into the section before them, opened with the words of the heading', () => {
  const mrna = '查無：可直接描述 T 細胞活化與記憶細胞位置的來源，僅有概略的抗體與免疫細胞說法。上方影片可作為視覺參考。';
  const film = '現有資料不足。沒有查到對階級描寫或結局解讀有分歧的評論來源，因此不下結論。';
  const named = { [mrna]: `空的一段：${mrna.replace('查無：', '查無')}`, [film]: `空的一段：${film}` };
  for (const said of [mrna, film]) {
    const before = ['疫苗的組成', '| 成分 | 作用 |\n|---|---|\n| mRNA | 指令 |\n\n脂質包住它。'];
    const after = ['去向', 'mRNA 很快分解。'];
    assert.equal(
      fold(note(ANSWER, before, ['空的一段', said], after, LOG)),
      `${note(ANSWER, before)}\n\n${named[said]}\n\n${note(after, LOG)}`
    );
  }
});

test('a list, a callout, English and two empty sections in a row fold too', () => {
  const list = '- 查無：官方票價。\n- 未查到開放時間。';
  const callout = '> [!warning] 注意\n> 沒有查到足夠的來源。';
  assert.equal(fold(note(ANSWER, ['票價', list], ['限制', callout], LOG)), `${note(ANSWER)}\n\n票價：\n\n${list}\n\n限制：\n\n${callout}\n\n${note(LOG)}`);
  const said = 'Not found: a source on opening hours.';
  assert.equal(fold(note(['Core conclusion', 'Go early.'], ['Hours', said])), `### Core conclusion\n\nGo early.\n\nHours: ${said}`);
});

test('a section that also tells the reader something is left alone', () => {
  for (const body of [
    '查無：完整的逐步動作。只能確定的原則是站穩後保持脊椎自然曲線。',
    '- 查無：台灣的資料。\n- 橫紋肌溶解極少見。',
    '查無官方票價，但部落格寫成人 500 日圓。',
    '查無原文（[CDC](https://www.cdc.gov/x)）。',
    '| 景點 | 開放時間 |\n|---|---|\n| 嵐山 | 查無 |',
    '查無：細節。\n\n#### 已知\n\n查無：其他。',
    '沒有症狀的人也會傳染。',
    ''
  ]) {
    const text = note(ANSWER, ['一段', body], LOG);
    assert.equal(fold(text), text, body);
  }
});

test('the answer, what to research next, the sources and a section whose picture is on its way keep their headings', () => {
  const none = '查無：可用的來源。';
  for (const next of ['可以接著研究', '待確認問題']) {
    const text = note(['核心結論', none], [next, none], ['來源', none], ['更新紀錄', none]);
    assert.equal(fold(text), text);
  }
  const picture = note(ANSWER, ['示意圖', none], LOG);
  assert.equal(fold(picture, ['示意圖']), picture);
  assert.notEqual(fold(picture), picture);
  const code = `### 核心結論\n\n\`\`\`\n### 假標題\n${none}\n\`\`\``;
  assert.equal(fold(code), code);
});

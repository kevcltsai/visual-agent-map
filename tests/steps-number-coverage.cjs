// The coverage pass of a full research: a number nothing holds (no tag, no read page, no sum of the sentence's own numbers) is taken
// out with its sentence; numbers that need no source, assumptions, unread pages and the user's own text are left alone.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const { dropUncovered } = load('core/number-coverage.ts');

const A = 'https://a.example.tw/ev';
const U = 'https://u.example.tw/unread';
const PAGES = { [A]: 'Gogoro 上半年掛牌 28,176 輛，全市場共 708,406 輛。信義租金每坪 3,200 元。' };
const pageOf = url => PAGES[url];
const src = (text, url) => ({ text, url, basis: 'source', from: [] });
const note = lines => [...lines, '', `[^1]: a ${A}`, `[^2]: u ${U}`].join('\n');

test('an untagged number a read page holds stays; one nothing holds is taken out with its sentence', () => {
  const out = dropUncovered(note(['Gogoro 掛牌 28,176 輛[^1]。大安區空置率達 9.7%[^1]。']), [], pageOf);
  assert.equal(out.removed, 1);
  assert.match(out.text, /^Gogoro 掛牌 28,176 輛\[\^1\]。$/m);
  assert.doesNotMatch(out.text, /9\.7%/);
});

test('a tagged claim, a sum of the sentence\'s own numbers and a written assumption stay', () => {
  const lines = ['新店租金 5,400 元[^1]。', '兩店合計 31,376 輛，是 28,176 加 3,200 的結果。', '假設成長率為 12.5%，三年後約 80 萬。'];
  const out = dropUncovered(note(lines), [src('5,400 元', A)], pageOf);
  assert.equal(out.removed, 0);
  assert.equal(out.text, note(lines));
});

test('numbers that need no source are never looked at: years, steps, ordinals, counts, small whole numbers', () => {
  const lines = ['2026 年 6 月起，步驟 3 要先做第二輪，兩個方法與 3 種做法都可以，共 7 家。', '- 第 4 點：2027-08 前完成。'];
  const out = dropUncovered(note(lines), [], pageOf);
  assert.equal(out.removed, 0);
  assert.equal(out.text, note(lines));
});

test('a sentence that cites a page the program could not read is left as it is', () => {
  const lines = ['空置率達 9.7%[^2]。'];
  assert.equal(dropUncovered(note(lines), [], pageOf).removed, 0);
});

test('a table cell nothing holds becomes a dash and the row stays; headings, code and footnotes are untouched', () => {
  const lines = ['## 空置率 9.7%', '| 區 | 租金 |', '| --- | --- |', '| 大安 | 8,888 元 |', '| 信義 | 3,200 元 |', '```', '9.7%', '```'];
  const out = dropUncovered(note(lines), [], pageOf);
  assert.equal(out.removed, 1);
  assert.match(out.text, /\| 大安 \| — \|/);
  assert.match(out.text, /\| 信義 \| 3,200 元 \|/);
  assert.match(out.text, /## 空置率 9\.7%/);
  assert.match(out.text, /```\n9\.7%\n```/);
});

test('only the run\'s own text is looked at when `only` is given: the user\'s sentences stay', () => {
  const mine = '我自己記的月租 12,345 元。';
  const run = '空置率達 9.7%[^1]。';
  const out = dropUncovered(note([mine, run]), [], pageOf, { only: run });
  assert.equal(out.removed, 1);
  assert.match(out.text, /我自己記的月租 12,345 元。/);
  assert.doesNotMatch(out.text, /9\.7%/);
});

const { markUnreadSources } = load('core/number-coverage.ts');

test('a sentence that cites an unread page gets the mark once; read pages, tables, headings and the user\'s text stay', () => {
  const lines = ['空置率達 9.7%[^2]。月租 3,200 元[^1]。', '| 區 | 租金 |', '## 標題[^2]', '我自己寫的一句[^2]。'];
  const first = markUnreadSources(note(lines), pageOf, 'zh-TW', { only: lines[0] });
  assert.equal(first.marked, 1);
  assert.match(first.text, /空置率達 9\.7%\[\^2\]。（這個來源沒讀到）月租 3,200 元\[\^1\]。/);
  assert.match(first.text, /我自己寫的一句\[\^2\]。\n/);
  assert.equal(markUnreadSources(first.text, pageOf, 'zh-TW', { only: lines[0] }).marked, 0);
  assert.equal(markUnreadSources(note(['月租 3,200 元[^1]。']), pageOf, 'zh-TW').marked, 0);
});

// The first full research with PR 805 in it said "too long" after six sentences in a row (2026-12-24).
test('one unread page is named once per section; a sentence with a number always says it; an older wording goes', () => {
  const long = { tooLong: () => true };
  const lines = ['### 一', '人未必完全理性[^2]。因此要改用別的觀念[^2]。', '- 找到夠好的就停[^2]。', '- 約 40% 的人這樣做[^2]。', '- 讀過的那一頁[^1]。', '#### 小段', '同一頁[^2]。', '### 二', '也有爭議[^2]。'];
  const mark = '（這頁太長，沒有核對）';
  const out = markUnreadSources(note(lines), pageOf, 'zh-TW', long).text;
  assert.ok(out.startsWith(note(['### 一', `人未必完全理性[^2]。${mark}因此要改用別的觀念[^2]。`, '- 找到夠好的就停[^2]。', `- 約 40% 的人這樣做[^2]。${mark}`, '- 讀過的那一頁[^1]。', '#### 小段', '同一頁[^2]。', '### 二', `也有爭議[^2]。${mark}`]).slice(0, 60)), out);
  assert.equal(out.split(mark).length - 1, 3);
  assert.equal(markUnreadSources(out, pageOf, 'zh-TW', long).text, out, 'again: nothing changes');
  for (const words of ['八成員工離職', '價格翻倍', '十萬人', '十二人', '五人死亡', '半數的人離職', '七折', '成長五個百分點', '數十人', '倍增', 'It fell by ten percent', 'Sales doubled'])
    assert.equal(markUnreadSources(note([`甲[^2]。${words}[^2]。`]), pageOf, 'zh-TW', long).marked, 2, words);
  const before = note(lines.map(line => line.replaceAll('[^2]。', '[^2]。（這頁太長，沒有讀）')));
  assert.equal(markUnreadSources(before, pageOf, 'zh-TW', long).text, out);
});

test('a picture or an address with a query is no sentence of the note: its digits are never counted', () => {
  const lines = ['![圖](https://img.example.tw/a.webp?w=600&output=webp)', '詳見 https://x.example.tw/p?id=9731&page=4。'];
  const out = dropUncovered(note(lines), [], pageOf);
  assert.equal(out.removed, 0);
  assert.equal(out.text, note(lines));
});

// The cases below are lines of the notes of the second live check (vam-ai-team assets/leon/2026-12-22-number-coverage-live2).
test('the update log the program writes and the open questions state no figure: neither is counted; the next section is', () => {
  const lines = [
    '### 待確認問題', '- 第二個獨立來源（goodinfo）無法開啟（403），未能交叉驗證。',
    '### 更新紀錄', '2026-12-22　已重新寫入，舊版備份在 備份/筆記/爵士鼓 2026-12-22 210449.md',
    '### 其他', '空置率達 9.7%[^1]。'
  ];
  assert.equal(dropUncovered(note(lines), [], pageOf).dropped.join('|'), '空置率達 9.7%[^1]。');
});

test('an <a href="…"> link to a page the program read gets no mark; to an unread page it does', () => {
  const read = `月租 3,200 元（<a href="${A}">來源</a>）。`;
  const unread = `月租 3,300 元（<a href="${U}">來源</a>）。`;
  assert.equal(markUnreadSources(note([read]), pageOf, 'zh-TW').marked, 0);
  assert.equal(markUnreadSources(note([unread]), pageOf, 'zh-TW').marked, 1);
});

test('an address with a query is one address: a read page gets no mark, and the note keeps every character', () => {
  const Q = 'https://q.example.tw/p?id=2330&y=2026';
  const lines = [`月租 3,200 元（[來源](${Q})）。下一句 [^1]。`, `![圖](<${U}>)`];
  const out = markUnreadSources(note(lines), url => (url === Q ? '3,200' : pageOf(url)), 'zh-TW');
  assert.equal(out.marked, 0);
  assert.equal(out.text, note(lines));
});

test('a page linked inline (no footnote, no tag) holds an untagged number', () => {
  const B = 'https://b.example.tw/x';
  const line = `空置率 9.7%（[來源](${B})）。`;
  assert.equal(dropUncovered(line, [], url => (url === B ? '空置率 9.7%' : undefined)).removed, 0);
});

// The third live check (assets/leon/2026-12-22-number-coverage-live3): the one counted sentence was a page that did not open.
test('the error code of a page that did not open is no figure, in any section; a real figure beside it still counts', () => {
  const line = '> 以上只來自兩個教學網站，不是權威標準；也沒有查到繁體中文來源（uptogo 頁面 403 無法開啟），且沒有核對過圖片或影片。';
  assert.equal(dropUncovered(note(['### 限制與缺口', line]), [], pageOf).removed, 0);
  assert.equal(dropUncovered(note(['頁面 403 無法開啟，空置率達 9.7%[^1]。']), [], pageOf).removed, 1);
  assert.equal(dropUncovered(note(['會員有 403 人[^1]。']), [], pageOf).removed, 1, 'without a word of a failed page it is a number');
  assert.equal(dropUncovered(note(['沒有查到分區資料，全市約 500 萬輛[^1]。']), [], pageOf).removed, 1, 'a number with a unit is no code');
});

test('an amount in yen is no date: 230日圓 needs a page like any other amount; 30日 is still a day', () => {
  assert.equal(dropUncovered(note(['成人單程票價為 230日圓[^1]。']), [], pageOf).removed, 1);
  assert.equal(dropUncovered(note(['單程票價 230 日元[^1]。']), [], pageOf).removed, 1);
  assert.equal(dropUncovered(note(['6 月 30日起開放[^1]。']), [], pageOf).removed, 0);
});

test('a percent is not held by chance: not by a bare number of some page, not by a quotient of two far tags; the page\'s own percent holds it', () => {
  const claims = [src('1,870 元', A), src('5,000 元', A)];
  const of = (text, held) => dropUncovered(`${text}\n\n參考[^1]。\n\n[^1]: a ${A}`, claims, () => held).removed;
  assert.equal(of('業者估每年成長 37%。', '本店有 37 個座位，1,870 元與 5,000 元。'), 1);
  assert.equal(of('業者估每年成長 37.4%。', '售價 1,870 元與 5,000 元。'), 1);
  for (const held of ['網路商店營收每年成長 37%。', '網路商店營收預計成長 30–37%。', '網路商店營收成長率(%)\n37']) assert.equal(of('網路商店營收成長 37%。', held), 0, held);
  assert.equal(of('1,870 元是 5,000 元的 37.4%。', '售價 1,870 元與 5,000 元。'), 0, 'worked out from the numbers of its own sentence');
});

test('a number counts for what it is said of: the same figure of something else on the page does not hold it, in a sentence, a table cell or a page table read out one cell a line', () => {
  const page = '信義商圈店面租金\n行政區\n每坪租金（元）\n空置率(%)\n大安區\n3,200\n9.7\n中山區\n2,850\n8.1\n\n' + '這一段是很長的說明文字，講的是整份報告的調查方法、抽樣方式與限制，沒有任何一個數字。';
  const of = text => dropUncovered(`${text}\n\n參考[^1]。\n\n[^1]: a ${A}`, [], () => page).removed;
  assert.equal(of('大安區每坪租金 3,200 元。'), 0);
  assert.equal(of('咖啡豆進口關稅為 3,200 元。'), 1);
  assert.equal(of('| 行政區 | 每坪租金（元） |\n|---|---|\n| 大安區 | 3,200 |'), 0);
  assert.equal(of('| 品牌 | 會員人數 |\n|---|---|\n| 路易莎 | 3,200 |'), 1);
});

test('a page in another language cannot be compared by words: the number holds only for a sentence that cites that page', () => {
  const of = text => dropUncovered(`${text}\n\n[^1]: a ${A}`, [], () => 'The market was worth 148,700 units last season.').removed;
  assert.equal(of('市場規模為 148,700 單位[^1]。'), 0);
  assert.equal(of('市場規模為 148,700 單位。\n\n參考[^1]。'), 1);
});

test('the page sentence the program writes under a source is no statement of the note, whatever digits its mark holds', () => {
  const { sourceQuoteLine } = load('core/source-quotes.ts');
  const page = '水溫和研磨粗細影響最大。';
  for (let i = 0; i < 40; i++) {
    const url = `https://coffee.example/p${i}`;
    const note = `水溫影響最大。[^1]\n\n### 資料來源\n\n[^1]: [a](${url})\n${sourceQuoteLine('zh-TW', url, page, true, false)}`;
    assert.deepEqual([...dropUncovered(note, [], () => page).dropped], [], note);
  }
});

test('a mark behind a sentence of the body does not hide its number', () => {
  const note = '市場規模為 148,700 單位。 %%vam-q:9212ebc6%%';
  assert.ok(dropUncovered(note, [], () => '水溫和研磨粗細影響最大。').dropped.includes('市場規模為 148,700 單位。'));
});

test('what was not found and what only the user can answer state no figure; the sentence after them does', () => {
  const of = text => dropUncovered(text, [], () => '水溫和研磨粗細影響最大。').dropped.join('|');
  for (const line of ['查無：2023 年 148,700 家店的明細。', '- 查无：148,700 家店的明细。', '**Not found:** the 148,700 stores by city.', '- 要你回答：預算是 148,700 元以內嗎？'])
    assert.equal(of(line), '', line);
  assert.equal(of('查無：2023 年的明細。市場規模為 148,700 單位。'), '市場規模為 148,700 單位。');
});

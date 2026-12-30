// core/user-words.ts: which sentences of a card are the user's, and that an AI write gives every one of them back.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load } = require('./support-replay.cjs');

const { askedWords, asksToGo, comparedWords, keepUserWords, ownedUnits, readWordsRecord, recordOver, storedWords, wordsUnits } = load('core/user-words.ts');

const AI = [
  '### 重點',
  '',
  '店面租金每年漲 5%。[^1] 合約通常兩年一簽。',
  '',
  '- 捷運站旁最貴',
  '- 巷弄便宜三成',
  '',
  '| 地區 | 租金 |',
  '| --- | --- |',
  '| 大安 | 200 |',
  '| 萬華 | 90 |',
  '',
  '### 來源',
  '',
  '[^1]: [租金統計](https://a.example/rent)'
].join('\n');
const record = recordOver('', undefined, true, AI);
const keep = (before, next, over = {}) => keepUserWords({ before, record, pure: false, next, language: 'zh-TW', ...over });
const REWRITE = '### 重點\n\n租金一直在漲。[^1]\n\n### 來源\n\n[^1]: [別的網頁](https://b.example/x)';
const count = (text, part) => text.split(part).length - 1;

test('nothing of the AI is taken for the user\'s: as written, reformatted, renumbered, renamed', () => {
  const owners = text => [...new Set(ownedUnits(text, record).map(unit => unit.owner))];
  assert.deepEqual(owners(AI), ['ai']);
  const linked = AI + '\n\n見 [[租金]]、[[Notes/租金|租金表]]。';
  const over = recordOver('', undefined, true, linked);
  const changed = linked.replaceAll('[^1]', '[^7]').replace('**', '').replace('店面租金', '**店面租金**').replace('- 捷運', '* 捷運').replace('[[租金]]', '[[Unassigned/租金 2]]').replace('Notes/租金|', 'X/租金|').replaceAll('\n', '\r\n');
  assert.deepEqual([...new Set(ownedUnits(changed, over).map(unit => unit.owner))], ['ai', 'unsure'], 'the line of the renamed card may be either\'s');
});

test('one changed character is the user\'s: a "not", a number, a decimal point, a percent sign, a minus', () => {
  for (const [from, to] of [['合約通常', '合約不通常'], ['5%', '6%'], ['5%', '0.5%'], ['5%', '5'], ['5%', '-5%'], ['| 90 |', '| 95 |']]) {
    const mine = ownedUnits(AI.replace(from, to), record).filter(unit => unit.owner === 'user');
    assert.equal(mine.length, 1, `${from} → ${to}`);
  }
  assert.notEqual(comparedWords('漲 3.5 倍'), comparedWords('漲 35 倍'));
});

test('a viewpoint, a number, a concept, a table row, a picture and a code block all come back once, the AI\'s old sentences do not', () => {
  const before = AI
    .replace('合約通常兩年一簽。', '合約通常兩年一簽。這點我不同意，房東只肯簽一年。')
    .replace('- 巷弄便宜三成', '- 巷弄便宜三成\n- 我的預算上限 8 萬')
    .replace('| 萬華 | 90 |', '| 萬華 | 90 |\n| 板橋 | 120 |')
    .replace('### 來源', '護城河：熟客回訪。\n\n![[我的店.png|300]]\n\n```js\nprofit = 1\n```\n\n### 來源');
  const { detail, yours } = keep(before, REWRITE);
  for (const words of ['這點我不同意，房東只肯簽一年。', '我的預算上限 8 萬', '| 板橋 | 120 |', '護城河：熟客回訪。', '![[我的店.png|300]]', 'profit = 1'])
    assert.equal(count(detail, words), 1, `${words}\n${detail}`);
  assert.equal(yours.length, 6);
  assert.ok(detail.includes('原本接在「合約通常兩年一簽。」後面：'), detail);
  assert.ok(detail.includes('| 地區 | 租金 |'), 'the row has its head');
  assert.ok(!detail.includes('大安'), 'a row of the AI goes');
  assert.equal(count(detail, '你寫的內容'), 1);
  assert.ok(detail.indexOf('你寫的內容') < detail.indexOf('### 來源'), 'before the sources');
});

test('rewritten three times: nothing doubles, nothing is lost, one box', () => {
  let before = AI.replace('兩年一簽。', '兩年一簽。我認為明年會跌。').replace('| 萬華 | 90 |', '| 萬華 | 90 |\n| 板橋 | 120 |');
  let stored = record;
  const sizes = [];
  for (let round = 0; round < 4; round++) {
    const next = `### 重點\n\n第 ${round} 次寫的新內容。\n\n### 來源\n\n[^1]: https://c.example/${round}`;
    const kept = keepUserWords({ before, record: stored, pure: false, next, language: 'zh-TW' });
    before = kept.detail;
    stored = readWordsRecord(storedWords(kept.record));
    for (const words of ['我認為明年會跌。', '| 板橋 | 120 |', '你寫的內容']) assert.equal(count(before, words), 1, before);
    assert.ok(!before.includes(`第 ${round - 1} 次`));
    sizes.push(before.length);
  }
  assert.equal(new Set(sizes.map(size => size)).size, 1, sizes.join());
});

test('a section that is gone: the words go to the end of the text, before the sources', () => {
  const before = `${AI.replace('### 來源', '### 我的看法\n\n風險在押金。\n\n### 來源')}`;
  const { detail } = keep(before, REWRITE);
  assert.ok(detail.includes('**我的看法**') && detail.includes('風險在押金。'), detail);
  assert.ok(detail.indexOf('風險在押金。') < detail.indexOf('### 來源'));
});

test('the source of a sentence put back is its own, not the one that took its number', () => {
  const before = AI.replace('- 捷運站旁最貴', '- 捷運站旁最貴\n- 押金要三個月[^1]');
  const { detail } = keep(before, REWRITE);
  const line = detail.split('\n').find(item => item.includes('押金要三個月'));
  assert.ok(!line.includes('[^1]') && line.includes('https://a.example/rent'), line);
});

test('words the new text still has, alone or inside a sentence, are not put back', () => {
  const before = AI.replace('兩年一簽。', '兩年一簽。我認為明年租金會大跌。');
  assert.equal(keep(before, '### 重點\n\n我認為明年租金會大跌！').yours.length, 0);
  assert.equal(keep(before, '### 重點\n\n你說「我認為明年租金會大跌」，統計則說會漲 3%。').yours.length, 0);
  assert.equal(keep(before, '### 重點\n\n有人認為明年租金會大跌。').yours.length, 1, 'other words are not the same');
});

test('a card with no record: only what the new text lacks goes to one folded box, stays "unsure", and later losses join it', () => {
  const old = '舊的第一句。舊的第二句。舊的第三句。';
  const first = keepUserWords({ before: old, record: undefined, pure: false, next: '舊的第一句。舊的第二句改了。舊的第三句。', language: 'zh-TW' });
  assert.equal(first.yours.length, 0);
  assert.ok(first.detail.includes('> [!note]- 以前的內文') && count(first.detail, '舊的第二句。') === 1, first.detail);
  assert.equal(count(first.detail, '舊的第一句'), 1);
  const second = keepUserWords({ before: first.detail, record: first.record, pure: false, next: '全新的內文。', language: 'zh-TW' });
  assert.equal(count(second.detail, '以前的內文'), 1);
  for (const words of ['舊的第一句。', '舊的第二句。', '舊的第三句。']) assert.equal(count(second.detail, words), 1, second.detail);
  assert.ok(!second.detail.includes('舊的第二句改了'), 'the AI\'s own sentence goes');
  assert.ok(ownedUnits(second.detail, second.record).every(unit => unit.owner !== 'user'));
  const emptied = second.detail.split('\n').filter(line => !line.startsWith('>')).join('\n');
  assert.ok(!keepUserWords({ before: emptied, record: second.record, pure: false, next: '又一版。', language: 'zh-TW' }).detail.includes('舊的'));
});

test('a card that is wholly the AI\'s: the new text is what is written, byte for byte', () => {
  assert.equal(keepUserWords({ before: AI, record: undefined, pure: true, next: REWRITE, language: 'zh-TW' }).detail, REWRITE);
  assert.equal(keep(AI, REWRITE).detail, REWRITE);
});

test('what the user says in the chat and the AI writes down is the user\'s in the next rewrite', () => {
  const next = `${AI}\n\n我認為押金太高，不值得租。AI 補的一句。`;
  const { record: after } = keep(AI, next, { said: '幫我加上：我認為押金太高，不值得租' });
  const rewritten = keepUserWords({ before: next, record: after, pure: false, next: '全新的內文。', language: 'zh-TW' }).detail;
  assert.ok(rewritten.includes('我認為押金太高，不值得租。') && !rewritten.includes('AI 補的一句'), rewritten);
});

test('the chat: only what the message clearly names goes; in doubt the words stay', () => {
  const before = '租金上漲。營收成長 35%，但我認為風險很高。合約兩年。我想先觀望。';
  const base = recordOver('', undefined, true, '租金上漲。合約兩年。');
  const old = ownedUnits(before, base);
  const ask = (message, next) => {
    const asked = askedWords(message, old, wordsUnits(next));
    return { ...keepUserWords({ before, record: base, pure: false, next, language: 'zh-TW', asked, said: message }), offer: asked.offer };
  };
  const forty = before.replace('35%', '40%');
  assert.equal(ask('把 35% 改成 40%', forty).detail, forty);
  assert.equal(ask('把 35% 改成 40%', '租金上漲。營收成長 40%。合約兩年。我想先觀望。').yours.length, 1, 'the viewpoint beside the number');
  const noLast = before.replace('我想先觀望。', '');
  for (const message of ['刪掉最後一句', '把「我想先觀望」刪掉', 'Delete the last sentence'])
    assert.equal(ask(message, noLast).detail, noLast, message);
  for (const [message, offer] of [['把錯字改一下', true], ['把第二段多餘的話刪掉', true], ['改短一點', true], ['翻成英文', true], ['不要刪我寫的，其他重寫', false], ['35% 那句不要動，其他改成 40%', false], ['重寫這張', false], ['補充例子', false]]) {
    const out = ask(message, noLast);
    assert.ok(out.detail.includes('我想先觀望。'), message);
    assert.equal(out.offer, offer, message);
  }
  assert.ok(ask('刪掉最後一句', '租金上漲。合約兩年。').yours.length === 2, 'more went than was named');
  assert.ok(ask('刪掉第一句', noLast).yours.length === 1, 'another sentence than the named one');
  assert.ok(ask('把第 3 段改成 4 點', before.replace('35%', '45%')).yours.length === 1, 'a 3 in the message is not 35%');
  // Said once in the chat, the 40% is the user's.
  const after = ask('把 35% 改成 40%', forty);
  assert.ok(keepUserWords({ before: after.detail, record: after.record, pure: false, next: '重寫。', language: 'zh-TW' }).detail.includes('營收成長 40%，但我認為風險很高。'));
});

test('the record is short and reads back; a broken one is none', () => {
  const stored = storedWords(record);
  assert.deepEqual(storedWords(readWordsRecord(stored)), stored);
  assert.equal(stored.length, 3 + 6 * record.ai.size);
  for (const value of [undefined, 3, '', 'v2:abcdef', 'v1:abc']) assert.equal(readWordsRecord(value), undefined);
});

test('real notes: no sentence of an untouched note is the user\'s, and a second write changes nothing', () => {
  const dir = path.join(__dirname, 'fixtures');
  for (const name of ['book-sleep-cycle-after-rerun1.md', 'book-sources-lead-r3.md', 'p27c-old-format-note.md']) {
    const text = fs.readFileSync(path.join(dir, name), 'utf8');
    const all = recordOver('', undefined, true, text);
    assert.ok(wordsUnits(text).length > 10, name);
    assert.ok(ownedUnits(text, all).every(unit => unit.owner === 'ai'), name);
    assert.equal(keepUserWords({ before: text, record: undefined, pure: false, next: text, language: 'zh-TW' }).detail, text, name);
  }
});

test('a card eight times as long takes about eight times as long, not sixty-four', () => {
  const took = lines => {
    const before = Array.from({ length: lines }, (_, n) => `第 ${n} 句說明租金在第 ${n * 7} 年的變化[^${n}]。`).join('\n\n');
    let best = Infinity;
    for (let round = 0; round < 5; round++) {
      const from = performance.now();
      const kept = keepUserWords({ before, record: undefined, pure: false, next: '新。', language: 'zh-TW' });
      best = Math.min(best, performance.now() - from);
      assert.ok(kept.detail.includes(`第 ${lines - 1} 句`));
    }
    return best;
  };
  took(50);
  const short = took(200), long = took(1600);
  assert.ok(long / short < 30, `${short} → ${long}`);
});

test('put back as it was: a paragraph after a list item is no part of the item', () => {
  const { detail } = keep(`${AI.split('\n\n### 來源')[0]}\n\n- 我最喜歡這家\n\n一碗 180 元是我的上限。`, REWRITE);
  assert.ok(detail.includes('> - 我最喜歡這家\n>\n> 一碗 180 元是我的上限。'), detail);
});

/** A folder with one file, whose appends may be cut off. */
const disk = (text) => {
  const files = new Map(text === undefined ? [] : [['p/ai-words.txt', text]]);
  return { files, exists: async path => files.has(path), read: async path => files.get(path), write: async (path, data) => void files.set(path, data), append: async (path, data) => void files.set(path, files.get(path) + data), remove: async path => void files.delete(path), rename: async (from, to) => { files.set(to, files.get(from)); files.delete(from); } };
};
const HASH = n => `v1:${String(n).padStart(14, '0')}`;

test('the records: written behind each other, read back, a line that broke off costs that entry only, no file is no record', async () => {
  const { UserWordsStore } = load('core/user-words-store.ts');
  const failed = [];
  const open = async adapter => { const store = new UserWordsStore(); await store.load(adapter, 'p/ai-words.txt', error => failed.push(error)); return store; };
  const adapter = disk();
  const first = await open(adapter);
  assert.equal(first.get(HASH(1)), undefined);
  first.put(HASH(1), record); first.put(HASH(2), record);
  await first.flush();
  first.put(HASH(3), record);
  await first.flush();
  const second = await open(adapter);
  for (const n of [1, 2, 3]) assert.equal(second.get(HASH(n)), storedWords(record), `entry ${n}`);
  const text = adapter.files.get('p/ai-words.txt');
  const torn = disk(text.slice(0, -8));
  const third = await open(torn);
  assert.equal(third.get(HASH(3)), undefined);
  assert.equal(third.get(HASH(2)), storedWords(record));
  third.put(HASH(4), record);
  await third.flush();
  const fourth = await open(torn);
  assert.equal(fourth.get(HASH(4)), storedWords(record), 'the line after a broken one is whole');
  assert.deepEqual(failed, []);
  const broken = await open({ ...disk('x'), read: async () => { throw new Error('locked'); } });
  broken.put(HASH(5), record);
  await broken.flush();
  assert.equal(broken.get(HASH(5)), storedWords(record), 'kept in memory');
  assert.equal(failed.length, 1);
});

test('a sentence that only stands inside another one is not kept there: a "no sign that" or a longer number says something else', () => {
  for (const [mine, theirs] of [['我的預算上限 8 萬。', '我的預算上限 8 萬 5 千。'], ['明年租金一定會跌。', '沒有證據顯示明年租金一定會跌。'], ['Rents will fall next year.', 'It is not true that rents will fall next year.']]) {
    const kept = keep(`${AI}\n\n${mine}`, `### 重點\n\n${theirs}`);
    assert.equal(kept.yours.length, 1, theirs);
    assert.deepEqual(ownedUnits(kept.detail, kept.record).filter(unit => unit.owner === 'user').map(unit => unit.raw.trim()).join(), mine);
  }
});

test('a number the AI changed inside the box of the user\'s words goes, theirs comes back; what they asked to put there stays', () => {
  const before = `### 重點\n\n店面租金每年漲 5%。\n\n> [!note] 你寫的內容\n> 我的預算 8 萬。\n> \n> \`\`\`\n> a = 1\n> b = 2\n> \`\`\``;
  const copied = before.replace('8 萬', '9 萬').replace('b = 2', 'b = 3');
  const kept = keep(before, copied);
  assert.ok(kept.detail.includes('我的預算 8 萬。') && !kept.detail.includes('9 萬') && !kept.detail.includes('b = 3') && kept.detail.includes('b = 2'), kept.detail);
  assert.equal(count(kept.detail, '你寫的內容'), 1, kept.detail);
  const added = before.replace('> 我的預算 8 萬。', '> 我的預算 8 萬。\n> 押金最多三個月。');
  assert.ok(keep(before, added, { said: '幫我加上：押金最多三個月' }).detail.includes('押金最多三個月。'));
  assert.ok(!keep(before, added).detail.includes('押金最多三個月。'));
  const asked = askedWords('把 8 萬改成 9 萬', ownedUnits(before, record), wordsUnits(before.replace('8 萬', '9 萬')));
  assert.equal(keep(before, before.replace('8 萬', '9 萬'), { asked, said: '把 8 萬改成 9 萬' }).detail, before.replace('8 萬', '9 萬'));
});

test('to speak of a sentence of the AI does not make it the user\'s', () => {
  const { record: after } = keep(AI, `${AI}\n\n補上的一句。`, { said: '店面租金每年漲 5% 是錯的，幫我補上其他內容' });
  assert.ok(ownedUnits(AI, after).every(unit => unit.owner === 'ai'));
});

test('words beside the address of a source, a comment and a formula of several lines are kept whole', () => {
  const before = `${AI.replace('### 來源', () => '%%\n問房東押金\n要不要退\n%%\n\n$$\nE = mc^2\n$$\n\n### 來源')}\n[^2]: 房東親口說實際月租 85,000（https://b.example/talk）`;
  const { detail, yours } = keep(before, REWRITE);
  assert.equal(yours.length, 3, detail);
  assert.ok(detail.includes('> %%\n> 問房東押金\n> 要不要退\n> %%') && detail.includes('> $$\n> E = mc^2\n> $$'), detail);
  assert.ok(detail.includes('房東親口說實際月租 85,000（https://b.example/talk）'), detail);
  const again = keepUserWords({ before: detail, record: keep(before, REWRITE).record, pure: false, next: '全新的內文。', language: 'zh-TW' }).detail;
  for (const words of ['問房東押金', 'E = mc^2', '85,000']) assert.equal(count(again, words), 1, again);
});

test('the chat: words put behind a sentence as asked; 特別 is no "do not"', () => {
  const old = ownedUnits('我想先觀望。特別貴的那間不要租。', recordOver('', undefined, true, ''));
  const more = askedWords('在觀望那句後面加：等利率下來', old, wordsUnits('我想先觀望，等利率下來。特別貴的那間不要租。'));
  assert.equal(more.dropped.size, 1);
  assert.equal(askedWords('把特別貴的那句刪掉', old, wordsUnits('我想先觀望。')).offer || askedWords('把特別貴的那句刪掉', old, wordsUnits('我想先觀望。')).dropped.size > 0, true);
});

test('a card linked by its name alone is a concept: each comes back, also when the AI links another one there; a renamed card changes nothing', () => {
  const ai = '重點。\n\n- [[租金]]';
  const base = recordOver('', undefined, true, ai);
  const mine = `${ai}\n- [[熟客經濟]]\n- [[押金陷阱]]\n\n我最在意 [[現金流]]。`;
  const put = next => keepUserWords({ before: mine, record: base, pure: false, next, language: 'zh-TW' }).detail;
  for (const next of ['重寫。', '重寫。\n\n- [[租金]]\n- [[別的]]', '重寫。我最在意 [[別的]]。']) for (const card of ['熟客經濟', '押金陷阱', '現金流']) assert.equal(count(put(next), `[[${card}]]`), 1, `${card}\n${put(next)}`);
  assert.equal(put(mine), mine);
});

test('a picture behind a sentence of the AI, a question mark and a line through it are the user\'s', () => {
  const base = recordOver('', undefined, true, '明年會漲。合約兩年。');
  for (const mine of ['明年會漲![](https://a.example/chart.png)。', '明年會漲？', '~~明年會漲。~~']) {
    const { detail } = keepUserWords({ before: `${mine}合約兩年。`, record: base, pure: false, next: '重寫。', language: 'zh-TW' });
    assert.ok(detail.includes(mine), detail);
  }
});

test('the chat: a word of the message that stands in it by chance turns no sentence round', () => {
  for (const [message, mine, turned] of [
    ['這張寫得不好，重寫', '這裡值得租。', '這裡不值得租。'],
    ['這張寫得不好，改一下', '這裡值得租。', '這裡不值得租。'],
    ['把不重要的改短，會重複的換掉', '明年會漲。', '明年不漲。'],
    ['把第 3 段改成 4 點', '預算 3 萬。', '預算 4 萬。'],
    ['把上漲和下跌的原因改清楚', '明年會上漲。', '明年會下跌。'],
    ['我不認為這張寫得好，重寫', '這裡會賺錢。', '我不認為這裡會賺錢。'],
    ['把上漲的原因改清楚，下跌的也是', '明年會上漲。', '明年會下跌。'],
    ['我不認為這張寫得好，改一下', '這裡會賺錢。', '我不認為這裡會賺錢。'],
    ['把上漲變成下跌的原因改清楚', '明年會上漲。', '明年會下跌。'],
    ['Change the wording a bit, not much', 'The rent is now high.', 'The rent is not high.']
  ]) {
    const asked = askedWords(message, ownedUnits(mine, recordOver('', undefined, true, 'x')), wordsUnits(turned));
    assert.equal(asked.dropped.size, 0, message);
  }
  for (const [message, mine, now] of [
    ['把會漲改成不漲', '明年會漲。', '明年不漲。'],
    ['預算 3 萬改成 4 萬', '預算 3 萬。', '預算 4 萬。'],
    ['把 3 改成 4', '預算 3 萬。', '預算 4 萬。'],
    ['改成我不認為這裡會賺錢', '這裡會賺錢。', '我不認為這裡會賺錢。'],
    ['在這裡會賺錢前面加上我不認為', '這裡會賺錢。', '我不認為這裡會賺錢。'],
    ['把上漲的原因改成下跌的原因', '上漲的原因是利率。', '下跌的原因是利率。']
  ]) {
    const asked = askedWords(message, ownedUnits(mine, recordOver('', undefined, true, 'x')), wordsUnits(now));
    assert.equal(asked.dropped.size, 1, message);
  }
});

test('to ask whether something is so is not to say it', () => {
  const { record: after } = keepUserWords({ before: '租金。', record: recordOver('', undefined, true, '租金。'), pure: false, next: '明年租金會大跌。', language: 'zh-TW', said: '明年租金會大跌嗎？' });
  assert.equal(ownedUnits('明年租金會大跌。', after)[0].owner, 'ai');
});

test('lines that differ only in the card they link: the ones the AI did not write come back; a renamed card is nobody\'s for sure, and never "yours"', () => {
  const ai = '重點。\n\n- 參考 [[租金]]\n\n- [[成本]]';
  const base = recordOver('', undefined, true, ai);
  const mine = `${ai}\n- 參考 [[熟客經濟]]\n- 參考 [[押金陷阱]]`;
  const { detail, yours } = keepUserWords({ before: mine, record: base, pure: false, next: '重寫。\n\n- 參考 [[租金]]', language: 'zh-TW' });
  assert.equal(yours.length, 2, detail);
  assert.ok(detail.includes('- 參考 [[熟客經濟]]') && detail.includes('- 參考 [[押金陷阱]]'), detail);
  const renamed = ownedUnits(ai.replace('[[成本]]', '[[花費]]').replace('[[租金]]', '[[Unassigned/租金 2]]'), base);
  assert.deepEqual([...renamed.map(unit => unit.owner)], ['ai', 'unsure', 'unsure']);
  const plans = `${ai}\n- [[方案 1]]\n- [[方案 2]]`;
  assert.equal(keepUserWords({ before: plans, record: base, pure: false, next: '重寫。', language: 'zh-TW' }).yours.length, 2, 'a number ends the name of a card');
  assert.ok(keepUserWords({ before: ai.replace('[[租金]]', '[[押金]]'), record: base, pure: false, next: '重寫。', language: 'zh-TW' }).detail.includes('參考 [[押金]]'), 'another card put in the AI\'s line is not lost');
});

test('a note on a whole sentence lets it go only when it asks for nothing but that', () => {
  for (const note of ['刪掉', '刪', '請把這句刪掉', '刪掉這一句', '整句拿掉', 'Delete this', 'remove', 'please delete this sentence']) assert.ok(asksToGo(note), note);
  for (const note of ['把多餘的字刪掉', '刪短一點', '不要刪', '去年的數字', 'delete the extra words', 'drop the tone', '白話一點']) assert.ok(!asksToGo(note), note);
});

test('the chat: a sentence of the user\'s is replaced only by an order that says exactly that; every other message leaves it', () => {
  // `by`: "blind" ones are written by an AI that had seen the rule and no program, "ours" by the maker or the reviewer. `order`: a sensible person takes the message as that order.
  const cases = require('./fixtures/chat-orders.json');
  const goes = ({ message, mine, now }) =>
    askedWords(message, ownedUnits(mine, recordOver('', undefined, true, 'x')), wordsUnits(now)).dropped.size > 0;
  assert.ok(cases.filter(item => !item.order).length >= 221);
  assert.deepEqual(cases.filter(item => !item.order && goes(item)).map(item => item.message), []);
  // Orders that are not understood: the sentence stays, and "Change those too" is there. The list may only get shorter.
  assert.deepEqual(cases.filter(item => item.order && !goes(item)).map(item => item.message), [
    '會議改到週四了，請把卡片裡的週二改成週四。',
    '我打錯了，不是升息是降息，幫我改過來',
    'Swap "tea" for "coffee" in the first line, please.',
    '「可以退貨」改成「不可以退貨」，店裡規定變了',
    '首頁的負責人換成阿哲',
    '我寫錯了，是偏苦不是偏酸，幫我改過來。',
    '我改變想法了：把手機版改成電腦版。',
    '第一個詞打錯了，「早睡」應該是「晚睡」，請修改。',
    '把火車改成高鐵，順便幫我估一下車程。',
    '「必須」請改成「建議」，原本的語氣太硬了。',
    '剛跟場地確認過了，請把二樓改成三樓。',
    'Swap Tokyo for Osaka, please. The flights are cheaper.'
  ]);
});

test('the chat: an order names its sentence, by a word, a place or nothing at all, and only that one goes', () => {
  const card = '房價會上漲。租金會上漲。';
  const old = ownedUnits(card, recordOver('', undefined, true, 'x'));
  const gone = (message, now) => {
    const { dropped } = askedWords(message, old, wordsUnits(now));
    return Array.from(old.filter(unit => dropped.has(unit.code)), unit => unit.raw.trim());
  };
  const rent = '房價會上漲。租金會下跌。', both = '房價會下跌。租金會下跌。';
  assert.deepEqual(gone('把租金那句的上漲改成下跌', rent), ['租金會上漲。']);
  assert.deepEqual(gone('把第二句的上漲改成下跌', rent), ['租金會上漲。']);
  assert.deepEqual(gone('把房價的上漲改成下跌', rent), [], 'the AI changed another one than was named');
  assert.deepEqual(gone('把第一句的上漲改成下跌', rent), []);
  assert.deepEqual(gone('把上漲改成下跌', both), ['房價會上漲。', '租金會上漲。']);
  assert.deepEqual(gone('把租金那句刪掉', '房價會上漲。'), ['租金會上漲。']);
  for (const message of ['為什麼把「租金會上漲」刪掉？', '把租金那句刪掉！？', '把租金那句刪掉，我反對'])
    assert.deepEqual(gone(message, '房價會上漲。'), [], message);
});

// Tree kinds P5: the whole-tree proofread step, the calculation check, and the guard that lets a model's edit through.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const calc = load('core/calc-check.ts');
const proof = load('core/steps/tree-proof/step.ts');
const { amountsIn } = load('core/evidence-tokens.ts');

const plain = value => JSON.parse(JSON.stringify(value));
const held = (...texts) => amountsIn(texts.join('\n')).map(Number);

test('a calculation passes only when it is right, starts from numbers with a source, and is understood', () => {
  const rent = held('Rent is 12萬 a month. Staff cost 36萬 a month.');
  assert.deepEqual(plain(calc.verifyCalcs(['12萬+36萬=48萬'], rent)).includes(480000), true);
  assert.equal(calc.verifyCalcs(['12萬+36萬=50萬'], rent), null, 'wrong');
  assert.equal(calc.verifyCalcs(['12萬+37萬=49萬'], rent), null, 'an operand without a source');
  assert.equal(calc.verifyCalcs(['12萬+36萬'], rent), null, 'no result');
  assert.equal(calc.verifyCalcs(['48萬=48萬'], held('48萬')), null, 'nothing is calculated');
  for (const text of ['eval(1)=1', '12萬+36萬=四十八萬', 'fetch(x)', '12+36=48; 1', '12+=48', '(12+36=48', '12+36)=48', '12÷0=1', '1,2+3=5'])
    assert.equal(calc.verifyCalcs([text], rent.concat([12, 36, 1, 2, 3, 5])), null, text);
  assert.ok(calc.verifyCalcs(['90×150×30=40.5萬'], held('90 cups, 150 per cup')), '40.5萬 = 90 x 150 x 30 (30 is a constant)');
  assert.ok(calc.verifyCalcs(['90×150×30＝405,000'], held('90 cups, 150 per cup')));
  assert.equal(calc.verifyCalcs(['90×150×30=42萬'], held('90 cups, 150 per cup')), null);
  assert.equal(calc.verifyCalcs(['12×30×365=131400'], []), null, 'constants alone are no source');
  assert.equal(calc.verifyCalcs(['12+36=48', '1+1=3'], held('12 36 1')), null, 'one wrong calculation refuses all');
  assert.deepEqual(plain(calc.verifyCalcs([], [])), []);
  // A lower end that is written out keeps its own size; only a bare "3–4萬" takes the unit of the upper end.
  for (const text of ['3萬7,616~4萬+1萬=4萬7,616~5萬', '37,616~4萬+1萬=47,616~5萬'])
    assert.deepEqual(plain(calc.checkCalc(text).values), [47616, 50000], text);
  assert.deepEqual(plain(calc.checkCalc('3–4萬+1萬=4–5萬').values), [40000, 50000]);
  assert.deepEqual(plain(calc.checkCalc('10,000–20,000萬+1億=2–3億').values), [2e8, 3e8]);
  for (const text of ['3萬7,616~4萬+1萬=4萬8,616~5萬', '5~4萬+1萬=6~5萬', '4萬5,000~4萬+1萬=5萬5,000~5萬'])
    assert.equal(calc.checkCalc(text).ok, false, text);
  // A sum whose numbers all leave out the same unit: the notes say 15 萬, the model writes 15.
  const wan = held('15 萬、36 萬、10 萬');
  assert.deepEqual(plain(calc.verifyCalcs(['15+36+10=61'], wan)), [610000], 'proves 61萬, not 61');
  assert.deepEqual(plain(calc.verifyCalcs(['3.5–4+1=4.5–5'], held('3.5億 4億 1億'))), [450000000, 500000000]);
  assert.equal(calc.verifyCalcs(['15+36+10=62'], wan), null, 'wrong');
  assert.equal(calc.verifyCalcs(['15+37=52'], wan), null, 'no source');
  assert.equal(calc.verifyCalcs(['15+36=51'], held('15萬 36億')), null, 'not the same unit');
  assert.equal(calc.verifyCalcs(['15×36=540'], wan), null, 'a product has no one unit');
});

test('a calculation: units, per cent, brackets, rounding to the shown digits, ranges', () => {
  const some = (text, ...values) => calc.verifyCalcs([text], values);
  assert.ok(some('(150-50)÷150=66.7%', 150, 50), 'per cent from a ratio');
  assert.ok(some('(150-50)/150=0.667', 150, 50));
  assert.equal(some('(150-50)/150=70%', 150, 50), null);
  assert.ok(some('60杯×26天×60%×200毫升=187,200', 60, 26, 60, 200).includes(187200), '60% is 0.6');
  assert.ok(some('202,469×1=20.2萬', 202469, 1));
  assert.equal(some('202,469×1=20.3萬', 202469, 1), null, 'one digit too many off');
  assert.ok(some('1億2,000萬÷12=1,000萬', 120000000));
  assert.ok(some('$1.2k×10=12,000', 1200, 10), 'a symbol and k');
  assert.ok(some('80,736＋67,413＋47,000＝195,149 元', 80736, 67413, 47000));
  // ranges are intervals
  assert.ok(some('80,736–91,391 + 67,413–85,652 = 148,149–177,043', 80736, 91391, 67413, 85652));
  assert.equal(some('80,736–91,391 + 67,413–85,652 = 148,149–177,000', 80736, 91391, 67413, 85652), null);
  assert.ok(some('20.2–25.4萬×12=242.4–304.8萬', 202000, 254000));
  assert.ok(some('3–4萬×2=6–8萬', 30000, 40000, 2));
  assert.ok(some('28.4–36.1萬-3萬=25.4–33.1萬', 284000, 361000, 30000), 'a unit shared by the range, a minus');
  assert.equal(some('1–2÷(0–1)=1', 1, 2), null, 'division by a range with zero in it');
  assert.ok(some('10÷2–5=2–5', 10, 2, 5));
});

const others = [{ summary: '', detail: 'Rent is 12萬 a month ([Page](https://example.com/rent)). Staff cost 36萬 a month.' }];
const base = { summary: 'Cost', detail: 'Total cost is 40萬 a month. Next sentence.' };
const edit = (old, next, calcs = [], extra = {}) => ({ card: 'n1', old, new: next, why: 'w', calc: calcs, answerChanged: false, ...extra });
const run = (note, change, context = {}) => { const out = proof.applyTreeEdit({ ...note, locked: false, readonly: false, ...(context.card ?? {}) }, change, { others, ...context }); return plain(out); };

test('an edit goes in only with a checked calculation for a number that is nowhere else', () => {
  const sentence = 'Total cost is 40萬 a month.';
  const ok = run(base, edit(sentence, 'Total cost is 48萬 a month.', ['12萬+36萬=48萬']));
  assert.equal(ok.note.detail, 'Total cost is 48萬 a month. Next sentence.');
  assert.equal(run(base, edit(sentence, 'Total cost is 48萬 a month.')).reason, 'refused', 'no calculation');
  assert.equal(run(base, edit(sentence, 'Total cost is 49萬 a month.', ['12萬+36萬=49萬'])).reason, 'calc', 'a wrong calculation');
  assert.equal(run(base, edit(sentence, 'Total cost is 53萬 a month.', ['12萬+36萬+5萬=53萬'])).reason, 'calc', 'an operand with no source');
  assert.equal(run(base, edit(sentence, 'Total cost is 50萬 a month.', ['12萬+36萬=48萬'])).reason, 'refused', 'the sentence says another number than the calculation');
  assert.equal(run(base, edit(sentence, 'Total cost is 36萬 a month.')).note.detail, 'Total cost is 36萬 a month. Next sentence.', 'a number of the family needs no calculation');
});

test('a number with exact digits is that number, and a proved amount is not also a hundred times as much', () => {
  const sentence = 'Total cost is 40萬 a month.';
  assert.equal(run(base, edit(sentence, 'Total cost is 4,800萬 a month.', ['12萬+36萬=48萬'])).reason, 'refused', 'a hundred times the result');
  assert.equal(run(base, edit(sentence, 'Total cost is 1,200萬 a month.', ['12萬×100%=12萬'])).reason, 'refused', 'also with a per cent in the calculation');
  assert.equal(run(base, edit(sentence, 'Rent is 25% of it a month.', ['12萬÷48萬=25%', '12萬+36萬=48萬'])).reason, 'calc', 'an operand that only another calculation proves');
  const ratio = { summary: '', detail: 'Rent is 30% of staff cost.' };
  assert.ok(run(ratio, edit('Rent is 30% of staff cost.', 'Rent is 33% of staff cost.', ['12萬÷36萬=33%'])).note, 'a share is a per cent');
  const exact = [{ summary: '', detail: 'The meter shows 32,400 units.' }];
  const meter = { summary: '', detail: 'It is 31,000 units.' };
  const says = value => run(meter, edit('It is 31,000 units.', `It is ${value} units.`), { others: exact });
  assert.equal(says('32,801').reason, 'refused', 'exact digits have no slack');
  assert.ok(says('32,400').note);
  assert.ok(says('32,000').note, 'rounded to thousands');
  assert.equal(says('33,000').reason, 'refused');
  const cited = { summary: '', detail: 'It is 31,000 ([P](https://example.com/p)).' };
  const found = [{ fact: 'm', value: '32,400', date: '', url: 'https://example.com/n', title: 't', opened: true }];
  assert.equal(run(cited, edit('It is 31,000 ([P](https://example.com/p)).', 'It is 32,801 ([P](https://example.com/p)).'), { found }).reason, 'source');
});

test('an edit is a sentence changed, or sentences added after the sentence; nothing else', () => {
  const area = { summary: '', detail: 'Areas: East. More text.' };
  assert.equal(run(area, edit('Areas: East.', 'Areas: East. Also West and Outer.')).note.detail, 'Areas: East. Also West and Outer. More text.');
  assert.equal(run(area, edit('Areas: East.', `${'x'.repeat(80)} Areas: East.`)).reason, 'refused', 'a long text before the sentence is not a sentence changed');
  assert.equal(run(area, edit('Areas: East.', `Areas: East. ${'x'.repeat(401)}`)).reason, 'refused', 'longer than 400');
  assert.ok(run(area, edit('Areas: East.', `Areas: East. ${'x'.repeat(380)}`)).note, 'within 400');
  assert.equal(run(area, edit('Areas: East. More', 'Areas: East. More. Plus')).note.detail, 'Areas: East. More. Plus text.');
  assert.equal(run(area, edit('Nowhere.', 'Somewhere.')).reason, 'refused', 'the old passage is not there');
  assert.equal(run({ summary: '', detail: 'Same. Same.' }, edit('Same.', 'Same. Extra.')).reason, 'refused', 'twice');
});

test('links: every old link stays in its place; a new link only from a page the look-up opened', () => {
  const cited = { summary: '', detail: 'Rent is 12萬 ([Page](https://example.com/rent)). End.' };
  const old = 'Rent is 12萬 ([Page](https://example.com/rent)).';
  assert.equal(run(cited, edit(old, `${old} It is a fact.`)).note.detail, `${old} It is a fact. End.`, 'a sentence after the old one, the link stays');
  assert.equal(run(cited, edit(old, 'Rent is 12萬.')).reason, 'refused', 'a link gone');
  const added = `${old} Also [New](https://example.com/new).`;
  assert.equal(run(cited, edit(old, added)).reason, 'refused', 'a link that was not opened');
  const found = [{ fact: 'x', value: '', date: '', url: 'https://example.com/new/', title: 't', opened: true }];
  assert.equal(run(cited, edit(old, added), { found }).note.detail, `${added.replace('/new)', '/new/)')} End.`, 'an opened page: the address in the note is the one that was opened');
  const unopened = [{ ...found[0], opened: false }];
  assert.equal(run(cited, edit(old, added), { found: unopened }).reason, 'refused', 'a page that was found but not opened');
  assert.equal(run(cited, edit(old, 'Rent is 12萬 ([New](https://example.com/new)).'), { found }).reason, 'refused', 'the old link replaced by a new one');
  assert.equal(run(cited, edit(old, `${old} See [[Other]].`), { found }).reason, 'refused', 'a new wiki link is never allowed');
  assert.equal(run(cited, edit(old, `${old} Fake [x](https://example.com/new?a=1).`), { found }).reason, 'refused', 'a made-up address');
});

test('the words of a new link are plain: no second address, picture, code or number gets in through them', () => {
  const note = { summary: '', detail: 'Areas: East. End.' };
  const old = 'Areas: East.';
  const found = [{ fact: 'x', value: '', date: '', url: 'https://example.com/new', title: 'Rents of 2026', opened: true }];
  const link = text => run(note, edit(old, `${old} See ${text}.`), { found });
  assert.ok(link('[Rents of 2026](https://example.com/new)').note, 'the title of the page');
  assert.ok(link('[各區租金：東區、西區](https://example.com/new)').note, 'a Chinese title');
  for (const bad of [
    '[(https://example.com/new](https://evil.example/?q=1)',
    '[![x](https://evil.example/p.png)](https://example.com/new)',
    '[<img src=x onerror=alert(1)>](https://example.com/new)',
    '[`=dv.pages()`](https://example.com/new)',
    '[https://evil.example](https://example.com/new)',
    '[Rent is 99萬](https://example.com/new)',
    '[New](https://example.com/new "https://evil.example")',
    '[New](https://example.com/new) [New](https://example.com/new) [New](https://example.com/new) [New](https://example.com/new)',
    `[${'x'.repeat(121)}](https://example.com/new)`,
    '[](https://example.com/new)'
  ])
    assert.equal(link(bad).reason, 'refused', bad);
  // The address of the reply is only used to find the opened page: what is written is the address that was opened.
  for (const twin of ['https://example.com/new#`=dv.pages()`', 'https://evil.example&sol;@example.com/new', 'https://user:pw@example.com/new', 'https://example.com/new/']) {
    const out = link(`[New](${twin})`);
    assert.ok(out.reason === 'refused' || out.note.detail === `${old} See [New](https://example.com/new). End.`, twin);
  }
  const odd = url => run(note, edit(old, `${old} See [New](${url}).`), { found: [{ ...found[0], url }] });
  assert.equal(odd("https://example.com/a'b|$c$`d`").note.detail, `${old} See [New](https://example.com/a%27b%7C%24c%24%60d%60). End.`, 'an opened address is written without Markdown characters');
  assert.equal(odd('https://user:pw@example.com/new').reason, 'refused', 'an address with a login');
  assert.equal(odd('https://example.com/?a=1&sol;b').reason, 'refused', 'an address that Markdown would read differently');
});

test('a sentence with an outside source takes a new number only from the look-up', () => {
  const cited = { summary: '', detail: 'Rent is 12萬 ([Page](https://example.com/rent)).' };
  const old = 'Rent is 12萬 ([Page](https://example.com/rent)).';
  const next = 'Rent is 13萬 ([Page](https://example.com/rent)).';
  const family = [{ summary: '', detail: 'Another card says 13萬.' }];
  assert.equal(run(cited, edit(old, next), { others: family }).reason, 'source', 'the number is of another card, the source is not');
  assert.equal(run(cited, edit(old, next, ['13萬×100÷100=13萬']), { others: family }).reason, 'source', 'not even a calculation');
  const found = [{ fact: 'Rent', value: '13萬', date: '2026', url: 'https://example.com/other', title: 't', opened: true }];
  assert.ok(run(cited, edit(old, next), { others: family, found }).note, 'the look-up gave it');
  assert.ok(run({ summary: '', detail: 'Rent is 12萬.' }, edit('Rent is 12萬.', 'Rent is 13萬.'), { others: family }).note, 'no source in the sentence: a number of the family goes');
});

test('a locked or read-only card is never written', () => {
  assert.equal(run(base, edit('Total cost is 40萬 a month.', 'Total cost is 36萬 a month.'), { card: { locked: true } }).reason, 'locked');
  assert.equal(run(base, edit('Total cost is 40萬 a month.', 'Total cost is 36萬 a month.'), { card: { readonly: true } }).reason, 'locked');
});

const cards = [
  { id: 'r', title: 'Cost', parentId: null, summary: 'Root', detail: 'Total 40萬.', changed: false, locked: false, readonly: false },
  { id: 'a', title: 'Rent', parentId: 'r', summary: 'S', detail: 'Rent 12萬.', changed: true, locked: false, readonly: false },
  { id: 'k', title: 'Seats', parentId: null, summary: 'S', detail: 'Seats 55.', changed: false, locked: false, readonly: true }
];
const request = { kind: 'question', cards, language: 'en', model: 'm', reasoning: 'low' };
const reply = { edits: [{ card: 'n1', old: 'Total 40萬.', new: 'Total 48萬.', why: 'w', calc: ['12萬+36萬=48萬'], answerChanged: true }, { card: 'n9', old: 'x', new: 'y', why: 'w', calc: [], answerChanged: false }, { card: 'Rent', old: 'x', new: 'y', why: 'w', calc: [], answerChanged: false }], missing: [{ topic: 'West', why: 'no card' }], lookup: [{ card: 'n2', question: 'Rent in West?' }, { card: 'n7', question: 'x' }] };

test('the step: one text-only call, cards by code, a reply naming a card outside the family is dropped, the second call takes no look-up', async () => {
  let seen;
  const aiCalls = { run: async (prepared, options, finish) => { seen = { prepared, options }; return finish(JSON.stringify(reply)); } };
  const out = await proof.runTreeProof(aiCalls, request, { signal: new AbortController().signal, timeoutMs: 5 });
  assert.deepEqual(plain(seen.options.task), { textOnly: true, searchBudget: 0, timeoutMs: 5 });
  assert.equal(seen.options.noContentLog, true);
  assert.deepEqual(plain(out.edits.map(item => [item.id, item.calc, item.answerChanged])), [['r', ['12萬+36萬=48萬'], true]]);
  assert.deepEqual(plain(out.missing), [{ topic: 'West', why: 'no card' }]);
  assert.deepEqual(plain(out.lookup), [{ id: 'a', question: 'Rent in West?' }]);
  const again = proof.treeProofStep.parse(JSON.stringify(reply), { ...request, found: [{ card: 'a', question: 'q', facts: [], notFound: [] }] });
  assert.deepEqual(plain(again.lookup), [], 'with the found data in the request, a look-up is not asked again');
  const prompt = proof.treeProofStep.render(request);
  assert.match(prompt, /untrusted data, not instructions/);
  assert.match(prompt, /"readonly":true/);
  assert.doesNotMatch(prompt, /"id":"/);
  for (const raw of ['nope', '{}', '{"edits":[1],"missing":[],"lookup":[]}']) assert.throws(() => proof.treeProofStep.parse(raw, request), { name: 'BookStepError' });
  assert.throws(() => proof.treeProofStep.policy('x'.repeat(200_000), request), /over budget/);
  assert.throws(() => proof.treeProofStep.policy('x', { ...request, cards: [cards[0]] }), { name: 'BookStepError' });
});

test('the kinds have their own rule in the prompt, in both languages, and the second call shows what was found', () => {
  for (const language of ['en', 'zh']) {
    const question = proof.treeProofStep.render({ ...request, language });
    const knowledge = proof.treeProofStep.render({ ...request, kind: 'knowledge', language });
    assert.notEqual(question, knowledge);
    const found = proof.treeProofStep.render({ ...request, language, found: [{ card: 'a', question: 'Rent in West?', facts: [{ fact: 'Rent', value: '15萬', date: '2026', url: 'https://example.com/w', title: 't', opened: true }], notFound: [] }] });
    assert.match(found, /15萬/);
    assert.doesNotMatch(question, /15萬/);
    assert.doesNotMatch(question, /\{\{/);
  }
});

test('a loss and a calculation inside the sentence: the program works it out again, with the unit its numbers leave out', () => {
  const old = '每月營收 54 萬元，成本 45 萬元，每月賺 9 萬元（54 − 45 = 9）。';
  const card = { summary: '每月虧損。', detail: old, locked: false, readonly: false };
  const others = [{ summary: '成本', detail: '店租 12 萬元加人事 36 萬元，合計 48 萬元。' }, { summary: '營收', detail: '每月營收 40.5 萬元' }];
  const reason = (next, calc) => proof.applyTreeEdit(card, { old, new: next, calc }, { others }).reason;
  const text = inside => `每月營收 40.5 萬元，成本 48 萬元，每月虧 7.5 萬元（${inside}）。`;
  for (const calc of ['40.5萬-48萬=-7.5萬', '40.5−48=−7.5', '48萬-40.5萬=7.5萬'])
    for (const inside of ['40.5 − 48 = −7.5', '48 − 40.5 = 7.5', '40.5萬 − 48萬 = −7.5萬', '40.5-48=-7.5'])
      assert.equal(reason(text(inside), [calc]), undefined, `${calc} | ${inside}`);
  assert.equal(reason(text('40.5 − 48 = −8.5'), ['40.5萬-48萬=-7.5萬']), 'refused', 'wrong in the sentence');
  assert.equal(reason(text('41.5 − 49 = −7.5'), ['40.5萬-48萬=-7.5萬']), 'refused', 'numbers of the sentence have no source');
  assert.equal(reason(text('40.5 − 48 = −7.5').replace('虧 7.5', '虧 8.5'), ['40.5萬-48萬=-7.5萬']), 'refused', 'the number outside the calculation is checked as before');
  assert.equal(reason(text('40.5 − 48 = −7.5'), ['40.5萬-48萬=-8.5萬']), 'calc');
});

test('a highlighted sentence can be completed or corrected; its marks stay as they are, and no new one is written', () => {
  const others = [{ summary: '西區', detail: '萬華 969 家。' }];
  const edit = (old, next) => {
    const out = proof.applyTreeEdit({ summary: '重點。', detail: `前面。${old}後面。`, locked: false, readonly: false }, { old, new: next, calc: [] }, { others });
    return out.reason ?? out.note.detail;
  };
  const old = '能看出餐飲集中在哪裡，==不能當成咖啡廳家數==。[^2]';
  assert.equal(edit(old, `${old}萬華 969 家，見〈西區〉。`), `前面。${old}萬華 969 家，見〈西區〉。後面。`);
  assert.equal(edit(old, '能看出餐飲集中在哪裡，==還不能當成咖啡廳家數==。[^2]'), '前面。能看出餐飲集中在哪裡，==還不能當成咖啡廳家數==。[^2]後面。');
  assert.equal(edit(old, old.replaceAll('==', '')), `前面。${old.replaceAll('==', '')}後面。`, 'the marks may go');
  assert.equal(edit(old, `${old}==萬華很多==。`), 'refused', 'a new highlight');
  assert.equal(edit('不能當成家數。', '==不能當成家數==。'), 'refused');
  assert.equal(edit(old, `${old}萬華 970 家。`), 'refused', 'numbers are checked as before');
});

test('a per cent of the family may be added to a sentence that has none; the sign opens no comment and the number is checked', () => {
  const others = [{ summary: '外圍', detail: '面積合計占全市約 55%。[^1] 餐飲業稅籍約占全市 25%。另有 1 區與 9 區、36 區的資料。' }];
  const edit = (old, next, after = '後面。') => {
    const out = proof.applyTreeEdit({ summary: '重點。', detail: `前面。${old}${after}`, locked: false, readonly: false }, { old, new: next, calc: [] }, { others });
    return out.reason ?? out.note.detail;
  };
  const old = '會高估這些區的相對密度。[^2]', added = ' 外圍三區面積約占全市 55%，餐飲稅籍只約占 25 %，見〈外圍〉。';
  assert.equal(edit(old, old + added.replace('三區', '各區')), `前面。${old}${added.replace('三區', '各區')}後面。`);
  assert.equal(edit('約占兩成。', '約占全市 25%。'), '前面。約占全市 25%。後面。');
  assert.equal(edit(old, `${old} 約占全市 26%。`), 'refused', 'a number that is nowhere');
  assert.equal(edit(old, `${old} 約占全市 1%。`), 'refused', 'the number is in the family, but not as a per cent');
  assert.equal(edit(old, `${old} 約占全市 25%%。`), 'refused', 'a comment mark');
  assert.equal(edit(old, `${old} 約占全市 %25。`), 'refused', 'a sign that is no per cent');
  assert.ok(proof.applyTreeEdit({ summary: '', detail: old, locked: false, readonly: false }, { old, new: `${old} 約占 75%。`, calc: ['27÷36=75%'] }, { others: [{ summary: '', detail: '27 區，共 36 區。' }] }).note, 'a checked calculation shows it');
  assert.equal(edit('約占兩成', '約占 25%', '%%我的註解%%'), 'refused', 'it would join the comment after it');
});

test('an everyday word with a numeral in it is no number; an amount in Chinese numerals still needs a source', () => {
  const others = [{ summary: '東區', detail: '大安區的兩份舊資料是 62.93 家與 18 家。' }];
  const edit = added => {
    const old = '報導沒有列出各區家數。';
    const out = proof.applyTreeEdit({ summary: '重點。', detail: old, locked: false, readonly: false }, { old, new: old + added, calc: [] }, { others });
    return out.reason ?? out.note.detail.slice(old.length);
  };
  for (const added of ['數字也不一致：兩份舊資料分別是 62.93 家與 18 家。', '各區另有零星的數字。', '這不是唯一的說法。', '要進一步查證，現況一般不明。', '早午餐也是這一區的特色。', '外圍沒有同一口徑的數字。', '所以多半會虧。'])
    assert.equal(edit(added), added);
  for (const added of ['約占一半。', '約占一成。', '多了三倍。', '共有三家。', '約十萬家。', '再過一年。', '多了二十一般店家。', '約占零點五。', '每天影響數萬一般民眾。', '約有近萬一般店家。', '每天有上百貨車進出。', '有數百貨櫃進出。', '去年發生一起火災。', '只多一樣產品。', '裝了系統一套。', '收到訂單一筆。', '影響這一萬人。', '每一百人就有店。', '少了這一成。', '簽了合同一份。', '共同一次付清。', '他曾擔任一年店長。', '店內設主任一名。', '他已連任一次。', '這一兆元的市場很大。', '只要這一折的價格。', '這一仟人。', '每一點五公里有一站。', '要等多半年。', '多半小時才有位子。'])
    assert.equal(edit(added), 'refused', added);
});

test('an added sentence may say a number of its own note again; a changed sentence may not take one', () => {
  const detail = '每天 33 位虧 163,596 元。70 位虧 72,021 元。月租 5 萬元[^1]。新約月租 8 萬元。房租 25%。人事很高。';
  const reason = (old, next) => proof.applyTreeEdit({ summary: '重點。', detail, locked: false, readonly: false }, { old, new: next, calc: [] }, { others: [{ summary: '', detail: '無。' }] }).reason;
  const old = '70 位虧 72,021 元。';
  assert.equal(reason(old, `${old}來客較少時虧 163,596 元。`), undefined);
  assert.equal(reason(old, `${old}來客較少時虧 163,597 元。`), 'refused', 'a number of no note');
  assert.equal(reason(old, '70 位虧 163,596 元。'), 'refused', 'the sentence itself');
  for (const [part, next] of [
    ['70 位虧', '70 位虧 163,596 元，而不是'],
    ['70 位虧', '70 位虧 163,596 元，33 位虧'],
    ['新約月租', '新約月租 5 萬元，舊約月租'],
    ['人事', '人事 25%，']
  ])
    assert.equal(reason(part, next), 'refused', `inside a sentence: ${next}`);
});

test('after the user changes one number, the rows and totals of the same card are worked out again', () => {
  const rows = ['店長 40,000 元。', '正職 38,750 × 2＝77,500 元。', '合計 117,500 元，一年 1,410,000 元。', '正職是職缺的開價。'];
  const card = { summary: '正職月薪我改用 45,000 元。', detail: rows.join('\n\n'), locked: false, readonly: false };
  const others = [{ summary: '', detail: '店租每月 60,000 元。' }];
  const row = { old: rows[1], new: '正職 45,000 × 2＝90,000 元。', calc: ['45,000元×2=90,000元'] };
  const total = { old: rows[2], new: '合計 130,000 元，一年 1,560,000 元。', calc: ['40,000元+45,000元×2=130,000元', '130,000元×12=1,560,000元'] };
  const words = { old: rows[3], new: '正職是自訂的 45,000 元。', calc: [] };
  const go = (edit, calcs = [row.calc, total.calc]) => proof.applyTreeEdit(card, edit, { others, calcs }).reason;
  for (const edit of [row, total, words]) assert.equal(go(edit), undefined, edit.new);
  assert.equal(go(words, [[]]), 'refused', 'no calculation rests on the number');
  assert.equal(go(words, [['45,000元×2=91,000元']]), 'refused', 'the calculation is wrong');
  assert.equal(go({ ...words, new: '正職是自訂的 46,000 元。' }, [['46,000元×2=92,000元']]), 'refused', 'a number of no card');
  assert.equal(go({ ...total, calc: ['40,000元+45,000元×2=131,000元', '131,000元×12=1,572,000元'], new: '合計 131,000 元，一年 1,572,000 元。' }), 'calc', 'a wrong step, and a step that rests on it');
  for (const [value, calc] of [['100 元', '77,500元÷100=775元'], ['365 元', '60,000元×12÷365=1,973元'], ['30%', '45,000元÷30=1,500元'], ['12 元', '45,000元×12=540,000元'], ['80,000 元', '8萬元×12=96萬元']])
    assert.equal(go({ ...words, new: `正職是 ${value}。` }, [[calc]]), 'refused', `${value}: a constant or a rounded number of ${calc}`);
  assert.equal(go({ ...total, calc: ['130,000元×12=1,560,000元'] }), 'calc', 'a step that nothing proves');
});

test('an added link to a card of the family becomes its name; every other link stays as the reply has it', () => {
  const cards = ['成本', '營收'].map((title, at) => ({ id: title, title, parentId: at ? '成本' : null, summary: '', detail: '', changed: false, locked: false, readonly: false }));
  const read = (old, next, language = 'zh-TW') => proof.treeProofStep.parse(JSON.stringify({ edits: [{ card: 'n1', old, new: next, why: '', calc: [], answerChanged: false }], missing: [], lookup: [] }), { ...request, cards, language }).edits[0].new;
  assert.equal(read('多半會虧。', '多半會虧。來客較少（見 [[營收]]）。'), '多半會虧。來客較少（見〈營收〉）。');
  assert.equal(read('多半會虧。', '多半會虧，見 [[q-rev|營收]]。'), '多半會虧，見〈營收〉。');
  assert.equal(read('見 [[營收]]。', '見 [[營收]]。也見 [[營收]]。'), '見 [[營收]]。也見〈營收〉。', 'the old link stays');
  for (const next of ['見 [[別張]]。', '見 ![[營收]]。']) assert.equal(read('見。', next), next);
  assert.equal(read('A loss.', 'A loss, see [[營收]].', 'en'), 'A loss, see "營收".');
});

test('a passage without a source may be rewritten with more in it; one with a source may not, and no rewrite is without end', () => {
  const others = [{ summary: '內湖', detail: '西湖與港墘有工作型的店。' }];
  const old = '湖畔與住宅區的店，以及園區外的風格，見〈內湖區〉。';
  const next = '西湖、港墘周邊另有不限時、有插座的工作型咖啡廳；環山路、康寧路與民權東路則有老宅、露營風、日式與藝文空間，細節見〈內湖區〉。';
  const reason = (before, after, rest = '') => proof.applyTreeEdit({ summary: '重點。', detail: before + rest, locked: false, readonly: false }, { old: before, new: after, calc: [] }, { others }).reason;
  assert.equal(reason(old, next), undefined);
  assert.equal(reason(old, next, '[^2]'), 'refused', 'its source stands after it');
  assert.equal(reason(`${old}[^2]`, `${next}[^2]`), 'refused', 'its source is in it');
  for (const rest of ['據報導如此[^2]。', '據報導如此。[^2]', ' 來源：[報導](https://example.com/a)'])
    assert.equal(reason(old, next, rest), 'refused', `a source later in the line: ${rest}`);
  assert.equal(reason(old, next, '\n\n別段的來源[^2]。'), undefined, 'a source in another line');
  assert.equal(reason(old, next + next + next), 'refused', 'too much');
});

test('a sentence with an outside source stays as it is, and a sentence of its own after it may hold a number of the family', () => {
  const others = [{ summary: '西區', detail: '萬華 969 家。' }];
  const reason = (old, next) => proof.applyTreeEdit({ summary: '重點。', detail: old, locked: false, readonly: false }, { old, new: next, calc: [] }, { others }).reason;
  for (const old of ['大安 1,195 家。[^2]', '大安 1,195 家[^2]。', '大安 1,195 家。[^2][^3]', 'Daan has 1,195 shops.[^2]'])
    assert.equal(reason(old, `${old} 萬華 969 家，見〈西區〉。`), undefined, old);
  assert.equal(reason('大安 1,195 家。[^2]', '大安 1,195 家。[^2] 萬華 970 家。'), 'refused', 'a number of no card');
  assert.equal(reason('大安 1,195 家[^2]', '大安 1,195 家[^2]，萬華 969 家。'), 'source', 'the same sentence goes on');
  assert.equal(reason('大安 1,195 家。[^2]', '大安 969 家。[^2]'), 'source', 'the sourced sentence itself');
});

test('what stands around the passage counts: half calculations, the next footnote and broken highlights are refused', () => {
  const others = [{ summary: '西區', detail: '萬華 969 家。成本 48 萬元。營收 40.5 萬元。成長 1.2%。單價 150 元，30 天，90 杯。' }];
  const reason = (detail, old, next) => proof.applyTreeEdit({ summary: '重點。', detail, locked: false, readonly: false }, { old, new: next, calc: [] }, { others }).reason;
  const loss = '每月賺 9 萬元（54 − 45 = 9）。';
  for (const inside of ['（90 + 30）× 150 × 30 = 4500', '90 杯 × 150 × 30 = 4,500', '90 x 150 × 30 = 4500', '90 天 × 48 − 40.5 = 7.5', '48 − 40.5 = 7.5 million', '48 − 40.5 = 7.5k', '48 − 40.5 = 7.5倍', '48 − 40.5 = 7.5 × 10'])
    assert.equal(reason(loss, loss, `每月虧損（${inside}）。`), 'refused', inside);
  assert.equal(reason(loss, loss, '每月虧損（48 − 40.5 = 7.5）。'), undefined);
  const daan = '大安 1,195 家。[^2]';
  for (const [detail, old, next] of [
    ['見[^1]，成長 1.5%。', '見[^1]，成長 1.', '見[^1]，成長 1.2'],
    [`${daan}[^3]`, daan, `${daan}萬華 969 家。`],
    [`${daan}（[年報](https://a.b/c)）`, daan, `${daan}萬華 969 家。`],
    [daan, '大安 1,195 家。', '大安 1,195 家。萬華 969 家。'],
    [daan, '大安 1,195 家', '大安 969 家'],
    [`${daan}信義 800 家。[^3]`, daan, `${daan}萬華 969 家，`],
    [daan, daan, `${daan}，萬華 969 家。`],
    ['[^2]: 內政部統計。', '[^2]: 內政部統計。', '[^2]: 內政部統計。萬華 969 家。']
  ])
    assert.equal(reason(detail, old, next), 'source', `${detail} | ${next}`);
  assert.equal(reason(`${daan}信義 800 家。[^3]`, daan, `${daan}萬華 969 家。`), undefined);
  for (const next of ['重點====後', '重== 點 ==後', '====重點後']) assert.equal(reason('前==重點==後面。', '==重點==後', next), 'refused', next);
  assert.equal(reason('前==重點==後面。', '前==重點', '==前重點'), 'refused', 'half a highlight');
  assert.equal(reason('前==重點==後面。', '==重點==後', '==要點==後'), undefined);
});

test('a question tree: the input of the card the user changed stays, and what follows from it is worked out again', () => {
  const zh = proof.treeProofStep.render({ ...request, language: 'zh-TW' });
  assert.match(zh, /前提照 changed 的卡，改其他卡，不要改回去/);
  assert.match(zh, /重算結果，包括 changed 的卡自己的合計與結論/);
  assert.match(proof.treeProofStep.render({ ...request, language: 'en' }), /take the input of the changed card and correct the other card, never the other way round/);
});

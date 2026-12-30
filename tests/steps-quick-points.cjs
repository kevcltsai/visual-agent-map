'use strict';
// 淺摘要: key points beside the sentence of every new card, written behind the finished map. Which cards it may touch, what of a reply is
// used, that the sentence stays, that anything the user did meanwhile wins, and that one undo takes all back. Prepared replies only, no AI.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian, plain } = require('./support.cjs');
const { chatHarness } = require('./support-chat-harness.cjs');

const core = load('core/quick-points.ts');
const step = load('core/steps/quick-points/step.ts');
const { hasUncheckedPoints } = load('core/unchecked-points.ts');
const { hasDetailSummary } = load('experiences/visual-map/research-levels.ts', { obsidian });
const { deepSummaryOf, cardSummary, summaryLead } = load('core/deep-summary.ts');
const plainly = points => points.map(says => ({ name: '', says }));
const same = (actual, expected, message) => assert.deepEqual(plain(actual), expected, message);
const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));
const until = async ready => { for (const end = Date.now() + 4000; !ready();) { if (Date.now() > end) throw new Error('condition not reached'); await tick(5); } };

const card = (id, parentId, title, text = 'Says something.') => ({ id, parentId, title, text });
const target = (now = '水溫太低就偏酸。', more = {}) => ({ id: 't', title: '水溫', now, above: [], under: [], ...more });

test('which cards: in the order of the tree, none without a sentence; the cards around them are named', () => {
  const cards = [card('r', null, 'Top'), card('a', 'r', 'A'), card('a1', 'a', 'A1'), card('b', 'r', 'B'), card('b1', 'b', 'B1'), card('a2', 'a', 'A2'), card('x', 'r', 'X', '')];
  const targets = core.pointsTargets(cards, () => true);
  same(targets.map(t => t.id), ['r', 'a', 'a1', 'a2', 'b', 'b1']);
  same([targets[0].under.map(u => u.title), targets[2].above], [['A', 'B', 'X'], ['Top', 'A']]);
  same(core.pointsTargets([card('p', 'q', 'P'), card('q', 'p', 'Q')], () => true).length, 2, 'a circle in a damaged map does not hang');
  same(core.pointsTargets(cards, id => id === 'b').map(t => t.id), ['b']);
});

test('a branch goes in one call with the card it hangs on; a card under it that goes in another call is named with what it says', () => {
  const branch = (id, n) => [card(id, 'r', id.toUpperCase(), `About ${id}.`), ...Array.from({ length: n }, (_, i) => card(`${id}${i}`, id, `${id}-${i}`, `Says ${id} ${i}.`))];
  const cards = [card('r', null, 'Top'), ...branch('a', 4), ...branch('b', 6), ...branch('c', 2)];
  const calls = core.pointsCalls(core.pointsTargets([...cards].reverse().sort((x, y) => x.id.length - y.id.length), () => true));
  for (const id of ['a', 'b', 'c']) assert.ok(calls.some(call => cards.filter(c => c.id.startsWith(id)).every(c => call.targets.some(t => t.id === c.id))), id);
  const top = calls.flatMap(call => call.cards).find(c => c.title === 'Top');
  assert.ok(top.under.includes('B: About b.'), JSON.stringify(top.under));
  const own = calls.flatMap(call => call.cards).find(c => c.title === 'B'); assert.ok(own.under.includes('b-0'), 'its sentence stands in the call already');
});

test('a point that says again what stands there goes: the sentence, a card below, a point of another card of the call', () => {
  const T = more => target('鹽過多會抑制發酵，過少則發酵失控。', { title: '鹽量', ...more });
  const good = ['用秤量才準，湯匙差很多', '鹽要和酵母分開放', '粗鹽要先溶在水裡'];
  same(core.goodPoints([good[0], '過少的鹽會讓發酵失控', ...good.slice(1)], T(), ''), good);
  same(core.goodPoints(['先看爸媽的聽力狀況', ...good], T({ under: [{ id: 'u', title: '聽力', now: '先看爸媽的聽力狀況再選。' }] }), ''), good);
  same(core.goodPoints([...good, '放鹽要用秤量才準'], T(), ''), good);
  same(core.goodPoints(good, T(), '', ['鹽要和酵母分開放才好']), [good[0], good[2]]);
});

test('two points of one form that say the opposite both stay; the same one in other words goes', () => {
  const T = target('淺焙用熱一點的水，深焙用涼一點的水。', { title: '水溫' });
  for (const pair of [
    ['喝起來太酸，下一杯把水調熱一點', '喝起來太苦，下一杯把水調涼一點'],
    ['太酸就把水調熱', '太苦就把水調涼一點'],
    ['If it tastes sour, make the next cup with hotter water', 'If it tastes bitter, make the next cup with cooler water']
  ]) same(core.goodPoints(pair, T, ''), pair);
  for (const [one, again] of [
    ['水溫太低就會偏酸，要調高', '水溫太低會偏酸，要調高一點'],
    ['一次只改水溫，其他都不動', '一次只改水溫，其他先都不動'],
    ['一次只改水溫，其他都不動', '其他都不動，一次只改水溫']
  ]) same(core.goodPoints([one, again], T, ''), [one]);
});

test('a big map goes in small calls that all fit, and a card too long for any is passed over', () => {
  const cards = Array.from({ length: 300 }, (_, i) => card(`k${i}`, i ? 'k0' : null, `主題 ${i}`, '這是一句有內容的話，大約二十多個字長。'));
  const calls = core.pointsCalls(core.pointsTargets(cards, () => true));
  assert.equal(calls.flatMap(call => call.targets).length, 300);
  for (const call of calls) {
    const trees = call.cards.map(() => core.pointsTree({ topic: '字'.repeat(900), says: '字'.repeat(900), parts: Array(20).fill('字'.repeat(900)), question: '字'.repeat(900), reader: '字'.repeat(900), goal: '字'.repeat(900) }));
    const request = { asked: '字'.repeat(900), trees, cards: call.cards, language: 'zh-TW', model: 'm', reasoning: 'low' };
    step.quickPointsStep.policy(step.quickPointsStep.render(request), request);
  }
  same(core.pointsCalls([target('長'.repeat(20000)), target()]).map(call => call.cards.length), [1]);
});

test('what of a reply is used: every whole point in its order, one or six; no number from nowhere, no markup, nothing the card says already', () => {
  const use = (said, asked = '') => core.goodPoints(said, target(), asked);
  const ONE = '壺嘴細比較好控制', SIX = [ONE, '磨粉要均勻才行', '淺焙豆需要更熱的水', '等一下再沖就會變涼', '濾紙先沖一次', '豆子放兩週內喝完'];
  same(use(['- 磨粉要均勻才行', `2. ${ONE}。`]), ['磨粉要均勻才行', ONE]);
  same([use([ONE]), use(SIX), use([])], [[ONE], SIX, []], 'how many is for the AI to say, never for the program');
  same(use([ONE, '水溫太低就偏酸']), [ONE], 'the sentence again');
  same(use([ONE, `${ONE}。`]), [ONE], 'the same point twice');
  for (const bad of ['要 92 度才夠', '看 [[豆子]]', '見 https://a.b', '第一行\n第二行', '長'.repeat(60), '']) same(use([ONE, bad]), [ONE], bad);
  same(use([ONE, '要 92 度才夠'], '92 度的水要怎麼沖？').length, 2, 'a number of the user is no invention');
});

test('one card mixes kinds: only the concept carries its name, in the order the AI gave; a name that says the title or a number from nowhere is no name', () => {
  const mix = [{ name: '', says: '喝到酸先把豆子磨細一點' }, { name: '萃取', says: '熱水把豆子裡的味道帶出來的過程' }, { name: '92 度法則', says: '淺焙豆需要更燙的水' }];
  same(core.saidPoints(mix, target(), ''), ['喝到酸先把豆子磨細一點', '**萃取**：熱水把豆子裡的味道帶出來的過程', '淺焙豆需要更燙的水']);
  const long = `When a later step needs the result of the one before, use them ${'one after '.repeat(7)}another`;
  same(core.saidPoints([{ name: '', says: long }], target('Light roast.', { title: 'Beans' }), ''), [long], 'an English sentence as long as the prompt allows');
  same(core.saidPoints([mix[1], { ...mix[2], name: '萃取' }], target(), ''), ['**萃取**：熱水把豆子裡的味道帶出來的過程']);
});

test('the AI gets the root topic of a card however deep it stands, and the nearest titles', () => {
  const chain = ['台北房租', 'a', 'b', 'c', 'd', 'e'].map((id, i, all) => card(id, i ? all[i - 1] : null, id));
  same(core.pointsTargets(chain, id => id === 'e')[0].above, ['台北房租', 'b', 'c', 'd']);
  same(core.titlesAbove(['r', 'a']), ['r', 'a']); same(core.titlesAbove([]), []);
  same(core.pointsTree({ topic: ' T ', says: 'one\ntwo', parts: ['A', '', ...'12345678'], goal: ' ' }), { topic: 'T', says: 'one two', parts: ['A', ...'1234567'] });
});

test('a broken reply is an error, an empty one is an answer', () => {
  same([...step.parsePoints('{"cards":[null,{"id":"c1","points":[{"name":" N ","says":" a "},7,"b",{"name":"x"},{"says":"b"}]},{"id":"c1","points":[{"name":"","says":"z"}]},{"id":"c9","points":[]}]}', ['c1'])], [['c1', [{ name: 'N', says: 'a' }, { name: '', says: 'b' }]]]);
  assert.equal(step.parsePoints('{"cards":[]}', ['c1']).size, 0);
  for (const raw of ['{"cards":"x"}', '{"cards":[{"id":"c9","points":["a"]}]}', 'null']) assert.throws(() => step.parsePoints(raw, ['c1']), undefined, raw);
});

// ---- On a real map view, with the chat's own way of writing ----------------------------------------------------------------------

const add = (ref, title, summary, parent, more = {}) => ({ kind: 'add_child', parentId: parent ? `new:${parent}` : '', title, summary, ref, ...more });
const TREE = [add('r', 'Sour coffee', 'Light beans or cool water make it sour.'), add('a', 'Beans', 'Light roast keeps more acid.', 'r'), add('b', 'Water', 'Cool water takes out the acid first.', 'r')];
const POINTS = ['One', 'Two', 'Three'];
const say = (point, title) => `${title.replace(/\W/g, '')}${point} differs`;
const answer = prompt => ({ cards: JSON.parse(prompt.split(/(?:Cards \(JSON array\)|卡片（JSON 陣列）)[:：]\n/)[1]).map(c => ({ id: c.id, points: plainly(POINTS.map(p => say(p, c.title))) })) });
const whole = (sentence, title) => `${sentence}\n\n${POINTS.map(p => `- ${say(p, title)}`).join('\n')}`;
async function built({ on = true, tree = TREE, reply = answer } = {}) {
  const h = await chatHarness(), calls = [], logs = [], later = [];
  h.view.plugin.logs = { appendLog: (level, text) => logs.push([level, text]) };
  h.view.plugin.settings.quickPoints = on;
  h.view.plugin.aiCalls = { capabilitiesFor: () => ({}), run: async (prepared, options, finish) => {
    calls.push({ prompt: prepared.prompt, options });
    return finish(JSON.stringify(await reply(prepared.prompt, options.signal)), { signal: options.signal, parsed() {}, fail() {} });
  } };
  const begin = h.chat.begin;
  h.chat.begin = (...args) => { const turn = begin(...args); turn.assistant = { role: 'assistant' }; return turn; };
  h.chat.appendLines = lines => later.push(...lines);
  h.chat.dropLines = over => { const gone = later.filter(over); for (const line of gone) later.splice(later.indexOf(line), 1); if (gone.length) h.chat.turnsList.at(-1).assistant.relines(); };
  let saved = 0; h.view.chatTurns.state.chatLastRecord = { event() {}, relines() { saved++; } };
  h.control.reply = async () => ({ reply: 'Here it is', actions: tree, rejected: [], remaining: '' });
  await h.send('Why is my coffee sour?');
  const node = title => h.view.map.nodes.find(n => h.view.notes.get(n.id)?.title === title);
  const note = title => h.repo.readNote(node(title).path);
  const said = async title => (await note(title)).summary;
  const settled = async () => { await tick(); await until(() => !h.view.conclude.points.busy); await h.view.plugin.mutate(async () => {}); await h.view.mapWrite.hydrate(); await tick(); };
  return { ...h, saved: () => saved, calls, later, logs, node, note, said, settled };
}
const during = async (act, more = {}) => {
  let go; const gate = new Promise(resolve => { go = resolve; });
  const h = await built({ ...more, reply: async prompt => { await gate; return answer(prompt); } });
  await until(() => h.calls.length === 1);
  await act(h); go(); await h.settled();
  return h;
};

test('every new card gets its points by itself, its sentence stays, the chat is free meanwhile, and nothing goes online', async () => {
  const h = await during(async h2 => {
    assert.equal(h2.chat.isBusy, false);
    assert.equal(await h2.said('Beans'), TREE[1].summary, 'the map stands before its points');
  });
  for (const { title, summary } of TREE) assert.equal(await h.said(title), whole(summary, title));
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].options.task.searchBudget, 0);
  assert.ok(!h.calls[0].prompt.includes(h.node('Beans').id), 'no card id leaves');
  same(h.later.map(line => [line.status, /3/.test(line.text)]), [['done', true]]);
  const note = await h.note('Beans');
  assert.ok(deepSummaryOf(note.summary));
  same([cardSummary(note.summary), summaryLead(note.summary)], [TREE[1].summary, TREE[1].summary], 'the card on the map and what the AI reads stay one sentence');
  assert.equal(hasDetailSummary(note), false, 'a detailed summary is still to be written');
});

test('one card gets one point, one gets six, one none: each is kept as it was written and marked as not looked up', async () => {
  const many = ['Buy small bags', 'Grind just before', 'Rinse the paper', 'Wait half a minute', 'Pour slowly', 'Taste and adjust'];
  const by = { 'Sour coffee': [], Beans: many, Water: ['Let it boil first'] };
  const h = await built({ reply: prompt => ({ cards: JSON.parse(prompt.split(/Cards \(JSON array\):\n/)[1]).map(c => ({ id: c.id, points: plainly(by[c.title]) })) }) });
  await h.settled();
  for (const { title, summary } of TREE) {
    assert.equal(await h.said(title), by[title].length ? `${summary}\n\n${by[title].map(p => `- ${p}`).join('\n')}` : summary);
    const note = await h.note(title);
    same([hasUncheckedPoints(note), summaryLead(note.summary)], [by[title].length > 0, summary], title);
  }
  await h.view.conclude.wholeMapPoints(); await h.settled();
  assert.equal(JSON.parse(h.calls[1].prompt.split(/Cards \(JSON array\):\n/)[1]).length, 1, 'only the card without one is asked about again');
});

test('each call says what its trees ask: the root topic, its sentence, its first level, and the one question the map has to answer', async () => {
  const treesOf = prompt => JSON.parse(prompt.split('trees (JSON array):\n')[1].split('\n\nCards')[0]);
  const h = await built({ reply: prompt => ({ cards: JSON.parse(prompt.split(/Cards \(JSON array\):\n/)[1]).map(c => ({ id: c.id, points: [] })) }) });
  await h.settled();
  const own = treesOf(h.calls[0].prompt).find(tree => tree.topic === 'Sour coffee');
  same(own, { topic: 'Sour coffee', says: TREE[0].summary, parts: ['Beans', 'Water'] });
  const other = h.view.map.nodes.find(n => !n.parentId && n.id !== h.node('Sour coffee').id);
  assert.ok(other, 'another tree stands on this map');
  const asks = h.view.cardContext; const real = asks.isFinalQuestionId.bind(asks); asks.isFinalQuestionId = id => id === other.id || real(id);
  await h.view.conclude.wholeMapPoints(); await h.settled();
  assert.equal(treesOf(h.calls[1].prompt).find(tree => tree.topic === 'Sour coffee').question, h.view.notes.get(other.id).title);
});

test('one undo takes the cards and their points back together; redo brings both', async () => {
  const h = await built(); await h.settled();
  const count = h.view.map.nodes.length;
  await h.view.historyTravel.travel(false);
  assert.equal(h.view.map.nodes.length, count - TREE.length);
  await h.view.historyTravel.travel(true);
  assert.equal(await h.said('Water'), whole(TREE[2].summary, 'Water'));
});

test('asked later for another sentence, the chat changes it without the card being selected, and the points stay', async () => {
  const h = await built(); await h.settled();
  h.control.reply = async () => ({ reply: 'Done', actions: [{ kind: 'update_summary', nodeId: h.node('Beans').id, summary: 'Light roast is sour.' }], rejected: [], remaining: '' });
  await h.send('Shorten the summary of Beans'); await h.settled();
  assert.equal(await h.said('Beans'), whole('Light roast is sour.', 'Beans'));
});

test('the user wins: a card changed, researched or deleted meanwhile is left as it is, the others get theirs', async () => {
  const write = (h, title, patch) => h.view.plugin.mutate(() => h.view.mapWrite.noteChange(h.node(title), patch));
  let h = await during(h2 => write(h2, 'Beans', { summary: 'My own words.', summaryTextHash: 'manual' }));
  assert.equal(await h.said('Beans'), 'My own words.');
  assert.equal(await h.said('Water'), whole(TREE[2].summary, 'Water'));
  h = await during(h2 => write(h2, 'Beans', { detail: 'Typed by me.' }));
  assert.equal(await h.said('Beans'), TREE[1].summary);
  h = await during(h2 => h2.view.historyTravel.travel(false));
  assert.equal(h.node('Beans'), undefined);
  same(h.later, []);
});

test('a card that went onto a tab meanwhile is left as it is', async () => {
  let tab = '';
  const h = await during(async h2 => { const { plain } = h2.view.treeProof, locks = plain.locks.bind(plain); tab = h2.node('Beans').id; plain.locks = id => id === tab || locks(id); });
  assert.equal(await h.said('Beans'), TREE[1].summary);
  assert.equal(await h.said('Water'), whole(TREE[2].summary, 'Water'));
});

test('words typed at the very moment of the write stay: a new sentence keeps the card as it is, words elsewhere in the note are kept with the points', async () => {
  const MINE = 'A line of my own.';
  const h = await during(async h2 => {
    const { vault } = h2.app, write = vault.process.bind(vault), typed = new Set();
    const [beans, water] = ['Beans', 'Water'].map(title => h2.node(title).path);
    vault.process = async (file, change) => {
      if (!typed.has(file.path) && [beans, water].includes(file.path)) {
        typed.add(file.path);
        await write(file, text => (file.path === beans ? text.replaceAll(TREE[1].summary, 'Typed just now.') : `${text}\n${MINE}\n`));
      }
      return write(file, change);
    };
  });
  assert.equal(await h.said('Beans'), 'Typed just now.');
  assert.equal(await h.said('Water'), whole(TREE[2].summary, 'Water'));
  const { vault } = h.app;
  assert.ok((await vault.read(vault.getAbstractFileByPath(h.node('Water').path))).includes(MINE));
});

test('Stop and a closed map end the call; a failure leaves the cards, and the chat says so and how to try again', async () => {
  const waits = (_prompt, signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('stopped'))));
  for (const end of [h => h.view.conclude.points.stop(), h => { h.view.closed = true; }]) {
    const h = await built({ reply: waits });
    await until(() => h.calls.length === 1);
    end(h);
    await until(() => !h.view.conclude.points.busy);
    assert.equal(await h.said('Beans').catch(() => TREE[1].summary), TREE[1].summary); same(h.logs, []);
  }
  const h = await built({ reply: () => { throw new Error('offline'); } }); await h.settled();
  assert.equal(await h.said('Beans'), TREE[1].summary); assert.equal(h.logs.length, 1);
  same(h.later.map(line => line.status), ['failed']);
  assert.match(h.later[0].text, /Add key points to every card.*command palette.*Reason: \S/);
  await h.view.conclude.wholeMapPoints();
  assert.match(h.notices.at(-1), /Add key points to every card.*did not finish.*command palette/, 'pressed: the same words in a notice');
});

test('run again and done: the line that it did not finish goes, also from the record; a run that fails again leaves it', async () => {
  let broken = true;
  const h = await built({ reply: prompt => { if (broken) throw new Error('offline'); return answer(prompt); } }); await h.settled();
  same(h.later.map(line => line.status), ['failed']);
  await h.view.conclude.wholeMapPoints(); same(h.later.map(line => line.status), ['failed']);
  const before = h.saved(); broken = false;
  await h.view.conclude.wholeMapPoints();
  same(h.later, []); assert.equal(h.saved(), before + 1, 'the record is told');
  assert.equal(await h.said('Beans'), whole(TREE[1].summary, 'Beans'));
});

test('many cards, several calls at once: the count told is the number of cards written', async () => {
  const big = [TREE[0]];
  for (let i = 0; i < 4; i++) big.push(add(`p${i}`, `Part${i}x`, 'About this part.', 'r'), ...[0, 1].map(k => add(`k${i}${k}`, `Detail${i}${k}x`, 'Says one thing.', `p${i}`)));
  let calls = 0;
  const reply = async prompt => { const wait = 40 - 10 * calls++; await new Promise(resolve => setTimeout(resolve, Math.max(wait, 0))); return answer(prompt); };
  const written = async h => (await Promise.all(big.map(card => h.said(card.title)))).filter(text => text.includes('\n- ')).length;
  let h = await built({ tree: big, reply }); await h.settled();
  assert.ok(h.calls.length > 1, `${h.calls.length} calls`);
  assert.equal(await written(h), big.length);
  assert.ok(h.later[0].text.includes(` ${big.length} `), h.later[0].text);
  h = await built({ on: false, tree: big, reply }); await h.settled(); calls = 0;
  await h.view.conclude.wholeMapPoints();
  assert.ok(h.notices.at(-1).includes(` ${big.length} `), h.notices.at(-1));
});

test('switched off nothing is sent; evidence is not made up from memory; a saved setting is read', async () => {
  let h = await built({ on: false }); await h.settled();
  assert.equal(h.calls.length, 0);
  h = await built({ tree: TREE.map(a => (a.ref === 'a' ? { ...a, topicKind: 'evidence' } : a)) }); await h.settled();
  assert.equal(await h.said('Beans'), TREE[1].summary);
  const { settingsFromSaved } = load('settings-from-saved.ts');
  same([undefined, {}, { quickPoints: true }, { quickPoints: false }].map(saved => settingsFromSaved(saved, 'en').quickPoints), [true, true, true, false], 'on, also for who updates, until it is switched off');
});

test('an old map, on request: only the cards without points, in one undo step', async () => {
  const h = await built({ on: false }); await h.settled();
  await h.repo.updateNote(h.node('Water').path, { summary: 'Mine.', summaryTextHash: 'manual' });
  await h.view.conclude.wholeMapPoints(); await h.settled();
  assert.equal(await h.said('Beans'), whole(TREE[1].summary, 'Beans')); assert.equal(await h.said('Water'), 'Mine.');
  const calls = h.calls.length; await h.view.conclude.wholeMapPoints(); assert.equal(h.calls.length, calls, 'pressed again: nothing left to do');
  await h.view.historyTravel.travel(false);
  assert.equal(await h.said('Beans'), TREE[1].summary); assert.equal(h.view.map.nodes.length, 3 + TREE.length);
});

// Every instruction that writes the points on the right of a card says both: no research numbers on them, nothing about how
// reliable the content is. A new instruction for the points goes into this list.
test('card points: every instruction that writes them keeps research numbers and reliability off them', () => {
  const fs = require('node:fs'), path = require('node:path');
  const instructions = ['text-points/prompt', 'quick-points/prompt', 'research-outline/prompt', 'task/json-card-points', 'map-chat/prompt'];
  const says = { zh: [/樣本|研究數字|數字和出處/, /多可靠/], en: [/\bsamples?\b|research numbers|numbers and sources/, /how reliable/] };
  for (const name of instructions) for (const [language, rules] of Object.entries(says)) {
    const text = fs.readFileSync(path.join(__dirname, '..', 'core/steps', `${name}.${language}.md`), 'utf8');
    for (const rule of rules) assert.match(text, rule, `${name}.${language}`);
  }
  // A card that has a text gets at least one point: an empty list would put the old preview sentence back on the right.
  for (const [name, rule] of [['zh', /至少一?條|至少寫一條/], ['en', /at least one/]]) for (const step of ['text-points/prompt', 'research-outline/prompt', 'task/json-card-points'])
    assert.match(fs.readFileSync(path.join(__dirname, '..', 'core/steps', `${step}.${name}.md`), 'utf8'), rule, `${step}.${name}`);
});

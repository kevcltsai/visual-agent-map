'use strict';
// The points beside a card that has a text but no conclusion (a chapter of a book): read from the text by the AI, only after the user was told
// how much that uses. The text, the sentence and who owns it stay; anything the user did wins. Prepared replies only, no AI.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian, plain } = require('./support.cjs');
const { chatHarness } = require('./support-chat-harness.cjs');

const core = load('core/text-points.ts');
const core2 = load('core/quick-points.ts');
const from = load('core/points-from.ts');
const { summaryOwner, summaryTextHash } = load('core/detail-ai-hash.ts');
const same = (actual, expected, message) => assert.deepEqual(plain(actual), expected, message);
const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));
const until = async ready => { for (const end = Date.now() + 4000; !ready();) { if (Date.now() > end) throw new Error('condition not reached'); await tick(5); } };

const STORY = 'A green button stood on the table. Nobody had pressed it for years. The old engineer smiled at the visitors. Then the lights went out in the hall. Someone laughed. The machine answered in 1950 words.';
const SAID = [
  { name: 'Answer without understanding', says: 'A fitting answer can come without understanding' },
  { name: 'Explaining as a test', says: 'Ask a machine to explain itself, then judge' },
  { name: 'Blind spot', says: 'Every test leaves out what nobody asked' },
  { name: 'Early trust', says: 'People trust a voice too early' }
];
const LINES = SAID.map(({ name, says }) => `**${name}**: ${says}`);
const says = (...texts) => texts.map(text => ({ name: 'A name', says: text }));
const target = (more = {}) => core.textPointsTarget({ id: 't', title: 'Machines', now: 'Machines can seem to think.', detail: STORY, ...more });
const cardsOf = prompt => JSON.parse(prompt.split('Cards (JSON array):\n')[1]);
const answer = prompt => ({ cards: cardsOf(prompt).map(c => ({ id: c.id, points: SAID })) });

test('what the AI reads: the words without pictures, comments and addresses; of a very long text its start and its end', () => {
  same(target({ detail: 'One ![[a.png]]two.\n\n%%hidden%%\n\n[a page](https://x.example/y_(z)) says so.[^1]\n\n[^1]: https://x.example' }).text, 'One two.\n\na page says so.');
  const long = target({ detail: `START ${'字'.repeat(30000)} END` });
  assert.match(long.text, /^START 字+\n\[…\]\n字+ END$/);
  const calls = core.textPointsCalls([target(), target({ id: 'l' }), long, target({ id: 'm' }), target({ id: 'n' }), target({ id: 'o' })]);
  same(calls.map(call => call.targets.length), [4, 2]);
  assert.ok(core.textPointsTokens(calls) > 15000);
});

test('what is used of a reply: numbers of the text only, never the sentence again, as many as the AI found worth it, one or six', () => {
  const [call] = core.textPointsCalls([target()]);
  const used = points => [...core.textPointsOfReply(new Map([['c1', { points }]]), call).values()][0];
  same(used(SAID), LINES);
  same(used(SAID.slice(0, 1)), LINES.slice(0, 1));
  same(used([]), [], 'the AI says the text has none');
  same(used([...says('It took 73 years to build one'), ...SAID.slice(0, 2), { name: 'Output', says: 'The machine wrote 1950 words' }])?.at(-1), '**Output**: The machine wrote 1950 words');
  assert.equal(used(says('Machines can seem to think', 'It costs 12 dollars')), undefined);
});

test('beside a whole paragraph a point may use its words; beside one sentence it may not say it again', () => {
  const now = `${SAID.map(({ says: said }) => said).join('. ')}. ${'More about machines stands here. '.repeat(5)}`.trim();
  const used = more => { const [call] = core.textPointsCalls([target(more)]); return [...core.textPointsOfReply(new Map([['c1', { points: SAID }]]), call).values()][0]; };
  same(used({ now }), LINES);
  same(used({ now: `${SAID[0].says}.` }), LINES.slice(1));
});

test('a name that cannot stand on a card is left out and its sentence stays; two concepts with one name are one', () => {
  const [call] = core.textPointsCalls([target()]);
  const used = points => [...core.textPointsOfReply(new Map([['c1', { points }]]), call).values()][0];
  const { says: said } = SAID[0];
  for (const name of ['', 'x'.repeat(60), 'Rule of 73', 'See [[Private]]', 'Two\nlines', '!!']) same(used([{ name, says: said }]), [said], JSON.stringify(name));
  same(used([{ name: '**Blind spot**:', says: said }]), [`**Blind spot**: ${said}`], 'its own marks are not doubled');
  same(used([SAID[0], { ...SAID[1], name: SAID[0].name }]), LINES.slice(0, 1));
  const long = `A sentence of a concept may be as long as this one here, because ${'it must stand '.repeat(6)}alone`;
  same(used([{ name: 'Long', says: long }]), [`**Long**: ${long}`], 'as long as the prompt allows');
  const { parse } = load('core/steps/text-points/step.ts', { obsidian }).textPointsStep;
  same([...parse(JSON.stringify({ cards: [{ id: 'c1', points: [SAID[0], 'only words', { name: 'No sentence' }] }] }), { cards: [{ id: 'c1' }] }).values()], [{ points: [SAID[0]] }]);
});

test('the titles over a card go along, the nearest last, and a card without any sends none', async () => {
  const h = await built({ a: CHAPTER });
  await h.view.conclude.wholeMapPoints(); h.asked[0].go(); await h.settled();
  const [sent] = cardsOf(h.calls[0]);
  const titles = []; for (let up = h.view.map.nodes.find(n => n.id === h.node('a').parentId); up; up = h.view.map.nodes.find(n => n.id === up.parentId)) titles.unshift((await h.repo.readNote(up.path)).title);
  same(sent.above ?? [], plain(core2.titlesAbove(titles)));
  assert.equal(JSON.parse(h.calls[0].split('trees (JSON array):\n')[1].split('\n\nCards')[0])[0].topic, titles[0]);
  assert.ok(titles.length, 'this card has one over it');
});

test('the mark says that the points come from this text, and nothing once the points or the text are others', () => {
  const summary = 'S.\n\n- a\n- b\n- c';
  const note = { summary, detail: STORY, pointsFrom: from.pointsFromMark(summary, STORY) };
  assert.equal(from.pointsFromText(note), 'now');
  assert.equal(from.pointsFromText({ ...note, detail: 'Other.' }), 'before');
  assert.equal(from.pointsFromText({ ...note, summary: 'S.\n\n- a\n- mine\n- c' }), undefined);
  assert.equal(from.withoutTextPoints(note), 'S.');
  assert.equal(from.withoutTextPoints({ ...note, pointsFrom: undefined }), summary, 'a detailed summary keeps its points');
  // An old chapter from before the owner was recorded: the points do not turn the sentence into the user's.
  assert.equal(summaryOwner({ ...note, status: 'idea' }), 'unknown');
  assert.equal(summaryOwner({ summary, status: 'idea' }), 'user');
});

async function built(cards, { reply = answer, on = false } = {}) {
  const h = await chatHarness(), calls = [], asked = [], logs = [];
  h.view.plugin.logs = { appendLog: (level, text) => logs.push([level, text]) };
  h.view.plugin.settings.quickPoints = on;
  h.view.plugin.bookPipelineRuns = { isRunning: () => false };
  h.view.plugin.getBookPipelineProgress = () => undefined;
  h.view.plugin.aiCalls = { capabilitiesFor: () => ({}), run: async (prepared, options, finish) => {
    calls.push(prepared.prompt);
    return finish(JSON.stringify(await reply(prepared.prompt, options.signal)), { signal: options.signal, parsed() {}, fail() {} });
  } };
  h.view.conclude.ask = (plan, go) => asked.push({ ...plan, go });
  for (const [key, patch] of Object.entries(cards)) await h.repo.updateNote(h.view.map.nodes.find(n => n.id === h.ids[key]).path, patch);
  await h.view.mapWrite.hydrate();
  const node = key => h.view.map.nodes.find(n => n.id === h.ids[key]);
  const note = key => h.repo.readNote(node(key).path);
  const settled = async () => { await tick(20); await until(() => !h.view.conclude.points.busy); await h.view.plugin.mutate(async () => {}); await tick(); };
  return { ...h, calls, asked, logs, node, note, settled };
}
const again = async h => { const { error } = await h.view.conclude.points.run({ label: 'x', model: h.view.runAvailability.runChoice() }, 'again'); assert.equal(error, undefined); };
const ours = summary => ({ summary, summaryTextHash: summaryTextHash(summary) });
const CHAPTER = { ...ours('Machines can seem to think.'), detail: STORY };

test('on request: told how much first, nothing is sent before the press; then the points, the text and the sentence stay', async () => {
  const h = await built({ a: CHAPTER });
  await h.view.conclude.wholeMapPoints();
  same([h.asked.length, h.calls.length], [1, 0]);
  same([h.asked[0].cards, h.asked[0].texts, h.asked[0].calls], [1, 1, 1]);
  assert.ok(h.asked[0].tokens > 2000);
  h.asked[0].go(); await h.settled();
  assert.equal(h.calls.length, 1);
  assert.equal(cardsOf(h.calls[0]).length, 1);
  const note = await h.note('a');
  assert.equal(note.summary, `Machines can seem to think.\n\n${LINES.map(p => `- ${p}`).join('\n')}`);
  same([note.detail.trim(), summaryOwner(note), from.pointsFromText(note)], [STORY, 'ai', 'now']);
  await h.view.conclude.wholeMapPoints(); await h.settled();
  same([h.asked.length, h.calls.length], [1, 1], 'pressed again: nothing left to do');
  await h.view.historyTravel.travel(false);
  const back = await h.note('a');
  same([back.summary, back.pointsFrom ?? ''], ['Machines can seem to think.', ''], 'the mark goes with the points');
  await h.repo.updateNote(h.node('a').path, { detail: `${STORY} Written anew.` });
  await again(h);
  assert.equal(h.calls.length, 1, 'points that were undone are not written again unasked');
  await h.view.historyTravel.travel(true);
  assert.ok((await h.note('a')).pointsFrom, 'redo brings both back');
});

test('the question counts every card that gets points and every call, also the cards without a text', async () => {
  const one = await built({ a: CHAPTER });
  await one.view.conclude.wholeMapPoints();
  const both = await built({ a: CHAPTER, b: ours('Only a sentence.') });
  await both.view.conclude.wholeMapPoints();
  const [alone, more] = [one.asked[0], both.asked[0]];
  same([more.cards - alone.cards, more.texts, more.calls - alone.calls], [1, 1, 1]);
  assert.ok(more.tokens > alone.tokens);
});

test('the AI answered but nothing of it can be used: it says so, not that no card needs points', async () => {
  const h = await built({ a: CHAPTER }, { reply: prompt => ({ cards: cardsOf(prompt).map(c => ({ id: c.id, points: says('It costs 12 dollars', 'It took 73 years', 'Only 5 remain', 'It weighs 8 kilos') })) }) });
  const before = await h.note('a');
  await h.view.conclude.wholeMapPoints(); h.asked[0].go(); await h.settled();
  assert.equal((await h.note('a')).summary, before.summary);
  const said = h.notices.map(String).join(' ');
  assert.match(said, /unchanged; run it again/);
  assert.doesNotMatch(said, /No cards? need/i);
});

test('its text was changed and the AI finds no point in it: the old points of the AI go, one undo brings them back; points the user changed stay', async () => {
  let none = false;
  const reply = prompt => ({ cards: cardsOf(prompt).map(c => ({ id: c.id, points: none ? [] : SAID })) });
  const h = await built({ a: CHAPTER }, { reply });
  await h.view.conclude.wholeMapPoints(); h.asked[0].go(); await h.settled();
  const { summary } = await h.note('a');
  none = true;
  await h.repo.updateNote(h.node('a').path, { detail: `${STORY} One more thing happened.` });
  await h.view.conclude.wholeMapPoints(); h.notices.length = 0;
  h.asked[1].go(); await h.settled();
  const after = await h.note('a');
  same([after.summary, after.pointsFrom ?? '', summaryOwner(after)], ['Machines can seem to think.', '', 'ai']);
  assert.ok(h.notices.map(String).some(text => /^1 cards: .*taken away.*undo/i.test(text)), h.notices.join(' | '));
  await again(h);
  assert.equal(h.calls.length, 2, 'and it is not read again unasked');
  assert.ok(!h.notices.map(String).some(text => /unchanged/.test(text)), 'nor does it say that no card changed');
  await h.view.historyTravel.travel(false);
  const back = await h.note('a');
  same([back.summary, from.pointsFromText(back)], [summary, 'before'], 'the mark comes back with the points');
  const mine = summary.replace(LINES[1], 'My own words');
  await h.repo.updateNote(h.node('a').path, { summary: mine });
  await again(h);
  assert.equal((await h.note('a')).summary, mine);
});
test('a book written again: a chapter that lost its old points is told about, though nobody pressed', async () => {
  const at = '2026-12-29T00:00:00.000Z';
  const { newBookPipeline } = load('core/book-pipeline/machine.ts');
  let none = false;
  const h = await built({ a: CHAPTER }, { on: true, reply: prompt => ({ cards: cardsOf(prompt).map(c => ({ id: c.id, points: none ? [] : SAID })) }) });
  await h.view.conclude.wholeMapPoints(); h.asked[0].go(); await h.settled();
  none = true;
  await h.repo.updateNote(h.node('a').path, { detail: `${STORY} One more thing happened.` });
  const read = h.repo.readMap.bind(h.repo);
  h.repo.readMap = async path => ({ ...(await read(path)), bookPipeline: bookOf(newBookPipeline, h.ids.a, at) });
  h.notices.length = 0;
  h.view.conclude.bookWritten(h.view.path, Date.parse(at) + 1000); await h.settled();
  assert.equal((await h.note('a')).summary, 'Machines can seem to think.');
  assert.match(h.notices.map(String).join(' | '), /1 cards: .*taken away/);
});
test('its text was changed and no point of the reply can be used: the old points stay', async () => {
  let bad = null;
  const reply = prompt => ({ cards: cardsOf(prompt).map(c => ({ id: c.id, points: bad ? bad : SAID })) });
  const h = await built({ a: CHAPTER }, { reply });
  await h.view.conclude.wholeMapPoints(); h.asked[0].go(); await h.settled();
  const { summary } = await h.note('a');
  await h.repo.updateNote(h.node('a').path, { detail: `${STORY} One more thing happened.` });
  bad = says('It costs 12 dollars');
  await again(h);
  same([h.calls.length, (await h.note('a')).summary], [2, summary]);
  bad = [null];
  await h.view.conclude.points.run({ label: 'x', model: h.view.runAvailability.runChoice() }, 'again');
  same([h.calls.length, (await h.note('a')).summary], [3, summary], 'a list of what is no text says nothing');
});
test('its text was changed after: read again; the user wrote the points or the sentence: left alone', async () => {
  const h = await built({ a: CHAPTER });
  await h.view.conclude.wholeMapPoints(); h.asked[0].go(); await h.settled();
  await h.repo.updateNote(h.node('a').path, { detail: `${STORY} One more thing happened.` });
  await h.view.conclude.wholeMapPoints();
  assert.equal(h.asked.length, 2);
  await h.repo.updateNote(h.node('a').path, { summary: 'Mine.\n\n- My point', summaryTextHash: 'manual' });
  h.asked[1].go(); await h.settled();
  assert.equal((await h.note('a')).summary, 'Mine.\n\n- My point');
  await h.view.conclude.wholeMapPoints();
  assert.equal(h.asked.length, 2);
});

test('a card locked, or whose text changes while the AI reads, is left as it is', async () => {
  let open; const gate = new Promise(resolve => { open = resolve; });
  const h = await built({ a: CHAPTER, b: CHAPTER }, { reply: async prompt => { await gate; return answer(prompt); } });
  await h.app.vault.process(h.app.vault.getAbstractFileByPath(h.node('b').path), text => text.replace('---\n', '---\nai-locked: true\n'));
  await h.view.conclude.wholeMapPoints();
  assert.equal(h.asked[0].texts, 1);
  h.asked[0].go(); await until(() => h.calls.length === 1);
  await h.repo.updateNote(h.node('a').path, { detail: 'Written anew by the user meanwhile. It is short.' });
  open(); await h.settled();
  assert.equal((await h.note('a')).summary, 'Machines can seem to think.');
});

test('a book: finished in this run, its chapters get their points by themselves; finished before, nothing is read', async () => {
  const at = '2026-12-29T00:00:00.000Z';
  const { newBookPipeline } = load('core/book-pipeline/machine.ts');
  for (const [since, calls, on] of [[Date.parse(at) - 1000, 1, true], [Date.parse(at) + 1000, 0, true], [Date.parse(at) - 1000, 0, false]]) {
    const h = await built({ a: CHAPTER }, { on });
    const read = h.repo.readMap.bind(h.repo);
    h.repo.readMap = async path => ({ ...(await read(path)), bookPipeline: bookOf(newBookPipeline, h.ids.a, at) });
    h.view.conclude.bookWritten(h.view.path, since); await h.settled();
    same([h.calls.length, h.asked.length], [calls, 0], String(since));
  }
});
function bookOf(newBookPipeline, id, now) {
  return { ...plain(newBookPipeline({ runId: 'r', order: [id], now })), phase: 'done', status: 'running', phaseStartedAt: now };
}

test('the chat writes the points of a chapter another way: the sentence stays, they are still points of its text, and one undo brings the old ones back', async () => {
  const h = await built({ a: CHAPTER });
  await h.view.conclude.wholeMapPoints(); h.asked[0].go(); await h.settled();
  const { summary } = await h.note('a');
  const steps = 'Machines can seem to think.\n\n- First ask it to explain\n- Then ask what it never saw';
  h.control.reply = async () => ({ reply: 'Done', actions: [{ kind: 'update_summary', nodeId: h.ids.a, summary: steps }], rejected: [], remaining: '' });
  h.view.selection.selected = h.ids.a;
  await h.send('Turn the points of this card into steps'); await h.settled();
  const now = await h.note('a');
  same([now.summary, from.pointsFromText(now), from.withoutTextPoints(now)], [steps, 'now', 'Machines can seem to think.']);
  await h.view.historyTravel.travel(false);
  const back = await h.note('a');
  same([back.summary, from.pointsFromText(back)], [summary, 'now']);
});

test('a chapter whose points the user took out of the file gets none while its text is the same; written anew it is read again', async () => {
  const h = await built({ a: CHAPTER });
  await h.view.conclude.wholeMapPoints(); h.asked[0].go(); await h.settled();
  const file = h.app.vault.getAbstractFileByPath(h.node('a').path);
  await h.app.vault.process(file, text => text.replace(/^summary-text-hash:.*\n/m, '').replace(/(\n *(?:> )?- [^\n]+){4}/g, ''));
  same([/without understanding/.test((await h.note('a')).summary), !!(await h.note('a')).pointsFrom], [false, true]);
  await again(h);
  assert.equal(h.calls.length, 1);
  await h.repo.updateNote(h.node('a').path, { detail: `${STORY} Written anew.` });
  await again(h);
  assert.equal(h.calls.length, 2);
});

test('points someone wrote in place of those from the text are theirs, also on a card from before owners were kept', () => {
  const summary = 'S.\n\n- a\n- b\n- c', detail = STORY, pointsFrom = from.pointsFromMark(summary, STORY);
  assert.equal(summaryOwner({ title: 'T', summary, detail, pointsFrom }), 'unknown');
  assert.equal(summaryOwner({ title: 'T', summary: 'S.\n\n- a\n- mine\n- c', detail, pointsFrom }), 'user');
});

test('the book to read has the text itself: its points stay on the map, also in a translation', () => {
  const { withoutMapPoints } = load('experiences/sharing/share-ebook-format.ts', { obsidian });
  const summary = 'S.\n\n- a\n- b\n- c';
  const note = { summary, detail: STORY, pointsFrom: from.pointsFromMark(summary, STORY) };
  const nodes = ['x', 'y'].map(id => ({ id, parentId: null, title: id, summary, translations: { ja: { summary } } }));
  const out = withoutMapPoints({ nodes }, new Map([['x', note], ['y', { summary, detail: STORY }]])).nodes;
  same(out.map(n => [n.summary, n.translations.ja.summary]), [['S.', 'S.'], [summary, summary]]);
});

// A researched card shows sentences the AI did not write as points: of its preview, of its conclusion, or an older list. The owner opened such
// a card and asked why nothing there could be taken along (2026-12-30); until then every one of them was passed over as "has points".
const PREVIEW = 'In one trial of 40 people the effect was small (d=0.08).\n\nOther studies could not repeat it, so nobody is sure yet.';
const REPORT = '### Conclusion\n\nMachines can seem to think.\n\n- A trial of 40 people found d=0.08.\n- Studies disagree.\n\n### Why\n\nA fitting answer can come without understanding.';
const RESEARCHED = { ...ours('Machines can seem to think.'), detail: REPORT, aiDetail: 'rewrite', autoPreview: PREVIEW, status: 'completed' };
const choices = h => { const asked = []; h.view.conclude.askWhich = (offers, theirs) => asked.push({ offers, theirs }); return asked; };
const shown = note => plain(load('experiences/visual-map/levels/card-points.ts', { obsidian }).pointsOf(note.summary, note.preview, note.detail));

test('a researched card: its sentences give way to points when the user picks that; text and preview stay, one undo brings all back', async () => {
  const h = await built({ a: RESEARCHED, b: { ...RESEARCHED, autoPreview: undefined } });
  const which = choices(h), before = { a: await h.note('a'), b: await h.note('b') };
  assert.match(shown(before.a).join(' '), /d=0\.08/);
  await h.view.conclude.wholeMapPoints();
  same([h.calls.length, h.asked.length, which.length], [0, 0, 1]);
  const every = which[0].offers.at(-1);
  same([every.plan.cards, every.plan.old, which[0].theirs], [2, 2, 0]);
  every.go(); await h.settled();
  for (const key of ['a', 'b']) {
    const note = await h.note(key);
    assert.match(shown(note)[0], /Answer without understanding/, key);
    assert.doesNotMatch(shown(note).join(' '), /d=0\.08/, key);
    same([note.detail, note.title], [before[key].detail, before[key].title], key);
    assert.equal(from.pointsFromText(note), 'now');
  }
  same([(await h.note('a')).preview, (await h.note('a')).previewAutoHash], [before.a.preview, before.a.previewAutoHash]);
  await h.view.conclude.wholeMapPoints(); await h.settled();
  same([which.length, h.calls.length], [1, 1], 'pressed again: nothing left to do');
  await h.view.historyTravel.travel(false);
  for (const key of ['a', 'b']) same([(await h.note(key)).summary, (await h.note(key)).preview], [before[key].summary, before[key].preview], key);
});

test('points written anew are nothing new for the card above: it gets no mark that it is behind, also after undo and redo', async () => {
  const h = await built({ root: RESEARCHED, a: { ...RESEARCHED, ...ours('Machines can seem to think.\n\n- An older point\n- Another one') } });
  const which = choices(h), { hashOf, alignmentOf } = load('experiences/visual-map/tree-changes.ts', { obsidian });
  const parent = h.view.map.nodes.find(n => n.id === h.node('a').parentId);
  const held = async () => { const { alignedTo } = await h.repo.readNote(parent.path); const note = await h.note('a'); return alignedTo?.includes(`${h.node('a').id}:${hashOf(note)}`); };
  await h.repo.writeAlignedTo(parent.path, plain(alignmentOf([{ id: h.node('a').id, ...await h.note('a') }])));
  assert.equal(await held(), true);
  await h.view.conclude.wholeMapPoints(); which[0].offers.at(-1).go(); await h.settled();
  assert.match((await h.note('a')).summary, /Answer without understanding/);
  assert.equal(await held(), true, 'written');
  await h.view.historyTravel.travel(false);
  assert.match((await h.note('a')).summary, /An older point/);
  assert.equal(await held(), true, 'undone');
  await h.view.historyTravel.travel(true);
  assert.match((await h.note('a')).summary, /Answer without understanding/);
  assert.equal(await held(), true, 'redone');
});

test('only the selected cards, or only the cards without points: the others keep what they show', async () => {
  const h = await built({ a: RESEARCHED, b: RESEARCHED, root: CHAPTER });
  const which = choices(h), old = (await h.note('b')).summary;
  h.view.selection.setSelected(h.ids.a);
  await h.view.conclude.wholeMapPoints();
  same(which[0].offers.map(({ plan }) => [plan.cards, plan.old]), [[1, 1], [1, 0], [3, 2]]);
  which[0].offers[0].go(); await h.settled();
  same([!!(await h.note('a')).pointsFrom, (await h.note('b')).summary, !!(await h.note('root')).pointsFrom], [true, old, false]);
  h.view.selection.setSelected(null);
  await h.view.conclude.wholeMapPoints();
  which[1].offers[0].go(); await h.settled();
  same([(await h.note('b')).summary, !!(await h.note('root')).pointsFrom], [old, true]);
});

test('what the user wrote stays: a list, a preview, a conclusion of theirs, and a list nobody can tell the writer of; it is counted', async () => {
  const list = 'Machines can seem to think.\n\n- One old point\n- Another old point\n- A third one';
  const h = await built({ a: RESEARCHED, b: RESEARCHED, root: RESEARCHED });
  const file = key => h.app.vault.getAbstractFileByPath(h.node(key).path);
  await h.repo.updateNote(h.node('a').path, { summary: list, summaryTextHash: 'manual' });
  await h.repo.updateNote(h.node('b').path, { preview: 'My own words about it. They say a second thing.' });
  await h.repo.updateNote(h.node('root').path, { summary: list });
  assert.equal(summaryOwner(await h.note('root')), 'unknown');
  const before = await Promise.all(['a', 'b', 'root'].map(key => h.app.vault.read(file(key))));
  const plan = await h.view.conclude.points.plan('rewrite');
  same([plan.old, plan.theirs], [0, 3]);
  await h.view.conclude.points.run({ label: 'x', model: h.view.runAvailability.runChoice() }, 'rewrite'); await h.settled();
  same(await Promise.all(['a', 'b', 'root'].map(key => h.app.vault.read(file(key)))), before);
});

test('a list the AI wrote in a research gives way; without a text it stays, because its words stand nowhere else', async () => {
  const list = 'Machines can seem to think.\n\n- A trial of 40 people\n- Studies disagree\n- A third one';
  const h = await built({ a: { ...RESEARCHED, ...ours(list) }, b: ours(list) });
  const plan = await h.view.conclude.points.plan('rewrite');
  same([plan.old, plan.theirs], [1, 0]);
  await h.view.conclude.points.run({ label: 'x', model: h.view.runAvailability.runChoice() }, 'rewrite'); await h.settled();
  assert.match((await h.note('a')).summary, /^Machines can seem to think\.\n\n- \*\*Answer without/);
  assert.equal((await h.note('b')).summary, list);
});

test('a preview of an older version without a record keeps every word; a card with only a preview is read from that and is not called unchecked', async () => {
  const h = await built({ a: RESEARCHED, b: { ...ours('Machines can seem to think.'), autoPreview: PREVIEW } });
  await h.app.vault.process(h.app.vault.getAbstractFileByPath(h.node('a').path), text => text.replace(/^preview-auto-hash:.*\n/m, ''));
  const before = await h.note('a');
  await h.view.conclude.points.run({ label: 'x', model: h.view.runAvailability.runChoice() }, 'rewrite'); await h.settled();
  const [a, b] = [await h.note('a'), await h.note('b')];
  same([!!a.pointsFrom, a.preview], [true, before.preview]);
  same([!!b.pointsFrom, b.preview, load('core/unchecked-points.ts').hasUncheckedPoints(b)], [true, PREVIEW, false]);
  assert.ok(cardsOf(h.calls[0]).some(card => card.text.includes('Other studies could not repeat it')));
});

test('nobody pressed: the steps behind a new map never take the place of what a card shows; a book just written does, for its chapters', async () => {
  const h = await built({ a: RESEARCHED });
  for (const scope of ['new', 'again', 'all']) await h.view.conclude.points.run({ only: new Set([h.ids.a]), label: 'x', model: h.view.runAvailability.runChoice() }, scope);
  same([h.calls.length, (await h.note('a')).summary], [0, 'Machines can seem to think.']);
  await h.view.conclude.points.run({ only: new Set([h.ids.a]), label: 'x', model: h.view.runAvailability.runChoice() }, 'texts');
  assert.match(shown(await h.note('a'))[0], /Answer without understanding/);
});

const rewrite = async h => { const { error } = await h.view.conclude.points.run({ label: 'x', model: h.view.runAvailability.runChoice() }, 'rewrite'); assert.equal(error, undefined); await h.settled(); };
test('the user wrote only the sentence: it stays word for word and theirs, and the points of the AI under it are written and later read again', async () => {
  const h = await built({ a: RESEARCHED });
  await h.repo.updateNote(h.node('a').path, { summary: 'My own sentence.', summaryTextHash: 'manual' });
  const was = await h.note('a');
  same((({ old, theirs }) => [old, theirs])(await h.view.conclude.points.plan('rewrite')), [1, 0]);
  await rewrite(h);
  const now = await h.note('a');
  same([now.summary.split('\n')[0], summaryOwner(now), from.pointsFromText(now), now.detail, now.preview], ['My own sentence.', 'user', 'now', was.detail, was.preview]);
  assert.match(shown(now)[0], /Answer without understanding/);
  same((await h.view.conclude.points.plan('rewrite')).theirs, 0, 'those points are not called the user\'s');
  await h.repo.updateNote(h.node('a').path, { detail: `${REPORT} More.` });
  same((await h.view.conclude.points.plan('all')).cards, 1);
  await h.view.historyTravel.travel(false);
});

test('a card that came with a text and no sentence, as from an outline: it gets both, and one undo takes both back', async () => {
  const sentence = 'A machine can answer well and understand nothing.';
  const h = await built({ a: { detail: STORY } }, { reply: prompt => ({ cards: cardsOf(prompt).map(c => ({ id: c.id, now: c.now ? 'Not asked for.' : sentence, points: SAID })) }) });
  const was = await h.note('a');
  assert.equal(summaryOwner(was), 'none');
  await rewrite(h);
  const now = await h.note('a');
  same([cardsOf(h.calls[0])[0].now, now.summary, summaryOwner(now), now.detail], ['', `${sentence}\n\n${LINES.map(p => `- ${p}`).join('\n')}`, 'ai', was.detail]);
  await h.view.historyTravel.travel(false);
  same([(await h.note('a')).summary, summaryOwner(await h.note('a'))], [was.summary, 'none']);
  const bad = await built({ a: { detail: STORY } }, { reply: prompt => ({ cards: cardsOf(prompt).map(c => ({ id: c.id, now: 'It costs 12 dollars.', points: SAID })) }) });
  await rewrite(bad);
  assert.equal(summaryOwner(await bad.note('a')), 'none', 'a sentence with a number the text does not have is not used');
});

test('the chat changes the sentence and copies the points the user wrote: they stay the points of the user, and no research or 「補上」 takes them', async () => {
  const mine = 'Mine.\n\n- One of mine\n- Two of mine';
  const h = await built({ a: { ...RESEARCHED, summary: mine, summaryTextHash: 'manual' } });
  const { pointsAreTheirs } = load('core/card-points-reply.ts');
  const { standingOf } = load('experiences/visual-map/quick-points.ts', { obsidian });
  const tell = async summary => {
    h.control.reply = async () => ({ reply: 'Done', actions: [{ kind: 'update_summary', nodeId: h.ids.a, summary }], rejected: [], remaining: '' });
    h.view.selection.selected = h.ids.a;
    await h.send('Change the summary of this card'); await h.settled();
    return h.note('a');
  };
  let now = await tell('Shorter.\n\n- One of mine\n- Two of mine');
  same([now.summary, pointsAreTheirs(now), standingOf(now)], ['Shorter.\n\n- One of mine\n- Two of mine', true, 'theirs']);
  now = await tell('Shorter.\n\n- Written by the AI\n- Another of the AI');
  // What the user had written goes into the text, so that text is another one now.
  same([pointsAreTheirs(now), from.pointsFromText(now), /One of mine/.test(now.detail)], [false, 'before', true], 'all of them asked anew: the words of the user are kept in the text');
});

test('every way an AI writes the sentence of a card and copies the points the user wrote leaves them the points of the user: a plain write, 「照改」, an edit of the file', async () => {
  const mine = 'Mine.\n\n- One of mine\n- Two of mine', next = 'Shorter.\n\n- One of mine\n- Two of mine';
  const { pointsAreTheirs } = load('core/card-points-reply.ts');
  const { standingOf } = load('experiences/visual-map/quick-points.ts', { obsidian });
  const { keptKey } = load('experiences/visual-map/chat-action-writer.ts', { obsidian });
  const ways = {
    result: (h, path) => h.repo.updateNote(path, { summary: next, aiDetail: 'result' }),
    rewrite: (h, path) => h.repo.updateNote(path, { summary: next, aiDetail: 'rewrite' }),
    letGo: async h => {
      const seen = await h.note('a');
      assert.equal(await h.view.chatTurns.writer.letGo({ nodeId: h.ids.a, patch: { summary: next }, seen: keptKey(seen) }), true);
    },
    file: async (h, path) => {
      await h.app.vault.process(h.app.vault.getAbstractFileByPath(path), was => {
        assert.ok(was.includes('Mine.'));
        return h.repo.userWords.inEdit(path, was, was.replaceAll('Mine.', 'Shorter.'), { said: 'Make the sentence shorter' });
      });
    }
  };
  for (const [way, write] of Object.entries(ways)) for (const detail of ['', STORY]) {
    const h = await built({ a: { summary: mine, summaryTextHash: 'manual', ...(detail ? { detail } : {}) } });
    await write(h, h.node('a').path);
    const now = await h.note('a');
    // 「補上」 passes a card by that has nothing to do (null) and one whose points are the user's; it writes only 'old' and 'lacks'.
    same([now.summary, pointsAreTheirs(now), ['old', 'lacks'].includes(standingOf(now))], [next, true, false], `${way}, ${detail ? 'with' : 'without'} a text`);
  }
  const h = await built({ a: { ...ours(mine), detail: STORY } });
  await h.repo.updateNote(h.node('a').path, { summary: next, aiDetail: 'result' });
  assert.equal(summaryOwner(await h.note('a')), 'ai', 'points of the AI stay those of the AI');
});

test('the chat writes the points of a researched card anew: they take the place of what its preview or its conclusion showed, the rest stays, and one undo brings it back', async () => {
  const h = await built({ a: RESEARCHED, b: { ...RESEARCHED, autoPreview: undefined } });
  const steps = 'Machines can seem to think.\n\n- First ask it to explain\n- Then ask what it never saw';
  for (const key of ['a', 'b']) {
    const was = await h.note(key);
    h.control.reply = async () => ({ reply: 'Done', actions: [{ kind: 'update_summary', nodeId: h.ids[key], summary: steps }], rejected: [], remaining: '' });
    h.view.selection.selected = h.ids[key];
    await h.send('Write the points on the right of this card anew'); await h.settled();
    const now = await h.note(key);
    // A preview that only repeats the sentence follows it.
    same([now.summary, now.detail, now.preview], [steps, was.detail, key === 'a' ? was.preview : steps], key);
    same(shown(now), ['First ask it to explain', 'Then ask what it never saw'], key);
    assert.notDeepEqual(shown(was), shown(now));
    await h.view.historyTravel.travel(false);
    assert.equal((await h.note(key)).summary, was.summary);
    assert.deepEqual(shown(await h.note(key)), shown(was));
  }
});

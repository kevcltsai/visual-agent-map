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
  const used = points => [...core.textPointsOfReply(new Map([['c1', points]]), call).values()][0];
  same(used(SAID), LINES);
  same(used(SAID.slice(0, 1)), LINES.slice(0, 1));
  same(used([]), [], 'the AI says the text has none');
  same(used([...says('It took 73 years to build one'), ...SAID.slice(0, 2), { name: 'Output', says: 'The machine wrote 1950 words' }])?.at(-1), '**Output**: The machine wrote 1950 words');
  assert.equal(used(says('Machines can seem to think', 'It costs 12 dollars')), undefined);
});

test('a name that cannot stand on a card is left out and its sentence stays; two concepts with one name are one', () => {
  const [call] = core.textPointsCalls([target()]);
  const used = points => [...core.textPointsOfReply(new Map([['c1', points]]), call).values()][0];
  const { says: said } = SAID[0];
  for (const name of ['', 'x'.repeat(60), 'Rule of 73', 'See [[Private]]', 'Two\nlines', '!!']) same(used([{ name, says: said }]), [said], JSON.stringify(name));
  same(used([{ name: '**Blind spot**:', says: said }]), [`**Blind spot**: ${said}`], 'its own marks are not doubled');
  same(used([SAID[0], { ...SAID[1], name: SAID[0].name }]), LINES.slice(0, 1));
  const long = `A sentence of a concept may be as long as this one here, because ${'it must stand '.repeat(6)}alone`;
  same(used([{ name: 'Long', says: long }]), [`**Long**: ${long}`], 'as long as the prompt allows');
  const { parse } = load('core/steps/text-points/step.ts', { obsidian }).textPointsStep;
  same([...parse(JSON.stringify({ cards: [{ id: 'c1', points: [SAID[0], 'only words', { name: 'No sentence' }] }] }), { cards: [{ id: 'c1' }] }).values()], [[SAID[0]]]);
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
  const h = await built({ a: CHAPTER, b: { ...ours('Has its conclusion.'), detail: '## Conclusion\n\n- One thing.\n- Another thing.\n\n## More\n\nText. Text two. Text three. Text four.' } });
  await h.view.conclude.wholeMapPoints();
  same([h.asked.length, h.calls.length], [1, 0]);
  same([h.asked[0].cards, h.asked[0].texts, h.asked[0].calls], [1, 1, 1]);
  assert.ok(h.asked[0].tokens > 2000);
  h.asked[0].go(); await h.settled();
  assert.equal(h.calls.length, 1);
  assert.equal(cardsOf(h.calls[0]).length, 1, 'a card with a conclusion needs none');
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

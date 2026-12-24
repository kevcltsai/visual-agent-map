// 「AI 改寫整支，配合新位置」 in the map view: where it is offered, what one press sends and writes (the AI reply is faked), its one undo step,
// and taking one sentence back.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const dom = require('./support-dom.cjs');
const { harness, notices, MAP } = require('./support-research-plan.cjs');
const { load, obsidian } = require('./support.cjs');

const raw = (h, node) => h.contents.get(node.path);
const body = text => text.replace(/^updated:.*\n/m, '');
const sync = async h => { for (const node of h.view.map.nodes) h.view.notes.set(node.id, await h.repo.readNote(node.path, h.view.map)); };
const nodeOf = (h, card) => h.view.map.nodes.find(node => node.id === card.id);
const history = h => h.view.history.past;

/** Root (Trip, Company); Trip has Food, and Food has Budget. */
async function moved() {
  const h = await harness({ children: 2 });
  const doc = h.view.map;
  const make = async (title, parent) => {
    const node = await h.repo.createNote(title, 'gpt-6-luna', doc, MAP, 'workspace');
    node.parentId = parent.id;
    doc.nodes.push(node);
    return node;
  };
  const [trip, company] = h.kids;
  const food = await make('Food', trip), budget = await make('Budget', food);
  await h.repo.saveMap(MAP, doc);
  const texts = [[trip, 'A family trip.', ''], [company, 'A company event.', ''], [food, 'On the family trip, eat at the market.', 'Go before 11.'], [budget, 'The children eat for 300 a day.', 'It is 300 a day.']];
  for (const [node, summary, detail] of texts) await h.repo.updateNote(node.path, { status: 'completed', summary, detail });
  Object.assign(h, { trip, company, food, budget });
  h.view.contentEl = dom.element('div');
  h.view.cardContext.readMapSourceGroups = async () => [];
  h.backups = [];
  h.view.noteRecord.bookBackupNote = async file => { h.backups.push(file); return { ok: true, path: `backup/${file}` }; };
  h.view.noteRecord.writebackHooks = () => ({ readRaw: async file => h.contents.get(file) });
  h.view.plugin.saveSettings = async () => {};
  h.requests = [];
  h.reply = () => [{ id: food.id, old: 'On the family trip, eat at the market.', new: 'For the company event, eat at the market.', why: 'It is under the company event now.' }];
  h.view.plugin.topicRuns.proof.refit = async (request, signal) => { h.requests.push(request); return h.reply(request, signal); };
  await sync(h);
  h.move = async () => { await h.view.topicMove.moveBranches([nodeOf(h, food)], nodeOf(h, company)); await sync(h); };
  h.offered = card => h.view.treeProof.refit.offered(nodeOf(h, card));
  h.press = async card => {
    h.view.cardActionContext(nodeOf(h, card)).host.refit(nodeOf(h, card));
    for (let i = 0; i < 200 && h.view.treeProof.proofRuns.anyRunning; i++) await new Promise(resolve => setTimeout(resolve, 5));
    await new Promise(resolve => setTimeout(resolve, 5));
  };
  return h;
}

test('offered: only on the card that was moved under another one, and gone when the move is undone or taken back', async () => {
  const h = await moved();
  for (const card of [h.trip, h.company, h.food, h.budget]) assert.equal(h.offered(card), false);
  await h.move();
  assert.equal(h.offered(h.food), true);
  for (const card of [h.trip, h.company, h.budget]) assert.equal(h.offered(card), false, 'nothing above them changed by their own move');
  assert.equal(h.requests.length, 0, 'moving asks no AI');
  await h.view.topicMove.moveBranches([nodeOf(h, h.food)], nodeOf(h, h.trip));
  assert.equal(h.offered(h.food), false, 'back home');
  await h.move();
  assert.equal(h.offered(h.food), true);
});

test('toolbar and right-click: the button is there after a move, the menu row for every card under another; the offer can be put away and brought back', async () => {
  const h = await moved();
  const { actionsFor } = load('experiences/visual-map/card-actions.ts', { obsidian });
  const has = (surface, card) => actionsFor(surface, h.view.cardActionContext(nodeOf(h, card))).some(({ action }) => action.id === 'refit');
  assert.equal(has('toolbar', h.food), false);
  assert.equal(has('context', h.food), true);
  assert.equal(has('context', h.root), false, 'nothing above it');
  await h.move();
  assert.equal(has('toolbar', h.food), true);
  const rows = card => {
    const list = [];
    h.view.treeProof.refit.addOfferRow({ addItem: build => { const item = { setTitle: title => { item.title = title; return item; }, setIcon: () => item, onClick: run => { item.run = run; return item; } }; build(item); list.push(item); } }, nodeOf(h, card));
    return list;
  };
  assert.equal(rows(h.trip).length, 0);
  rows(h.food)[0].run();
  assert.equal(has('toolbar', h.food), false);
  assert.equal(has('context', h.food), true, 'the right-click row stays');
  rows(h.food)[0].run();
  assert.equal(has('toolbar', h.food), true);
});

test('one press: the whole branch with its new and old place is sent once, only the changed card is written, and one undo gives it back', async () => {
  const h = await moved();
  await h.move();
  const before = new Map([h.trip, h.company, h.food, h.budget].map(card => [card.id, raw(h, card)]));
  const steps = history(h).length, said = notices.length;
  await h.press(h.food);
  assert.equal(h.requests.length, 1);
  const [{ place, cards }] = h.requests;
  assert.deepEqual(Array.from(cards, card => [card.title, card.parentId]), [['Food', null], ['Budget', h.food.id]]);
  assert.equal(place.now.at(-1).summary, 'A company event.');
  assert.deepEqual(place.before.at(-1), h.view.notes.get(h.trip.id).title);
  assert.match(raw(h, h.food), /For the company event, eat at the market\./);
  for (const card of [h.trip, h.company, h.budget]) assert.equal(raw(h, card), before.get(card.id));
  assert.deepEqual(h.backups, [h.food.path]);
  assert.equal(history(h).length, steps + 1);
  assert.equal(h.offered(h.food), false, 'done: the offer goes');
  assert.match(notices.slice(said).join(' '), /Rewritten to fit “Kid2”\. Cards changed: 1\./);
  await history(h).at(-1).undo();
  assert.equal(body(raw(h, h.food)), body(before.get(h.food.id)));
  assert.equal(h.offered(h.food), true, 'the old texts are back, so is the offer');
  await history(h).at(-1).redo();
  assert.equal(h.offered(h.food), false);
});

test('a card that built on the old wording gets no 受影響 mark from the new one', async () => {
  const h = await moved();
  await h.move();
  await h.view.treeAlignment.markAligned([h.company.id, h.food.id]);
  await sync(h);
  h.view.treeAlignment.treeChangeCache = null;
  assert.equal(h.view.treeAlignment.treeChanges().changed.size, 0);
  await h.press(h.food);
  await sync(h);
  h.view.treeAlignment.treeChangeCache = null;
  assert.equal(h.view.treeAlignment.treeChanges().affected.size, 0);
});

test('nothing to change says so and leaves no step; a failed call keeps the offer; a locked card is never written', async () => {
  const h = await moved();
  await h.move();
  const steps = history(h).length;
  h.reply = () => { throw new Error('no answer'); };
  await h.press(h.food);
  assert.equal(h.offered(h.food), true);
  assert.match(notices.at(-1), /could not be rewritten/);
  h.reply = () => [];
  await h.press(h.food);
  assert.match(notices.at(-1), /already fits “Kid2”/);
  assert.equal(h.offered(h.food), false);
  assert.equal(history(h).length, steps);
  await h.repo.writeAiLocked(h.food.path, true);
  await sync(h);
  const kept = raw(h, h.food);
  h.reply = () => [{ id: h.food.id, old: 'On the family trip, eat at the market.', new: 'Elsewhere, eat at the market.', why: '' }];
  await h.press(h.food);
  assert.equal(raw(h, h.food), kept);
});

test('a text the user changes while AI thinks is not written over', async () => {
  const h = await moved();
  await h.move();
  h.reply = async () => {
    await h.repo.updateNote(h.food.path, { summary: 'My own words.' });
    return [{ id: h.food.id, old: 'On the family trip, eat at the market.', new: 'For the company event, eat at the market.', why: '' }];
  };
  await h.press(h.food);
  assert.match(raw(h, h.food), /My own words\./);
  assert.doesNotMatch(raw(h, h.food), /company event/);
});

test('the move undone while AI thinks: the sentences for the place it left are not written', async () => {
  const h = await moved();
  await h.move();
  const kept = raw(h, h.food), { reply } = h;
  h.reply = async () => {
    await h.view.topicMove.moveBranches([nodeOf(h, h.food)], nodeOf(h, h.trip));
    return reply();
  };
  await h.press(h.food);
  assert.equal(body(raw(h, h.food)), body(kept));
  assert.match(notices.at(-1), /Stopped\. No card was changed\./);
});

test('one sentence can be taken back and put in again, each its own undo step; a card edited since refuses', async () => {
  const h = await moved();
  await h.move();
  await h.press(h.food);
  const { refit } = h.view.treeProof;
  const [edit] = h.reply();
  const steps = history(h).length;
  assert.equal(await refit.setOne(h.view.map, h.food.id, edit, false), true);
  assert.match(raw(h, h.food), /On the family trip/);
  assert.equal(await refit.setOne(h.view.map, h.food.id, edit, true), true);
  assert.match(raw(h, h.food), /For the company event/);
  assert.equal(history(h).length, steps + 2);
  await h.repo.updateNote(h.food.path, { summary: 'My own words.' });
  assert.equal(await refit.setOne(h.view.map, h.food.id, edit, false), false);
  assert.match(raw(h, h.food), /My own words\./);
});

test('what the reply may change: wording only', () => {
  const { applyRefit, refitStep } = load('core/steps/branch-refit/step.ts', { obsidian });
  const note = { summary: 'Rent is 12 for the trip.', detail: 'It holds for the trip.\n\nSee [the list](https://a.example) for the trip.\nCounted twice. Counted twice.' };
  const change = (old, next) => applyRefit(note, { old, new: next });
  assert.equal(change('It holds for the trip.', 'It holds for the event.').detail.split('\n')[0], 'It holds for the event.');
  assert.equal(change('Rent is 12 for the trip.', 'Rent is 12 for the event.').summary, 'Rent is 12 for the event.');
  assert.equal(change('Rent is 12 for the trip.', 'Rent is 14 for the event.'), null, 'another number');
  assert.equal(change('See [the list](https://a.example) for the trip.', 'See [the list](https://a.example) for the event.'), null, 'a sentence with a source');
  assert.equal(change('Counted twice.', 'Counted once.'), null, 'not there exactly once');
  assert.equal(change('It holds for the trip.', ''), null);
  const zh = (old, next) => applyRefit({ summary: old, detail: '' }, { old, new: next });
  assert.ok(zh('帶長輩和小孩，餐廳要坐得久。', '同事一起吃，餐廳要坐得久。'), 'an everyday word with a numeral in it is no amount');
  assert.equal(zh('帶長輩和小孩，餐廳要坐得久。', '同事五成吃素，餐廳要坐得久。'), null, 'an amount it did not have');
  assert.equal(zh('全家五成吃素。', '同事有人吃素。'), null, 'an amount that goes');
  const card = { id: 'x', title: 'X', parentId: null, summary: 'S', detail: '', locked: false };
  assert.deepEqual(Array.from(refitStep.parse('{"edits":[{"card":"n1","old":"a","new":"b","why":"c"},{"card":"n9","old":"a","new":"b","why":"c"}]}', { cards: [card] }), edit => edit.id), ['x']);
});

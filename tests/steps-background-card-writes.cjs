'use strict';
// What is written into the cards behind a finished map (background-card-writes.ts), with a made-up map and writer: no view, no AI.
// Stop, a closed map, a chat at work, cards that changed, the count, and which undo step takes it back.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, plain } = require('./support.cjs');

const { BackgroundCardWrites } = load('experiences/visual-map/background-card-writes.ts', {}, { setInterval, clearInterval });
const { History } = load('map-history.ts');
const same = (actual, expected, message) => assert.deepEqual(plain(actual), expected, message);
const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));
const until = async ready => { for (const end = Date.now() + 4000; !ready();) { if (Date.now() > end) throw new Error('condition not reached'); await tick(2); } };
const gate = () => { let open; const wait = new Promise(resolve => { open = resolve; }); return { wait, open }; };

/** A map with these cards (their text is their id), and a source whose calls each write `!` behind the cards they name. */
function made(calls, { atOnce = 1, ids = ['a', 'b', 'c', 'd'] } = {}) {
  const text = new Map(ids.map(id => [id, id])), log = [], state = { open: true, chat: false, sent: 0, busy: [] };
  const map = { nodes: ids.map(id => ({ id, parentId: null, path: id })) };
  const history = new History();
  let queue = Promise.resolve();
  const host = {
    map: () => map, history: () => history, captureSession: () => () => state.open, chatBusy: () => state.chat,
    mutate: work => (queue = queue.then(work, work)),
    freshNotesOf: async wanted => new Map(wanted.map(id => [id, { summary: text.get(id) }])),
    write: async ({ node, read, patch: ask, stopped, sink }) => {
      const patch = ask({ summary: text.get(node.id) }); assert.equal(typeof read.summary, 'string');
      if (!patch) return { answer: 'refused' };
      const made = text.get(node.id);
      await state.before?.(node.id);
      if (state.refuse?.[node.id]) return state.refuse[node.id];
      if (stopped()) return { answer: 'stopped' };
      if (text.get(node.id) !== made) return { answer: 'edited' };
      const was = text.get(node.id); text.set(node.id, patch.summary); log.push(node.id);
      sink({ undo: async () => void text.set(node.id, was), redo: async () => void text.set(node.id, patch.summary) });
      return { answer: 'written' };
    },
    updateHistoryButtons() {}, drawnOnce: work => work(), runningChanged: () => state.busy.push(runner.busy)
  };
  const write = (id, more = {}) => ({ id, patch: (_node, { notes }) => (notes.get(id).summary === id ? { summary: `${id}!` } : null), ...more });
  const source = { atOnce, calls: async () => { const left = [...calls]; return () => { const call = left.shift(); return call ? async signal => { state.sent++; return call({ signal, write }); } : null; }; } };
  const runner = new BackgroundCardWrites(host, source);
  const run = (more = {}) => runner.run({ model: {}, label: 'Points', ...more });
  return { state, text, map, history, runner, run, log, words: () => [...text.values()].join(' ') };
}
const one = id => async ({ write }) => [write(id)];

test('Stop ends the call under way, sends no other, and keeps what is written', async () => {
  let ended = false;
  const h = made([one('a'), ({ signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => { ended = true; reject(new Error('stopped')); })), one('c')]);
  const run = h.run();
  await until(() => h.state.sent === 2);
  assert.equal(h.runner.busy, true); h.runner.stop();
  same(await run, { written: 1, cleared: 0, stopped: true });
  same([ended, h.words(), h.state.sent, h.runner.busy, h.state.busy], [true, 'a! b c d', 2, false, [true, false]]);
});

test('Stop between two cards of one answer: the first stays written, the second is left', async () => {
  const h = made([async ({ write }) => [write('a', { written: () => h.runner.stop() }), write('b')]]);
  same(await h.run(), { written: 1, cleared: 0, stopped: true });
  assert.equal(h.words(), 'a! b c d');
});

test('the map is closed while the AI answers: the call ends and nothing is written; a run that waited is not begun', async () => {
  let signal;
  const h = made([options => { signal = options.signal; return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('stopped')))); }]);
  const first = h.run(), second = h.run();
  await until(() => signal);
  h.state.open = false;
  same(await first, { written: 0, cleared: 0, stopped: true }); same(await second, { written: 0 });
  same([signal.aborted, h.words(), h.state.sent, h.state.busy], [true, 'a b c d', 1, [true]]);
  assert.equal(h.history.undoEntry, undefined);
});

test('the chat is at work: the answer waits for it, also when the chat begins while the write waits for its turn', async () => {
  const h = made([one('a')]);
  h.state.chat = true;
  const run = h.run(); await tick(50);
  assert.equal(h.words(), 'a b c d'); h.state.chat = false;
  same(await run, { written: 1, cleared: 0 });
  const late = made([one('a')]), answer = gate(), { mutate } = late.runner.host; let asked = 0;
  late.runner.host.mutate = async work => { if (!asked++) { late.state.chat = true; setTimeout(answer.open); } return mutate(work); };
  const other = late.run(); await answer.wait; await tick(20);
  same([late.words(), asked], ['a b c d', 1]); late.state.chat = false;
  same([await other, asked, late.words()], [{ written: 1, cleared: 0 }, 2, 'a! b c d']);
});

test('with the reply that made the cards: one undo takes both; after another step it is a step of its own', async () => {
  for (const between of ['nothing', 'a step', 'an edit elsewhere']) {
    const h = made([one('a'), one('b')]), joined = [];
    const entry = { undo: async () => {}, redo: async () => {} };
    h.history.push(entry);
    if (between === 'a step') h.history.push({ undo: async () => {}, redo: async () => {} });
    await h.run({ replyStep: { entry, absorb: async step => void joined.push(step), intact: async () => between !== 'an edit elsewhere' } });
    assert.equal(h.words(), 'a! b! c d');
    if (between === 'nothing') { same([joined.length, h.history.undoEntry === entry], [2, true]); for (const step of joined) await step.undo(); }
    else { same([joined.length, h.history.undoEntry.label], [0, 'Points'], between); await h.history.undoEntry.undo(); }
    assert.equal(h.words(), 'a b c d', between);
  }
});

test('its calls are one undo step, and another step in between ends it', async () => {
  const push = h => h.history.push({ undo: async () => {}, redo: async () => {} });
  const h = made([one('a'), one('b'), async ({ write }) => { push(h); return [write('c')]; }, one('d')]);
  await h.run();
  await h.history.undoEntry.undo();
  assert.equal(h.words(), 'a! b! c d');
  await h.history.undoEntry.redo();
  assert.equal(h.words(), 'a! b! c! d!');
});

test('a card that changed, was deleted or was refused is passed over; the count is of cards written, those that only lost something apart', async () => {
  const h = made([async ({ write }) => [write('a'), write('gone'), write('b'), write('c', { clears: true }), write('d')]]);
  h.state.refuse = { b: { answer: 'locked' } }; h.state.before = async id => { if (id === 'c') h.text.set('d', 'typed'); };
  same(await h.run(), { written: 1, cleared: 1 });
  assert.equal(h.words(), 'a! b c! typed');
});

test('a call that fails: those under way are used and counted, no other is sent, and the failure is told', async () => {
  const slow = gate();
  const h = made([async () => { throw new Error('no answer'); }, async ({ write }) => { await slow.wait; return [write('b')]; }, one('c')], { atOnce: 2 });
  const run = h.run(); await tick(20); slow.open();
  const { error, ...rest } = await run;
  same([error.message.replace('Error: ', ''), rest, h.words(), h.state.sent], ['no answer', { written: 1, cleared: 0 }, 'a b! c d', 2]);
});

test('a write that fails half-way: what was written before it still has its undo', async () => {
  const h = made([async ({ write }) => [write('a'), write('b')]]);
  h.state.before = async id => { if (id === 'b') throw new Error('disk'); };
  const { error, written } = await h.run();
  same([error.message.replace('Error: ', ''), written, h.words()], ['disk', 1, 'a! b c d']);
  await h.history.undoEntry.undo(); assert.equal(h.words(), 'a b c d');
});

test('typed in at the very write: the words stay; a card that still is the one the AI read is written after another look', async () => {
  const h = made([async ({ write }) => [write('a'), write('b', { patch: (_node, { notes }) => ({ summary: `${notes.get('b').summary}!` }) }), write('c')]]);
  const looks = [];
  h.state.before = async id => { looks.push(id); if (looks.length < 3) h.text.set(id, `${id} typed`); };
  same(await h.run(), { written: 2, cleared: 0 });
  same([h.words(), looks], ['a typed b typed! c! d', ['a', 'b', 'b', 'c']]);
  const always = made([one('a')]); let tries = 0;
  always.state.refuse = { get a() { tries++; return { answer: 'edited' }; } };
  same([await always.run(), always.words()], [{ written: 0, cleared: 0 }, 'a b c d']); assert.ok(tries <= 6, 'it is given up');
});

test('Stop at the very write: that card is left; a note that cannot be read is a failure', async () => {
  const h = made([one('a')]); h.state.before = async () => h.runner.stop();
  same([await h.run(), h.words()], [{ written: 0, cleared: 0, stopped: true }, 'a b c d']);
  const gone = made([one('a')]); gone.state.refuse = { a: { answer: 'gone', error: new Error('no file') } };
  assert.match(String((await gone.run()).error), /no file/);
});

test('a second run waits for the first', async () => {
  const answer = gate(), h = made([async ({ write }) => { await answer.wait; return [write('a')]; }]);
  const first = h.run(), second = h.run(); await tick(20);
  assert.equal(h.state.sent, 1); answer.open();
  same([(await first).written, (await second).written, h.state.sent], [1, 0, 2], 'the second finds the card written');
});

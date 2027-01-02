'use strict';
// How far a run over many cards says it is (cards-progress.ts): the count, when the seconds start anew, and that waiting for the chat is
// not called stuck. The bar itself on a real map: vam-ai-team research/2026-12-31-ai-progress/routes.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const { CardsProgress, RunClock } = load('experiences/visual-map/cards-progress.ts');
const dom = require('./support-dom.cjs');
const { ChatStageLine } = load('experiences/visual-map/chat-stage-line.ts');

const after = (run, seconds) => run.words(Date.now() + seconds * 1000);

test('reading, then the count; only a finished group starts the seconds anew', () => {
  let drawn = 0;
  const run = new CardsProgress(() => drawn++);
  assert.equal(after(run, 130), 'Reading the cards, 130 s so far');
  run.asks(60, 8);
  assert.equal(after(run, 12), '0 of 60 cards done. Just started, 12 s so far');
  run.startedAt -= 30_000;
  run.finished(8);
  assert.equal(after(run, 4), '8 of 60 cards done. Last progress 4 s ago');
  run.finished(0);
  assert.equal(after(run, 119), '8 of 60 cards done. Last progress 119 s ago');
  assert.equal(after(run, 120), '8 of 60 cards done. Nothing for 2 min. It may be stuck.');
  assert.equal(after(run, 185), '8 of 60 cards done. Nothing for 3 min. It may be stuck.');
  assert.equal(drawn, 2);
});

test('one group only: a long silence is slow, not stuck', () => {
  const run = new CardsProgress(() => {});
  run.asks(6, 1);
  assert.equal(after(run, 125), '0 of 6 cards done. Responding slowly, still waiting');
});

test('an answer that waits for the chat says so, however long; it is written when the chat is done', async () => {
  const run = new CardsProgress(() => {});
  run.asks(60, 8);
  let busy = true, tries = 0;
  // The chat begins again just before the first turn to write.
  const saved = run.afterChat(() => busy, () => true, async () => (++tries === 1 ? null : 4));
  assert.equal(after(run, 125), '0 of 60 cards done. Waiting for the AI chat to finish before writing to the cards');
  busy = false;
  assert.equal(await saved, 4);
  assert.equal(tries, 2);
  assert.match(after(run, 3), /Just started/);
});

test('a run that is stopped while it waits writes nothing', async () => {
  const run = new CardsProgress(() => {});
  let alive = true;
  const saved = run.afterChat(() => true, () => alive, async () => assert.fail('written after Stop'));
  alive = false;
  assert.equal(await saved, null);
});

test('the seconds are rounded: cut off, one of them would stand for almost two on a line drawn once a second', () => {
  const run = new CardsProgress(() => {});
  run.asks(60, 8); run.finished(4);
  const at = ms => Number(/(\d+) s ago/.exec(run.words(run.movedAt + ms))[1]);
  assert.deepEqual([0, 400, 600, 1400, 1600].map(at), [0, 0, 1, 1, 2]);
});

test('a run with words of its own: the time since it began, and what a long silence means for its kind', () => {
  const at = (clock, seconds, how = 'words') => clock[how](clock.startedAt + seconds * 1000);
  const groups = new RunClock('groups');
  assert.deepEqual([at(groups, 0), at(groups, 83), at(groups, 119)], ['0:00', '1:23', '1:59']);
  assert.equal(at(groups, 185), 'Nothing for 3 min. It may be stuck.');
  assert.equal(at(groups, 185, 'brief'), 'May be stuck');
  // A result: the time goes on from the start, it does not begin anew.
  groups.movedAt += 180_000;
  assert.equal(at(groups, 185), '3:05');
  // One call only says nothing in between, so nobody can know that it is stuck.
  const group = new RunClock('group');
  assert.equal(at(group, 125), 'Responding slowly, still waiting');
  assert.equal(at(group, 125, 'brief'), 'Responding slowly, still waiting');
  assert.equal(at(new RunClock('one'), 125), '2:05 · Responding slowly, still waiting');
});

test('a run that only a notice tells of: its words follow the count, its time stays, and it has a Stop', () => {
  const timers = [], shown = [];
  class Notice {
    constructor(message, timeout) { Object.assign(this, { timeout, gone: false }); this.containerEl = dom.element('div'); this.containerEl.appendChild(message); shown.push(this); }
    hide() { this.gone = true; }
  }
  const window = { createFragment: dom.createFragment, setInterval: run => timers.push(run), clearInterval() {} };
  const { runningNotice } = load('ui/background-run.ts', { obsidian: { Notice } }, window);
  const { showRunTime } = load('experiences/visual-map/run-line.ts', {}, window);
  const clock = new RunClock('one');
  let stopped = 0;
  const notice = runningNotice('Tea: Checking', { label: 'Stop', open: () => stopped++ }, line => showRunTime(line, clock));
  const [{ containerEl, timeout }] = shown;
  const words = () => dom.find(containerEl, item => item.cls?.includes('vam-background-notice-text')).children.map(item => dom.texts(item).join(''));
  assert.equal(timeout, 0, 'it does not go by itself');
  assert.deepEqual(words(), ['Tea: Checking', ' · 0:00']);
  notice.say('Tea: Checking, 1 of 4');
  assert.deepEqual(words(), ['Tea: Checking, 1 of 4', ' · 0:00']);
  dom.find(containerEl, item => item.tag === 'button').click();
  assert.deepEqual([stopped, shown[0].gone], [1, true]);
});

test('a run with a line of its own says how long ago something came back', () => {
  const run = new RunClock('groups');
  const at = seconds => run.since(run.movedAt + seconds * 1000);
  assert.deepEqual([at(12), at(125)], ['Just started, 12 s so far', 'Nothing for 2 min. It may be stuck.']);
  run.moved();
  assert.deepEqual([at(4), at(125)], ['Last progress 4 s ago', 'Nothing for 2 min. It may be stuck.']);
  const one = new RunClock('group');
  assert.equal(one.since(one.startedAt + 125_000), 'Responding slowly, still waiting');
});

test('the work of a card in the chat: two minutes without a new word say that it is slow, with nothing to press', () => {
  let now = 0, reply = '';
  const line = new ChatStageLine({ stage: () => ({ kind: 'waiting', since: 0 }), reply: () => reply, now: () => now, resent() {} });
  const box = dom.element('div');
  line.begin('');
  line.els = { box, label: box.createSpan(), elapsed: box.createSpan(), slow: null };
  const at = seconds => { now = seconds * 1000; line.tick(); return dom.findAll(box, item => item.cls?.includes('progress-slow-text')).map(item => item.text); };
  assert.deepEqual([at(1), at(125)], [[], []], 'a question of the chat itself has its own notice');
  line.say(() => null);
  assert.deepEqual([at(126), at(240)], [[], []]);
  assert.deepEqual(at(250), ['Responding slowly, still waiting']);
  assert.equal(dom.findAll(box, item => item.tag === 'button').length, 0);
  reply = 'Step 2 of 3';
  assert.deepEqual([at(251), at(365)], [[], []], 'the next step: something came back');
  assert.equal(at(372).length, 1);
});

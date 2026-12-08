// MapChatChainRunner (C2): the chain's run on fake ports, a fake panel and a fake window timer. No UI, no vault, no AI.
const { test } = require('node:test');
const strict = require('node:assert/strict');
// The runner is loaded in its own vm realm: compare by value across realms.
const plain = value => JSON.parse(JSON.stringify(value));
const assert = Object.assign(Object.create(strict), { deepEqual: (a, b, m) => strict.deepEqual(plain(a), plain(b), m) });
const { load } = require('./support-replay.cjs');
const S = require('./support.cjs');

// One shared fake of the vm global `window`: the module calls window.setTimeout / clearTimeout, which land here.
const clock = { timers: [] };
const fakeWindow = {
  setTimeout: (fn, ms) => { clock.timers.push({ fn, ms, cleared: false, fired: false }); return clock.timers.length; },
  clearTimeout: id => { if (clock.timers[id - 1]) clock.timers[id - 1].cleared = true; }
};
const { MapChatChainRunner } = load('experiences/visual-map/map-chat-chain-run.ts', { obsidian: S.obsidian }, { window: fakeWindow });
const chain = load('core/map-chat-chain.ts');

const WAIT = 30 * 60 * 1000;
const ANCHOR = { path: 'Maps/A/Map.md', id: 'm1' };
const flush = () => new Promise(resolve => setImmediate(resolve));
const fire = index => { const timer = clock.timers[index]; if (timer && !timer.cleared) { timer.fired = true; timer.fn(); } };
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

function rig(options = {}) {
  clock.timers = [];
  const log = [];
  const panel = {
    isBusy: false, conversationId: 'c1', point: null, turns: new Set(),
    resumePoint() { return panel.point; },
    dropResume(point) { log.push(['dropResume', point]); if (panel.point === point) panel.point = null; },
    setChainWaiting(waiting, remaining) { log.push(['setChainWaiting', waiting && { ...waiting }, remaining]); },
    endChain(...args) { log.push(['endChain', ...args]); },
    offerResume(point) { log.push(['offerResume', point]); },
    hasTurn(turn) { return panel.turns.has(turn); },
    hasQueuedSteers() { return state.queued; },
    setFlowProgress(flow) { log.push(['setFlowProgress', flow]); },
    settleBookOffer() { log.push(['settleBookOffer']); }
  };
  const state = {
    panel, closed: false, applying: false, notesLoading: false, path: ANCHOR.path,
    map: { id: 'm1', aiMode: 'standard', nodes: [{ id: 'a' }, { id: 'b' }] }, selection: ['sel'], autoApply: false, diagrams: true,
    record: { event(kind, fields) { log.push(['event', kind, fields]); } }, queued: false, sends: [], stops: [], flushes: 0, ...options
  };
  const runner = new MapChatChainRunner({
    panel: () => state.panel, closed: () => state.closed, applying: () => state.applying, notesLoading: () => state.notesLoading,
    path: () => state.path, map: () => state.map, selectionIds: () => state.selection, autoApply: () => state.autoApply,
    researchBasis: () => ({ diagrams: state.diagrams, ...(state.researchBasis || {}) }), imageExists: id => (state.imageExists ? state.imageExists(id) : true), lastRecord: () => state.record, stopResearch: key => state.stops.push(key),
    flushSteers: send => { state.flushes++; log.push(['flushSteers', send]); },
    send: (...args) => { state.sends.push(args); log.push(['send', args.length]); },
    ...(options.ports || {})
  });
  return { runner, state, panel, log };
}
const ends = log => log.filter(entry => entry[0] === 'endChain');
const events = log => log.filter(entry => entry[0] === 'event');
const origin0 = (extra = {}) => ({ text: 'hi', chips: [], selectedIds: [], ...extra });
const newWork = (extra = {}) => ({
  controller: new AbortController(), research: [], researchTargets: 0, researchKeys: new Set(), created: [], expand: [],
  otherBackground: false, reads: new Set(), ...extra
});
const roundOf = (work, extra = {}) => ({
  result: { reply: '', actions: [], remaining: 'more' }, context: { selectedCount: 0 }, lines: [], work, anchor: { ...ANCHOR }, ...extra
});
/** A live chain of round 1 waiting for `n` expansions (none finished). */
function waiting(r, n = 1, extra = {}) {
  const run = r.runner.chainForRound(undefined, { ...ANCHOR }, 'do it');
  const gates = Array.from({ length: n }, () => deferred());
  const work = newWork({ expand: gates.map((gate, i) => ({ id: `x${i}`, title: `X${i}`, path: `n${i}.md`, done: gate.promise })), ...extra });
  run.work = work;
  r.runner.advanceChain(run, roundOf(work));
  return { run, gates, work };
}

test('wait timeout: the chain ends as wait_timeout after 30 minutes; stopResearch is never called', async () => {
  const r = rig();
  const { run } = waiting(r, 1, { researchKeys: new Set(['k1']) });
  assert.equal(run.state.phase, 'waiting');
  assert.equal(clock.timers.length, 1);
  assert.equal(clock.timers[0].ms, WAIT);
  fire(0);
  assert.equal(run.state.phase, 'ended');
  assert.equal(r.runner.current, null);
  assert.equal(run.timer, null);
  assert.deepEqual(r.state.stops, []);
  assert.equal(ends(r.log).length, 1);
  assert.equal(ends(r.log)[0][1], 'wait_timeout');
  assert.deepEqual(r.log.filter(e => e[0] === 'setChainWaiting').map(e => e[1] === null), [false, true]);
  assert.equal(events(r.log)[0][1], 'chain_end');
  assert.equal(events(r.log)[0][2].reason, 'wait_timeout');
  assert.equal(r.state.sends.length, 0);
});

test('auto-apply: each finished item re-arms the 30 minutes, so the timeout counts from the last one', async () => {
  const r = rig({ autoApply: true });
  const { run, gates } = waiting(r, 2);
  assert.equal(run.state.autoApply, true);
  gates[0].resolve({ status: 'succeeded', titles: [] });
  await flush();
  assert.equal(clock.timers.length, 2);
  assert.equal(clock.timers[0].cleared, true);
  assert.equal(clock.timers[1].cleared, false);
  assert.equal(clock.timers[1].ms, WAIT);
  fire(0);
  assert.equal(run.state.phase, 'waiting', 'the first timer is gone');
  fire(1);
  assert.equal(run.state.phase, 'ended');
  assert.equal(ends(r.log)[0][1], 'wait_timeout');
  assert.equal(ends(r.log)[0].length, 5, 'auto-apply tells the calls');
});

test('auto-apply reads the switch at each finished item (switched off meanwhile: no re-arm)', async () => {
  const r = rig({ autoApply: true });
  const { gates } = waiting(r, 2);
  r.state.autoApply = false;
  gates[0].resolve({ status: 'succeeded', titles: [] });
  await flush();
  assert.equal(clock.timers.length, 1);
  assert.equal(clock.timers[0].cleared, false);
});

test('not auto-apply: a finished item does not re-arm the timer', async () => {
  const r = rig();
  const { run, gates } = waiting(r, 2);
  gates[0].resolve({ status: 'succeeded', titles: [] });
  await flush();
  assert.equal(clock.timers.length, 1);
  assert.equal(clock.timers[0].cleared, false);
  assert.deepEqual(r.log.filter(e => e[0] === 'setChainWaiting').map(e => e[1] && e[1].settled), [0, 1]);
  fire(0);
  assert.equal(run.state.phase, 'ended');
  assert.equal(ends(r.log)[0][1], 'wait_timeout');
});

test('late results after the end do nothing and send no next round', async () => {
  const r = rig();
  const { run, gates } = waiting(r, 1);
  r.runner.interruptChain(run, 'stopped');
  const before = r.log.length;
  gates[0].resolve({ status: 'succeeded', titles: [] });
  await flush();
  fire(0);
  r.runner.settleChainWait(run, { expand: { succeeded: 1, failed: 0 } }, []);
  r.runner.advanceChain(run, roundOf(newWork()));
  assert.equal(r.log.length, before);
  assert.equal(r.state.sends.length, 0);
  assert.equal(ends(r.log).length, 1);
});

test('a late settle for an older chain changes nothing for the live one', () => {
  const r = rig();
  const first = waiting(r, 1);
  const second = r.runner.chainForRound(undefined, { ...ANCHOR }, 'again');
  assert.equal(first.run.state.phase, 'ended');
  assert.equal(r.runner.current, second);
  r.runner.settleChainWait(first.run, { expand: { succeeded: 1, failed: 0 } }, []);
  assert.equal(r.runner.current, second);
  assert.equal(r.state.sends.length, 0);
});

test('two interrupts in a row: only the first takes effect, endChain is called once', () => {
  const r = rig();
  const { run } = waiting(r, 1);
  r.runner.interruptChain(run, 'stopped');
  r.runner.interruptChain(run, 'map_changed');
  r.runner.interruptChain(null, 'stopped');
  assert.equal(ends(r.log).length, 1);
  assert.equal(ends(r.log)[0][1], 'stopped');
  assert.equal(events(r.log).length, 1);
  assert.equal(events(r.log)[0][2].reason, 'stopped');
});

test('retryAutoRound: once per round, calls + 1, send(origin copy, undefined, run); a second try is false', () => {
  const r = rig({ autoApply: true });
  const run = r.runner.chainForRound(undefined, { ...ANCHOR }, 'hi');
  const origin = origin0({ chain: { seq: run.seq } });
  assert.equal(r.runner.retryAutoRound(run, origin), true);
  assert.equal(run.state.calls, 1);
  assert.equal(run.retriedRound, 1);
  assert.equal(r.state.sends.length, 1);
  const [sent, restore, retryOf] = r.state.sends[0];
  assert.equal(r.state.sends[0].length, 3);
  assert.deepEqual(sent, origin);
  assert.notEqual(sent, origin);
  assert.equal(restore, undefined);
  assert.equal(retryOf, run);
  assert.equal(r.runner.retryAutoRound(run, origin), false);
  assert.equal(run.state.calls, 1);
  assert.equal(r.state.sends.length, 1);
});

test('retryAutoRound: every guard that fails returns false and sends nothing', () => {
  const cases = {
    'auto-apply off': (r, run) => { r.state.autoApply = false; },
    'run is not current': (r, run) => { r.runner.current = null; },
    'phase is not round': (r, run) => { run.state = { ...run.state, phase: 'waiting' }; },
    'closed': (r, run) => { r.state.closed = true; },
    'applying': (r, run) => { r.state.applying = true; },
    'no map': (r, run) => { r.state.map = null; },
    'notes loading': (r, run) => { r.state.notesLoading = true; }
  };
  for (const [name, change] of Object.entries(cases)) {
    const r = rig({ autoApply: true });
    const run = r.runner.chainForRound(undefined, { ...ANCHOR }, 'hi');
    change(r, run);
    assert.equal(r.runner.retryAutoRound(run, origin0()), false, name);
    assert.equal(r.state.sends.length, 0, name);
    assert.equal(run.state.calls, 0, name);
    assert.equal(run.retriedRound, null, name);
  }
  const r = rig({ autoApply: true });
  const run = r.runner.chainForRound(undefined, { ...ANCHOR }, 'hi');
  assert.equal(r.runner.retryAutoRound(run, origin0({ text: '' })), false, 'no text');
  assert.equal(r.state.sends.length, 0);
});

const point = (extra = {}) => ({
  message: 'go on', round: 2, maxRounds: 8, remaining: 'rest', lastResults: [{ text: 'x', status: 'done' }], selectedIds: ['a', 'gone'],
  stoppedRound: 2, reason: 'stopped', conversationId: 'c1', ...extra
});

test('resumeChatChain: every failing guard keeps the point and sends nothing', () => {
  const cases = {
    'no panel': (r, p) => { r.state.panel = null; },
    'no point': (r, p) => {},
    'panel busy': (r, p) => { r.panel.isBusy = true; },
    'applying': (r, p) => { r.state.applying = true; },
    'closed': (r, p) => { r.state.closed = true; },
    'no map': (r, p) => { r.state.map = null; },
    'notes loading': (r, p) => { r.state.notesLoading = true; },
    'a chain is live': (r, p) => { r.runner.current = {}; },
    'a different point is kept': (r, p) => { r.panel.point = point(); },
    'another conversation': (r, p) => { p.conversationId = 'other'; }
  };
  for (const [name, change] of Object.entries(cases)) {
    const r = rig();
    const p = point();
    r.panel.point = p;
    change(r, p);
    const message = name === 'no point' ? { text: 'a' } : { text: 'a', resume: p };
    assert.equal(r.runner.resumeChatChain(message), false, name);
    assert.equal(r.state.sends.length, 0, name);
    assert.equal(r.log.filter(e => e[0] === 'dropResume').length, 0, name);
  }
  const r = rig();
  r.panel.point = point();
  assert.equal(r.panel.point !== null, true);
});

test('resumeChatChain: the point is dropped before one send(origin); a second press sends nothing', () => {
  const r = rig();
  const p = point();
  r.panel.point = p;
  assert.equal(r.runner.resumeChatChain({ text: 'a', resume: p }), true);
  assert.deepEqual(r.log.map(e => e[0]), ['dropResume', 'send']);
  assert.equal(r.state.sends[0].length, 1);
  const sent = r.state.sends[0][0];
  assert.equal(sent.text, 'go on');
  assert.deepEqual(sent.selectedIds, ['a']);
  assert.equal(sent.chain.resumed, true);
  assert.equal(sent.chain.seq, 0);
  assert.deepEqual(sent.chain.aiSelection, ['a']);
  assert.equal(sent.chain.state.round, 2);
  assert.equal(sent.chain.state.maxRounds, 8);
  assert.equal(sent.chain.continuation.remaining, 'rest');
  assert.equal(r.runner.resumeChatChain({ text: 'a', resume: p }), false);
  assert.equal(r.state.sends.length, 1);
});

test('resumeChatChain: the toggle of the moment decides the segment and the selection falls back to the canvas', () => {
  const r = rig({ autoApply: true });
  const p = point({ selectedIds: ['gone'], round: 9, maxRounds: 16 });
  r.panel.point = p;
  assert.equal(r.runner.resumeChatChain({ text: 'a', resume: p }), true);
  const sent = r.state.sends[0][0];
  assert.deepEqual(sent.selectedIds, ['sel']);
  assert.equal('aiSelection' in sent.chain, false);
  assert.equal(sent.chain.state.autoApply, true);
  assert.equal(sent.chain.state.maxRounds, 60);
});

test('chainForRound: an automatic round of the same seq continues the live chain and updates its fields', () => {
  const r = rig();
  const run = r.runner.chainForRound(undefined, { ...ANCHOR }, 'one');
  assert.equal(run.seq, 1);
  const origin = { seq: 1, state: run.state, continuation: { round: 2, maxRounds: 8, remaining: 'rem', lastResults: [], research: [] } };
  const again = r.runner.chainForRound(origin, { path: 'Maps/B/Map.md', id: 'm2' }, 'two');
  assert.equal(again, run);
  assert.equal(r.runner.seq, 1);
  assert.deepEqual(run.anchor, { path: 'Maps/B/Map.md', id: 'm2' });
  assert.equal(run.message, 'two');
  assert.equal(run.replyRemaining, 'rem');
  assert.equal(run.roundRemaining, 'rem');
  assert.equal(ends(r.log).length, 0);
});

test('chainForRound: a new message while a chain lives ends it as user_took_over first; seq counts up only for a new run', () => {
  const r = rig();
  const live = r.runner.chainForRound(undefined, { ...ANCHOR }, 'one');
  live.replyRemaining = 'x';
  const next = r.runner.chainForRound(undefined, { ...ANCHOR }, 'two');
  assert.equal(next.seq, 2);
  assert.equal(r.runner.current, next);
  assert.equal(live.state.phase, 'ended');
  assert.equal(ends(r.log).length, 1);
  assert.equal(ends(r.log)[0][1], 'user_took_over');
  // A retry of an old round (seq 1) while seq 2 is alive and in its round: that chain ends first, then a new run is made.
  const old = { seq: 1, state: { ...live.state, phase: 'ended' }, createdIds: ['n1'], continuation: { round: 2, maxRounds: 8, remaining: 'r', lastResults: [], research: [] } };
  next.replyRemaining = 'y';
  const retried = r.runner.chainForRound(old, { ...ANCHOR }, 'one');
  assert.equal(retried.seq, 3);
  assert.equal(next.state.phase, 'ended');
  assert.equal(retried.state.phase, 'round');
  assert.deepEqual([...retried.createdIds], ['n1']);
  assert.equal(retried.replyRemaining, 'r');
  assert.equal(r.runner.seq, 3);
});

test('settle: a changed path, map or turn ends the chain as map_changed (and the research is not stopped)', () => {
  const cases = {
    'path': r => { r.state.path = 'Maps/Z/Map.md'; },
    'map id': r => { r.state.map = { ...r.state.map, id: 'm9' }; },
    'turn gone': r => { r.panel.turns.clear(); }
  };
  for (const [name, change] of Object.entries(cases)) {
    const r = rig();
    const { run } = waiting(r, 1, { researchKeys: new Set(['k']) });
    run.turn = { id: 't' };
    r.panel.turns.add(run.turn);
    change(r);
    r.runner.settleChainWait(run, { expand: { succeeded: 1, failed: 0 } }, []);
    assert.equal(ends(r.log)[0][1], 'map_changed', name);
    assert.equal(r.state.sends.length, 0, name);
    assert.deepEqual(r.state.stops, [], name);
    assert.equal(r.runner.current, null, name);
  }
  const r = rig();
  const { run } = waiting(r, 1);
  r.state.panel = null;
  r.runner.settleChainWait(run, { expand: { succeeded: 1, failed: 0 } }, []);
  assert.equal(events(r.log)[0][2].reason, 'map_changed', 'no panel');
  assert.equal(r.state.sends.length, 0);
});

test('settle: a healthy chain clears the wait, keeps the waited work and starts the next round with send(origin)', () => {
  const r = rig();
  const { run } = waiting(r, 1);
  run.chips = [{ id: 'chip' }];
  run.aiSelection = ['a', 'gone'];
  r.runner.settleChainWait(run, { expand: { succeeded: 1, failed: 0 } }, [{ id: 'x0', title: 'X0', status: 'succeeded' }]);
  assert.equal(run.timer, null);
  assert.equal(clock.timers[0].cleared, true);
  assert.equal(run.waitShown, false);
  assert.equal(r.state.sends.length, 1);
  const sent = r.state.sends[0];
  assert.equal(sent.length, 1);
  assert.equal(sent[0].text, 'do it');
  assert.deepEqual(sent[0].chips, [{ id: 'chip' }]);
  assert.deepEqual(sent[0].selectedIds, ['a']);
  assert.equal(sent[0].chain.seq, run.seq);
  assert.deepEqual(sent[0].chain.aiSelection, ['a', 'gone']);
  assert.equal(sent[0].chain.continuation.round, 2);
  assert.equal(sent[0].chain.continuation.remaining, 'more');
  assert.deepEqual(sent[0].chain.continuation.research, [{ id: 'x0', title: 'X0', status: 'succeeded' }]);
  assert.equal(run.work, null);
  assert.equal(ends(r.log).length, 0);
});

test('next round: a changed map ends as map_changed; a busy panel or an applying plan ends as user_took_over; nothing is sent', () => {
  const cases = {
    'path': [r => { r.state.path = 'Maps/Z/Map.md'; }, 'map_changed'],
    'closed': [r => { r.state.closed = true; }, null],
    'busy': [r => { r.panel.isBusy = true; }, 'user_took_over'],
    'applying': [r => { r.state.applying = true; }, 'user_took_over']
  };
  for (const [name, [change, reason]] of Object.entries(cases)) {
    const r = rig();
    const { run } = waiting(r, 1);
    change(r);
    r.runner.startNextRound(run, 2, 'more');
    assert.equal(r.state.sends.length, 0, name);
    if (reason) assert.equal(ends(r.log)[0][1], reason, name);
    assert.equal(run.state.phase, 'ended', name);
  }
});

test('end: the timer is cleared and current is null; a closed view touches neither the panel nor the record', () => {
  const r = rig();
  const { run } = waiting(r, 1);
  assert.equal(typeof run.timer, 'number');
  r.runner.interruptChain(run, 'stopped');
  assert.equal(clock.timers[0].cleared, true);
  assert.equal(run.timer, null);
  assert.equal(r.runner.current, null);
  assert.equal(run.state.phase, 'ended');
  assert.equal(run.waitShown, false);

  const c = rig();
  const closed = waiting(c, 1);
  c.state.closed = true;
  const before = c.log.length;
  c.runner.interruptChain(closed.run, 'map_changed');
  assert.equal(c.log.length, before, 'no panel call, no record');
  assert.equal(c.runner.current, null);
  assert.equal(clock.timers[0].cleared, true);
  assert.equal(closed.run.state.phase, 'ended');
});

test('end: chain_end is recorded only when the chain shows, with calls only for auto-apply; the notice follows the reason', () => {
  const r = rig();
  const quiet = r.runner.chainForRound(undefined, { ...ANCHOR }, 'one');
  r.runner.endChatChain(quiet, 'stopped', '');
  assert.equal(events(r.log).length, 0);
  assert.equal(ends(r.log).length, 0);

  const a = rig({ autoApply: true });
  const shown = a.runner.chainForRound(undefined, { ...ANCHOR }, 'one');
  shown.replyRemaining = 'left';
  shown.state = { ...shown.state, round: 2 };
  a.runner.interruptChain(shown, 'stopped');
  assert.deepEqual(events(a.log)[0].slice(1), ['chain_end', { reason: 'stopped', round: 2, remaining: 'left', calls: 0 }]);
  assert.equal(ends(a.log)[0].length, 5);
  assert.equal(a.log.filter(e => e[0] === 'offerResume').length, 1);

  const n = rig();
  const plain = n.runner.chainForRound(undefined, { ...ANCHOR }, 'one');
  plain.replyRemaining = 'left';
  n.runner.interruptChain(plain, 'failed');
  assert.deepEqual(events(n.log)[0].slice(1), ['chain_end', { reason: 'failed', round: 1, remaining: 'left' }]);
  assert.equal(ends(n.log)[0].length, 4);
  assert.equal(n.log.filter(e => e[0] === 'offerResume').length, 0, 'a failed round has its Retry button');
});

test('finishChatRound: queued follow-ups end the chain as user_took_over, then flushSteers(true); otherwise the chain advances', () => {
  const r = rig({ queued: true });
  const { run } = waiting(r, 1);
  r.log.length = 0;
  r.runner.finishChatRound(run, roundOf(newWork()));
  assert.deepEqual(r.log.map(e => e[0]).filter(k => k !== 'event' && k !== 'offerResume' && k !== 'setChainWaiting'), ['settleBookOffer', 'endChain', 'flushSteers']);
  assert.equal(ends(r.log)[0][1], 'user_took_over');
  assert.deepEqual(r.log.find(e => e[0] === 'flushSteers'), ['flushSteers', true]);
  assert.equal(r.state.sends.length, 0);

  const q = rig();
  const run2 = q.runner.chainForRound(undefined, { ...ANCHOR }, 'one');
  const work = newWork({ researchTargets: 1, research: [deferred().promise] });
  q.runner.finishChatRound(run2, roundOf(work));
  assert.equal(run2.state.phase, 'waiting');
  assert.equal(q.state.flushes, 1);
  assert.equal(ends(q.log).length, 0);
});

test('advanceChain: counts the round (calls with the diagrams port), keeps created ids and AI selection, shows the flow for auto-apply', () => {
  const r = rig({ autoApply: true, diagrams: false, researchBasis: { depth: 'fast', images: false } });
  const run = r.runner.chainForRound(undefined, { ...ANCHOR }, 'one');
  const work = newWork({ created: ['n1'], selected: ['a'], expand: [{ id: 'x', title: 'X', path: 'x.md', done: deferred().promise }] });
  const research = { kind: 'run_map_action', action: 'research_standard', nodeIds: ['a', 'b'], source: 'web' };
  r.runner.advanceChain(run, roundOf(work, {
    result: { reply: '', actions: [research], remaining: 'more', progress: { steps: [{ text: 's', status: 'open' }], notes: [] } },
    lines: [{ status: 'done', text: 'Research 2' }]
  }));
  assert.deepEqual([...run.createdIds], ['n1']);
  assert.deepEqual(run.aiSelection, ['a']);
  assert.equal(run.state.phase, 'waiting');
  assert.equal(run.state.calls, 3 + 6, 'the request plus the two researches (brief, no pictures: the writing call only, one each; a batch of two adds 2 each and 2)');
  assert.equal(r.log.filter(e => e[0] === 'setFlowProgress').length, 1);
  assert.equal(r.log.find(e => e[0] === 'setFlowProgress')[1].maxCalls, 300);
});

test('advanceChain: a researched card counts its worst case from the settings (writing, proofread, fix, charts, picture search)', () => {
  const research = { kind: 'run_map_action', action: 'research_standard', nodeIds: ['a', 'b'], source: 'web' };
  const callsOf = researchBasis => {
    const r = rig({ autoApply: true, researchBasis });
    const run = r.runner.chainForRound(undefined, { ...ANCHOR }, 'one');
    r.runner.advanceChain(run, roundOf(newWork({}), { result: { reply: '', actions: [research], remaining: 'more', progress: null }, lines: [{ status: 'done', text: 'Research 2' }] }));
    return run.state.calls;
  };
  assert.equal(callsOf({ depth: 'normal', diagrams: true, images: true }), 11 + 6, '1 + 2 cards x (write, proofread, fix, charts, pictures = 5), and the batch: 2 each and 2');
  assert.equal(callsOf({ depth: 'normal', diagrams: false, images: false }), 7 + 6, '1 + 2 x (write, proofread, fix = 3), and the batch');
  assert.equal(callsOf({ depth: 'fast', diagrams: true, images: true }), 5 + 6, '1 + 2 x (write, pictures = 2), and the batch: brief makes no chart call');
});

test('an auto chain whose round passes the call limit ends as call_limit after the round: what it started keeps running, the call count and a resume are shown; a longer card estimate gets there after fewer cards', () => {
  const research = { kind: 'run_map_action', action: 'research_standard', nodeIds: ['a', 'b', 'c'], source: 'web' };
  const attempt = researchBasis => {
    const r = rig({ autoApply: true, researchBasis });
    const run = r.runner.chainForRound(undefined, { ...ANCHOR }, 'one');
    run.state = { ...run.state, calls: 285 };
    const work = newWork({ researchTargets: 3, researchKeys: new Set(['k1', 'k2', 'k3']) });
    r.runner.advanceChain(run, roundOf(work, { result: { reply: '', actions: [research], remaining: 'more', progress: null }, lines: [{ status: 'done', text: 'Research 3' }] }));
    return { r, run };
  };
  // Worst case 285 + 1 + 3 x 5 + the batch's 8 = 309 passes 300: the chain ends, nothing started is stopped, the user can go on from a fresh segment.
  const full = attempt({ depth: 'normal', diagrams: true, images: true });
  assert.equal(full.run.state.phase, 'ended');
  assert.deepEqual(ends(full.r.log).map(e => [e[1], e[4]]), [['call_limit', 309]]);
  assert.deepEqual(full.r.state.stops, [], 'no research is stopped by the limit');
  assert.equal(full.r.log.filter(e => e[0] === 'offerResume').length, 1, 'the user can continue');
  assert.equal(full.r.log.filter(e => e[0] === 'setChainWaiting' && e[1]).length, 0, 'it does not wait on the work it left running');
  // Brief without pictures (1 per card and the batch's 8 = 297) goes on waiting.
  const brief = attempt({ depth: 'fast', diagrams: true, images: false });
  assert.equal(brief.run.state.calls, 297);
  assert.equal(brief.run.state.phase, 'waiting');
  assert.equal(ends(brief.r.log).length, 0);
});

test('stopChainWork aborts the controller and stops every research key; without work it does nothing', () => {
  const r = rig();
  const run = r.runner.chainForRound(undefined, { ...ANCHOR }, 'one');
  r.runner.stopChainWork(run);
  assert.deepEqual(r.state.stops, []);
  run.work = newWork({ researchKeys: new Set(['k1', 'k2']) });
  r.runner.stopChainWork(run);
  assert.equal(run.work.controller.signal.aborted, true);
  assert.deepEqual(r.state.stops, ['k1', 'k2']);
});

// ---- place_image: the runner waits for the canvas image and carries it into the next round once (canvas-image-anchors P2) ----
const imageRound = (r, gate, extra = {}) => {
  const run = r.runner.chainForRound(undefined, { ...ANCHOR }, 'one sentence');
  const work = newWork({ canvasImage: gate ? gate.promise : null, ...extra });
  run.work = work;
  r.runner.advanceChain(run, roundOf(work, { result: { reply: '', actions: [{ kind: 'place_image', direction: 'x' }], remaining: 'then look at it' }, lines: [{ status: 'done' }] }));
  return { run, work };
};
const carried = send => send[0].imageId;
test('image: a round whose place_image is pending waits, then the next round carries the new id once', async () => {
  const r = rig();
  const gate = deferred();
  const { run } = imageRound(r, gate);
  assert.equal(run.state.phase, 'waiting');
  assert.deepEqual(r.log.filter(e => e[0] === 'setChainWaiting')[0][1].kinds, ['image']);
  assert.equal(r.state.sends.length, 0);
  gate.resolve('img-new');
  await flush();
  assert.equal(r.state.sends.length, 1);
  assert.equal(carried(r.state.sends[0]), 'img-new');
  assert.equal(run.attachImageId, undefined, 'used up as it is sent');
  // Round 3 (chain origin of the next round) carries nothing.
  const run3 = r.runner.chainForRound(r.state.sends[0][0].chain, { ...ANCHOR }, 'one sentence');
  assert.equal(run3, run);
  const work = newWork({ expand: [{ id: 'x', title: 'X', path: 'p', done: Promise.resolve({ status: 'succeeded', titles: [] }) }] });
  run3.work = work;
  r.runner.advanceChain(run3, roundOf(work));
  await flush();
  assert.equal(r.state.sends.length, 2);
  assert.equal('imageId' in r.state.sends[1][0], false);
  assert.equal(r.state.sends[1][0].imageId, undefined);
});
test('image: a failed placement (null or a rejected promise) goes on without a picture', async () => {
  for (const settle of [gate => gate.resolve(null), gate => gate.reject(new Error('boom'))]) {
    const r = rig();
    const gate = {};
    gate.promise = new Promise((resolve, reject) => { gate.resolve = resolve; gate.reject = reject; });
    imageRound(r, gate);
    settle(gate);
    await flush();
    assert.equal(r.state.sends.length, 1);
    assert.equal(carried(r.state.sends[0]), undefined);
    assert.equal(ends(r.log).length, 0);
  }
});
test('image: Stop or a new message while waiting carries no picture and starts no next round, even when the placement lands later', async () => {
  for (const reason of ['stopped', 'user_took_over']) {
    const r = rig();
    const gate = deferred();
    const { run } = imageRound(r, gate);
    r.runner.interruptChain(run, reason);
    gate.resolve('late');
    await flush();
    assert.equal(r.state.sends.length, 0, reason);
    assert.equal(run.attachImageId, undefined, reason);
    assert.equal(ends(r.log).length, 1, reason);
  }
});
test('image: the image deleted before the next round is not carried (the view tells through imageExists)', async () => {
  const r = rig({ imageExists: id => id !== 'img-gone' });
  const gate = deferred();
  imageRound(r, gate);
  gate.resolve('img-gone');
  await flush();
  assert.equal(r.state.sends.length, 1);
  assert.equal(carried(r.state.sends[0]), undefined);
});
test('image: a changed map while waiting ends the chain and carries nothing', async () => {
  const r = rig();
  const gate = deferred();
  imageRound(r, gate);
  r.state.map = { id: 'other', aiMode: 'standard', nodes: [] };
  gate.resolve('img-new');
  await flush();
  assert.equal(r.state.sends.length, 0);
});
test('image: the carried id is the one the chain got, whatever the canvas selection is', async () => {
  const r = rig({ selection: ['topic-1'] });
  const gate = deferred();
  imageRound(r, gate);
  gate.resolve('img-new');
  await flush();
  assert.equal(carried(r.state.sends[0]), 'img-new');
});
test('image: research started in the same round is waited for with the image; the picture rides the next round only', async () => {
  const r = rig();
  const gate = deferred();
  const research = deferred();
  const { run } = imageRound(r, gate, { researchTargets: 1, research: [research.promise] });
  assert.deepEqual(r.log.filter(e => e[0] === 'setChainWaiting')[0][1].kinds, ['research', 'image']);
  gate.resolve('img-new');
  await flush();
  assert.equal(r.state.sends.length, 0, 'research still running');
  research.resolve({ kind: 'settled', succeeded: 1, failed: 0, stopped: 0, topics: [{ id: 'a', title: 'A', status: 'succeeded' }] });
  await flush();
  assert.equal(carried(r.state.sends[0]), 'img-new');
  assert.equal(run.attachImageId, undefined);
});

// P2.10-c (review): the failed call counts; the number the failed note tells is the real total of the run.
test('failed round: the AI calls told are the real count (fail+retry+fail = 2, timeout without retry = 1, earlier rounds add up)', () => {
  const callsTold = r => ends(r.log).at(-1)[4];
  const twice = rig({ autoApply: true });
  const a = twice.runner.chainForRound(undefined, { ...ANCHOR }, 'hi');
  assert.equal(twice.runner.retryAutoRound(a, origin0({ chain: { seq: a.seq } })), true);
  twice.runner.interruptChain(a, 'failed');
  assert.equal(callsTold(twice), 2, 'failed, retried, failed again');

  const once = rig({ autoApply: true });
  const b = once.runner.chainForRound(undefined, { ...ANCHOR }, 'hi');
  once.runner.interruptChain(b, 'failed');
  assert.equal(callsTold(once), 1, 'a timeout is not retried: the one call');

  const later = rig({ autoApply: true, diagrams: false, researchBasis: { depth: 'fast', images: false } });
  const c = later.runner.chainForRound(undefined, { ...ANCHOR }, 'one');
  const research = { kind: 'run_map_action', action: 'research_standard', nodeIds: ['a', 'b'], source: 'web' };
  later.runner.advanceChain(c, roundOf(newWork({}), { result: { reply: '', actions: [research], remaining: 'more', progress: null }, lines: [{ status: 'done', text: 'Research 2' }] }));
  assert.equal(c.state.calls, 3 + 6);
  c.state = { ...c.state, phase: 'round', round: 2 };
  later.runner.interruptChain(c, 'failed');
  assert.equal(callsTold(later), 4 + 6, 'nine from the first round plus the failed call');

  const off = rig();
  const d = off.runner.chainForRound(undefined, { ...ANCHOR }, 'hi');
  off.runner.interruptChain(d, 'failed');
  assert.equal(ends(off.log).length, 0, 'a single round without auto-apply tells nothing, as before');
});

// P2.10-c (review): a single-round failure is told on screen only; a record line would reload under an earlier, unrelated reply.
test('failed single round after a successful message: the panel is told, the record gets no chain_end', () => {
  const r = rig({ autoApply: true });
  const first = r.runner.chainForRound(undefined, { ...ANCHOR }, 'one');
  r.runner.advanceChain(first, roundOf(newWork({}), { result: { reply: 'ok', actions: [], remaining: '', progress: null }, lines: [] }));
  assert.equal(events(r.log).filter(e => e[1] === 'chain_end' && e[2].round === 1).length, 0, 'the successful message adds none');
  const second = r.runner.chainForRound(undefined, { ...ANCHOR }, 'two');
  r.runner.interruptChain(second, 'failed');
  assert.equal(ends(r.log).filter(e => e[1] === 'failed').length, 1, 'the panel tells the failure and its calls');
  assert.equal(events(r.log).filter(e => e[1] === 'chain_end').length, 0, 'no chain_end in the record');
});

test('book offer: it is settled when the chain ends, not after a round that goes on', async () => {
  const r = rig();
  const { run } = waiting(r, 1);
  assert.equal(r.log.filter(e => e[0] === 'settleBookOffer').length, 0, 'a waiting chain has not ended');
  fire(0);
  assert.equal(run.state.phase, 'ended');
  assert.equal(r.log.filter(e => e[0] === 'settleBookOffer').length, 1);
});

// ---- the roll-up of the final question (P4) ----
const CARDS = ['c1', 'c2', 'c3', 'c4', 'f'];
/** A chain of round 1 whose reply ends it as done, with a final question due: the roll-up starts at once. `gates[id]` settles one card. */
function rolling(extra = {}) {
  const started = [];
  const gates = {};
  const signals = {};
  const hooks = { open: false, confirm: true, models: {}, asked: [], facts: { due: true, leaves: false }, onCard: null };
  const ports = {
    finalFacts: () => hooks.facts,
    rollupPlan: () => ({ cards: CARDS.map(id => ({ id, title: id.toUpperCase() })), finals: ['f'] }),
    rollupCard: (id, signal) => { started.push(id); signals[id] = signal; if (hooks.onCard) return hooks.onCard(id, signal); return new Promise(resolve => { gates[id] = resolve; }); },
    rollupModel: async id => hooks.models[id] ?? 'm1',
    confirmUsage: async (model, run) => { hooks.asked.push(model); if (!hooks.confirm || hooks.declined?.includes(model)) return false; await run(); return true; },
    finalOpen: () => hooks.open,
    refresh: async () => undefined
  };
  const r = rig({ ports, ...extra });
  const run = r.runner.chainForRound(undefined, { ...ANCHOR }, 'q');
  run.changeRequested = true;
  run.researched.add('c1');
  for (const id of CARDS) run.createdIds.add(id);
  r.run = run;
  return { r, run, started, gates, signals, hooks, go: (remaining = '') => r.runner.advanceChain(run, roundOf(newWork(), { result: { reply: '', actions: [{ kind: 'add_child' }], remaining, progress: null }, lines: [{ status: 'done', text: 'x' }] })) };
}
// A single round that ends is told to nobody (chainShows), so the reason is read from the chain's own state.
const reasonOf = r => (r.run.state.ended ? [r.run.state.ended.reason] : []);
const waitingKinds = r => r.log.filter(e => e[0] === 'setChainWaiting' && e[1]).map(e => `${e[1].kinds.join()}:${e[1].settled}/${e[1].total}`);

test('roll-up: cards go one after the other in order, the row says Integrating n/N, the final card last; done at the end', async () => {
  const t = rolling();
  t.go(); await flush();
  assert.equal(t.run.state.phase, 'waiting'); assert.equal(t.run.state.rollingFrom, 'done');
  assert.deepEqual(t.started, ['c1']);
  for (const id of CARDS) { t.gates[id]('written'); await flush(); }
  assert.deepEqual(t.started, CARDS);
  assert.deepEqual(waitingKinds(t.r).slice(0, 2), ['integrate:0/5', 'integrate:1/5']);
  assert.equal(t.run.state.phase, 'ended'); assert.deepEqual(reasonOf(t.r), ['done']);
  assert.equal(t.r.state.sends.length, 0, 'closed first: nothing else sent');
  assert.equal(t.run.state.calls, 1 + 5, 'the round plus a call per card');
  assert.equal(t.run.rollup.signal.aborted, true, 'the work is aborted when the chain ends');
  assert.deepEqual([...t.run.researched], [], 'the roll-up used them up');
});
test('roll-up consent: only cards the chain created or a plan the user applied listed are written; any other card is skipped and sends nothing', async () => {
  const t = rolling();
  t.run.createdIds.delete('c2'); t.run.createdIds.delete('f'); t.run.rollupAllowed.add('f');
  t.hooks.onCard = () => Promise.resolve('written');
  t.go(); await flush(); await flush();
  assert.deepEqual(t.started, ['c1', 'c3', 'c4', 'f'], 'c2 is neither created by the chain nor listed on an applied plan; f is listed');
  assert.deepEqual(waitingKinds(t.r).slice(0, 1), ['integrate:0/4']);
  const none = rolling();
  none.run.createdIds.clear(); none.hooks.onCard = () => Promise.resolve('written');
  none.go(); await flush(); await flush();
  assert.deepEqual(none.started, [], 'nothing agreed to: no card, no usage notice');
  assert.deepEqual(none.hooks.asked, []);
  assert.deepEqual(reasonOf(none.r), ['no_progress']);
});
test('roll-up consent: the allowed set goes with the round origin (a retry of a failed round keeps it)', () => {
  const t = rolling();
  t.run.rollupAllowed.add('x1');
  const again = rig();
  const origin = { seq: 1, state: t.run.state, continuation: { round: 2, maxRounds: 8, remaining: '', lastResults: [], research: [] }, rollupAllowed: [...t.run.rollupAllowed] };
  const retried = again.runner.chainForRound(origin, { ...ANCHOR }, 'q');
  assert.deepEqual([...retried.rollupAllowed], ['x1']);
});
test('roll-up usage notice: one notice per distinct model of the cards, before any card; a declined model\'s cards are skipped and nothing is sent to it', async () => {
  const t = rolling();
  t.hooks.models = { c1: 'own-a', c2: 'own-a', c3: 'own-b', c4: 'm1', f: 'm1' };
  t.hooks.declined = ['own-a'];
  t.hooks.onCard = () => Promise.resolve('written');
  t.go(); await flush(); await flush();
  assert.deepEqual(t.hooks.asked, ['own-a', 'own-b', 'm1'], 'each distinct model once, in card order');
  assert.deepEqual(t.started, ['c3', 'c4', 'f'], 'c1 and c2 run on the declined model: skipped');
  const all = rolling();
  all.hooks.models = { c1: 'own-a' }; all.hooks.declined = ['own-a', 'm1']; all.hooks.onCard = () => Promise.resolve('written');
  all.go(); await flush(); await flush();
  assert.deepEqual(all.started, []); assert.deepEqual(reasonOf(all.r), ['no_progress']);
});
test('roll-up usage notice: a Stop while the notice is open starts no card once it is answered', async () => {
  const t = rolling();
  const gate = deferred();
  const confirm = t.r.runner.ports.confirmUsage;
  t.r.runner.ports.confirmUsage = async (model, run) => { await gate.promise; return confirm(model, run); };
  t.go(); await flush();
  t.r.runner.stopChainWork(t.run); t.r.runner.interruptChain(t.run, 'stopped');
  gate.resolve(); await flush(); await flush();
  assert.deepEqual(t.started, [], 'no card after the Stop');
  assert.deepEqual(reasonOf(t.r), ['stopped']);
});
test('roll-up: Stop during card 2 of 5 starts no later card and writes nothing after it', async () => {
  const t = rolling();
  t.go(); await flush();
  t.gates.c1('written'); await flush();
  assert.deepEqual(t.started, ['c1', 'c2']);
  t.r.runner.stopChainWork(t.run);
  t.r.runner.interruptChain(t.run, 'stopped');
  assert.equal(t.signals.c2.aborted, true, 'the running card is told to stop');
  t.gates.c2('written'); await flush();
  assert.deepEqual(t.started, ['c1', 'c2'], 'no card after the stop');
  assert.deepEqual(reasonOf(t.r), ['stopped']);
  assert.equal(t.r.state.sends.length, 0);
  assert.equal(t.run.state.calls, 1, 'the roll-up adds its calls only when it settles; a stopped one adds none, and a late card is not counted');
});
test('roll-up: a new user message during it ends the chain and no next card starts', async () => {
  const t = rolling();
  t.go(); await flush();
  t.gates.c1('written'); await flush();
  const next = t.r.runner.chainForRound(undefined, { ...ANCHOR }, 'new words');
  assert.notEqual(next, t.run);
  assert.equal(t.run.state.phase, 'ended'); assert.deepEqual(reasonOf(t.r), ['user_took_over']);
  t.gates.c2('written'); await flush();
  assert.deepEqual(t.started, ['c1', 'c2']);
  assert.equal(t.r.runner.current, next);
});
test('roll-up: a map switch ends the chain as map_changed and starts no later card', async () => {
  const t = rolling();
  t.go(); await flush();
  t.r.state.path = 'Maps/Other/Map.md';
  t.gates.c1('written'); await flush();
  assert.deepEqual(t.started, ['c1']);
  assert.deepEqual(reasonOf(t.r), ['map_changed']);
  assert.equal(t.run.rollup.signal.aborted, true);
  const other = rolling();
  other.go(); await flush();
  other.r.state.map = { ...other.r.state.map, id: 'm2' };
  other.gates.c1('written'); await flush();
  assert.deepEqual(reasonOf(other.r), ['map_changed']);
});
test('roll-up: the view closing ends the chain quietly and starts no later card', async () => {
  const t = rolling();
  t.go(); await flush();
  t.r.state.closed = true;
  t.gates.c1('written'); await flush();
  assert.deepEqual(t.started, ['c1']);
  assert.equal(t.run.state.phase, 'ended'); assert.equal(t.r.runner.current, null);
  assert.equal(ends(t.r.log).length, 0, 'a closed view is not told');
  assert.equal(t.run.rollup.signal.aborted, true);
});
test('roll-up: a late result after the chain ended (timeout, stop) is not counted and changes nothing', async () => {
  const t = rolling();
  t.go(); await flush();
  t.gates.c1('written'); await flush();
  fire(clock.timers.length - 1);
  assert.deepEqual(reasonOf(t.r), ['wait_timeout']);
  assert.equal(t.signals.c2.aborted, true);
  const before = t.r.log.length;
  t.gates.c2('written'); await flush();
  assert.deepEqual(t.started, ['c1', 'c2']);
  assert.equal(t.r.log.length, before, 'no line, no notice, no send');
  t.r.runner.settleRollup(t.run, { calls: 9, wrote: true, open: false });
  assert.equal(t.r.log.length, before);
  assert.equal(t.run.state.calls, 2, 'the timeout settled the one card that finished; the late settle adds nothing');
});
test('roll-up: one card that fails (or throws) does not stop the rest; the final card is still written; the failure is told', async () => {
  const t = rolling();
  t.go(); await flush();
  t.gates.c1('failed'); await flush();
  t.gates.c2('written'); await flush();
  t.hooks.onCard = null;
  assert.deepEqual(t.started, ['c1', 'c2', 'c3']);
  const thrown = rolling();
  thrown.hooks.onCard = id => (id === 'c1' ? Promise.reject(new Error('boom')) : Promise.resolve('written'));
  thrown.go(); await flush(); await flush();
  assert.deepEqual(thrown.started, CARDS);
  assert.deepEqual(reasonOf(thrown.r), ['done']);
  assert.deepEqual(thrown.run.details, ['C1']);
  const all = rolling();
  all.hooks.onCard = id => Promise.resolve(id === 'c3' ? 'failed' : 'written');
  all.go(); await flush(); await flush();
  assert.deepEqual(all.started, CARDS); assert.deepEqual(reasonOf(all.r), ['done']); assert.deepEqual(all.run.details, ['C3']);
});
test('roll-up: the final card failing means done becomes no_progress; a skipped (locked or busy) card is not counted as a call', async () => {
  const failed = rolling();
  failed.hooks.onCard = id => Promise.resolve(id === 'f' ? 'failed' : 'written');
  failed.go(); await flush(); await flush();
  assert.deepEqual(reasonOf(failed.r), ['no_progress']);
  const skipped = rolling();
  skipped.hooks.onCard = id => Promise.resolve(id === 'c2' ? 'skipped' : 'written');
  skipped.go(); await flush(); await flush();
  assert.deepEqual(skipped.started, CARDS, 'a skipped card does not stop the rest');
  assert.equal(skipped.run.state.calls, 1 + 4);
  assert.deepEqual(reasonOf(skipped.r), ['done']);
  const lockedFinal = rolling();
  lockedFinal.hooks.onCard = id => Promise.resolve(id === 'f' ? 'skipped' : 'written');
  lockedFinal.go(); await flush(); await flush();
  assert.deepEqual(reasonOf(lockedFinal.r), ['no_progress']);
});
test('roll-up: a usage notice that is declined runs nothing and the chain ends as no_progress', async () => {
  const t = rolling();
  t.hooks.confirm = false;
  t.go(); await flush(); await flush();
  assert.deepEqual(t.started, []);
  assert.deepEqual(reasonOf(t.r), ['no_progress']);
  assert.equal(t.run.state.calls, 1);
  assert.equal(t.r.runner.current, null);
});
test('roll-up: with auto-apply the call limit ends the chain as call_limit before the card that would pass it', async () => {
  const t = rolling({ autoApply: true });
  t.run.state = { ...t.run.state, autoApply: true, calls: 295, maxRounds: 60 };
  t.hooks.onCard = () => Promise.resolve('written');
  t.go(); await flush(); await flush();
  const used = t.run.state.calls;
  assert.equal(used, 300, 'the cards that fit were counted');
  assert.equal(t.started.length, 300 - 296 , 'four of five cards ran');
  assert.deepEqual(reasonOf(t.r), ['call_limit']);
  assert.equal(t.started.includes('f'), false);
  // Not auto-apply: the same chain has no call limit.
  const plain = rolling();
  plain.run.state = { ...plain.run.state, calls: 295 };
  plain.hooks.onCard = () => Promise.resolve('written');
  plain.go(); await flush(); await flush();
  assert.deepEqual(plain.started, CARDS); assert.deepEqual(reasonOf(plain.r), ['done']);
});
test('roll-up: a question-only chain (the user asked nothing to change) never rolls up and never asks for the facts', async () => {
  const t = rolling();
  t.run.changeRequested = false;
  let asked = 0;
  t.r.runner.ports.finalFacts = () => { asked++; return { due: true, leaves: true }; };
  t.go();
  assert.equal(asked, 0); assert.deepEqual(t.started, []);
  assert.equal(t.run.state.phase, 'ended');
  const none = rolling();
  none.hooks.facts = null;
  none.go();
  assert.deepEqual(none.started, []); assert.equal(none.run.state.phase, 'ended');
});
test('roll-up: a final card still open after the first roll-up starts one finalCheck round with the fixed flag; a second roll-up follows it', async () => {
  const t = rolling();
  t.hooks.open = true;
  t.hooks.onCard = () => Promise.resolve('written');
  t.go(); await flush(); await flush();
  assert.equal(t.r.state.sends.length, 1);
  const [origin] = t.r.state.sends[0];
  assert.equal(origin.chain.continuation.finalCheck, true);
  assert.equal(origin.chain.continuation.round, 2);
  assert.equal(origin.chain.state.rollups, 1);
  assert.equal(t.run.state.phase, 'round'); assert.deepEqual(reasonOf(t.r), []);
  // The finalCheck round researched one card and ends as done: the second roll-up integrates it; then the chain ends.
  t.run.researched.add('c2');
  t.run.changeRequested = true;
  t.started.length = 0;
  t.r.runner.chainForRound(origin.chain, { ...ANCHOR }, 'q');
  assert.equal(t.r.runner.current, t.run, 'the live chain goes on');
  t.r.runner.advanceChain(t.run, roundOf(newWork(), { result: { reply: '', actions: [{ kind: 'add_child' }], remaining: '', progress: null }, lines: [{ status: 'done', text: 'x' }] }));
  await flush(); await flush();
  assert.deepEqual(t.started, CARDS);
  assert.equal(t.run.state.rollups, 2);
  assert.equal(t.r.state.sends.length, 1, 'no third round');
  assert.deepEqual(reasonOf(t.r), ['done']);
});
test('retry: a chain that failed and is retried keeps the cards it researched, so the roll-up still fires', async () => {
  const t = rolling();
  t.run.state = { ...t.run.state, round: 1 };
  t.r.runner.advanceChain(t.run, roundOf(newWork(), { result: { reply: '', actions: [{ kind: 'add_child' }], remaining: 'more', progress: null }, lines: [{ status: 'done', text: 'x' }] }));
  assert.equal(t.r.state.sends.length, 1);
  const [origin] = t.r.state.sends[0];
  assert.deepEqual(origin.chain.researched, ['c1']);
  t.r.runner.interruptChain(t.run, 'failed');
  assert.equal(t.r.runner.current, null);
  const again = t.r.runner.chainForRound(origin.chain, { ...ANCHOR }, 'q');
  assert.notEqual(again, t.run);
  assert.deepEqual([...again.researched], ['c1']);
  again.changeRequested = true;
  t.r.runner.advanceChain(again, roundOf(newWork(), { result: { reply: '', actions: [{ kind: 'add_child' }], remaining: '', progress: null }, lines: [{ status: 'done', text: 'x' }] }));
  assert.equal(again.state.rollingFrom, 'done');
  await flush();
  assert.deepEqual(t.started, ['c1'], 'the roll-up of the retried chain started');
});
test('roll-up in a one-round chain: a failed final card, a declined notice and the 30 minutes each show the ending and write the chain_end record', async () => {
  const shown = (r, reason) => {
    assert.deepEqual(ends(r.log).map(entry => entry[1]), [reason], reason + ': the panel is told');
    assert.deepEqual(events(r.log).map(entry => [entry[1], entry[2].reason]), [['chain_end', reason]], reason + ': the record line is written');
  };
  const failed = rolling();
  failed.hooks.onCard = id => Promise.resolve(id === 'f' ? 'failed' : 'written');
  failed.go(); await flush(); await flush();
  assert.equal(failed.run.state.round, 1);
  shown(failed.r, 'no_progress');
  const declined = rolling();
  declined.hooks.confirm = false;
  declined.go(); await flush(); await flush();
  assert.equal(declined.run.state.round, 1);
  shown(declined.r, 'no_progress');
  const slow = rolling();
  slow.go(); await flush();
  slow.gates.c1('written'); await flush();
  fire(clock.timers.length - 1);
  assert.equal(slow.run.state.round, 1);
  shown(slow.r, 'wait_timeout');
  // The same single round without a roll-up stays silent (nothing was said that is worth a line).
  const plainRound = rig();
  const run = plainRound.runner.chainForRound(undefined, { ...ANCHOR }, 'q');
  plainRound.runner.endChatChain(run, 'done', '');
  assert.deepEqual(ends(plainRound.log), []);
  assert.deepEqual(events(plainRound.log), []);
});
test('the 30 minutes re-arm per card signal (one batch promise, as production) only when a final question is to be settled; otherwise they stay one total', async () => {
  const settle = async (facts, remaining = '') => {
    const r = rig({ ports: { finalFacts: () => facts } });
    const run = r.runner.chainForRound(undefined, { ...ANCHOR }, 'do it');
    run.changeRequested = true;
    const batch = deferred();
    const work = newWork({ research: [batch.promise], researchTargets: 2, researchIds: ['x0', 'x1'] });
    run.work = work;
    r.runner.advanceChain(run, roundOf(work, { result: { reply: '', actions: [{ kind: 'add_child' }], remaining, progress: null }, lines: [{ status: 'done', text: 'x' }] }));
    assert.equal(run.state.phase, 'waiting');
    const armed = clock.timers.length;
    work.onResearchCard?.(); // the first card of the batch finishes; the batch promise is still open
    await flush();
    return { r, run, rearmed: clock.timers.length - armed, first: clock.timers[armed - 1], work };
  };
  const withFinal = await settle({ due: true, leaves: false });
  assert.equal(withFinal.rearmed, 1, 'a final question: the wait restarts from the finished card');
  assert.equal(withFinal.first.cleared, true);
  assert.equal(clock.timers[clock.timers.length - 1].ms, WAIT);
  withFinal.work.onResearchCard();
  assert.equal(clock.timers.length - 1 - (clock.timers.indexOf(withFinal.first)), 2, 'a second card signal re-arms again');
  const without = await settle(null, 'more');
  assert.equal(without.rearmed, 0, 'no final question: one total, not re-armed');
  assert.equal(without.first.cleared, false);
  const asked = rig({ ports: { finalFacts: () => ({ due: true, leaves: false }) } });
  const run = asked.runner.chainForRound(undefined, { ...ANCHOR }, 'do it');
  const gate = deferred();
  const work = newWork({ research: [gate.promise], researchTargets: 1, researchIds: ['x0'] });
  run.work = work; // changeRequested stays false: a question-only chain has no final to settle
  asked.runner.advanceChain(run, roundOf(work, { result: { reply: '', actions: [{ kind: 'add_child' }], remaining: '', progress: null }, lines: [{ status: 'done', text: 'x' }] }));
  const before = clock.timers.length;
  work.onResearchCard?.(); await flush();
  assert.equal(clock.timers.length, before, 'a chain that changed nothing is never re-armed');
});

// ---- the tree check round (the view side): which applied actions count, the book outline, the end notice, the resume point ----
const atomicAdd = { kind: 'add_child', topicKind: 'atomic', title: 'T', summary: '', detail: '' };
const plainAdd = { kind: 'add_child', topicKind: undefined, title: 'T', summary: '', detail: '' };
const lineDone = { status: 'done', text: 'Added' };
const treeRound = (r, run, actions, lines, remaining = '') => r.runner.advanceChain(run, roundOf(newWork(), { result: { reply: '', actions, remaining, progress: null }, lines }));
test('tree check: an applied atomic add_child makes the "nothing left" round a check round, sent with checkTree; a plain card or a refused one does not', () => {
  const r = rig();
  const run = r.runner.chainForRound(undefined, { ...ANCHOR }, 'split it');
  treeRound(r, run, [atomicAdd], [lineDone]);
  assert.equal(run.state.checkingTree, true); assert.equal(run.state.phase, 'round'); assert.equal(r.state.sends.length, 1);
  const continuation = r.state.sends[0][0].chain.continuation;
  assert.equal(continuation.checkTree, true); assert.equal('checkDone' in continuation, false);
  // The check round finds nothing: done.
  treeRound(r, run, [], []);
  assert.equal(run.state.phase, 'ended'); assert.deepEqual(ends(r.log).map(e => e[1]), ['done']);
  for (const [actions, lines] of [[[plainAdd], [lineDone]], [[atomicAdd], [{ status: 'skipped', text: 'x' }]]]) {
    const q = rig(); const other = q.runner.chainForRound(undefined, { ...ANCHOR }, 'x');
    treeRound(q, other, actions, lines);
    assert.equal(other.state.phase, 'ended', 'no atomic card applied: ends as today');
  }
});
test('tree check: a book outline chain does not start a check round', () => {
  const r = rig();
  r.panel.bookOutline = true;
  const run = r.runner.chainForRound(undefined, { ...ANCHOR }, 'book');
  treeRound(r, run, [atomicAdd], [lineDone]);
  assert.equal(run.state.phase, 'ended'); assert.equal(r.state.sends.length, 0);
});
test('tree check: stopped at the round limit while checking, the end notice and the resume point still say the tree was not checked, and the resume keeps checking', () => {
  const r = rig();
  const run = r.runner.chainForRound(undefined, { ...ANCHOR }, 'split it');
  run.state = { ...run.state, round: 8, builtAtomic: true };
  treeRound(r, run, [], []);
  assert.equal(run.state.phase, 'ended');
  const [, reason, remaining] = ends(r.log)[0];
  assert.equal(reason, 'max_rounds'); assert.match(remaining, /tree/i, 'not blank');
  const offered = r.log.find(e => e[0] === 'offerResume')[1];
  assert.equal(offered.checkingTree, true); assert.equal(offered.builtAtomic, true); assert.equal(offered.remaining, remaining);
  const q = rig();
  const p = point({ round: 9, maxRounds: 16, checkingTree: true, builtAtomic: true });
  q.panel.point = p;
  assert.equal(q.runner.resumeChatChain({ text: 'a', resume: p }), true);
  const sent = q.state.sends[0][0];
  assert.equal(sent.chain.state.builtAtomic, true); assert.equal(sent.chain.state.checkingTree, true); assert.equal(sent.chain.continuation.checkTree, true);
  // An ordinary stop with remaining filled keeps the remaining it had.
  const s = rig(); const other = s.runner.chainForRound(undefined, { ...ANCHOR }, 'y');
  other.state = { ...other.state, round: 8 };
  treeRound(s, other, [plainAdd], [lineDone], 'still to do');
  assert.equal(ends(s.log)[0][2], 'still to do');
});

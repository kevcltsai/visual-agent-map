// Research progress store: attempt guarding, preview tail, throttling and timer cleanup with a fake clock.
const assert = require('node:assert/strict');
const { test, load } = require('../support.cjs');

const { ResearchProgressStore } = load('experiences/visual-map/research-progress.ts');

function fakeClock() {
  const clock = { time: 0, timers: new Map(), next: 1 };
  clock.now = () => clock.time;
  clock.setTimeout = (callback, ms) => { const id = clock.next++; clock.timers.set(id, { at: clock.time + ms, callback }); return id; };
  clock.clearTimeout = id => { clock.timers.delete(id); };
  clock.advance = ms => {
    const target = clock.time + ms;
    for (;;) {
      const due = [...clock.timers.entries()].filter(([, timer]) => timer.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      clock.timers.delete(due[0]);
      clock.time = due[1].at;
      due[1].callback();
    }
    clock.time = target;
  };
  return clock;
}
const setup = () => {
  const clock = fakeClock();
  const store = new ResearchProgressStore(clock);
  const calls = [];
  const unsubscribe = store.subscribe(path => calls.push(path));
  return { clock, store, calls, unsubscribe };
};

test('research progress: begin, stage changes notify immediately and carry the query', () => {
  const { store, calls } = setup();
  store.begin('a.md', 'x1', 1000);
  assert.deepEqual(JSON.parse(JSON.stringify(store.get('a.md'))), { attemptId: 'x1', startedAt: 1000, stage: 'waiting', stageAt: 1000, slow: false });
  store.stage('a.md', 'x1', 'searching', 1500, 'synthetic query');
  assert.equal(store.get('a.md').stage, 'searching');
  assert.equal(store.get('a.md').query, 'synthetic query');
  assert.equal(store.get('a.md').stageAt, 1500);
  store.stage('a.md', 'x1', 'writing', 1600);
  assert.equal(store.get('a.md').query, undefined);
  assert.equal(calls.length, 3);
});

test('research progress: events from a stale attemptId are ignored', () => {
  const { store, calls } = setup();
  store.begin('a.md', 'new', 0);
  const before = calls.length;
  store.stage('a.md', 'old', 'writing', 5);
  store.markSlow('a.md', 'old', true);
  store.preview('a.md', 'old', { summary: 'stale' });
  store.stage('missing.md', 'new', 'writing', 5);
  assert.equal(store.get('a.md').stage, 'waiting');
  assert.equal(store.get('a.md').slow, false);
  assert.equal(store.get('a.md').preview, undefined);
  assert.equal(calls.length, before);
});

test('research progress: newAttempt clears preview and slow flag and resets the stage', () => {
  const { store, clock } = setup();
  store.begin('a.md', 'a1', 0);
  store.stage('a.md', 'a1', 'writing', 10);
  store.markSlow('a.md', 'a1', true);
  store.preview('a.md', 'a1', { summary: 'S', detail: 'D' });
  store.newAttempt('a.md', 'a2', 20);
  const entry = store.get('a.md');
  assert.equal(entry.attemptId, 'a2');
  assert.equal(entry.stage, 'waiting');
  assert.equal(entry.slow, false);
  assert.equal(entry.preview, undefined);
  assert.equal(entry.startedAt, 0, 'elapsed time keeps counting across attempts');
  store.preview('a.md', 'a1', { summary: 'late' });
  assert.equal(store.get('a.md').preview, undefined, 'the old attempt can no longer write');
  assert.equal(clock.timers.size, 0);
});

test('research progress: preview keeps summary and only the last 600 characters of detail', () => {
  const { store } = setup();
  store.begin('a.md', 'a1', 0);
  const detail = 'x'.repeat(500) + 'y'.repeat(600);
  store.preview('a.md', 'a1', { summary: 'Sum', detail });
  assert.equal(store.get('a.md').preview.summary, 'Sum');
  assert.equal(store.get('a.md').preview.detailTail, 'y'.repeat(600));
  store.preview('a.md', 'a1', { summary: 'Sum', detail: 'short' });
  assert.equal(store.get('a.md').preview.detailTail, 'short');
  store.preview('a.md', 'a1', {});
  assert.equal(store.get('a.md').preview, undefined, 'an empty preview retracts');
});

test('research progress: preview notifications are throttled to one per 200 ms per path', () => {
  const { store, clock, calls } = setup();
  store.begin('a.md', 'a1', 0);
  store.begin('b.md', 'b1', 0);
  calls.length = 0;
  clock.advance(1000);
  store.preview('a.md', 'a1', { detail: 'one' });
  assert.deepEqual(calls, ['a.md'], 'first preview after a quiet period notifies at once');
  clock.advance(50);
  store.preview('a.md', 'a1', { detail: 'one two' });
  clock.advance(50);
  store.preview('a.md', 'a1', { detail: 'one two three' });
  assert.equal(calls.length, 1, 'bursts inside the window are held');
  assert.equal(store.get('a.md').preview.detailTail, 'one two three', 'state is current even while notifications wait');
  store.preview('b.md', 'b1', { detail: 'other path' });
  assert.deepEqual(calls, ['a.md', 'b.md'], 'throttle is per path');
  clock.advance(99);
  assert.equal(calls.length, 2);
  clock.advance(1);
  assert.deepEqual(calls, ['a.md', 'b.md', 'a.md'], 'one trailing notification at the 200 ms mark');
  clock.advance(1000);
  assert.equal(calls.length, 3);
  assert.equal(clock.timers.size, 0);
});

test('research progress: a stage change during throttling notifies immediately and absorbs the pending preview', () => {
  const { store, clock, calls } = setup();
  store.begin('a.md', 'a1', 0);
  clock.advance(500);
  store.preview('a.md', 'a1', { summary: 'a' });
  store.preview('a.md', 'a1', { summary: 'ab' });
  const before = calls.length;
  store.stage('a.md', 'a1', 'charts', clock.now());
  assert.equal(calls.length, before + 1);
  assert.equal(clock.timers.size, 0);
  clock.advance(1000);
  assert.equal(calls.length, before + 1);
});

test('research progress: end and unsubscribe leave no pending timers', () => {
  const { store, clock, calls, unsubscribe } = setup();
  store.begin('a.md', 'a1', 0);
  clock.advance(500);
  store.preview('a.md', 'a1', { summary: 'a' });
  store.preview('a.md', 'a1', { summary: 'ab' });
  assert.equal(clock.timers.size, 1);
  store.end('a.md');
  assert.equal(clock.timers.size, 0);
  assert.equal(store.get('a.md'), undefined);
  const after = calls.length;
  clock.advance(1000);
  assert.equal(calls.length, after, 'no notification fires after end');

  store.begin('b.md', 'b1', 2000);
  clock.advance(500);
  store.preview('b.md', 'b1', { summary: 'a' });
  store.preview('b.md', 'b1', { summary: 'ab' });
  assert.equal(clock.timers.size, 1);
  unsubscribe();
  assert.equal(clock.timers.size, 0);
  assert.doesNotThrow(() => clock.advance(1000));
  store.end('missing.md');
});

test('research progress: end with an attempt id only removes the entry that attempt still owns', () => {
  const { store, calls } = setup();
  store.begin('a.md', 'run', 0);
  store.begin('a.md', 'charts-1', 5);
  store.end('a.md', 'run');
  assert.equal(store.get('a.md').attemptId, 'charts-1', 'the chart step that took over keeps its entry');
  store.end('a.md', 'charts-1');
  assert.equal(store.get('a.md'), undefined);
  assert.ok(calls.length >= 3);
});

test('research progress: the re-send handle lives only while slow and for the current attempt', () => {
  const { store } = setup();
  const resend = () => {};
  store.begin('a.md', 'a1', 0);
  store.markSlow('a.md', 'old', true, resend);
  assert.equal(store.get('a.md').slow, false, 'a stale attempt cannot raise the notice');
  store.markSlow('a.md', 'a1', true, resend);
  assert.equal(store.get('a.md').resend, resend);
  store.markSlow('a.md', 'a1', false);
  assert.equal(store.get('a.md').resend, undefined);
  store.markSlow('a.md', 'a1', true, resend);
  store.newAttempt('a.md', 'a2', 30);
  assert.equal(store.get('a.md').slow, false); assert.equal(store.get('a.md').resend, undefined);
});

test('research progress: background preview updates without subscribers allocate no timers', () => {
  const { store, clock, unsubscribe } = setup();
  store.begin('a.md', 'a1', 0);
  store.preview('a.md', 'a1', { summary: 'first' });
  assert.equal(clock.timers.size, 1);
  unsubscribe();
  store.preview('a.md', 'a1', { summary: 'background' });
  store.stage('a.md', 'a1', 'writing', clock.now());
  store.preview('a.md', 'a1', { summary: 'latest' });
  assert.equal(clock.timers.size, 0);
  assert.equal(store.get('a.md').preview.summary, 'latest');
  const calls = [];
  store.subscribe(path => calls.push(path));
  store.preview('a.md', 'a1', { summary: 'resumed' });
  assert.deepEqual(calls, ['a.md'], 'first observed update is immediate');
  store.preview('a.md', 'a1', { summary: 'resumed again' });
  assert.equal(clock.timers.size, 1);
});

test('research progress: late canceled callback cannot consume a replacement timer', () => {
  const { store, clock, calls } = setup();
  store.begin('a.md', 'a1', 0);
  store.preview('a.md', 'a1', { summary: 'old' });
  const old = [...clock.timers.values()][0].callback;
  store.newAttempt('a.md', 'a2', 0);
  store.preview('a.md', 'a2', { summary: 'new' });
  const before = calls.length;
  old();
  assert.equal(calls.length, before);
  assert.equal(clock.timers.size, 1);
  store.preview('a.md', 'a2', { summary: 'newest' });
  assert.equal(clock.timers.size, 1);
  clock.advance(200);
  assert.equal(calls.length, before + 1);
  assert.equal(store.get('a.md').preview.summary, 'newest');
});

test('research progress: cancel also releases an opaque undefined timer handle', () => {
  const clock = fakeClock();
  let callback;
  let canceled = 0;
  clock.setTimeout = fn => { callback = fn; return undefined; };
  clock.clearTimeout = handle => { assert.equal(handle, undefined); canceled++; };
  const store = new ResearchProgressStore(clock);
  let calls = 0;
  const stop = store.subscribe(() => calls++);
  store.begin('a.md', 'a1', 0);
  store.preview('a.md', 'a1', { summary: 'pending' });
  stop();
  assert.equal(canceled, 1);
  callback();
  assert.equal(calls, 1);
});

test('research progress: finished searches and opened pages are listed per attempt (site names, no repeats, capped)', () => {
  const { store, calls } = setup();
  store.begin('a.md', 'x1', 0);
  store.source('a.md', 'x1', { kind: 'search', query: ' synthetic query ' });
  store.source('a.md', 'x1', { kind: 'page', url: 'https://www.example.org/a/b?c=1' });
  store.source('a.md', 'x1', { kind: 'page', url: 'https://example.org/other' });
  store.source('a.md', 'x1', { kind: 'page', url: 'not a url' });
  store.source('a.md', 'old', { kind: 'search', query: 'stale' });
  assert.deepEqual(JSON.parse(JSON.stringify(store.get('a.md').sources)), [
    { kind: 'search', text: 'synthetic query' }, { kind: 'page', text: 'example.org' }, { kind: 'page', text: 'not a url' }
  ]);
  assert.equal(calls.length, 5, 'each new item and each further page of a site notifies at once; a stale attempt does not');
  for (let index = 0; index < 30; index++) store.source('a.md', 'x1', { kind: 'search', query: `q${index}` });
  assert.equal(store.get('a.md').sources.length, 20);
  store.newAttempt('a.md', 'x2', 5);
  assert.equal(store.get('a.md').sources, undefined, 'a new attempt starts with an empty list');
});

test('research progress: every different page is counted, also past the list and on one site; a new attempt counts anew', () => {
  const { store, calls } = setup();
  store.begin('a.md', 'x1', 0, undefined, undefined, { list: ['lookup', 'write'] });
  assert.equal(store.get('a.md').pages, undefined, 'no number before the first page');
  const open = (url, id = 'x1') => store.source('a.md', id, { kind: 'page', url });
  store.source('a.md', 'x1', { kind: 'search', query: 'q' });
  assert.equal(store.get('a.md').pages, undefined, 'a search is no page');
  open('https://example.org/a'); open('https://example.org/b');
  assert.equal(store.get('a.md').pages, 2, 'two pages of one site are two, though the list names the site once');
  const before = calls.length;
  open('https://example.org/a/'); open('https://example.org/late', 'old');
  assert.equal(store.get('a.md').pages, 2, 'the same page opened by another look-up, and a stale attempt, do not count');
  assert.equal(calls.length, before);
  for (let index = 0; index < 30; index++) open(`https://s${index}.example.org/`);
  assert.equal(store.get('a.md').sources.length, 20, 'the list keeps its limit');
  assert.equal(store.get('a.md').pages, 32);
  assert.equal(calls.length, before + 30, 'each new page is told, also when the list is full');
  store.newAttempt('a.md', 'x2', 5);
  assert.equal(store.get('a.md').pages, undefined);
  open('https://example.org/a', 'x2');
  assert.equal(store.get('a.md').pages, 1);
  store.begin('b.md', 'y', 0); store.source('b.md', 'y', { kind: 'page', url: 'https://example.org/a' });
  assert.equal(store.get('b.md').pages, 1, 'another card has its own number');
});

test('research progress: the step count keeps its total, skips nothing back and starts later entries where they are', () => {
  const { researchStepOf } = load('experiences/visual-map/research-progress.ts');
  const { store } = setup();
  const list = ['lookup', 'write', 'proof', 'image'];
  const at = () => { const step = researchStepOf(store.get('a.md')); return step && { ...step }; };
  store.begin('a.md', 'x1', 0, undefined, undefined, { list });
  assert.deepEqual(at(), { index: 1, total: 4 }, 'waiting for the model counts as looking up');
  store.stage('a.md', 'x1', 'searching', 1, 'q');
  store.stage('a.md', 'x1', 'reading', 2);
  assert.deepEqual(at(), { index: 1, total: 4 }, 'searching and reading are one step');
  store.stage('a.md', 'x1', 'writing', 3);
  assert.deepEqual(at(), { index: 2, total: 4 });
  store.newAttempt('a.md', 'x2', 3);
  assert.deepEqual(at(), { index: 2, total: 4 }, 'a new attempt starts at waiting but never counts back');
  store.end('a.md', 'x2');
  store.begin('a.md', 'proof-1', 5, undefined, undefined, 'proof');
  assert.deepEqual(at(), { index: 3, total: 4 }, 'the proofread entry starts at its own step');
  store.stage('a.md', 'proof-1', 'proof', 6);
  assert.deepEqual(at(), { index: 3, total: 4 }, 'no picture search: the run ends at 3 of 4, the total is unchanged');
  store.begin('b.md', 'proof-2', 7, undefined, undefined, 'proof');
  assert.equal(researchStepOf(store.get('b.md')), undefined, 'a later entry without a research plan counts nothing');
  store.begin('a.md', 'charts-1', 7);
  store.stage('a.md', 'charts-1', 'charts', 8);
  assert.equal(at(), undefined, 'diagrams are not counted');
});
test('the seconds of a research go on through its check and its pictures, as the chat window counts them; a new research starts at 0', () => {
  const { ResearchProgressStore } = load('experiences/visual-map/research-progress.ts'); const store = new ResearchProgressStore();
  const since = () => store.get('a.md').startedAt;
  store.begin('a.md', 'x1', 1000, 'reader', undefined, { list: ['lookup', 'write', 'proof', 'image'] }); store.end('a.md', 'x1');
  store.begin('a.md', 'proof-1', 61000, 'checker', undefined, 'proof'); assert.equal(since(), 1000); store.end('a.md', 'proof-1');
  store.begin('a.md', 'image-1', 91000, 'finder', undefined, 'image'); assert.equal(since(), 1000); store.end('a.md', 'image-1');
  store.begin('a.md', 'x2', 200000, 'reader', undefined, { list: ['lookup', 'write'] }); assert.equal(since(), 200000);
});

test('research progress: the plan follows the run: web, depth, pictures and the book', () => {
  const { planSteps } = load('experiences/visual-map/research-progress.ts');
  const ports = (web = true) => ({ proof: () => ({}), settings: () => ({ webResearch: web }) });
  const list = (context, online, run = {}, p = ports()) => [...planSteps(context, online, run, p).list];
  const check = { switches: { check: true } };
  assert.deepEqual(list({ mode: 'task', researchDepth: 'deep', visualMode: 'on' }, true), ['lookup', 'write', 'image'], 'a full research compares only when asked');
  assert.deepEqual(list({ mode: 'task', researchDepth: 'deep', visualMode: 'on', ...check }, true), ['lookup', 'write', 'proof', 'image']);
  assert.deepEqual(list({ mode: 'task', researchDepth: 'fast', visualMode: 'off' }, true), ['lookup', 'write'], 'quick research has no proofread');
  assert.deepEqual(list({ mode: 'task', researchDepth: 'fast', visualMode: 'on' }, false, {}, ports(false)), ['write'], 'web off: no look-up, no picture');
  assert.deepEqual(list({ mode: 'task', researchDepth: 'deep', visualMode: 'on', ...check }, true, { pipeline: {} }), ['lookup', 'write'], 'the book runs no proofread or picture');
  assert.deepEqual(list({ mode: 'task', researchDepth: 'deep', visualMode: 'off', ...check }, true, {}, { settings: () => ({}) }), ['lookup', 'write'], 'no proofread port, no proofread');
});

test('research progress: one step or no plan shows no count; web off starts at writing', () => {
  const { researchStepOf } = load('experiences/visual-map/research-progress.ts');
  const { store } = setup();
  store.begin('a.md', 'x', 0, undefined, undefined, { list: ['write'] });
  assert.equal(researchStepOf(store.get('a.md')), undefined);
  store.begin('a.md', 'y', 0);
  assert.equal(researchStepOf(store.get('a.md')), undefined);
  store.begin('a.md', 'z', 0, undefined, undefined, { list: ['write', 'proof'] });
  assert.deepEqual({ ...researchStepOf(store.get('a.md')) }, { index: 1, total: 2 });
});

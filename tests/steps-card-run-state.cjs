// What a card says of the AI work on it (experiences/visual-map/card-run-state.ts), from data alone: no view and no DOM is built. The
// tables record what the map's card showed before 「閱讀」 and the chat asked the same module; a changed cell is a behaviour change.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');

const { CardRunStates } = load('experiences/visual-map/card-run-state.ts', { obsidian });
const { CardRuns, NoteRuns } = load('experiences/visual-map/card-runs.ts', { obsidian });
const { ResearchStageClock } = load('experiences/visual-map/research-stage-clock.ts', { obsidian });
const { ResearchProgressStore } = load('experiences/visual-map/research-progress.ts', { obsidian });
const plain = value => JSON.parse(JSON.stringify(value));

const PATH = 'A.md', card = { id: 'a', path: PATH, parentId: 'top' }, top = { id: 'top', path: 'Top.md', parentId: null };
const batch = over => ({ status: 'running', queuedPaths: [], failedPaths: [], failures: [], succeeded: 0, total: 3, ...over });

/** A card with nothing on it. What runs is set on `now`. */
function given(note = { title: 'A', summary: 'Known.', status: 'completed' }) {
  const did = [];
  const now = { running: new Set(), tasks: new Map(), charts: new Map(), expanding: new Set(), batches: new Map(), topics: new Map(), merging: false, loading: false, picking: false, failed: undefined, feedback: true };
  const store = new ResearchProgressStore({ now: () => 0, setTimeout: () => 0, clearTimeout() {} });
  const noteRuns = new NoteRuns(Object.fromEntries(['running', 'tasks', 'charts', 'expanding', 'batches'].map(key => [key, () => now[key]])));
  const topicRuns = {
    noteRuns, runKind: () => undefined, taskController: path => now.tasks.get(path), stop() {},
    synthesis: { syntheses: () => ({ topics: now.topics }), stopSynthesis: (_, path) => did.push(`stop synthesis ${path}`) },
    failures: { of: () => now.failed }
  };
  const plugin = {
    topicRuns, researchProgress: store, expansionBatches: now.batches, settings: { language: 'en' }, modelLabel: id => id,
    expansionCoordinator: { isRunning: path => now.batches.get(path)?.status === 'running', stop: path => did.push(`stop batch ${path}`) },
    abortChartJobs: path => did.push(`stop charts ${path}`),
    get feedback() { return { available: now.feedback, report: raw => did.push(`report ${raw}`) }; }
  };
  const cardRuns = new CardRuns({
    plugin: () => plugin, owner: () => plugin, mapPath: () => 'Map.md', mapBatchKey: () => 'map', isMerging: () => now.merging,
    levels: () => ({ isWriting: () => false, isQueued: () => false, holdsStep: () => false }), treeProofRunning: () => false
  });
  const states = new CardRunStates({
    session: () => ({ map: { nodes: [top, card] }, notes: new Map(note ? [['a', note]] : []), path: 'Map.md' }),
    plugin: () => plugin, cardRuns: () => cardRuns, words: () => new ResearchStageClock({ plugin: () => plugin }),
    batchWords: counts => counts, nodeById: id => [top, card].find(node => node.id === id),
    loading: () => now.loading, picking: () => now.picking, runOwner: () => plugin
  });
  const begin = steps => store.begin(PATH, 'x', Date.now(), undefined, undefined, steps && { list: steps });
  const task = () => { now.running.add(PATH); now.tasks.set(PATH, { abort: () => did.push('stop task') }); };
  return { now, store, states, did, begin, task, of: () => states.of(card), shown: () => states.shown('a') };
}
const idea = { title: 'A', summary: '', status: 'idea' };
const failed = { title: 'A', summary: 'Known.', status: 'error', lastError: '沒有寫完。' };
/** The header of the map's card, in its order. */
const header = ({ first, slow, marks }) => [first, slow && { kind: 'slow' }, ...marks].filter(Boolean).map(({ kind, state }) => (kind === 'chip' ? state : kind)).join(' ');

test('which status stands first, and what follows it, for each work on a card and for several at once', () => {
  const synthesis = over => f => f.now.topics.set(PATH, { state: 'running', mapPath: 'Map.md', progress: 'Reading', ...over });
  const all = (...steps) => f => steps.forEach(step => step(f));
  const research = f => { f.task(); f.begin(['lookup', 'write']); };
  const slow = f => f.store.markSlow(PATH, 'x', true, () => f.did.push('resend'));
  const stream = f => f.store.preview(PATH, 'x', { summary: 'Being written' });
  const queue = f => f.now.batches.set('map', batch({ queuedPaths: [PATH] }));
  const own = over => f => f.now.batches.set(PATH, batch(over));
  const merge = f => { f.now.merging = true; };
  const charts = f => { f.begin(); f.store.stage(PATH, 'x', 'charts', 0); };
  // What is on the card: [its note, the work] => header | first words | frame | what 「閱讀」 shows first | how urgent it is from afar.
  const TABLE = {
    'nothing, researched': [undefined, () => {}, '', 'Researched', null, null, null],
    'nothing, an idea': [idea, () => {}, '', 'To research', null, null, null],
    'nothing, no note': [null, () => {}, 'error', 'Note missing', null, 'Note missing', 'failed'],
    'a failed note': [failed, () => {}, 'error', 'Task error', null, 'Task error', 'failed'],
    'a run without words yet': [undefined, f => f.task(), 'running stop', 'AI running', 'running', 'AI running', 'running'],
    'waiting for its turn': [idea, queue, 'queued', 'Research scheduled', 'queued', 'Research scheduled', 'running'],
    'running wins over waiting': [idea, all(queue, f => f.task()), 'running stop', 'AI running', 'running', 'AI running', 'running'],
    'merging wins over running': [undefined, all(merge, f => f.task()), 'running stop', 'Merging…', 'running', 'Merging…', 'running'],
    'research wins over merging': [undefined, all(merge, research), 'running stop', '0 of 2 done, Waiting for the model', 'running', '0 of 2 doneWaiting for the model · 0:00', 'running'],
    'research wins over a failed note': [failed, research, 'running stop', '0 of 2 done, Waiting for the model', 'running', '0 of 2 doneWaiting for the model · 0:00', 'failed'],
    'a slow research': [undefined, all(research, slow), 'running slow stop resend', '0 of 2 done, Waiting for the model', 'running', '0 of 2 doneWaiting for the model · 0:00', 'running'],
    'a summary being written': [undefined, all(research, stream), 'running stop', '0 of 2 done, Waiting for the model', 'running', '0 of 2 doneWaiting for the model · 0:00', 'running'],
    'charts after the run': [undefined, charts, 'running stop', 'Adding diagrams', null, 'Adding diagrams · 0:00', 'running'],
    'its own batch': [undefined, own(), 'running stop', 'Researched', null, 'Quick research of the subcards: 0 of 3 done', 'running'],
    'its own batch, with a failure': [undefined, own({ failures: ['沒有寫完。'] }), 'running stop error', 'Researched', null, 'Quick research of the subcards: 0 of 3 done', 'failed'],
    'a batch that ended well': [undefined, own({ status: 'completed' }), '', 'Researched', null, null, null],
    'a synthesis': [undefined, synthesis(), 'running stop', 'Researched', null, 'Reading', 'running'],
    'a synthesis that says nothing yet': [undefined, synthesis({ progress: '' }), 'stop', 'Researched', null, null, null],
    'a synthesis on another map': [undefined, synthesis({ mapPath: 'Other.md' }), '', 'Researched', null, null, null],
    'a stopped synthesis': [undefined, synthesis({ state: 'cancelled' }), 'error', 'Researched', null, 'AI task cancelled', 'failed'],
    'topic selection hides a synthesis': [undefined, all(synthesis(), f => { f.now.picking = true; }), '', 'Researched', null, null, null],
    'all at once': [undefined, all(research, slow, own({ failures: ['沒有寫完。'] }), synthesis()), 'running slow running stop error resend running stop', '0 of 2 done, Waiting for the model', 'running', '0 of 2 doneWaiting for the model · 0:00', 'failed'],
    'a note not read yet': [undefined, all(research, slow, f => { f.now.loading = true; }), 'stop resend', '0 of 2 done, Waiting for the model', 'running', null, null]
  };
  const actual = {}, wanted = {};
  for (const [name, [note, work, ...row]] of Object.entries(TABLE)) {
    const f = given(note);
    work(f);
    const state = f.of(), shown = f.shown();
    actual[name] = [header(state), state.said, state.frame, shown.chip?.text ?? null, shown.urgent];
    wanted[name] = row;
  }
  assert.deepEqual(actual, wanted);
});

test('while the summary is being written the step, the stage and the time stay, and so do slow and its buttons', () => {
  const f = given();
  f.task();
  f.begin(['lookup', 'write', 'image']);
  f.store.stage(PATH, 'x', 'writing', 0);
  const before = f.shown();
  f.store.preview(PATH, 'x', { summary: 'Being written' });
  const { chip, stop } = f.shown();
  assert.deepEqual(plain(chip), plain(before.chip));
  assert.deepEqual([chip.research.step, chip.research.stage, stop.text], ['1 of 3 done', 'Writing', 'Stop research']);
  f.store.markSlow(PATH, 'x', true, () => f.did.push('resend'));
  const slow = f.shown();
  assert.deepEqual([slow.chip.research.step, slow.slow, slow.resend.text], ['1 of 3 done', 'Responding slowly, still waiting', 'Resend']);
});

test('what stands in place of the summary: the one being written, else where the research looks, and only on a card without its own', () => {
  const look = note => {
    const f = given(note), seen = [];
    const see = () => seen.push(f.states.instead(card)?.kind ?? null);
    see();
    f.begin(); see();
    f.store.stage(PATH, 'x', 'searching', 0, 'tides'); see();
    f.store.preview(PATH, 'x', { summary: 'Being written' }); see();
    f.store.preview(PATH, 'x', {}); f.store.stage(PATH, 'x', 'charts', 0); see();
    return seen;
  };
  assert.deepEqual(look(idea), [null, null, 'sources', 'preview', null]);
  assert.deepEqual(look(undefined), [null, null, null, 'preview', null], 'a stored summary stays as it is');
});

test('a button does what it says, on the work that runs when it is pressed', () => {
  const press = (setup, kind) => { const f = given(); setup(f); f.shown()[kind].press(); return f.did; };
  assert.deepEqual(press(f => f.task(), 'stop'), ['stop task']);
  assert.deepEqual(press(f => f.now.batches.set(PATH, batch()), 'stop'), ['stop batch A.md']);
  assert.deepEqual(press(f => { f.begin(); f.store.stage(PATH, 'x', 'charts', 0); }, 'stop'), ['stop charts A.md']);
  assert.deepEqual(press(f => f.now.topics.set(PATH, { state: 'running', mapPath: 'Map.md', progress: '' }), 'stop'), ['stop synthesis A.md']);
  const f = given();
  f.begin();
  f.store.markSlow(PATH, 'x', true, () => f.did.push('first'));
  const { resend } = f.shown();
  f.store.markSlow(PATH, 'x', true, () => f.did.push('second'));
  resend.press();
  f.store.end(PATH);
  resend.press();
  assert.deepEqual(f.did, ['second'], 'the attempt that is on now, and nothing once it is over');
});

test('a card researched by a running batch above it is stopped through that batch', () => {
  const f = given();
  f.task();
  f.now.batches.set('Top.md', batch({ currentPath: PATH }));
  assert.equal(f.shown().stop, undefined);
});

test('why it failed: the run before the note, then its batch; the report takes the raw text, and is offered only where it can go', () => {
  const f = given(failed);
  assert.match(f.shown().failed, /沒有寫完/);
  f.now.failed = 'EACCES: permission denied, open /x';
  f.now.batches.set(PATH, batch({ status: 'completed', failures: ['另一張沒有寫完。'] }));
  const { failure } = f.of();
  assert.equal(failure.reasons.length, 2);
  assert.doesNotMatch(failure.reasons.join(), /(?<!另一張)沒有寫完/, 'what the run itself says stands for the note');
  assert.deepEqual(plain(failure.technical), ['EACCES: permission denied, open /x']);
  f.shown().report();
  assert.deepEqual(f.did, ['report EACCES: permission denied, open /x']);
  f.now.feedback = false;
  assert.equal(f.shown().report, undefined);
  assert.equal(given().shown().report, undefined, 'nothing failed');
});

test('what can be started again: a failed card on its own, a batch, and a synthesis that ended', () => {
  const again = (note, work = () => {}) => { const f = given(note); work(f); const { otherProvider, synthesis, batch: of } = f.of().again; return [otherProvider, synthesis, !!of]; };
  assert.deepEqual(again(failed), [true, false, false]);
  assert.deepEqual(again(failed, f => f.task()), [false, false, false], 'it runs again already');
  assert.deepEqual(again(failed, f => f.begin()), [false, false, false]);
  assert.deepEqual(again(failed, f => { f.now.picking = true; }), [false, false, false]);
  assert.deepEqual(again(undefined, f => f.now.topics.set(PATH, { state: 'failed', mapPath: 'Map.md', progress: '' })), [false, true, false]);
  assert.deepEqual(again(undefined, f => f.now.batches.set(PATH, batch({ status: 'completed' }))), [false, false, true]);
});

test('the chat says the stage without the search words, waiting where it waits, and nothing of a card that rests or is gone', () => {
  const f = given(idea);
  assert.equal(f.states.stage('a'), null);
  assert.equal(f.states.stage('gone'), null);
  assert.equal(f.shown() && f.states.shown('gone'), null);
  f.now.batches.set('map', batch({ queuedPaths: [PATH] }));
  assert.equal(f.states.stage('a').text, 'Research scheduled');
  f.store.begin(PATH, 'x', 7, 'm', 'Note style: short');
  f.store.stage(PATH, 'x', 'searching', 0, 'tides');
  const { text, pages, startedAt } = f.states.stage('a');
  assert.doesNotMatch(text, /tides|short/);
  assert.match(text, /\(m\)$/);
  assert.deepEqual([pages, startedAt], [0, 7]);
});

// Which AI work holds a card, for each question the view asks. The table records the behaviour as it was before the
// questions moved into experiences/visual-map/card-runs.ts; a changed cell is a behaviour change, not a test detail.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, node, map, obsidian, DEFAULT_SETTINGS } = require('./support.cjs');

const element = tag => ({ tag, children: [], dataset: {}, style: {},
  createDiv(o) { const c = element('div'); c.cls = o?.cls ?? o; this.children.push(c); return c; },
  createEl(name, o) { const c = element(name); c.cls = o?.cls; this.children.push(c); return c; },
  createSpan(o) { const c = element('span'); c.cls = o?.cls; this.children.push(c); return c; },
  setAttr(n, v) { this[n] = v; }, addClass(n) { this.cls = `${this.cls ?? ''} ${n}`; }, addEventListener() {}, removeEventListener() {}, querySelector() { return null; }, setPointerCapture() {}
});
const all = (root, pred) => [...(pred(root) ? [root] : []), ...root.children.flatMap(c => all(c, pred))];

const { VisualAgentMapView } = load('main.ts', { obsidian });
const { ResearchProgressStore } = load('experiences/visual-map/research-progress.ts', { obsidian });

function fixture() {
  const topic = node('goal');
  const aborted = [];
  const controller = name => {
    const made = new AbortController();
    made.signal.addEventListener('abort', () => aborted.push(name));
    return made;
  };
  const plugin = {
    repo: { readNote: async () => { throw new Error('not busy'); } },
    settings: { ...DEFAULT_SETTINGS, language: 'en' },
    currentModelChoice() { return { model: this.settings.cliModel, reasoning: this.settings.cliReasoning ?? 'low' }; },
    expansionBatches: new Map(), running: new Set(), quickExpandPending: new Set(),
    researchProgress: new ResearchProgressStore({ now: () => 0, setTimeout: () => 0, clearTimeout() {} }),
    abortChartJobs(path) { plugin.topicRuns.charts.abortCharts(path); }, addChartsAfterWrite() {}
  };
  const view = new VisualAgentMapView({ app: {} }, plugin);
  view.map = map([topic]);
  view.notes = new Map([[topic.id, { title: 'Goal', summary: '', status: 'idea' }]]);
  view.render = () => {};
  view.cardContext.basisNodes = () => [topic];
  view.researchStageClock.trackResearchElapsed = () => {};
  return { view, topic, plugin, controller, aborted, path: topic.path, runs: plugin.topicRuns };
}
const batch = over => ({ status: 'running', queuedPaths: [], failedPaths: [], failures: [], completed: 0, total: 1, ...over });
const synthesis = (f, over) => f.runs.synthesis.syntheses(f.view).topics.set(f.path, { state: 'running', mapPath: f.view.path, progress: '', ...over });
const levels = (f, over) => { Object.assign(f.view.treeProof.levels, { holdsStep: () => false, isWriting: () => false, isQueued: () => false, ...over }); };
const task = f => f.runs.ports.activeTasks().set(f.path, f.controller('task'));

/** One way AI work can sit on the card, each set up on its own. */
const KINDS = {
  none: () => {},
  run: f => f.plugin.running.add(f.path),
  task,
  'run+task': f => { f.plugin.running.add(f.path); task(f); },
  expand: f => f.plugin.quickExpandPending.add(f.path),
  starting: f => f.view.cardRuns.startingTasks.set(f.path, f.controller('starting')),
  progress: f => f.plugin.researchProgress.begin(f.path, 'attempt', 0),
  chart: f => f.runs.charts.charts.set(f.path, f.controller('chart')),
  batchOwn: f => f.plugin.expansionBatches.set(f.path, batch()),
  batchQueue: f => f.plugin.expansionBatches.set(f.view.runAvailability.multiResearchKey(), batch({ queuedPaths: [f.path] })),
  batchCurrent: f => f.plugin.expansionBatches.set(f.view.runAvailability.multiResearchKey(), batch({ currentPath: f.path })),
  synthesisHere: f => synthesis(f),
  synthesisElsewhere: f => synthesis(f, { mapPath: 'Other/Map.md' }),
  synthesisSource: f => { f.runs.synthesis.syntheses(f.view).selection = { state: 'running', mapPath: f.view.path, sources: [{ id: f.topic.id }] }; },
  merge: f => { f.view.mergeFlow.mergeDrafts.isMerging = id => id === f.topic.id; },
  // The runs that keep their own list of cards: 深摘要 (`ids` until its undo step), 全部改寫 / 重寫摘要, and 全部校對.
  outline: f => levels(f, { holdsStep: () => true }),
  tabWriting: f => levels(f, { isWriting: () => true }),
  tabQueued: f => levels(f, { isQueued: () => true }),
  treeProof: f => { f.view.treeProof.proofRuns.begin(f.view.researchAll.treeProofKey()); }
};

const painted = f => {
  f.view.mapCanvas.stageEl = element('div');
  f.view.renderNode(f.topic);
  return f.view.mapCanvas.stageEl;
};
/** Each question, asked the way its caller asks it. */
const QUESTIONS = {
  write: f => f.view.cardRuns.holds(f.topic, 'write'),
  merge: f => f.view.cardRuns.holds(f.topic, 'merge'),
  chat: f => f.view.cardRuns.holds(f.topic, 'chat'),
  paint: f => all(painted(f), item => /(^| )vam-node( |$)/.test(item.cls ?? ''))[0]?.dataset.status === 'running',
  stopButton: f => all(painted(f), item => item.tag === 'button' && item.cls?.includes('vam-node-stop')).length > 0,
  synthesize: async f => (await f.view.chatTurns.combine.chatSynthesize([f.topic.id], 'x').catch(() => ({}))).status === 'skipped',
  paintOrQueued: f => f.view.cardRuns.holds(f.topic, 'paintOrQueued'),
  treeProof: f => f.view.cardRuns.holds(f.topic, 'treeProof'),
  tab: f => f.view.cardRuns.holds(f.topic, 'tab'),
  textChanging: f => f.view.treeProof.workOn(f.topic.id).writing,
  anything: f => f.view.treeProof.workOn(f.topic.id).running,
  treeProofRunning: f => f.view.cardRuns.treeProofRunning()
};

// Columns: write, merge, chat, paint, stopButton, synthesize | paintOrQueued, treeProof, tab, textChanging, anything, treeProofRunning.
const TABLE = {
  none: '......' + '......',
  run: 'xxxx.x' + 'xx..x.',
  task: 'xx...x' + '.x..x.',
  'run+task': 'xxxxxx' + 'xx..x.',
  expand: 'xxxxx.' + 'xx..x.',
  starting: 'x.xxx.' + 'xx..x.',
  progress: 'x.....' + '.x..x.',
  chart: 'x.....' + '.x..x.',
  batchOwn: 'x...x.' + '.x..x.',
  batchQueue: '.x....' + 'xx..x.',
  batchCurrent: '.x....' + '....x.',
  synthesisHere: '..x.xx' + '......',
  synthesisElsewhere: '..x..x' + '......',
  synthesisSource: '.x....' + '....x.',
  merge: 'xx.x..' + 'xx..x.',
  outline: '......' + '...xx.',
  tabWriting: '......' + '..xx..',
  tabQueued: '......' + '..x...',
  treeProof: '......' + '.....x'
};

test('which AI work holds a card, per question', async () => {
  const actual = {};
  for (const [kind, setup] of Object.entries(KINDS)) {
    let row = '';
    for (const ask of Object.values(QUESTIONS)) {
      const f = fixture();
      setup(f);
      row += (await ask(f)) ? 'x' : '.';
    }
    actual[kind] = row;
  }
  assert.deepEqual(actual, TABLE);
});

test('Stop on a card (locking it) stops the starting run, the task, the charts and the synthesis', () => {
  const f = fixture();
  f.view.cardRuns.startingTasks.set(f.path, f.controller('starting'));
  task(f);
  f.runs.charts.charts.set(f.path, f.controller('chart'));
  synthesis(f, { controller: f.controller('synthesis') });
  f.view.cardRuns.stop(f.path);
  assert.deepEqual(f.aborted, ['starting', 'task', 'chart', 'synthesis']);
});

// The questions of the plugin, by note path. The table records what each caller put together for itself before (`isBusy ||
// hasTask || quickExpandPending ...`); no view is built.
const { NoteRuns } = load('experiences/visual-map/card-runs.ts', { obsidian });
const NOTE_KINDS = {
  none: {},
  run: { running: new Set(['A.md']) },
  task: { tasks: new Map([['A.md', {}]]) },
  expand: { expanding: new Set(['A.md']) },
  chart: { charts: new Map([['A.md', {}]]) },
  batchOwn: { batches: new Map([['A.md', batch()]]) },
  batchCurrent: { batches: new Map([['map', batch({ currentPath: 'A.md' })]]) },
  batchQueue: { batches: new Map([['map', batch({ queuedPaths: ['A.md'] })]]) },
  'run+batchQueue': { running: new Set(['A.md']), batches: new Map([['map', batch({ queuedPaths: ['A.md'] })]]) },
  batchDone: { batches: new Map([['A.md', batch({ status: 'done', currentPath: 'A.md', queuedPaths: ['A.md'] })]]) },
  noBatches: { expanding: undefined, batches: undefined }
};
const NOTE_COLUMNS = ['research', 'followUp', 'running', 'expandNow', 'growEnd', 'researching', 'leaveMap', 'alive', 'takeOff'];
const NOTE_TABLE = {
  none: '.........',
  run: 'xxx.xxxx.',
  task: 'xx.....xx',
  expand: 'x..xxxxx.',
  chart: '.....x...',
  batchOwn: '...x..xx.',
  batchCurrent: '.......x.',
  batchQueue: '.....xxx.',
  'run+batchQueue': 'xxx.xxxx.',
  batchDone: '.........',
  noBatches: '.........'
};
test('which AI work holds a note, per question', () => {
  const actual = {};
  for (const [kind, held] of Object.entries(NOTE_KINDS)) {
    const now = { running: new Set(), tasks: new Map(), charts: new Map(), expanding: new Set(), batches: new Map(), ...held };
    const runs = new NoteRuns(Object.fromEntries(Object.keys(now).map(key => [key, () => now[key]])));
    actual[kind] = NOTE_COLUMNS.map(question => (runs.holds('A.md', question) ? 'x' : '.')).join('');
    assert.equal(NOTE_COLUMNS.some(question => runs.holds('B.md', question)), false, 'another note is not held');
  }
  assert.deepEqual(actual, NOTE_TABLE);
});

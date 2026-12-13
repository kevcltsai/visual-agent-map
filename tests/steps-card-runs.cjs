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
    expansionBatches: new Map(), running: new Set(), quickExpandPending: new Set(), pendingSuggestions: new Map(),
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
  directions: f => synthesis(f, { state: 'directions' }),
  synthesisSource: f => { f.runs.synthesis.syntheses(f.view).selection = { state: 'running', mapPath: f.view.path, sources: [{ id: f.topic.id }] }; },
  merge: f => { f.view.mergeFlow.mergeDrafts.isMerging = id => id === f.topic.id; },
  prompt: f => f.view.livingRun.promptRuns.set(f.view.path, new Map([[f.topic.id, { status: 'running' }]]))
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
  aiCard: f => f.view.cardRuns.holds(f.topic, 'aiCard'),
  paint: f => all(painted(f), item => /(^| )vam-node( |$)/.test(item.cls ?? ''))[0]?.dataset.status === 'running',
  stopButton: f => all(painted(f), item => item.tag === 'button' && item.cls?.includes('vam-node-stop')).length > 0,
  synthesize: async f => (await f.view.chatCombine.chatSynthesize([f.topic.id], 'x').catch(() => ({}))).status === 'skipped'
};

// Columns: write, merge, chat, aiCard, paint, stopButton, synthesize.
const TABLE = {
  none: '.......',
  run: 'xxxxx.x',
  task: 'xx....x',
  'run+task': 'xxxxxxx',
  expand: 'xxxxxx.',
  starting: 'x.xxxx.',
  progress: 'x..x...',
  chart: 'x......',
  batchOwn: 'x....x.',
  batchQueue: '.x.....',
  batchCurrent: '.x.....',
  synthesisHere: '..x..xx',
  synthesisElsewhere: '..x...x',
  directions: '......x',
  synthesisSource: '.x.....',
  merge: 'xx.xx..',
  prompt: '...x...'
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

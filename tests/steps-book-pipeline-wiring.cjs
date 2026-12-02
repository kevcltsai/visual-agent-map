// Picture-book pipeline wiring (03a part 4): the plugin owns BookPipelineRuns, the view supplies the author call, the image
// probe and the backup, a closing view stops the run, and a conversation chain or multi-research blocks it. Unit level: the view
// methods run on plain objects that carry only what they read; real Obsidian behavior (an image actually loading) is UI evidence.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');
const dom = require('./support-dom.cjs');

const images = [];
const timers = [];
class FakeImg {
  constructor() { this.src = ''; this.naturalWidth = 0; images.push(this); }
}
const windowValues = {
  createFragment: dom.createFragment,
  createEl: tag => { assert.equal(tag, 'img'); return new FakeImg(); },
  setTimeout: (fn, ms) => { timers.push({ fn, ms, live: true }); return timers.length; },
  clearTimeout: id => { if (timers[id - 1]) timers[id - 1].live = false; },
  clearInterval: () => {}
};
const MODULES = load('main.ts', { obsidian }, windowValues);
const { VisualAgentMapView } = MODULES;
const Plugin = MODULES.default;
const proto = VisualAgentMapView.prototype;
const same = (actual, expected) => assert.equal(JSON.stringify(actual), JSON.stringify(expected));

test('blocked: true while a conversation chain runs or a multi-research batch is running, false otherwise', () => {
  const make = (over = {}) => ({ path: 'M.vam', multiResearchKey: () => 'multi-research:M.vam', chatChainRunner: { current: null }, plugin: { expansionBatches: new Map(), argumentRuns: { isRunning: () => false } }, ...over });
  const blocked = view => proto.bookPipelineBlocked.call(view);
  assert.equal(blocked(make()), false);
  assert.equal(blocked(make({ chatChainRunner: { current: {} } })), true);
  assert.equal(blocked(make({ bookPlanApplying: true })), true, 'the chief editor writing the plan blocks "direction is right"');
  assert.equal(blocked(make({ plugin: { expansionBatches: new Map([['multi-research:M.vam', { status: 'running' }]]) } })), true);
  assert.equal(blocked(make({ plugin: { expansionBatches: new Map([['multi-research:M.vam', { status: 'done' }]]) , argumentRuns: { isRunning: () => false } } })), false);
  assert.equal(blocked(make({ plugin: { expansionBatches: new Map(), argumentRuns: { isRunning: path => path === 'M.vam' } } })), true, 'an argument-map run blocks');
});

const probe = (url, signal = new AbortController().signal) => {
  const before = images.length;
  const result = proto.probeBookImage.call({}, url, signal);
  return { img: images[before], result };
};

function authorView(behaviour) {
  const calls = [];
  const view = {
    map: { nodes: [{ id: 'n1', path: 'N1.md' }] }, bookAuthoring: new Map(),
    researchChild: async (...args) => { calls.push(args); return behaviour(...args); }
  };
  const input = (over = {}) => ({
    mapPath: 'M.vam', nodeId: 'n1', path: 'N1.md', settings: { reader: 'kids' }, language: 'zh-TW', model: 'sonnet', reasoning: 'low',
    signal: new AbortController().signal, admission: { reserve: async () => {} }, authorize: () => true, finalize: c => c, ...over
  });
  return { view, calls, input };
}

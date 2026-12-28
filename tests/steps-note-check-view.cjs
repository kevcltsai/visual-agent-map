'use strict';
// 核對 as the map and the plugin show it: when it can be started and why not, that the first AI use of all asks, and who tells what became of a
// check when its map is closed. The checks themselves are in steps-note-check.cjs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian, DEFAULT_SETTINGS } = require('./support.cjs');
const dom = require('./support-dom.cjs');

let notices = [];
class Notice {
  constructor(message, timeout) { Object.assign(this, { message, timeout, shown: true }); notices.push(this); }
  hide() { this.shown = false; }
}
const { NoteCheckHere, checkDeskOf } = load('experiences/visual-map/note-check-view.ts', { obsidian: { ...obsidian, Notice } }, { createFragment: dom.createFragment });
const plain = value => JSON.parse(JSON.stringify(value));
const showing = () => notices.filter(item => item.shown);
const words = notice => (typeof notice.message === 'string' ? notice.message : dom.texts(notice.message).join(' '));
const press = (notice, label) => dom.find(notice.message, el => el.tag === 'button' && el.text === label).fire('click', {});

function world({ settings = {}, holds = () => false, agrees = true, lock = false, detail = 'A text.' } = {}) {
  notices = [];
  const views = [], handlers = {}, log = { asked: [], opened: [], started: [], off: 0 };
  const map = { id: 'm', nodes: [{ id: 'a', path: 'a.md' }] }, shown = { map };
  const plugin = {
    settings: { ...DEFAULT_SETTINGS, language: 'en', webResearch: true, ...settings }, views: () => views,
    app: { vault: { on: (name, run) => { handlers[name] = run; return name; }, offref: () => void log.off++ } },
    topicRuns: { noteRuns: { holds: (_path, what) => holds(what) }, noteWriter: {}, proofPorts() {} }, repo: {}, bookAiBlocked: () => false,
    currentModelChoice: () => ({ model: 'gpt-6-luna', reasoning: 'low' }),
    confirmAiUsage: async (model, run) => { log.asked.push(model); if (agrees) await run(); return agrees; },
    openMapInNewTab: async path => { log.opened.push(path); return views[0] ?? view; }, recordFailure() {}
  };
  const here = new NoteCheckHere({ session: () => ({ map: shown.map, path: 'Map.md', notes: new Map([['a', { title: 'Card A', summary: 'S.', detail }]]) }), plugin: () => plugin, runAvailability: () => ({ bookLock: () => ({ ai: lock }) }), cardRuns: () => ({ holds: (_card, what) => holds(what) }), researchPaint: () => ({ followDone() {} }), chat: () => null });
  const view = { map, closed: false, noteCheck: { moved() {}, open: id => log.opened.push(id) } };
  const desk = checkDeskOf(plugin), { checks } = desk;
  checks.start = async card => void log.started.push(card.id);
  /** What a run does to its check, told as the run tells it. */
  const check = { card: { id: 'a', path: 'a.md', title: 'Card A', mapId: 'm', mapPath: 'Map.md' }, running: true, seen: false, items: [], left: [], texts: {} };
  const runs = () => { checks.checks.set('a', check); checks.tell(check, {}); };
  const ends = change => checks.tell(check, { running: false, ...change });
  return { plugin, here, shown, view, views, log, desk, checks, check, runs, ends, handlers, node: map.nodes[0] };
}
const wrong = { id: '1', state: 'different', text: 'T', places: [], pages: [] };
const settled = () => new Promise(resolve => setImmediate(resolve));

test('it says why a card cannot be checked: a book under way, the web switched off, AI writing this card, nothing on it, or a check already running', () => {
  const off = options => { const w = world(options); return w.here.off(w.node); };
  assert.equal(off(), null);
  assert.match(off({ settings: { webResearch: false } }), /web/i);
  assert.match(off({ holds: what => what === 'researching' }), /AI/);
  assert.match(off({ holds: what => what === 'write' }), /AI/, 'a picture, a chart, a merge');
  assert.match(off({ holds: what => what === 'tab' }), /AI/, 'one of its tabs');
  assert.match(off({ lock: true }), /book/i);
  assert.ok(off({ detail: '' }) === null, 'a summary alone can be checked');
  const w = world();
  w.checks.isRunning = () => true;
  assert.ok(w.here.off(w.node));
  assert.equal(w.here.start('a'), false);
  assert.deepEqual([w.log.asked.length, showing().length], [0, 1], 'nothing is asked, the reason is said');
});
test('the first AI use of all asks before a word leaves the computer; a no starts nothing', async () => {
  const no = world({ agrees: false });
  assert.equal(no.here.start('a'), true);
  await settled();
  assert.deepEqual([no.log.asked, no.log.started], [['gpt-6-luna'], []]);
  const yes = world();
  yes.here.start('a');
  await settled();
  assert.deepEqual([yes.log.asked, yes.log.started], [['gpt-6-luna'], ['a']]);
});
test('with its map open no Notice speaks of a check; closed, one says it goes on, with Stop, and one what it came to, which opens map and result', async () => {
  const w = world();
  w.views.push(w.view);
  w.runs();
  assert.equal(showing().length, 0, 'the map says it itself');
  w.view.closed = true;
  w.desk.follow();
  w.desk.follow();
  assert.equal(showing().length, 1);
  assert.match(words(showing()[0]), /Card A/);
  let stopped = '';
  w.checks.stop = id => { stopped = id; };
  press(showing()[0], 'Stop checking');
  assert.equal(stopped, 'a');
  w.ends({ items: [wrong] });
  w.checks.tell(w.check, {});
  assert.equal(showing().length, 1, 'told once');
  assert.match(words(showing()[0]), /Card A.*1/);
  press(showing()[0], 'See the result');
  await settled();
  assert.deepEqual(plain(w.log.opened), ['Map.md', 'a']);
  assert.equal(showing().length, 0);
});
test('the map opened again takes over from the Notice, and closing Obsidian leaves none and listens to no file any more', () => {
  const w = world();
  w.runs();
  assert.equal(showing().length, 1);
  w.views.push(w.view);
  w.desk.follow();
  assert.equal(showing().length, 0);
  w.views.length = 0;
  w.desk.follow();
  w.desk.dispose();
  assert.deepEqual([showing().length, w.log.off], [0, 1]);
});

test('what became of a check is said on the open map; closing it afterwards says it no second time', () => {
  const w = world();
  w.views.push(w.view);
  w.runs();
  w.ends({ items: [wrong] });
  w.views.length = 0;
  w.checks.tell(w.check, {});
  assert.equal(showing().length, 0);
});
test('another map in the same tab: the check of the one that left goes on in a Notice', () => {
  const w = world();
  w.views.push(w.view);
  w.runs();
  assert.equal(showing().length, 0);
  w.view.map = { id: 'other', nodes: [] };
  w.shown.map = w.view.map;
  w.here.render(null);
  assert.equal(showing().length, 1);
});
test('the words say what is left, why it ended early, and that a note cannot be found; the rest can be done unless the note is gone', () => {
  const { checkWords, hasRest } = load('experiences/visual-map/note-check-view.ts', { obsidian: { ...obsidian, Notice } });
  const { check } = world();
  const of = change => ({ ...check, running: false, ...change });
  const left = [{ key: 'k', text: 'T' }];
  assert.match(checkWords(of({ items: [wrong], left })), /look at: 1 · .*not checked yet: 1/);
  assert.deepEqual([hasRest(of({ items: [wrong], left })), hasRest(of({ items: [wrong] }))], [true, false]);
  const stopped = of({ items: [wrong], why: 'stopped' });
  assert.match(checkWords(stopped), /you stopped it/);
  assert.equal(hasRest(stopped), true, 'its better sentence was never written');
  const gone = of({ items: [wrong], gone: true });
  assert.match(checkWords(gone), /cannot be found/);
  assert.equal(hasRest(gone), false);
});

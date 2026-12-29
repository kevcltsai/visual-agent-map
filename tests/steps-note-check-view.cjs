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
  const map = { id: 'm', nodes: [{ id: 'a', path: 'a.md' }] };
  const plugin = {
    settings: { ...DEFAULT_SETTINGS, language: 'en', webResearch: true, ...settings }, views: () => views,
    app: { vault: { on: (name, run) => { handlers[name] = run; return name; }, offref: () => void log.off++ }, workspace: { on: (name, run) => { handlers[name] = run; return name; }, offref: () => void log.off++ } },
    topicRuns: { noteRuns: { holds: (_path, what) => holds(what) }, noteWriter: {}, proofPorts() {} }, repo: {}, bookAiBlocked: () => false,
    currentModelChoice: () => ({ model: 'gpt-6-luna', reasoning: 'low' }),
    confirmAiUsage: async (model, run) => { log.asked.push(model); if (agrees) await run(); return agrees; },
    openMapInNewTab: async path => { log.opened.push(path); return views[0] ?? view; }, recordFailure() {}, register() {}
  };
  const here = new NoteCheckHere({ session: () => ({ map, path: 'Map.md', notes: new Map([['a', { title: 'Card A', summary: 'S.', detail }]]) }), plugin: () => plugin, runAvailability: () => ({ bookLock: () => ({ ai: lock }) }), cardRuns: () => ({ holds: (_card, what) => holds(what) }), researchPaint: () => ({ followDone() {} }), chat: () => null });
  const view = { map, closed: false, shown: true, containerEl: { isShown: () => view.shown }, noteCheck: { moved() {}, open: id => log.opened.push(id) } };
  const desk = checkDeskOf(plugin), { checks } = desk;
  checks.start = async card => void log.started.push(card.id);
  /** What a run does to its check, told as the run tells it. */
  const check = { card: { id: 'a', path: 'a.md', title: 'Card A', mapId: 'm', mapPath: 'Map.md' }, running: true, seen: false, items: [], left: [], texts: {} };
  const runs = () => { checks.checks.set('a', check); checks.tell(check, {}); };
  const ends = change => checks.tell(check, { running: false, ...change });
  return { plugin, here, view, views, log, desk, checks, check, runs, ends, handlers, node: map.nodes[0] };
}
/** Three cards; what a full research wrote on the first, with the web. */
const written = more => ({ title: 'Card', summary: 'S.', detail: 'A text.', researchDepthMark: 'full', researchMode: 'research', researchRetrievedAt: '2026-12-29T00:00:00.000Z', researchSources: ['https://a.example'], sources: ['https://a.example'], ...more });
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
test('of the cards just done, those a full research wrote and nobody compared can be checked: no quick one, none checked, none that is being checked', () => {
  const w = world();
  const { notes, map } = w.here.host.session();
  const session = { map: { ...map, nodes: ['a', 'quick', 'memory', 'done', 'running', 'web'].map(id => ({ id, path: `${id}.md` })) }, path: 'Map.md', notes };
  w.here.host.session = () => session;
  const { unsourcedHash } = load('core/research-unsourced.ts');
  for (const [id, more] of Object.entries({ a: {}, quick: { researchDepthMark: 'quick' }, memory: { webBasis: 'memory' }, done: {}, running: {} })) notes.set(id, written(more));
  notes.get('done').researchChecked = [unsourcedHash(notes.get('done'))];
  w.checks.checks.set('running', w.check);
  assert.deepEqual(plain(w.here.unchecked(['a', 'quick', 'memory', 'done', 'running', 'web', 'gone'])), ['a']);
  // Checked once, then written anew by another research: the result is about words that are gone. The diagrams still being drawn do not hide it.
  w.checks.checks.set('a', { ...w.check, running: false, card: { ...w.check.card } });
  w.checks.known.set(w.checks.checks.get('a'), new Set([unsourcedHash(notes.get('a'))]));
  const ofAnswer = () => { const { whole, otherText } = w.here.ofAnswer({ id: 'a', text: '' }); return [whole, otherText]; };
  assert.deepEqual([plain(w.here.unchecked(['a'])), ofAnswer()], [[], [true, false]], 'compared: its own result speaks');
  notes.set('a', written({ detail: 'Written anew, 12.' }));
  assert.deepEqual([plain(w.here.unchecked(['a'])), ofAnswer()], [['a'], [false, true]]);
  w.plugin.settings.webResearch = false;
  assert.deepEqual(plain(w.here.unchecked(['a'])), [], 'nothing to press without the web');
});
test('cards picked in 「怎麼提高可信度」 are compared at once, one by itself, several as one batch', async () => {
  const w = world();
  const { notes, map } = w.here.host.session();
  const session = { map: { ...map, nodes: ['a', 'b'].map(id => ({ id, path: `${id}.md` })) }, path: 'Map.md', notes };
  w.here.host.session = () => session;
  notes.set('b', written());
  const batches = [];
  w.desk.batches.start = cards => void batches.push(cards.map(card => card.id));
  w.here.startPickedCards(['a']);
  await settled();
  assert.deepEqual([w.log.started, batches], [['a'], []]);
  w.here.startPickedCards(['a', 'b']);
  await settled();
  assert.deepEqual(plain(batches), [['a', 'b']]);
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
  assert.deepEqual([showing().length, w.log.off], [0, 3], "of a changed note, of a renamed one and of another tab");
});

test('a check pressed in the note of a card, with the map behind that tab: a Notice speaks until the map is in front again', () => {
  const w = world();
  w.views.push(w.view);
  w.view.shown = false;
  w.runs();
  assert.equal(showing().length, 1, 'or the press seems to do nothing');
  w.view.shown = true;
  w.desk.follow();
  assert.equal(showing().length, 0, 'the map says it');
  w.view.shown = false;
  w.desk.follow();
  w.ends({ items: [wrong] });
  assert.match(words(showing()[0]), /Card A.*1/);
  assert.ok(w.handlers['active-leaf-change'], 'it is asked again with every change of tab');
});
test('several cards stopped half-way: one that was not begun is named so, its earlier result neither counts nor passes for this one', () => {
  const w = world(), { batches, checks } = w.desk;
  const cards = ['a', 'b', 'c', 'd'].map(id => ({ id, path: `${id}.md`, title: id, mapId: 'm', mapPath: 'Map.md' }));
  const result = (card, change) => ({ card, running: false, seen: false, items: [wrong], left: [], texts: {}, ...change });
  checks.checks.set('a', result(cards[0], {}));
  checks.checks.set('b', result(cards[1], { why: 'stopped', left: [{ key: 'k' }] }));
  const old = result(cards[2], {});
  checks.checks.set('c', old);
  // Cut off before its first sentence was compared.
  const older = result(cards[3], {}), cut = result(cards[3], { items: [], why: 'stopped', previous: older });
  checks.checks.set('d', cut);
  batches.batches.set('m', { mapId: 'm', mapPath: 'Map.md', cards, waiting: [cards[2]], now: new Set(), ended: new Map([['d', cut]]), running: false, ending: true, was: new Map([['c', old]]), seen: false });
  let many;
  w.here.show = (_id, given) => { many = given.cards(); };
  w.here.openBatch();
  assert.deepEqual(plain(many.look.map(row => [row.id, row.waits])), [['a', false], ['b', true]]);
  assert.deepEqual(plain(many.left.map(row => [row.id, row.shown, /last result/.test(row.note)])), [['c', true, true], ['d', true, true]]);
  assert.match(many.words, /3.*2/, 'three cards not through, two sentences to look at');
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
  w.desk.follow();
  assert.equal(showing().length, 1);
});
test('the words say what is left, why it ended early, and that a note cannot be found; the rest can be done unless the note is gone', () => {
  const { checkWords, hasRest } = load('experiences/visual-map/note-check-view.ts', { obsidian: { ...obsidian, Notice } });
  const { check } = world();
  const of = change => ({ ...check, running: false, ...change });
  const left = [{ key: 'k', text: 'T' }];
  assert.match(checkWords(of({ items: [wrong], left })), /in part: 1 to look at, 1 not checked yet/);
  assert.deepEqual([hasRest(of({ items: [wrong], left })), hasRest(of({ items: [wrong] }))], [true, false]);
  const stopped = of({ items: [wrong], why: 'stopped' });
  assert.match(checkWords(stopped), /you stopped it/);
  assert.equal(hasRest(stopped), true, 'its better sentence was never written');
  const gone = of({ items: [wrong], gone: true });
  assert.match(checkWords(gone), /cannot be found/);
  assert.equal(hasRest(gone), false);
});

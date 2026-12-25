// 全部研究's window (experiences/visual-map/research-pick.ts): which cards it lists, which are ticked at first, and that a run takes
// the ticked cards and no others. The runs go through the real batch paths with a fake AI.
const { test } = require('node:test');
const { watchDone } = require('./support-just-done.cjs');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');
const dom = require('./support-dom.cjs');
const { fast, raHarness, poll: until, settled, notices } = require('./support-research-plan.cjs');

const Modal = dom.makeModal();
const P = load('experiences/visual-map/research-pick.ts', { obsidian: { ...obsidian, Modal, setIcon: () => {} } });
const { summaryTextHash } = load('core/detail-ai-hash.ts', { obsidian });
const { planPicked } = load('experiences/visual-map/research-all.ts', { obsidian });
const { levelTrees } = load('experiences/visual-map/research-levels.ts', { obsidian });

const inputs = (modal, type) => dom.findAll(modal.contentEl, el => el.attrs.type === type);
const radio = (modal, depth) => inputs(modal, 'radio')[depth === 'quick' ? 0 : 1];
const buttons = modal => dom.findAll(modal.modalEl, el => el.tag === 'button');
const text = modal => dom.texts(modal.modalEl).filter(Boolean).join(' ');
const card = (id, extra = {}) => ({ id, title: id, level: 1, depth: 0, written: false, own: false, fullOnly: false, ...extra });
const tree = (rootId, ...cards) => ({ rootId, title: rootId, cards });
const mixed = () =>
  tree('r', card('r'), card('new', { depth: 1 }), card('done', { depth: 1, written: 'researched' }), card('mine', { depth: 1, own: true }), card('final', { depth: 1, fullOnly: true }));
function open(trees = [mixed()], extra = {}) {
  const started = [];
  const modal = new P.ResearchPickModal({}, { trees, roots: trees.map(item => item.rootId), depth: 'full', all: false, quick: true, web: true, start: (depth, ids) => started.push([depth, ...ids]), ...extra });
  modal.open();
  const change = (box, checked) => { box.checked = checked; box.fire('change'); };
  return { modal, started, change, go: () => buttons(modal).at(-1), ticks: () => inputs(modal, 'checkbox').map(box => !!box.checked) };
}

test('the list: every card from the root down, without a locked one; what each holds decides its tag', () => {
  const node = (id, parentId, extra = {}) => ({ id, parentId, researched: false, overview: false, ...extra });
  const note = (title, extra = {}) => ({ title, summary: '', detail: '', status: 'idea', ...extra });
  const ai = { summary: 'AI', summaryTextHash: summaryTextHash('AI') };
  const nodes = [node('r', null), node('a', 'r', { researched: true }), node('a1', 'a'), node('locked', 'r'), node('b', 'r', { researched: true, overview: true }), node('other', null)];
  const notes = new Map([
    ['r', note('Root')],
    ['a', note('A', { ...ai, status: 'completed', researchMode: 'research', researchRetrievedAt: '2026-12-22T10:00:00.000Z' })],
    ['a1', note('A1', { summary: 'typed by hand' })],
    ['locked', note('Locked')], ['b', note('B', { ...ai, status: 'completed', researchMode: 'local' })], ['other', note('Other')]
  ]);
  const [only, ...rest] = P.researchPickTrees([{ rootId: 'r', title: 'Root' }], nodes, notes, id => id === 'locked', () => false);
  assert.equal(rest.length, 0, 'only the trees asked for');
  assert.equal(only.cards.map(item => `${item.id}${item.depth}`).join(), 'r0,a1,a12,b1');
  assert.equal(only.cards.map(item => item.written || '-').join(), '-,researched,-,filled');
  assert.equal(only.cards.find(item => item.id === 'a1').own, true);
  assert.equal(only.cards.find(item => item.id === 'a').fullOnly, true, 'a short note never replaces a full text');
  assert.equal(only.cards.find(item => item.id === 'b').fullOnly, false);
});

test('ticked at first: cards with no text; not a researched one, nor one 完整研究 would take from the user', () => {
  assert.equal(P.firstPicks([mixed()], ['r'], 'full').join(), 'r,new,final');
  assert.equal(P.firstPicks([mixed()], ['r'], 'quick').join(), 'r,new,mine');
  assert.equal(P.firstPicks([mixed()], ['elsewhere'], 'full').length, 0);
});

test('opened from 快速研究 of the menu, that depth is set with its own first ticks', () => {
  const f = open(undefined, { depth: 'quick' });
  assert.deepEqual(inputs(f.modal, 'radio').map(box => !!box.checked), [true, false]);
  assert.deepEqual(f.ticks(), [true, true, false, true, false]);
});

test('全部重新研究: every card is ticked at first, a researched one and the user\'s own too; quick leaves out what it cannot take', () => {
  const f = open(undefined, { all: true });
  assert.equal(f.modal.titleEl.text, 'Re-research all');
  assert.deepEqual(f.ticks(), [true, true, true, true, true]);
  f.change(radio(f.modal, 'quick'), true);
  assert.deepEqual(f.ticks(), [true, true, true, true, false]);
});

test('nothing starts by itself; the start button takes the ticked cards once, with the depth', () => {
  const f = open();
  assert.deepEqual(f.started, []);
  assert.deepEqual(f.ticks(), [true, true, false, false, true]);
  f.change(inputs(f.modal, 'checkbox')[2], true);
  f.change(inputs(f.modal, 'checkbox')[0], false);
  f.go().click();
  f.go().click();
  assert.deepEqual(f.started, [['full', 'new', 'done', 'final']]);
});

test('快速研究: its own first ticks, no rewrite sentence, and a card it cannot take is greyed out', () => {
  const f = open();
  const quick = () => radio(f.modal, 'quick');
  f.change(quick(), true);
  assert.deepEqual(f.ticks(), [true, true, false, true, false]);
  assert.equal(inputs(f.modal, 'checkbox')[4].disabled, true);
  f.go().click();
  assert.deepEqual(f.started, [['quick', 'r', 'new', 'mine']]);
  const g = open();
  g.change(inputs(g.modal, 'checkbox')[1], false);
  g.change(radio(g.modal, 'quick'), true);
  assert.deepEqual(g.ticks(), [true, false, false, false, false], 'the ticks the user set stay');
});

test('with nothing ticked the button waits; the estimate shows only for ticked cards and with the web on', () => {
  const f = open([tree('r', card('r', { written: 'researched' }))]);
  assert.equal(f.go().disabled, true);
  assert.doesNotMatch(text(f.modal), /tokens/i);
  f.change(inputs(f.modal, 'checkbox')[0], true);
  assert.equal(f.go().disabled, false);
  assert.match(text(f.modal), /tokens/i);
  assert.doesNotMatch(text(open(undefined, { web: false }).modal), /tokens/i);
  assert.equal(inputs(open([]).modal, 'checkbox').length, 0, 'no card to research: only the sentence');
});

test('the rewrite sentence shows only when a ticked card has a text to lose', () => {
  const f = open();
  const hidden = () => !!dom.findAll(f.modal.contentEl, el => el.cls?.includes('vam-trust-note'))[1].hidden;
  assert.equal(hidden(), true);
  f.change(inputs(f.modal, 'checkbox')[2], true);
  assert.equal(hidden(), false);
  f.change(radio(f.modal, 'quick'), true);
  assert.equal(hidden(), true);
});

test('two trees: one tick for a whole tree; one tree has none', () => {
  const f = open([tree('r', card('r'), card('a')), tree('s', card('s'), card('t'))], { roots: ['r'] });
  assert.deepEqual(f.ticks(), [true, true, true, false, false, false]);
  f.change(inputs(f.modal, 'checkbox')[3], true);
  f.change(inputs(f.modal, 'checkbox')[0], false);
  f.go().click();
  assert.deepEqual(f.started, [['full', 's', 't']]);
});

test('the plan: a picked parent rests on its researched or picked cards; with none it is looked up itself', () => {
  const nodes = [{ id: 'r', parentId: null, researched: false }, { id: 'a', parentId: 'r', researched: true }, { id: 'b', parentId: 'r', researched: false }];
  const plan = (cards, ...ids) => { const made = planPicked(cards, [], () => false, undefined, new Set(ids)); return `${made.leafIds}|${made.parentIds}`; };
  assert.equal(plan(nodes, 'r'), '|r');
  assert.equal(plan(nodes, 'r', 'b'), 'b|r');
  assert.equal(plan(nodes, 'a'), 'a|', 'a researched card is done again');
  assert.equal(plan(nodes.map(node => ({ ...node, researched: false })), 'r'), 'r|');
});

test('the light level writes the picked cards only, also a single one', () => {
  const nodes = ['r', 'a', 'b'].map(id => ({ id, parentId: id === 'r' ? null : 'r', researched: false, overview: false }));
  const made = levelTrees(nodes, 'preview', ['r'], () => false, new Set(['a']));
  assert.equal(made.flatMap(item => item.cards.map(node => node.id)).join(), 'a');
});

/** A real run from the button: the window is taken out of the view, its ticks set, its start pressed. */
async function press({ knowledge = true, picks, quick = false, ...rest }) {
  const h = await fast({ make: raHarness, knowledge, children: 3, ...rest });
  h.view.notes.get(h.kids[0].id).status = 'completed';
  const left = watchDone(h.view);
  notices.length = 0;
  let options;
  h.view.uiParts.openMapModal = modal => { options = modal.options; };
  h.view.researchBar.pressResearchAll(dom.element('button'));
  assert.ok(options, 'the window opens');
  assert.equal(h.asks.length, 0);
  options.start(quick ? 'quick' : 'full', picks(h));
  await until(() => h.asks.length > 0 || h.looks.length > 0, 'the run starts');
  await until(() => !h.view.researchBar.researchAllRunning(), 'the run ends');
  await settled();
  return { h, options, left };
}
test('a failed picked card is listed by itself, and nothing is said', async () => {
  const { left } = await press({ quick: true, picks: made => [made.kids[1].id], ask: async () => { throw new Error('no'); } });
  assert.deepEqual(left().left, ['failed:Kid2']);
  assert.deepEqual(notices, []);
});
const asked = h => [...new Set(h.asks.map(entry => entry.title))].sort();

for (const knowledge of [true, false])
  test(`a run of picked cards writes those and no others, a researched one again (${knowledge ? 'topic' : 'question'} tree)`, async () => {
    const { h, options } = await press({ knowledge, picks: made => [made.kids[0].id, made.kids[2].id] });
    assert.equal(options.trees.flatMap(item => item.cards).length, 4);
    assert.deepEqual(asked(h), ['Kid1', 'Kid3']);
  });

test('a single picked card runs too', async () => {
  const { h } = await press({ picks: made => [made.kids[1].id] });
  assert.deepEqual(asked(h), ['Kid2']);
});

test('a quick text that is ticked again in quick is written again, not skipped', async () => {
  const { h, left } = await press({ quick: true, picks: made => {
    Object.assign(made.view.notes.get(made.kids[0].id), { researchOverview: true });
    return [made.kids[0].id];
  } });
  assert.deepEqual(asked(h), ['Kid1']);
  assert.deepEqual(left().done, ['Kid1']);
});

test('a picture book is not in the list', async () => {
  const h = await fast({ make: raHarness, knowledge: true, children: 1, extraTree: true });
  h.view.map.nodes.find(node => node.id === h.other.id).treeKind = 'book';
  let options;
  h.view.uiParts.openMapModal = modal => { options = modal.options; };
  h.view.researchBar.pressResearchAll(dom.element('button'));
  assert.deepEqual([...options.trees].map(item => item.title), ['Root']);
});

const chosenDepth = modal => inputs(modal, 'radio').findIndex(box => box.checked) === 0 ? 'quick' : 'full';
const doneQuick = id => card(id, { written: 'researched' });
const doneFull = id => card(id, { written: 'researched', fullOnly: true });
test('no depth pressed by name: quick, also after a quick run; full only once every card needs it', () => {
  const at = (cards, extra = {}) => open([tree('r', ...cards)], { depth: undefined, ...extra }).modal;
  assert.equal(chosenDepth(at([card('r'), card('a')])), 'quick');
  assert.equal(chosenDepth(at([doneQuick('r'), doneQuick('a')], { all: true })), 'quick');
  assert.equal(chosenDepth(at([doneFull('r'), doneQuick('a')], { all: true })), 'quick');
  const full = at([doneFull('r'), doneFull('a')], { all: true });
  assert.equal(chosenDepth(full), 'full');
  assert.equal(radio(full, 'quick').disabled, true);
  assert.match(text(full), /Needs full research/);
  const refused = open([tree('r', doneFull('r'), card('final', { fullOnly: true }))], { depth: 'quick' });
  assert.equal(chosenDepth(refused.modal), 'full');
  assert.deepEqual(refused.ticks(), [false, false], 'quick was asked for: nothing is ticked for the full one');
  const f = open(undefined, { depth: undefined, quick: false });
  f.go().click();
  assert.equal(f.started[0][0], 'full', 'a map without quick research');
});

test('both depths say what the ticked cards take, and follow the ticks; the start button says it too', () => {
  const f = open([tree('r', card('r'), card('a'))], { depth: 'quick' });
  const boxes = () => dom.findAll(f.modal.contentEl, el => el.cls?.includes('vam-research-pick-depth-row')).map(el => dom.texts(el).join(' '));
  assert.match(boxes()[0], /0\.3M–0\.4M tokens.*About 1 min/);
  assert.match(boxes()[1], /1\.2M–2\.6M tokens.*About 6 min/);
  assert.match(f.go().text, /quick research \(2\) · .*0\.3M–0\.4M tokens/);
  f.change(inputs(f.modal, 'checkbox')[1], false);
  assert.match(boxes()[1], /0\.6M–1\.3M tokens/);
  f.change(radio(f.modal, 'full'), true);
  assert.match(f.go().text, /full research \(1\) · .*0\.6M–1\.3M tokens/);
});

test('cards quick research leaves as they are are counted in words', () => {
  const f = open([tree('r', doneFull('r'), doneFull('a'), doneQuick('b'))], { all: true, depth: undefined });
  const stay = () => { const el = dom.findAll(f.modal.contentEl, item => item.cls?.includes('vam-trust-note'))[0]; return el.hidden ? '' : el.text; };
  assert.match(stay(), /need full research: 2/);
  f.change(inputs(f.modal, 'checkbox')[2], false);
  assert.match(stay(), /need full research: 2/, 'still said after a tick is changed');
  f.change(inputs(f.modal, 'checkbox')[2], true);
  f.change(radio(f.modal, 'full'), true);
  assert.equal(stay(), '');
  f.go().click();
  assert.deepEqual(f.started, [['full', 'b']], 'the ticks the user set stay');
});

test("the user's own words: on the rows when only some cards may hold them, once under the list when all do", () => {
  const notes = f => dom.findAll(f.modal.contentEl, el => el.cls?.includes('vam-trust-note')).filter(el => !el.hidden).map(el => el.text).join();
  const rows = f => dom.findAll(f.modal.contentEl, el => el.cls?.includes('vam-trust-pick-own') && /yours|your/i.test(el.text ?? '')).length;
  const some = open(undefined, { all: true });
  assert.equal(rows(some), 1);
  assert.doesNotMatch(notes(some), /you wrote/);
  const mine = id => card(id, { own: true, written: 'researched' });
  const every = open([tree('r', mine('r'), mine('a'), mine('b'))], { all: true });
  assert.equal(rows(every), 0);
  assert.match(notes(every), /you wrote.*backed up/);
  every.change(radio(every.modal, 'quick'), true);
  assert.equal(notes(every), '', 'quick research keeps that text');
});

test('quick research never writes over a full one: the card is not taken, also when the run is given it', () => {
  const nodes = ['r', 'a', 'b'].map(id => ({ id, parentId: id === 'r' ? null : 'r', researched: id !== 'r', overview: id === 'b' }));
  const [made] = levelTrees(nodes, 'preview', ['r'], () => false, new Set(['r', 'a', 'b']));
  assert.deepEqual([...made.write], ['r', 'b']);
  assert.deepEqual([...made.leave], ['researched']);
});

test('minutes: near what the measured runs took', () => {
  for (const [depth, count, low, high] of [['quick', 1, 1, 2], ['quick', 47, 4, 5], ['full', 1, 4, 8], ['full', 3, 6, 7], ['full', 47, 22, 24]]) {
    const minutes = P.researchMinutes(depth, count);
    assert.ok(minutes >= low && minutes <= high, `${depth} ${count}: ${minutes}`);
  }
});

test('快速研究 and 完整研究 of the arrow menu open the window with that depth, and run nothing', async () => {
  const h = await fast({ make: raHarness, knowledge: true, children: 2 });
  const depths = [];
  h.view.uiParts.openMapModal = modal => { depths.push(modal.options.depth); };
  for (const item of h.view.researchBar.levelItems(dom.element('button')).slice(1)) item.run();
  h.view.researchBar.pressResearchAll(dom.element('button'));
  h.view.researchBar.pressResearchAll(dom.element('button'), false, true);
  assert.deepEqual(depths, ['quick', 'full', undefined, undefined], 'the button and 全部重新研究 name none');
  assert.equal(h.asks.length + h.looks.length, 0);
});

test('「再研究」 of cards the web gave nothing for: only they are ticked, written or not, quick first, and another depth keeps the ticks', () => {
  const h = open(undefined, { depth: undefined, only: ['done', 'new'] });
  assert.equal(radio(h.modal, 'quick').checked, true);
  h.go().click();
  assert.deepEqual(h.started, [['quick', 'new', 'done']]);
  const full = open(undefined, { depth: undefined, only: ['done'] });
  full.change(radio(full.modal, 'full'), true); full.go().click();
  assert.deepEqual(full.started, [['full', 'done']]);
});

test('「再研究」 opens that window for the cards named and starts nothing', async () => {
  const h = await fast({ make: raHarness, knowledge: true, children: 2 });
  const seen = [];
  h.view.uiParts.openMapModal = modal => { seen.push(modal.options.only); };
  assert.equal(h.view.researchBar.chooseAgain([h.kids[0].id]), true);
  assert.deepEqual(seen, [[h.kids[0].id]]);
  h.view.map.nodes.push({ ...h.kids[0], id: 'alone', parentId: null });
  assert.equal(h.view.researchBar.chooseAgain([h.kids[0].id, 'alone']), false, 'a card without a tree is not in that window: the other one takes both');
  assert.equal(seen.length, 1);
  assert.equal(h.asks.length + h.looks.length, 0);
});

test('「把剩下 N 張做完」 says what it takes and starts on the press; offline there is no number to give', () => {
  for (const [depth, web, label] of [['full', true, /full research \(3\)/], ['quick', false, /quick research \(3\)/i]]) {
    let started = 0;
    const modal = new P.ResearchRestModal({}, { depth, count: 3, web, start: () => { started++; } });
    modal.open();
    assert.match(modal.titleEl.text, /3/);
    assert.equal(/token/i.test(text(modal)), web);
    const go = buttons(modal).at(-1);
    assert.match(go.text, label);
    assert.equal(started, 0, 'nothing before the press');
    go.click();
    assert.equal(started, 1);
  }
});

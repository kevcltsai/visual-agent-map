// 全部研究's window (experiences/visual-map/research-pick.ts): which cards it lists, which group is chosen at first, and that a run
// takes the cards of the choice and no others. The runs go through the real batch paths with a fake AI.
const { test } = require('node:test');
const { watchDone } = require('./support-just-done.cjs');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');
const dom = require('./support-dom.cjs');
const { fast, raHarness, poll: until, settled, notices } = require('./support-research-plan.cjs');

const Modal = dom.makeModal();
const P = load('experiences/visual-map/research-pick.ts', { obsidian: { ...obsidian, Modal, setIcon: () => {} } });
const S = load('experiences/visual-map/research-scopes.ts', { obsidian });
const { summaryTextHash } = load('core/detail-ai-hash.ts', { obsidian });
const { planPicked } = load('experiences/visual-map/research-all.ts', { obsidian });
const { levelTrees } = load('experiences/visual-map/research-levels.ts', { obsidian });

const inputs = (modal, type) => dom.findAll(modal.contentEl, el => el.attrs.type === type);
const radio = (modal, depth) => dom.findAll(modal.contentEl, el => el.attrs.name === 'vam-research-pick-depth')[depth === 'quick' ? 0 : 1];
const buttons = modal => dom.findAll(modal.modalEl, el => el.tag === 'button');
const text = modal => dom.texts(modal.modalEl).filter(Boolean).join(' ');
const card = (id, extra = {}) => ({ id, title: id, level: 1, written: false, own: false, fullOnly: false, ...extra });
/** The first card is the root; the others hang under it unless they say otherwise. */
const tree = (rootId, ...cards) => ({ rootId, title: rootId, cards: cards.map((item, i) => (i && !item.parentId ? { ...item, parentId: cards[0].id } : item)) });
const done = (id, extra = {}) => card(id, { written: 'researched', ...extra });
const mixed = () => tree('r', card('r'), card('new'), done('done'), card('mine', { own: true }), card('final', { fullOnly: true }));
function open(trees = [mixed()], extra = {}) {
  const started = [];
  const modal = new P.ResearchPickModal({}, { trees, selected: [], depth: 'full', quick: true, web: true, settings: {}, start: (depth, ids) => started.push([depth, ...ids]), ...extra });
  modal.open();
  const change = (box, checked = true) => { assert.ok(!box.disabled, 'it can be pressed'); box.checked = checked; box.fire('change'); };
  /** The rows that show, each with the heading it stands under in its name. */
  const headOf = el => { const all = el.parent.children; for (let i = all.indexOf(el); el.cls.includes('is-under') && i >= 0; i--) if (all[i].cls?.includes('vam-research-pick-head')) return `${all[i].text}: `; return ''; };
  const groups = () => dom.findAll(modal.contentEl, el => el.cls?.includes('vam-research-pick-which-row') && !el.hidden).map(el => ({ box: el.children[0], label: headOf(el) + el.children[1].text, side: el.children[2].text, disabled: !!el.children[0].disabled }));
  const group = label => { const found = groups().find(item => item.label === label); assert.ok(found, `${label}: ${groups().map(item => item.label)}`); change(found.box); };
  /** A row of the list as it stands: [box, title, tag or part]; closed branches show nothing below them. */
  const shown = el => { for (let at = el; at; at = at.parent) if (at.hidden) return false; return true; };
  const boxes = () => inputs(modal, 'checkbox').filter(shown);
  const title = box => box.parent.children.find(el => el.cls?.includes('vam-trust-pick-title')).text;
  const tick = (name, checked = true) => { const box = boxes().find(item => title(item) === name); assert.ok(box, `${name}: ${boxes().map(title)}`); change(box, checked); };
  const fold = name => { const box = boxes().find(item => title(item) === name); box.parent.parent.children[0].click(); };
  const go = () => buttons(modal).at(-1);
  return {
    modal, started, change, groups, group, tick, fold, go, boxes, title,
    byHand: () => group(HAND),
    groupOn: () => groups().find(item => item.box.checked)?.label,
    note: () => { const el = dom.findAll(modal.modalEl, item => item.cls?.includes('vam-trust-note') && item.parent?.cls?.includes('vam-next-actions'))[0]; return el.hidden ? '' : el.text; },
    ticked: () => boxes().filter(box => box.checked).map(title),
    run: () => { go().click(); return started.at(-1)?.slice(1).join(); }
  };
}
const HAND = 'Pick a branch or a few cards by hand…', CHOSEN = 'Selected on the map', CHOSEN_OWN = 'Selected on the map, with those that may be yours';
// One heading: the rows alone. More: each row stands under what it is about.
const NEW = 'Not researched yet', AGAIN = 'All, rewriting the researched ones', ALL_OWN = 'All, with those that may be yours';
const mapNew = `Whole map: ${NEW}`, mapAgain = `Whole map: ${AGAIN}`, BELOW = 'The selected cards and below';
const newIn = name => `“${name}” and below: ${NEW}`, againIn = name => `“${name}” and below: ${AGAIN}`;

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
  assert.equal(only.cards.map(item => `${item.id}<${item.parentId ?? ''}`).join(), 'r<,a<r,a1<a,b<r');
  assert.equal(only.cards.map(item => item.written || '-').join(), '-,researched,-,filled');
  assert.equal(only.cards.find(item => item.id === 'a1').own, true);
  assert.equal(only.cards.find(item => item.id === 'a').fullOnly, true, 'a short note never replaces a full text');
  assert.equal(only.cards.find(item => item.id === 'b').fullOnly, false);
});

test('chosen at first: every card with no text; not a researched one, nor one 完整研究 would take from the user', () => {
  const full = open();
  assert.equal(full.groupOn(), NEW);
  assert.equal(full.run(), 'r,new,final');
  assert.equal(open(undefined, { depth: 'quick' }).run(), 'r,new,mine');
  assert.equal(open(undefined, { depth: 'quick' }).boxes().length, 0, 'the list of cards is closed');
});

test('opened from 快速研究 of the menu, that depth is set', () => {
  const f = open(undefined, { depth: 'quick' });
  assert.deepEqual([radio(f.modal, 'quick').checked, radio(f.modal, 'full').checked], [true, false]);
});

test("「全部」: one press for the whole map, a researched card and the user's own too, with how many are rewritten; quick leaves out what it cannot take", () => {
  const f = open();
  assert.equal(f.modal.titleEl.text, 'Research all');
  f.group(AGAIN);
  assert.equal(f.note(), 'Already have content and will be rewritten: 1. The old version is kept until you close Obsidian. 1 may hold text you wrote. What is yours stays; what may be either is kept folded at the end of the card.');
  assert.equal(f.run(), 'r,new,done,mine,final');
  const g = open();
  g.group(AGAIN);
  g.change(radio(g.modal, 'quick'));
  assert.equal(g.run(), 'r,new,done,mine');
});

test('nothing starts by itself, whatever is pressed; the start button starts once', () => {
  const f = open([tree('r', card('r'), card('new'))]);
  f.byHand();
  f.fold('r');
  f.fold('r');
  f.tick('new');
  f.change(radio(f.modal, 'quick'));
  f.group(NEW);
  f.byHand();
  f.change(radio(f.modal, 'full'));
  assert.deepEqual(f.started, []);
  f.go().click();
  f.go().click();
  assert.deepEqual(f.started, [['full', 'new']]);
});

const wood = () => tree('r', done('r'), done('a'), card('a1', { parentId: 'a' }), done('a2', { parentId: 'a' }), card('a11', { parentId: 'a1' }), done('b'), done('b1', { parentId: 'b' }), card('c'));
test('one selected card: its branch is one press away, and the whole map stays the first choice', () => {
  const f = open([wood()], { selected: ['a'] });
  assert.deepEqual(f.groups().map(item => `${item.label} ${item.side}`), [`${mapNew} 3`, `${mapAgain} 8`, `${newIn('a')} 2`, `${againIn('a')} 4`, `${HAND} `]);
  assert.equal(f.groupOn(), mapNew);
  f.group(newIn('a'));
  assert.equal(f.note(), '', 'nothing is replaced');
  assert.equal(f.run(), 'a1,a11');
  const b = open([wood()], { selected: ['b'] });
  b.group(againIn('b'));
  assert.match(b.note(), /will be rewritten: 2\. The old version/);
  assert.equal(b.run(), 'b,b1');
  assert.deepEqual(open([wood()], { selected: ['c'] }).groups().map(item => item.label), [NEW, AGAIN, HAND], 'a card with nothing below it has no branch');
  assert.deepEqual(open([tree('r', card('r'), card('a'))], { selected: ['r'] }).groups().map(item => item.label), [NEW, HAND], 'the root is the whole map');
});

test('several selected cards: exactly those are the first choice; their branches are one press away', () => {
  const f = open([wood()], { selected: ['b', 'a'] });
  assert.deepEqual(f.groups().map(item => `${item.label} ${item.side}`), [`${CHOSEN} 2`, `${BELOW}: ${NEW} 2`, `${BELOW}: ${AGAIN} 6`, `${mapNew} 3`, `${mapAgain} 8`, `${HAND} `]);
  assert.equal(f.note(), 'Already have content and will be rewritten: 2. The old version is kept until you close Obsidian.');
  assert.equal(f.run(), 'a,b');
  const quick = open([wood()], { selected: ['b', 'a', 'c'], depth: 'quick' });
  assert.equal(quick.note(), f.note(), 'in quick too: it keeps the old version as well (steps-research-again.cjs)');
  quick.group(`${BELOW}: ${NEW}`);
  assert.equal(quick.note(), '', 'a group with no text yet');
  assert.equal(open([wood()], { selected: ['a1', 'c'], depth: 'quick' }).note(), '');
  const g = open([wood()], { selected: ['b', 'a1'] });
  g.byHand();
  assert.deepEqual(g.ticked(), ['Only this card', 'Only this card'], 'the list starts from them');
  g.tick('c');
  assert.equal(g.run(), 'a1,b,c');
});

test("a text of the user's among the selected cards stays in 完整研究, and that is said with the way to include it", () => {
  const f = open([mixed()], { selected: ['mine', 'new'] });
  assert.equal(f.groups()[0].side, '1');
  assert.match(f.note(), /^1 may hold your own text and stay as they are.*“with those that may be yours”/);
  assert.equal(f.run(), 'new');
  // The whole map selected: its rows are not there twice, and quick keeps a choice that shows.
  const whole = open([tree('r', card('r'), card('a', { own: true }))], { selected: ['r', 'a'] });
  assert.deepEqual(whole.groups().map(item => item.label), [CHOSEN, CHOSEN_OWN, HAND]);
  whole.group(CHOSEN_OWN);
  whole.change(radio(whole.modal, 'quick'));
  assert.equal(whole.groupOn(), CHOSEN);
  // One press adds it; under quick, which takes it anyway, that row is not there.
  const both = open([mixed()], { selected: ['mine', 'new'] });
  both.group(CHOSEN_OWN);
  assert.match(both.note(), /^1 may hold text you wrote/, 'nobody researched it: nothing about rewriting');
  both.change(radio(both.modal, 'quick'));
  assert.equal(both.groupOn(), CHOSEN);
  assert.equal(both.groups().some(item => item.label === CHOSEN_OWN), false);
  assert.match(require('node:fs').readFileSync(require('node:path').join(__dirname, '../styles.css'), 'utf8'), /\.vam-research-pick-which-row\[hidden\] \{ display: none; \}/, 'the row is a flex box: hidden alone would leave it on the screen');
  both.change(radio(both.modal, 'full'));
  both.group(CHOSEN_OWN);
  assert.equal(both.run(), 'new,mine');
  const only = open([tree('r', card('r', { own: true }), card('a', { own: true }))]);
  assert.equal(only.groupOn(), undefined);
  assert.deepEqual(only.groups().map(item => [item.side, item.disabled]), [['May be your own text, pick by hand', false], ['2', false], ['', false]]);
  assert.match(only.note(), /^2 may hold your own text.*“with those that may be yours”/, 'why nothing can be started, and the way on');
  const all = open([tree('r', card('r', { own: true }), card('a', { own: true }))]);
  all.group(ALL_OWN);
  assert.equal(all.run(), 'r,a');
  assert.equal(only.go().text, 'Choose one first');
  only.byHand();
  assert.equal(only.go().text, 'Pick a card first');
  assert.equal(only.boxes()[0].disabled, true, 'a branch never takes them');
  only.tick('a');
  assert.match(only.note(), /you wrote.*What is yours stays/);
  assert.equal(only.run(), 'a');
  const picked = open([mixed()], { selected: ['mine', 'done'] });
  picked.byHand();
  assert.deepEqual(picked.ticked(), ['done'], "the map's selection does not tick it, its own row does");
  picked.tick('mine');
  assert.match(picked.note(), /will be rewritten: 1\..*1 may hold text you wrote/);
  assert.equal(picked.run(), 'done,mine');
});

test("done again: a text that may be the user's is taken by 「全部」, and counted; the list is where it is left out", () => {
  const mine = id => done(id, { own: true });
  const cards = () => [tree('r', mine('r'), mine('a'), done('b'))];
  const f = open(cards(), { selected: ['r'] });
  assert.equal(f.groupOn(), undefined);
  assert.equal(f.note(), '');
  f.group(AGAIN);
  assert.match(f.note(), /will be rewritten: 3\..*2 of them may hold text you wrote\. What is yours stays/);
  assert.equal(f.run(), 'r,a,b');
  const left = open(cards());
  left.byHand();
  dom.findAll(left.modal.contentEl, el => el.cls?.includes('vam-trust-pick-head'))[0].children[0].click();
  assert.equal(left.run(), 'b', 'all that the AI wrote');
  // Every card of the map is such a card: the window says both ways on.
  const every = open([tree('r', mine('r'), mine('a'))]);
  assert.equal(every.go().disabled, true);
  assert.equal(every.note(), '');
  every.group(AGAIN);
  assert.equal(every.note(), 'Already have content and will be rewritten: 2. The old version is kept until you close Obsidian. 2 of them may hold text you wrote. What is yours stays; what may be either is kept folded at the end of the card.');
  // The list ticks none of them by itself.
  const own = open([tree('r', done('r'), mine('a'), mine('a1'), done('b'), ...'cdefghijkl'.split('').map(id => done(id)))].map(item => ({ ...item, cards: item.cards.map(c => (c.id === 'a1' ? { ...c, parentId: 'a' } : c)) })), { selected: ['a'] });
  own.byHand();
  assert.deepEqual([own.groupOn(), own.go().text], [HAND, 'Pick a card first']);
  own.fold('a');
  assert.deepEqual(own.boxes().map(own.title).slice(0, 5), ['r', 'Only this card', 'a', 'Only this card', 'a1']);
  assert.deepEqual(own.ticked(), []);
  own.tick('a1');
  assert.equal(own.run(), 'a1');
  // Chosen under quick, then full: the same cards.
  const over = open([tree('r', mine('r'), mine('a'))], { depth: 'quick' });
  over.group(AGAIN);
  over.change(radio(over.modal, 'full'));
  assert.equal(over.groupOn(), AGAIN);
  assert.match(over.note(), /2 of them may hold/);
  over.change(radio(over.modal, 'quick'));
  assert.equal(over.run(), 'r,a');
});

const forest = () => [
  tree('r', card('r'), card('a'), card('a1', { parentId: 'a' }), card('a2', { parentId: 'a', own: true }), card('a21', { parentId: 'a2' }), card('b'), done('b1', { parentId: 'b' }), card('c'), done('c1', { parentId: 'c', own: true })),
  tree('s', card('s'), card('s1'), card('s2'), card('s3'), card('s4'))
];
const sides = f => Object.fromEntries(f.boxes().filter(box => box.parent.parent.cls?.includes('pick-branch')).map(box => [f.title(box), box.parent.parent.children.slice(2).map(el => el.text).filter(Boolean).join(' / ')]));
test('while the window says that cards stay, the list opens on them with the rest of the group ticked', () => {
  const f = open(forest(), { selected: ['a1'] });
  f.group(newIn('r'));
  assert.match(f.note(), /^1 may hold/);
  f.byHand();
  assert.deepEqual(f.boxes().map(f.title), ['r', 'Only this card', 'a', 'Only this card', 'a1', 'a2', 'Only this card', 'a21', 'b', 'c', 's'], 'the branches with it are open, the others not');
  assert.deepEqual(sides(f), { r: '6 of 9 ticked', a: '3 of 4 ticked', a2: '1 of 2 ticked', b: '1 of 2 ticked', c: 'May be your own text / 1 of 2 ticked', s: '5' });
  assert.equal(f.run(), 'r,a,a1,a21,b,c');
  // Another group first, then the list: the ticks are those of the last one the user pressed.
  const g = open(forest(), { selected: ['a1'] });
  g.group(newIn('r'));
  g.byHand();
  g.group(mapNew);
  g.change(radio(g.modal, 'quick'));
  g.byHand();
  assert.deepEqual([sides(g).r, sides(g).s], ['7 of 9 ticked', '5 of 5 ticked'], 'the group pressed, to leave some of it out');
  dom.findAll(g.modal.contentEl, el => el.cls?.includes('vam-trust-pick-head'))[0].children[0].click();
  assert.equal(g.go().disabled, true);
  // Ticks of the user's own are never replaced.
  g.tick('s');
  g.change(radio(g.modal, 'full'));
  g.group(mapNew);
  g.byHand();
  assert.equal(g.run(), 's,s1,s2,s3,s4');
});

test('by hand: a text ticked with its branch under quick is not taken to full; the row says what a card has already', () => {
  const f = open(forest(), { depth: 'quick' });
  f.byHand();
  assert.deepEqual(sides(f), { r: '9', s: '5' });
  f.tick('r');
  assert.equal(sides(f).r, '7 of 9 ticked');
  f.change(radio(f.modal, 'full'));
  assert.deepEqual(sides(f), { r: 'May be your own text / 6 of 9 ticked', s: '5' });
  assert.match(f.note(), /^1 may hold your own text and stay/);
  f.fold('r');
  f.fold('b');
  assert.equal(sides(f).r, '6 of 9 ticked', 'open, the rows inside say it');
  const row = name => f.boxes().find(box => f.title(box) === name).parent.children.slice(1);
  assert.deepEqual(row('b1').map(el => el.text).filter(Boolean), ['b1', 'Researched']);
  assert.equal(row('b1')[1].cls, 'vam-trust-sample', 'the level stands after the title, not beside the checkbox');
  assert.equal(f.run(), 'r,a,a1,a21,b,c');
});

test('everything researched already: nothing is chosen, and both ways on are there', () => {
  const f = open([tree('r', done('r'), done('a'))], { depth: undefined });
  assert.equal(f.groupOn(), undefined);
  assert.deepEqual([f.go().disabled, f.go().text], [true, 'Choose one first']);
  assert.deepEqual(f.groups().map(item => `${item.label} ${item.side}`), [`${NEW} 0`, `${AGAIN} 2`, `${HAND} `]);
  assert.doesNotMatch(text(f.modal), /tokens/i);
  f.group(AGAIN);
  assert.match(text(f.modal), /tokens/i);
  assert.equal(f.run(), 'r,a');
  assert.doesNotMatch(text(open(undefined, { web: false }).modal), /tokens/i);
  assert.equal(inputs(open([]).modal, 'radio').length, 0, 'no card to research: only the sentence');
  assert.deepEqual(open([tree('r', card('r'))]).groups().map(item => item.label), [NEW], 'one card: nothing to pick by hand');
});

test('several trees: the tree of the selected card is chosen, never more than before; without one the whole map', () => {
  const two = () => [tree('r', card('r'), card('a'), card('a1', { parentId: 'a' })), tree('s', card('s'), card('t'))];
  const f = open(two(), { selected: ['a'] });
  assert.deepEqual(f.groups().map(item => `${item.label} ${item.side}`), [`${mapNew} 5`, `${newIn('r')} 3`, `${newIn('a')} 2`, `${HAND} `]);
  assert.equal(f.groupOn(), newIn('r'));
  assert.equal(open(two()).run(), 'r,a,a1,s,t');
  // The other tree is done: the same cards stand under both headings, and those of this tree are chosen, not nothing.
  const half = open([tree('r', card('r'), card('a')), tree('s', done('s'), done('t'))], { selected: ['a'] });
  assert.equal(half.groupOn(), newIn('r'));
  assert.equal(half.run(), 'r,a');
  assert.equal(open(two(), { tree: 's', selected: ['a'] }).run(), 's,t', 'opened for one tree by name');
  const spent = open([tree('r', done('r'), done('a')), tree('s', card('s'), card('t'))], { selected: ['a'] });
  assert.equal(spent.groupOn(), undefined, 'the tree is done: the bigger group is not chosen in its place');
});

test('by hand: a branch ticks everything below it that has no text yet, says how many, and opens to its cards', () => {
  const f = open([wood(), ...'defghi'.split('').map(id => tree(id, card(id), card(`${id}1`)))]);
  f.byHand();
  assert.equal(f.go().disabled, true, 'nothing is ticked');
  assert.deepEqual(f.boxes().map(f.title), ['r', 'd', 'e', 'f', 'g', 'h', 'i'], 'closed into trees');
  f.tick('r');
  assert.deepEqual([f.ticked(), f.boxes()[0].indeterminate], [[], true], 'not a full tick: the cards done before are left out');
  assert.match(text(f.modal), /3 of \d+ ticked/);
  f.fold('r');
  assert.deepEqual(f.boxes().map(f.title).slice(0, 5), ['r', 'Only this card', 'a', 'b', 'c']);
  assert.deepEqual(f.ticked(), ['c']);
  f.tick('Only this card');
  f.tick('c', false);
  assert.equal(f.boxes()[0].indeterminate, true);
  f.fold('r');
  f.fold('d');
  f.tick('d1');
  assert.equal(f.run(), 'r,a1,a11,d1');
  const g = open([wood()]);
  g.byHand();
  g.tick('b');
  assert.match(g.note(), /will be rewritten: 2/, 'a branch with nothing left is done again');
  g.tick('b', false);
  assert.equal(g.go().disabled, true);
});

test('by hand: all, none, and the ticks stay when another group or depth was looked at', () => {
  const f = open();
  f.byHand();
  const every = () => dom.findAll(f.modal.contentEl, el => el.cls?.includes('vam-trust-pick-head'))[0].children[0];
  assert.deepEqual([every().text, f.ticked().length], ['Clear', 3], 'the group that left a card out, ticked');
  every().click();
  every().click();
  assert.equal(f.ticked().includes('mine'), false, "the user's own text is ticked one by one");
  f.group(NEW);
  f.byHand();
  f.change(radio(f.modal, 'quick'));
  assert.match(f.note(), /need full research: 1/);
  assert.equal(f.boxes().find(box => f.title(box) === 'final').disabled, true);
  f.change(radio(f.modal, 'full'));
  every().click();
  assert.equal(f.go().disabled, true);
});

test('a map with a locked root, and one with cards by the hundred', () => {
  const f = open([{ rootId: 'r', title: 'Root', cards: [card('a'), card('b'), card('b1', { parentId: 'b' })] }]);
  f.byHand();
  f.tick('Root');
  assert.equal(f.run(), 'a,b,b1');
  const many = Array.from({ length: 12 }, (_, i) => tree(`t${i}`, card(`t${i}`), ...Array.from({ length: 60 }, (_, k) => card(`t${i}-${k}`))));
  const g = open(many);
  g.byHand();
  assert.equal(inputs(g.modal, 'checkbox').length, 12, 'closed rows are not made');
  assert.equal(S.choiceForest(many[0])[0].cards.length, 61);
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

const chosenDepth = modal => (radio(modal, 'quick').checked ? 'quick' : 'full');
const doneFull = id => done(id, { fullOnly: true });
test('no depth pressed by name: quick, also after a quick run; full only once every card needs it', () => {
  const at = (cards, extra = {}) => open([tree('r', ...cards)], { depth: undefined, ...extra }).modal;
  assert.equal(chosenDepth(at([card('r'), card('a')])), 'quick');
  assert.equal(chosenDepth(at([done('r'), done('a')])), 'quick');
  assert.equal(chosenDepth(at([doneFull('r'), done('a')])), 'quick');
  const full = at([doneFull('r'), doneFull('a')]);
  assert.equal(chosenDepth(full), 'full');
  assert.equal(radio(full, 'quick').disabled, true);
  assert.match(text(full), /Needs full research/);
  const refused = open([tree('r', doneFull('r'), card('final', { fullOnly: true }))], { depth: 'quick' });
  assert.equal(chosenDepth(refused.modal), 'full');
  assert.equal(refused.groupOn(), undefined, 'quick was asked for: nothing is chosen for the full one');
  assert.equal(refused.go().disabled, true);
  const f = open(undefined, { depth: undefined, quick: false });
  f.go().click();
  assert.equal(f.started[0][0], 'full', 'a map without quick research');
});

test('quick leaves a text that is not all the AI\'s in place and says so; only full counts it as rewritten', () => {
  const f = open([tree('r', done('r'), done('a', { own: true, kept: true }), card('b', { own: true, kept: true }))], { depth: 'quick' });
  f.group(AGAIN);
  assert.equal(f.note(), 'Already have content and will be rewritten: 1. The old version is kept until you close Obsidian. Keep the text they have, with new text added: 2.');
  f.change(radio(f.modal, 'full'));
  assert.match(f.note(), /will be rewritten: 2\..*2 may hold text you wrote/);
});

test('a card named like its tree: each group has its heading, and every row says which one it is under', () => {
  const f = open([tree('AI', card('AI'), card('x', { title: 'AI' }), card('y', { parentId: 'x' })), tree('s', card('s'))], { selected: ['x'] });
  assert.equal(dom.findAll(f.modal.contentEl, el => el.cls?.includes('vam-research-pick-head')).length, 3);
  assert.deepEqual(f.groups().slice(0, 2).map(item => item.box.attrs['aria-label']), [`Whole map ${NEW}`, `“AI” and below ${NEW}`]);
});

test('a map with full research and new cards, under quick: 「全部」 would rewrite nothing, so it says what it needs instead of a number', () => {
  const f = open([tree('r', doneFull('r'), doneFull('a'), card('b'))], { depth: 'quick' });
  assert.deepEqual(f.groups().map(item => [item.label, item.side, item.disabled]), [[NEW, '1', false], [AGAIN, 'Needs full research', true], [HAND, '', false]]);
  assert.equal(f.note(), '');
  f.change(radio(f.modal, 'full'));
  f.group(AGAIN);
  assert.match(f.note(), /^Already have content and will be rewritten: 2\. The old version is kept until you close Obsidian\.$/);
  assert.equal(f.run(), 'r,a,b');
  // Back to quick, the choice is not quietly another one.
  const back = open([tree('r', doneFull('r'), doneFull('a'), card('b'))]);
  back.group(AGAIN);
  back.change(radio(back.modal, 'quick'));
  assert.deepEqual([back.groupOn(), back.go().disabled], [undefined, true]);
});

test('selected cards that only 完整研究 takes: said on their row, never a jump to the bigger run', () => {
  const f = open([tree('r', doneFull('r'), doneFull('a'), card('b'))], { depth: undefined, selected: ['r', 'a'] });
  assert.equal(chosenDepth(f.modal), 'quick');
  assert.deepEqual([f.groups()[0].side, f.groups()[0].disabled], ['Needs full research', true]);
  assert.equal(f.groupOn(), undefined);
  f.change(radio(f.modal, 'full'));
  assert.equal(f.groupOn(), CHOSEN);
  assert.equal(f.run(), 'r,a');
});

test('both depths say what the chosen cards take, and follow the choice; the start button says it too', () => {
  const f = open([tree('r', card('r'), card('a'))], { depth: 'quick' });
  const boxes = () => dom.findAll(f.modal.contentEl, el => el.cls?.includes('vam-research-pick-depth-row')).map(el => dom.texts(el).join(' '));
  assert.match(boxes()[0], /0\.3M–0\.4M tokens.*About 1 min/);
  assert.match(boxes()[1], /1\.1M–2\.4M tokens.*About 5 min/);
  assert.match(f.go().text, /quick research \(2\) · .*0\.3M–0\.4M tokens/);
  f.byHand();
  f.tick('a');
  assert.match(boxes()[1], /0\.6M–1\.2M tokens/);
  f.change(radio(f.modal, 'full'));
  assert.match(f.go().text, /full research \(1\) · .*0\.6M–1\.2M tokens/);
});

test('cards quick research leaves as they are are counted in words', () => {
  const f = open([tree('r', doneFull('r'), doneFull('a'), done('b'))], { depth: undefined });
  f.group(AGAIN);
  assert.match(f.note(), /need full research: 2/);
  assert.equal(f.groups()[1].side, '1');
  f.change(radio(f.modal, 'full'));
  assert.doesNotMatch(f.note(), /need full research/);
  assert.equal(f.run(), 'r,a,b');
});

test("the user's own words in 「全部」: how many; quick research keeps them", () => {
  const mine = id => done(id, { own: true });
  const every = open([tree('r', mine('r'), mine('a'), mine('b'))]);
  every.group(AGAIN);
  assert.match(every.note(), /you wrote.*What is yours stays/);
  every.change(radio(every.modal, 'quick'));
  assert.match(every.note(), /3 of them may hold text you wrote.*yours stays.*kept folded/);
  const some = open();
  some.byHand();
  assert.equal(dom.findAll(some.modal.contentEl, el => el.cls?.includes('vam-trust-pick-own') && /yours|your/i.test(el.text ?? '')).length, 1, 'said on its row in the list');
});

test('quick research never writes over a full one: the card is not taken, also when the run is given it', () => {
  const nodes = ['r', 'a', 'b'].map(id => ({ id, parentId: id === 'r' ? null : 'r', researched: id !== 'r', overview: id === 'b' }));
  const [made] = levelTrees(nodes, 'preview', ['r'], () => false, new Set(['r', 'a', 'b']));
  assert.deepEqual([...made.write], ['r', 'b']);
  assert.deepEqual([...made.leave], ['researched']);
});

test('quick research with the switches on: says it checks the pages, and its estimate is a floor', () => {
  const quick = settings => {
    const { modal } = open(undefined, { settings });
    const row = dom.findAll(modal.contentEl, el => String(el.cls ?? '').split(' ').includes('vam-research-pick-depth-row'))[0];
    return dom.findAll(row, el => el.text).map(el => el.text).join(' | ');
  };
  assert.match(quick({}), /M–.*About \d+ min/);
  assert.doesNotMatch(quick({}), /check/i, 'nothing is said of a check that is not made (the owner, 2026-12-28)');
  const checked = quick({ quickProof: true });
  assert.match(checked, /Checks the web pages again.*M tokens or more.*min or more/);
  assert.match(quick({ quickFindImages: true }), /M tokens or more/);
});

test('minutes: near what the measured runs took', () => {
  for (const [depth, count, low, high] of [['quick', 1, 1, 2], ['quick', 47, 4, 5], ['full', 1, 4, 8], ['full', 3, 5, 6], ['full', 47, 21, 23]]) {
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
  assert.deepEqual(depths, ['quick', 'full', undefined], 'the button names none');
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
    const modal = new P.ResearchRestModal({}, { depth, count: 3, web, settings: {}, start: () => { started++; } });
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

// Where the cards of a first map stand while the AI writes them (growth-layout.ts). Pure; the cards are synthetic.
const { test } = require('node:test');
const strict = require('node:assert/strict');
const { load } = require('./support.cjs');
const { foldedGrowth, foldedLayout, growthCards, growthBranch, growthLayout } = load('experiences/visual-map/growth-layout.ts');
const plain = value => JSON.parse(JSON.stringify(value));

const card = (ref, parentId = '') => ({ ref, parentId, title: ref, summary: '' });
const BRANCHES = ['a', 'b', 'c', 'd', 'e'];
/** The two orders an AI writes in: the whole first level first, or one branch after the other. */
const ORDERS = {
  level: [card('r'), ...BRANCHES.map(b => card(b, 'new:r')), ...BRANCHES.flatMap(b => [1, 2, 3].map(n => card(b + n, `new:${b}`)))],
  branch: [card('r'), ...BRANCHES.flatMap(b => [card(b, 'new:r'), ...[1, 2, 3].map(n => card(b + n, `new:${b}`))])]
};
const LAYOUTS = ['right', 'left', 'down', 'up', 'balanced', 'radial', 'timeline', 'fishbone'];
const stepsOf = cards => cards.map((_, i) => growthCards({
  cards: cards.slice(0, i), titles: [], actions: [], writing: { parentId: cards[i].parentId, title: '' }
}));

test('growth: in every arrangement and both writing orders no card covers another', () => {
  for (const direction of LAYOUTS)
    for (const [name, cards] of Object.entries(ORDERS))
      for (const step of stepsOf(cards)) {
        const boxes = [...growthLayout(step, { direction }, () => 100, growthBranch(step)?.id)];
        strict.equal(boxes.length, step.length);
        for (const [id, box] of boxes)
          for (const [other, o] of boxes)
            if (other < id) strict.ok(box.x + box.width <= o.x || o.x + o.width <= box.x || box.y + box.height <= o.y || o.y + o.height <= box.y, `${direction} ${name}: ${id} covers ${other}`);
      }
});

test('growth: the cards stand still while a branch fills up; they make room only when the next branch opens', () => {
  for (const direction of LAYOUTS) {
    let before = null, branch = null, moves = 0;
    for (const step of stepsOf(ORDERS.level)) {
      const open = growthBranch(step)?.id ?? null;
      const place = growthLayout(step, { direction }, () => 100, open);
      const moved = before && [...before].some(([id, box]) => Math.hypot(place.get(id).x - box.x, place.get(id).y - box.y) > 1);
      if (moved && direction === 'right') strict.notEqual(open, branch, `a card moved inside a branch at step ${step.length}`);
      if (moved) moves++;
      [before, branch] = [place, open];
    }
    strict.ok(moves <= BRANCHES.length, `${direction}: ${moves} moves`);
  }
});

test('growth: folded, only the first level and the open branch are shown, and the closed ones say how much they hold', () => {
  const step = growthCards({ cards: [...ORDERS.level, card('a1x', 'new:a1')], titles: [], actions: [], writing: null });
  const id = name => step.find(item => item.title === name).id;
  const open = foldedGrowth(step, id('b'));
  strict.deepEqual(plain(open.cards.map(item => item.title)), ['r', ...BRANCHES, 'b1', 'b2', 'b3']);
  strict.deepEqual([open.under.get(id('a')), open.under.get(id('b')), open.under.get(id('c'))], [4, undefined, 3]);
  strict.equal(foldedGrowth(step, null).cards.length, 6);
});

test('growth: the unfinished card keeps its id when done, a card under an unknown parent is left out, and the branch being written is named', () => {
  const cards = [card('r'), card('a', 'new:r'), card('x', 'new:nowhere')];
  const writing = growthCards({ cards, titles: [], actions: [], writing: { parentId: 'new:a', title: 'Gr' } });
  strict.deepEqual(plain(writing.map(item => [item.id, item.writing])), [['growing-0', false], ['growing-1', false], ['growing-3', true]]);
  strict.equal(growthBranch(writing).title, 'a');
  const done = growthCards({ cards: [...cards, card('a1', 'new:a')], titles: [], actions: [], writing: null });
  strict.equal(done.at(-1).id, 'growing-3');
  strict.equal(growthBranch(done), undefined);
  strict.equal(growthBranch(growthCards({ cards, titles: [], actions: [], writing: { parentId: 'new:r', title: 'Wa' } })).title, 'Wa');
  strict.equal(growthBranch(growthCards({ cards: [], titles: [], actions: [], writing: { parentId: '', title: 'Coffee' } })), undefined);
});

test('growth: a listed title keeps its place and id when its card is written, also when the wording differs, and one no card came for goes at the end', () => {
  const titles = ['Coffee', 'Beans', 'Water', 'Time', 'Extra'];
  const at = (cards, writing, ended = false) => plain(growthCards({ titles, cards, actions: [], writing, ended }).map(c => [c.id, c.title, c.waiting]));
  strict.deepEqual(at([], null), titles.map((title, i) => [`listed-${i}`, title, true]));
  const cards = [card('Coffee'), card('Water', 'new:Coffee'), card('w1', 'new:Water')];
  strict.deepEqual(at(cards, { parentId: 'new:Coffee', title: 'Ti' }), [
    ['listed-0', 'Coffee', false], ['listed-1', 'Beans', true], ['listed-2', 'Water', false], ['listed-3', 'Ti', false], ['listed-4', 'Extra', true], ['growing-2', 'w1', false]
  ]);
  strict.deepEqual(at([...cards, card('The beans', 'new:Coffee')], null, true).map(([id, title]) => [id, title]), [['listed-0', 'Coffee'], ['listed-1', 'The beans'], ['listed-2', 'Water'], ['growing-2', 'w1']]);
});

test('growth: with the first level listed first, writing branch by branch moves cards only when a branch opens', () => {
  const titles = ['r', ...BRANCHES];
  let before = null, branch = null;
  ORDERS.branch.forEach((next, i) => {
    const step = growthCards({ titles, cards: ORDERS.branch.slice(0, i), actions: [], writing: { parentId: next.parentId, title: next.title } });
    const open = growthBranch(step)?.id ?? null;
    const place = growthLayout(step, { direction: 'right' }, () => 100, open);
    const moved = before && [...before].some(([id, box]) => Math.hypot(place.get(id).x - box.x, place.get(id).y - box.y) > 1);
    if (moved && branch === open) strict.equal(next.title, `${step.find(c => c.id === open).title}1`, `moved inside a branch at ${next.title}`);
    [before, branch] = [place, open];
  });
});

test('growth: folded on a tree growing sideways, going from branch to branch moves no first-level card, keeps the height and covers no card', () => {
  const titles = ['r', ...BRANCHES, 'f', 'g'];
  const cards = [card('r'), ...titles.slice(1).flatMap(b => [card(b, 'new:r'), ...[1, 2, 3].map(n => card(b + n, `new:${b}`)), card(`${b}1x`, `new:${b}1`)])];
  for (const direction of ['right', 'left']) {
    let before = null;
    cards.forEach((next, i) => {
      const step = growthCards({ titles, cards: cards.slice(0, i), actions: [], writing: { parentId: next.parentId, title: next.title } });
      const open = growthBranch(step)?.id ?? null;
      const shown = foldedGrowth(step, open).cards;
      const place = foldedLayout(shown, { direction }, () => 100, open);
      strict.equal(place.size, shown.length);
      const level = shown.filter(c => c.id.startsWith('listed-')).map(c => plain(place.get(c.id)));
      if (before) strict.deepEqual(level, before, `${direction}: the first level moved at ${next.title}`);
      before = level;
      const [top, bottom] = [Math.min(...level.map(b => b.y)), Math.max(...level.map(b => b.y + b.height))];
      const boxes = [...place];
      for (const [id, box] of boxes) {
        strict.ok(box.y >= top - 1 && box.y + box.height <= bottom + 1, `${direction}: ${id} stands outside at ${next.title}`);
        for (const [other, o] of boxes)
          if (other < id) strict.ok(box.x + box.width <= o.x || o.x + o.width <= box.x || box.y + box.height <= o.y || o.y + o.height <= box.y, `${direction}: ${id} covers ${other}`);
      }
    });
  }
});

// Where the cards of a first map stand while the AI writes them (growth-layout.ts). Pure; the cards are synthetic.
const { test } = require('node:test');
const strict = require('node:assert/strict');
const { load } = require('./support.cjs');
const { growthCards, growthBranch, growthLayout } = load('experiences/visual-map/growth-layout.ts');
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
  cards: cards.slice(0, i), actions: [], writing: { parentId: cards[i].parentId, title: '' }
}));

test('growth: in every arrangement and both writing orders no card covers another, and no card moves while a five-branch map grows', () => {
  for (const direction of LAYOUTS)
    for (const [name, cards] of Object.entries(ORDERS)) {
      const seen = new Map();
      for (const step of stepsOf(cards)) {
        const boxes = [...growthLayout(step, { direction }, () => 100)];
        strict.equal(boxes.length, step.length);
        for (const [id, box] of boxes) {
          const before = seen.get(id);
          if (before) strict.ok(Math.hypot(box.x - before.x, box.y - before.y) < 1, `${direction} ${name}: ${id} moved from ${before.x},${before.y} to ${box.x},${box.y}`);
          seen.set(id, box);
          for (const [other, o] of boxes)
            if (other < id) strict.ok(box.x + box.width <= o.x || o.x + o.width <= box.x || box.y + box.height <= o.y || o.y + o.height <= box.y, `${direction} ${name}: ${id} covers ${other}`);
        }
      }
    }
});

test('growth: the unfinished card keeps its id when done, a card under an unknown parent is left out, and the branch being written is named', () => {
  const cards = [card('r'), card('a', 'new:r'), card('x', 'new:nowhere')];
  const writing = growthCards({ cards, actions: [], writing: { parentId: 'new:a', title: 'Gr' } });
  strict.deepEqual(plain(writing.map(item => [item.id, item.writing])), [['growing-0', false], ['growing-1', false], ['growing-3', true]]);
  strict.equal(growthBranch(writing), 'a');
  const done = growthCards({ cards: [...cards, card('a1', 'new:a')], actions: [], writing: null });
  strict.equal(done.at(-1).id, 'growing-3');
  strict.equal(growthBranch(done), '');
  strict.equal(growthBranch(growthCards({ cards, actions: [], writing: { parentId: 'new:r', title: 'Wa' } })), 'Wa');
  strict.equal(growthBranch(growthCards({ cards: [], actions: [], writing: { parentId: '', title: 'Coffee' } })), '');
});

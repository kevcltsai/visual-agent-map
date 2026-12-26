// 全部重新研究: every card of the chosen trees is researched again, offered by the arrow menu and by 全部研究 when nothing is left.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const dom = require('./support-dom.cjs');
const { fast, raHarness, answer, poll: until, settled, notices } = require('./support-research-plan.cjs');

const AGAIN = 'Re-research all';
const running = h => h.view.researchBar.researchAllRunning();
const ended = async h => { await until(() => !running(h), 'the run ends'); await settled(); };
const titles = h => h.asks.map(entry => entry.title).sort();
const backups = h => [...h.contents].filter(([file]) => /note-versions/.test(file));
const researched = (h, ...ids) => {
  for (const [id, note] of h.view.notes) if (!ids.length || ids.includes(id)) note.status = 'completed';
};

/** A tree of Root and its Kids, every card researched already. */
async function tree({ knowledge = true, ...rest } = {}) {
  const h = await fast({ make: raHarness, knowledge, children: 2, ...rest });
  researched(h);
  // The tree picker hangs inside the canvas overlay.
  h.view.contentEl = dom.element('div');
  h.view.contentEl.createDiv('vam-canvas-overlay');
  return h;
}

/** The menus the view opens from here on: titles, and a way to press one. */
function menus(h) {
  const opened = [];
  h.view.uiParts.newMenu = () => {
    const items = [];
    const show = () => opened.push(items);
    return {
      addItem: build => {
        const item = { title: '', setTitle: title => { item.title = title; return item; }, setIcon: () => item, onClick: run => { item.run = run; return item; }, setChecked: () => item, setDisabled: () => item };
        build(item);
        items.push(item);
      },
      addSeparator: () => {},
      showAtMouseEvent: show,
      showAtPosition: show
    };
  };
  return opened;
}
const openArrow = h => h.view.treeProofMenu.openTreeProofMenu({}, dom.element('button'));
const pick = (items, title) => items.find(item => item.title === title);

test('完整研究 of the arrow menu with every card researched opens the window with nothing ticked; no card is asked', async () => {
  const h = await tree();
  let options;
  h.view.uiParts.openMapModal = modal => { options = modal.options; };
  const opened = menus(h);
  openArrow(h);
  pick(opened[0], 'Full research').run();
  assert.equal(options.depth, 'full');
  assert.equal(options.trees[0].cards.filter(card => card.written).length, 3);
  assert.equal(h.asks.length, 0);
});

test('the arrow menu offers it at any time; its window ticks every card, and a start takes researched and unresearched cards alike, under the switches as they are now', async () => {
  const h = await tree();
  researched(h);
  h.view.notes.get(h.kids[1].id).status = 'idea';
  h.host.settings.webResearch = false;
  const opened = menus(h);
  openArrow(h);
  let options;
  h.view.uiParts.openMapModal = modal => { options = modal.options; };
  pick(opened[0], AGAIN).run();
  assert.equal(options.all, true);
  assert.equal(h.asks.length, 0, 'nothing runs before its start');
  options.start('full', options.trees[0].cards.map(card => card.id));
  await until(() => h.asks.length === 3, 'every card is asked');
  await ended(h);
  assert.deepEqual(titles(h), ['Kid1', 'Kid2', 'Root']);
  assert.ok(h.asks.every(entry => entry.context.researchMode === 'local'), 'the web switch applies');
});

test('a question tree: the leaves are researched again and the parent integrates them', async () => {
  const h = await tree({ knowledge: false });
  await h.view.researchAll.startResearchAll(undefined, true);
  await ended(h);
  assert.deepEqual(titles(h), ['Kid1', 'Kid2', 'Root']);
});

test('a single card left to write is still rewritten whole, with its backup', async () => {
  const h = await tree({ children: 1 });
  await h.repo.writeAiLocked(h.root.path, true);
  h.view.notes.get(h.root.id).aiLocked = true;
  await h.view.researchAll.startResearchAll(undefined, true);
  await ended(h);
  assert.deepEqual(titles(h), ['Kid1'], 'the locked card is skipped');
  assert.equal(backups(h).length, 1);
});

test('two trees: both are in the window, for the whole map, whatever card is selected', async () => {
  const h = await tree({ extraTree: true });
  h.view.selection.replaceMulti([h.other.id]);
  const opened = menus(h);
  let options;
  h.view.uiParts.openMapModal = modal => { options = modal.options; };
  openArrow(h);
  pick(opened[0], AGAIN).run();
  assert.equal(options.trees.length, 2);
  assert.deepEqual([options.all, options.only], [true, undefined]);
  options.start('full', [h.other.id, h.otherKid.id]);
  await until(() => h.asks.length === 2, 'the picked tree');
  await ended(h);
  assert.deepEqual(titles(h), ['Other', 'OtherKid']);
});

test('not offered while a run is on, nor on a map without tree areas; the narrow ⋯ has it too', async () => {
  const h = await tree({ holds: ['ask'] });
  const header = { querySelector: selector => (selector.includes('vam-research-all') ? {} : null) };
  const narrow = () => h.view.headerLayout.narrowHeaderItems(header, undefined).map(item => item.title);
  assert.ok(narrow().includes(AGAIN));
  const opened = menus(h);
  const run = h.view.researchAll.startResearchAll(undefined, true);
  await until(() => h.write.hit.length > 0, 'running');
  openArrow(h);
  assert.equal(pick(opened[0], AGAIN), undefined);
  assert.equal(narrow().includes(AGAIN), false);
  h.write.open();
  await run;
  await ended(h);
});

test('a card whose call fails keeps its old note; the others are rewritten', async () => {
  const h = await tree({ ask: entry => { if (entry.title === 'Kid1') throw new Error('broke'); return answer(entry); } });
  const before = (await h.note(h.kids[0])).detail;
  await h.view.researchAll.startResearchAll(undefined, true);
  await ended(h);
  assert.equal((await h.note(h.kids[0])).detail, before);
  assert.notEqual((await h.note(h.kids[1])).detail, before);
});

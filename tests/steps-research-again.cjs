// 全部重新研究: every card of the chosen trees is researched again, offered by the arrow menu and by 全部研究 when nothing is left.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const dom = require('./support-dom.cjs');
const { fast, raHarness, answer, poll: until, settled, notices } = require('./support-research-plan.cjs');

const AGAIN = 'Re-research all';
const running = h => h.view.researchBar.researchAllRunning();
const ended = async h => { await until(() => !running(h), 'the run ends'); await settled(); };
const titles = h => h.asks.map(entry => entry.title).sort();
const backups = h => [...h.contents].filter(([file]) => /Backup/i.test(file));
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

test('完整研究 of the arrow menu with every card researched says so and what to choose, and opens the menu; its entry researches every card again', async () => {
  const h = await tree();
  const opened = menus(h);
  const start = notices.length;
  h.view.researchBar.pressResearchAll(dom.element('button'), false, false, undefined, true);
  await until(() => opened.length === 1, 'the menu opens');
  assert.equal(notices.length, start + 1);
  assert.ok(notices.at(-1).includes('3 cards') && notices.at(-1).includes(AGAIN), notices.at(-1));
  assert.equal(h.asks.length, 0);
  assert.ok(pick(opened[0], AGAIN), 'the entry is there');
  pick(opened[0], AGAIN).run();
  await until(() => h.asks.length === 3, 'every card is asked');
  await ended(h);
  assert.deepEqual(titles(h), ['Kid1', 'Kid2', 'Root']);
  assert.equal(backups(h).length, 3, 'each replaced note is kept');
});

test('the arrow menu offers it at any time; it takes researched and unresearched cards alike, under the switches as they are now', async () => {
  const h = await tree();
  researched(h);
  h.view.notes.get(h.kids[1].id).status = 'idea';
  h.host.settings.webResearch = false;
  const opened = menus(h);
  openArrow(h);
  pick(opened[0], AGAIN).run();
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

test('two trees: the trees are picked first, and only the picked ones are researched again', async () => {
  const h = await tree({ extraTree: true });
  h.view.selection.replaceMulti([h.other.id]);
  const opened = menus(h);
  openArrow(h);
  pick(opened[0], AGAIN).run();
  const picker = h.view.treeProofMenu.treePicker;
  assert.ok(picker, 'the picker is open');
  assert.equal(picker.pop.el.attrs['aria-label'], 'Re-research all: which trees');
  assert.equal(h.asks.length, 0);
  dom.find(picker.pop.el, item => item.cls?.includes('vam-tree-picker-start')).click();
  await until(() => h.asks.length === 2, 'the picked tree');
  await ended(h);
  assert.deepEqual(titles(h), ['Other', 'OtherKid']);
});

test('two trees, the picked one all researched: the menu opens and re-researches that tree without asking again', async () => {
  const h = await tree({ extraTree: true });
  h.view.selection.replaceMulti([h.other.id]);
  const opened = menus(h);
  h.view.researchBar.pressResearchAll(dom.element('button'), false, false, undefined, true);
  dom.find(h.view.treeProofMenu.treePicker.pop.el, item => item.cls?.includes('vam-tree-picker-start')).click();
  await until(() => opened.length === 1, 'the menu opens');
  pick(opened[0], AGAIN).run();
  assert.equal(h.view.treeProofMenu.treePicker, null);
  await until(() => h.asks.length === 2, 'the picked tree');
  await ended(h);
  assert.deepEqual(titles(h), ['Other', 'OtherKid']);
});

test('完整研究 of the arrow menu with a card still unresearched: only that card, no menu', async () => {
  const h = await tree();
  h.view.notes.get(h.kids[1].id).status = 'idea';
  const opened = menus(h);
  h.view.researchBar.pressResearchAll(dom.element('button'), false, false, undefined, true);
  await until(() => h.asks.length === 1, 'the open card');
  await ended(h);
  assert.deepEqual(titles(h), ['Kid2']);
  assert.equal(opened.length, 0);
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

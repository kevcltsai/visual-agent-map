// 「全部」 in 全部研究's window: every card of the trees is researched again. Until 0.41 this was an entry of its own, 全部重新研究.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const dom = require('./support-dom.cjs');
const { fast, raHarness, answer, poll: until, settled, notices } = require('./support-research-plan.cjs');

const { load, obsidian } = require('./support.cjs');
const { detailAiHash } = load('core/detail-ai-hash.ts', { obsidian });
/** What a start with every card of the map chosen does. */
const allAgain = h => h.view.researchAll.startResearchAll(undefined, false, new Set(h.view.map.nodes.map(node => node.id)));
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

test('「補上每張卡的重點」 stands in the arrow menu and in the narrow one, also on a map without tree areas, and does what the command does', async () => {
  for (const knowledge of [undefined, false]) {
    const h = await tree(knowledge === false ? { knowledge } : undefined), name = 'Add key points to every card', pressed = [];
    h.view.conclude.asked = points => pressed.push(points);
    const opened = menus(h);
    openArrow(h);
    pick(opened[0], name).run();
    const header = { querySelector: selector => (selector.includes('vam-research-all') ? {} : null) };
    h.view.headerLayout.narrowHeaderItems(header, undefined).find(item => item.title === name).action();
    assert.deepEqual(pressed, [true, true]);
  }
});

test('全部研究 opens the one window; a start with every card takes researched and unresearched cards alike, under the switches as they are now', async () => {
  const h = await tree();
  researched(h);
  h.view.notes.get(h.kids[1].id).status = 'idea';
  h.host.settings.webResearch = false;
  let options;
  h.view.uiParts.openMapModal = modal => { options = modal.options; };
  h.view.researchBar.pressResearchAll(dom.element('button'));
  assert.equal(h.asks.length, 0, 'nothing runs before its start');
  options.start('full', options.trees[0].cards.map(card => card.id));
  await until(() => h.asks.length === 3, 'every card is asked');
  await ended(h);
  assert.deepEqual(titles(h), ['Kid1', 'Kid2', 'Root']);
  assert.ok(h.asks.every(entry => entry.context.researchMode === 'local'), 'the web switch applies');
});

test('a question tree: the leaves are researched again and the parent integrates them', async () => {
  const h = await tree({ knowledge: false });
  await allAgain(h);
  await ended(h);
  assert.deepEqual(titles(h), ['Kid1', 'Kid2', 'Root']);
});

test('a single card left to write is still rewritten whole, with its backup', async () => {
  const h = await tree({ children: 1 });
  await h.repo.writeAiLocked(h.kids[0].path, true);
  h.view.notes.get(h.kids[0].id).aiLocked = true;
  await allAgain(h);
  await ended(h);
  assert.deepEqual(titles(h), ['Root'], 'the locked card is skipped');
  assert.equal(backups(h).length, 1);
});

test('two trees: both are in the window, whatever card is selected', async () => {
  const h = await tree({ extraTree: true });
  h.view.selection.replaceMulti([h.other.id]);
  let options;
  h.view.uiParts.openMapModal = modal => { options = modal.options; };
  h.view.researchBar.pressResearchAll(dom.element('button'));
  assert.equal(options.trees.length, 2);
  assert.equal(options.only, undefined);
  options.start('full', [h.other.id, h.otherKid.id]);
  await until(() => h.asks.length === 2, 'the picked tree');
  await ended(h);
  assert.deepEqual(titles(h), ['Other', 'OtherKid']);
});

test('no second entry for it: the arrow menu and the narrow ⋯ list the levels and the check, and neither while a run is on', async () => {
  const h = await tree({ holds: ['ask'] });
  const header = { querySelector: selector => (selector.includes('vam-research-all') ? {} : null) };
  const narrow = () => h.view.headerLayout.narrowHeaderItems(header, undefined).map(item => item.title);
  const opened = menus(h);
  openArrow(h);
  assert.equal(opened[0].length, 6, `three levels, the check, the points, the settings: ${opened[0].map(item => item.title)}`);
  assert.ok(opened[0].every(item => !/again|re-research/i.test(item.title)) && narrow().every(title => !/again|re-research/i.test(title)));
  const run = allAgain(h);
  await until(() => h.write.hit.length > 0, 'running');
  openArrow(h);
  assert.equal(opened[1].length, 1, 'only the settings');
  h.write.open();
  await run;
  await ended(h);
});

test('nothing left: the notice names the button and the row that do them all again', async () => {
  const h = await tree();
  notices.length = 0;
  await h.view.researchAll.startResearchAll();
  assert.match(notices.join(), /press “Research all” and choose “All”/);
  assert.equal(h.asks.length, 0);
});

test('a quick research over a text keeps the old version too, as the window says', async () => {
  const h = await tree({ children: 1 });
  await h.repo.updateNote(h.kids[0].path, { detail: 'An earlier text.', detailAiHash: detailAiHash('An earlier text.') });
  Object.assign(h.view.notes.get(h.kids[0].id), { researchOverview: true });
  await h.view.treeProof.levels.start('preview', undefined, undefined, new Set([h.kids[0].id]));
  await until(() => h.asks.length > 0, 'asked');
  await ended(h);
  assert.equal(backups(h).length, 1);
});

test('a quick research over words of the user leaves them and adds to them, as the window and the AI menu say', async () => {
  const h = await tree({ children: 1 });
  await h.repo.updateNote(h.kids[0].path, { detail: 'Words of my own.' });
  Object.assign(h.view.notes.get(h.kids[0].id), { researchOverview: true, detail: 'Words of my own.' });
  let options;
  h.view.uiParts.openMapModal = modal => { options = modal.options; };
  h.view.researchBar.pressResearchAll(dom.element('button'));
  assert.equal(options.trees[0].cards.find(card => card.id === h.kids[0].id).kept, true);
  options.start('quick', [h.kids[0].id]);
  await until(() => h.asks.length > 0, 'asked');
  await ended(h);
  const { detail } = await h.note(h.kids[0]);
  assert.ok(detail.includes('Words of my own.') && detail.length > 'Words of my own.'.length, detail);
});

test('a card whose call fails keeps its old note; the others are rewritten', async () => {
  const h = await tree({ ask: entry => { if (entry.title === 'Kid1') throw new Error('broke'); return answer(entry); } });
  const before = (await h.note(h.kids[0])).detail;
  await allAgain(h);
  await ended(h);
  assert.equal((await h.note(h.kids[0])).detail, before);
  assert.notEqual((await h.note(h.kids[1])).detail, before);
});

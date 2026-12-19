// The tabs of a knowledge tree: the same tree in another tone. What a tab shows, and what showing it may and may not touch.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load, obsidian, plain } = require('./support.cjs');
const { fast, raHarness, notices } = require('./support-research-plan.cjs');
const { element } = require('./support-dom.cjs');
const { translate } = load('i18n.ts');
const tabs = load('core/plain-language/tabs.ts', { obsidian });
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const DRAFT = { name: '十歲小孩', instruction: '講給十歲小孩聽' };
async function tree({ children = 2 } = {}) {
  const h = await fast({ make: raHarness, knowledge: true, children });
  h.calls = [];
  h.view.treeProof.levels.plainRun.call = async request => {
    h.calls.push(request);
    return { texts: new Map(request.cards.map(card => [card.id, { summary: `白話：${card.summary}`, preview: `白話預覽：${card.summary}`, content: '' }])), rejected: new Map(), lacking: new Set() };
  };
  h.sync = async () => { for (const node of h.view.map.nodes) h.view.notes.set(node.id, await h.repo.readNote(node.path, h.view.map)); };
  h.view.mapWrite.hydrate = h.sync;
  for (const node of [h.root, ...h.kids]) await h.repo.updateNote(node.path, { summary: `原文 ${node.id}`, autoPreview: `原文預覽 ${node.id}` });
  await h.sync();
  h.view.render = () => {};
  h.pv = h.view.treeProof.plain;
  h.files = () => JSON.stringify([...h.contents.entries()]);
  h.undos = [];
  h.pv.offerUndo = (message, undo) => h.undos.push({ message, undo });
  h.add = async (draft = DRAFT) => { await h.pv.addTab(h.root.id, draft); h.pv.display(h.view.map.nodes); return h.pv.tabsOf(h.root.id).at(-1); };
  h.read = async () => { h.pv.cache.clear(); await h.pv.afterPaint(); }; // the test vault's files keep one modification time
  return h;
}

test('a tree has no tab until one is added; a new tab is shown at once with empty cards: no question, no AI, no note written', async () => {
  const h = await tree();
  assert.equal(h.pv.tabsOf(h.root.id).length, 0);
  assert.equal(h.pv.any(), false);
  h.view.plugin.confirmAiUsage = async () => assert.fail('nothing is asked');
  const note = () => h.app.vault.read(h.app.vault.getAbstractFileByPath(h.kids[0].path));
  const before = await note();
  const tab = await h.add();
  assert.deepEqual(plain(h.pv.tabsOf(h.root.id)), [{ id: tab.id, ...DRAFT }]);
  assert.equal(h.pv.activeTab(h.root.id), tab.id);
  assert.equal(h.calls.length, 0);
  assert.equal(await note(), before);
  assert.equal(h.pv.summaryOf(h.kids[0].id), undefined);
  assert.deepEqual(plain(h.pv.previewNote(h.kids[0].id, { title: 'T', summary: 'S', preview: 'ORIGINAL' })), { title: 'T', summary: '', preview: '' }, 'the original text is not shown in its place');
});

test('全部改寫 on a tab writes the tab each tree shows; the cards then show its texts', async () => {
  const h = await tree();
  await h.add();
  await h.view.treeProof.rewritePlain();
  assert.equal(h.calls[0].style, DRAFT.instruction);
  await h.read();
  assert.match(h.pv.summaryOf(h.kids[0].id), /^白話：原文/);
  const shown = h.pv.previewNote(h.kids[0].id, { summary: 'S', preview: 'ORIGINAL' });
  assert.match(shown.preview, /^白話預覽/);
  const other = { summary: 'S', preview: 'P' };
  assert.equal(h.pv.previewNote('someone-else', other), other);
});

test('switching between the original and a tab writes nothing, and going back draws the cards as they were', async () => {
  const h = await tree();
  const tab = await h.add();
  await h.view.treeProof.rewritePlain();
  const before = h.files();
  const nodes = JSON.stringify(h.view.map.nodes);
  assert.ok(h.pv.display(h.view.map.nodes).every(node => node.height === undefined));
  await h.pv.select(h.root.id, null);
  assert.equal(JSON.stringify(h.pv.display(h.view.map.nodes)), nodes);
  assert.equal(h.pv.holds(h.kids[0].id), false);
  await h.pv.select(h.root.id, tab.id);
  await h.pv.select(h.root.id, null);
  assert.equal(JSON.stringify(h.view.map.nodes), nodes);
  assert.equal(h.files(), before, 'Map.md and the notes did not change');
  assert.equal(h.calls.length, 1, 'and nothing is sent');
});

test('at most three tabs per tree', async () => {
  const h = await tree();
  for (const name of ['A', 'B', 'C', 'D']) await h.add({ name, instruction: name });
  assert.deepEqual(plain(h.pv.tabsOf(h.root.id).map(tab => tab.name)), ['A', 'B', 'C']);
  assert.match(notices.at(-1), /3/);
});

test('a changed name and tone are saved without rewriting anything, with an undo', async () => {
  const h = await tree();
  const tab = await h.add();
  await h.view.treeProof.rewritePlain();
  await h.pv.editTab(h.root.id, tab.id, { name: '新名字', instruction: '新語氣' });
  assert.deepEqual(plain(h.pv.tabsOf(h.root.id)), [{ id: tab.id, name: '新名字', instruction: '新語氣' }]);
  assert.equal(h.calls.length, 1);
  await h.view.treeProof.rewritePlain();
  assert.equal(h.calls.length, 1, 'a new tone alone does not make the cards old');
  await h.view.treeProof.rewritePlain([h.root.id], true);
  assert.equal(h.calls.at(-1).style, '新語氣', '全部重新改寫 applies it');
  await h.undos.at(-1).undo();
  assert.equal(h.pv.tabsOf(h.root.id)[0].name, DRAFT.name);
});

test('deleting a tab asks nothing and goes back to the original; its undo brings the tab back with its texts, shown again', async () => {
  const h = await tree();
  const tab = await h.add();
  await h.view.treeProof.rewritePlain();
  await h.pv.deleteTab(h.root.id, tab.id);
  h.pv.display(h.view.map.nodes);
  assert.equal(h.pv.any(), false);
  assert.equal(h.pv.tabsOf(h.root.id).length, 0);
  await h.undos.at(-1).undo();
  h.pv.display(h.view.map.nodes);
  await h.read();
  assert.equal(h.pv.activeTab(h.root.id), tab.id);
  assert.match(h.pv.summaryOf(h.kids[0].id), /^白話：/);
});

test('a click on a summary of a tab edits the tab\'s summary, never the original\'s; titles are not typed in a tab', async () => {
  const h = await tree();
  assert.equal(h.view.treeProof.tabSummary(h.kids[0]), undefined, 'on the original the usual editing applies');
  await h.add();
  await h.view.treeProof.rewritePlain();
  await h.read();
  const edit = h.view.treeProof.tabSummary(h.kids[0]);
  assert.match(edit.text, /^白話：/);
  await edit.save('我改的');
  await h.read();
  assert.equal(h.pv.summaryOf(h.kids[0].id), '我改的');
  assert.match((await h.note(h.kids[0])).summary, /^原文/);
  const body = read('experiences/visual-map/card-body.ts');
  assert.ok(!/createEl\("button"|vam-plain-(mark|state|card-button)/.test(body), 'a card of a tab has no button, mark or state of its own');
});

const marks = load('experiences/visual-map/plain-tab-place.ts');
const AREA = { width: 1000, height: 600 };
const SIZE = { width: 42, height: 200 };

test('a bookmark sits outside the tree\'s right edge, and inside the window\'s when that edge is off screen, in the middle of what shows', () => {
  const place = (tree, obstacles = []) => marks.placeMarks([tree], [SIZE], AREA, obstacles)[0];
  assert.deepEqual(plain(place({ left: 100, top: 100, right: 500, bottom: 500 })), { x: 500, y: 200, edge: false });
  assert.deepEqual(plain(place({ left: -300, top: -900, right: 1500, bottom: 2000 })), { x: 958, y: 200, edge: true });
  assert.equal(place({ left: 100, top: 100, right: 990, bottom: 500 }).edge, true, 'no room outside');
  assert.equal(place({ left: 100, top: 560, right: 500, bottom: 900 }).y, 392, 'kept inside the window');
  for (const gone of [
    { left: 100, top: 700, right: 500, bottom: 900 },
    { left: 100, top: -900, right: 500, bottom: -10 },
    { left: -900, top: 100, right: -10, bottom: 500 },
    { left: 1100, top: 100, right: 1400, bottom: 500 }
  ])
    assert.equal(place(gone), null, JSON.stringify(gone));
});

test('a bookmark stays clear of the floating controls it would cover', () => {
  const zoom = { left: 700, top: 540, right: 988, bottom: 588 };
  const at = marks.placeMarks([{ left: 0, top: 300, right: 1500, bottom: 900 }], [SIZE], AREA, [zoom])[0];
  assert.ok(at.y + SIZE.height <= zoom.top - 8, String(at.y));
});

test('in a short window the column ends above the zoom bar, and a tab keeps room for its whole short name', () => {
  const zoom = { left: 900, top: 360, right: 992, bottom: 392 };
  assert.deepEqual(plain(marks.roomAt(950, 42, 400, [zoom])), [8, 352]);
  assert.match(fs.readFileSync('styles.css', 'utf8'), /\.vam-plain-bar button \{[^}]*min-height: calc\(2\.4em \+ 16px\)/);
  assert.match(fs.readFileSync('styles.css', 'utf8'), /button\.vam-plain-c0 \{ flex-shrink: 0; \}/);
});

test('where the buttons cannot fit between the controls the column goes compact, so none ends up under them', async () => {
  const h = await tree();
  await h.add();
  h.view.mapCanvas.viewportEl = { clientWidth: 900, clientHeight: 200, getBoundingClientRect: () => ({ left: 0, top: 0, right: 900, bottom: 200, width: 900, height: 200 }) };
  const stage = element('stage');
  h.view.treeProof.plainBar.mount(stage);
  h.view.treeProof.plainBar.paint([{ rootId: h.root.id, kind: 'knowledge', rect: { x: 0, y: 0, w: 400, h: 200 } }]);
  const bar = stage.querySelector('.vam-plain-bar');
  const at = (scrollHeight, offsetHeight) => {
    Object.assign(bar, { scrollHeight, offsetHeight });
    h.view.treeProof.plainBar.place();
    return bar.classes.includes('is-tight');
  };
  assert.equal(at(260, 184), true);
  assert.equal(at(150, 150), false);
  assert.match(fs.readFileSync('styles.css', 'utf8'), /\.vam-plain-bar\.is-tight button \{ flex-shrink: 1; min-height: 22px; padding: 2px 0; \}/);
});

test('two trees each have their own; at the window\'s edge only the tree in the middle of the screen, and none lie on each other', () => {
  const wide = (top, bottom) => ({ left: -100, top, right: 1500, bottom });
  const atEdge = marks.placeMarks([wide(-500, 100), wide(150, 900)], [SIZE, SIZE], AREA, []);
  assert.equal(atEdge[0], null);
  assert.ok(atEdge[1]);
  const apart = marks.placeMarks([{ left: 0, top: 0, right: 300, bottom: 260 }, { left: 0, top: 300, right: 300, bottom: 600 }], [SIZE, SIZE], AREA, []);
  assert.ok(apart[0] && apart[1]);
  const crowded = marks.placeMarks([{ left: 0, top: 200, right: 300, bottom: 300 }, { left: 0, top: 320, right: 300, bottom: 420 }], [SIZE, SIZE], AREA, []);
  assert.equal(crowded.filter(Boolean).length, 1);
  const strip = marks.placeMarks([{ left: 0, top: 0, right: 300, bottom: 320 }, { left: 0, top: 560, right: 600, bottom: 900 }], [SIZE, SIZE], AREA, []);
  assert.ok(strip[0]);
  assert.equal(strip[1], null, 'a tree that barely shows does not hang its column beside another');
});

test('a tree\'s tabs are a column: the original, each tab in its own colour, then ⋯; the names are on hover; arrows change the tab', async () => {
  const h = await tree();
  const bar = () => {
    const stage = element('stage');
    h.view.treeProof.plainBar.mount(stage);
    h.view.treeProof.plainBar.paint([{ rootId: h.root.id, kind: 'knowledge', rect: { x: 0, y: 0, w: 400, h: 200 } }]);
    return stage.querySelector('.vam-plain-bar');
  };
  await h.add({ name: 'A', instruction: 'a' });
  const second = await h.add({ name: 'B', instruction: 'b' });
  const shown = bar();
  assert.equal(shown.attrs['aria-orientation'], 'vertical');
  assert.ok(shown.children.every(item => item.tag === 'button'), 'the tree\'s name is not repeated here');
  const [original, a, b, more] = shown.children;
  assert.ok([original, a, b].every((item, i) => item.classes.includes(`vam-plain-c${i}`)));
  assert.ok(more.classes.includes('vam-plain-more'));
  assert.deepEqual([original, a, b].map(item => item.attrs['aria-selected']), ['false', 'false', 'true']);
  assert.deepEqual([original, a, b].map(item => item.attrs.tabindex), ['-1', '-1', '0']);
  assert.equal(a.attrs['aria-label'], 'A');
  const press = async key => {
    for (const fn of b.listeners.keydown) fn({ key, preventDefault() {}, stopPropagation() {} });
    await new Promise(resolve => setTimeout(resolve, 20));
  };
  await press('ArrowDown');
  assert.equal(h.pv.activeTab(h.root.id), undefined, 'after the last tab comes the original');
  await press('ArrowUp');
  assert.equal(h.pv.activeTab(h.root.id), h.pv.tabsOf(h.root.id)[0].id);
  assert.ok(second);
});

test('switching keeps the card in the middle of the screen where it is, and only moves the view', async () => {
  const h = await tree();
  const tab = await h.add();
  await h.pv.select(h.root.id, null);
  const [first, middle] = [h.kids[0].id, h.kids[1].id];
  const viewport = h.view.map.viewport;
  Object.assign(viewport, { x: 10, y: -400, zoom: 1.5 });
  const drawn = places => new Map(Object.entries(places).map(([id, [x, y]]) => [id, { offsetLeft: x, offsetTop: y, offsetWidth: 320, offsetHeight: 100 }]));
  h.view.mapCanvas.viewportEl = { clientWidth: 1000, clientHeight: 600 };
  h.view.mapCanvas.cardEls = drawn({ [first]: [300, 0], [middle]: [300, 400] });
  h.view.render = () => { h.view.mapCanvas.cardEls = drawn({ [first]: [300, 0], [middle]: [340, 900] }); };
  let moved = 0;
  h.view.mapCamera.transform = () => moved++;
  h.view.mapCamera.saveViewport = () => {};
  const before = [viewport.x + 300 * 1.5, viewport.y + 400 * 1.5];
  const nodes = JSON.stringify(h.view.map.nodes);
  await h.pv.select(h.root.id, tab.id);
  assert.deepEqual([viewport.x + 340 * 1.5, viewport.y + 900 * 1.5], before);
  assert.equal(viewport.zoom, 1.5);
  assert.ok(moved);
  assert.equal(JSON.stringify(h.view.map.nodes), nodes);
});

test('the tree\'s name is the one drawn on its area, as on the other areas', () => {
  assert.ok(!/is-knowledge text \{[^}]*visibility:\s*hidden/.test(read('styles.css')));
});

test('the toolbar has one button on a tab, 全部改寫, without the research menu; the narrow ⋯ menu the same', () => {
  const bar = read('experiences/visual-map/research-bar.ts');
  assert.match(bar, /if \(!rewrites\) \{[\s\S]{0,600}vam-research-all-more/, 'no arrow');
  assert.match(bar, /if \(this\.rewrites\(\)\) void this\.host\.treeProof\(\)\.rewritePlain\(\);\s*else this\.pressResearchAll\(button\);/);
  assert.match(read('experiences/visual-map/header-layout.ts'), /const researches = runs && !rewrites;/);
  assert.deepEqual(['全部改寫', '停止改寫'], ['ui.plain_rewrite_all', 'ui.plain_rewrite_stop'].map(key => translate('zh-TW', key)));
});

test('⋯ has four entries at most and the dialog two fields; a template only fills them', () => {
  const bar = read('experiences/visual-map/plain-tab-bar.ts');
  assert.equal(bar.match(/add\(t\("ui\.plain_menu_/g).length, 4);
  assert.equal(bar.match(/createEl\("button"/g).length, 2, 'the tabs and ⋯: no chip, no notice');
  const modal = read('experiences/visual-map/plain-tab-modal.ts');
  assert.equal(modal.match(/\.add(Text|TextArea|Toggle|Dropdown)\(/g).length, 2);
  for (const language of ['en', 'zh-TW', 'zh-CN'])
    for (const id of ['plain', 'kid', 'friend']) {
      assert.ok(translate(language, `ui.plain_template_${id}`).length <= tabs.PLAIN_NAME_MAX);
      assert.ok(translate(language, `ui.plain_template_${id}_tone`).length <= tabs.PLAIN_INSTRUCTION_MAX);
    }
});

test('the cards are placed on a copy for the longer texts: only what a taller card covers moves, and the map itself is never changed', async () => {
  const h = await tree();
  await h.add();
  const before = JSON.stringify(h.view.map.nodes);
  const cards = new Map();
  for (const node of h.view.map.nodes) cards.set(node.id, { offsetHeight: 600, offsetWidth: 320 });
  h.view.mapCanvas.cardEls = cards;
  h.view.mapCanvas.zoomTier = 'normal';
  h.pv.display(h.view.map.nodes);
  let painted = 0;
  h.view.render = () => painted++;
  await h.pv.afterPaint();
  const shown = h.pv.display(h.view.map.nodes);
  assert.ok(painted >= 1, 'a paint follows the new places');
  assert.ok(shown.some((node, at) => node.y !== h.view.map.nodes[at].y), 'a card moved on screen');
  assert.equal(JSON.stringify(h.view.map.nodes), before, 'the stored places did not');
  painted = 0;
  await h.pv.afterPaint();
  assert.equal(painted, 0, 'the same places and heights paint nothing more');
});

// Every card drawn `tall` high, while the heights last seen (those of the original) are `low`: what a view zoomed past 125% holds.
async function drawnTall(zoomTier) {
  const h = await tree();
  await h.add();
  h.view.map.nodes.filter(node => node.parentId).forEach((node, at) => Object.assign(node, { x: 500, y: at * 130 }));
  const cards = new Map(h.view.map.nodes.map(node => [node.id, { offsetHeight: 600, offsetWidth: 320 }]));
  h.view.mapCanvas.cardEls = cards;
  h.view.mapCanvas.zoomTier = zoomTier;
  h.view.mapLayout.heightsSeenMap = h.view.map.id;
  h.view.mapLayout.heightsSeen = new Map(h.view.map.nodes.map(node => [node.id, 100]));
  h.pv.display(h.view.map.nodes);
  h.apart = () => {
    const [a, b] = h.pv.display(h.view.map.nodes).filter(node => node.parentId).sort((one, two) => one.y - two.y);
    return b.y - a.y;
  };
  return h;
}

test('zoomed in or out, the cards of a tab are placed by their drawn heights, not by those of the original', async () => {
  for (const zoomTier of ['detail', 'overview']) {
    const h = await drawnTall(zoomTier);
    await h.pv.afterPaint();
    assert.ok(h.apart() >= 600, `${zoomTier}: ${h.apart()}`);
    assert.equal(h.view.mapLayout.viewHeights, null, 'the drawn heights are gone again');
  }
});

test('zoomed in, the card of a tab is not held at a fixed height (its longer text would be cut); zoomed out it is, for the title', async () => {
  const h = await drawnTall('detail');
  const card = () => {
    const classes = new Set(['vam-plain-held']);
    return {
      offsetHeight: 600, scrollHeight: 600, clientHeight: 600, dataset: {}, style: { height: '', removeProperty() { this.height = ''; } },
      classList: { contains: name => classes.has(name) },
      toggleClass: (name, on) => classes[on ? 'add' : 'delete'](name),
      querySelector: () => ({})
    };
  };
  const one = card();
  h.view.mapCanvas.cardEls = new Map([[h.kids[0].id, one]]);
  for (const live of [true, false]) h.view.cardFit.holdDetailHeights(live);
  assert.equal(one.style.height, '');
  h.view.mapCanvas.zoomTier = 'overview';
  h.view.cardFit.holdDetailHeights(true);
  assert.equal(one.style.height, '600px');
  h.view.mapCanvas.zoomTier = 'detail';
  h.view.cardFit.remeasureDetailClips();
  assert.equal(one.style.height, '', 'let go when the view zooms on from the overview to the detail');
});

test('整理全圖 on a tab arranges the picture only, with Undo: Map.md stays byte for byte', async () => {
  const h = await drawnTall('detail');
  await h.pv.afterPaint();
  const pushed = JSON.stringify(h.pv.display(h.view.map.nodes));
  const nodes = JSON.stringify(h.view.map.nodes);
  const before = h.files();
  h.view.layoutControls.autoLayout();
  await h.view.mapQueue.enqueue(async () => {});
  assert.notEqual(JSON.stringify(h.pv.display(h.view.map.nodes)), pushed, 'the picture was arranged again');
  assert.ok(h.apart() >= 600);
  assert.equal(JSON.stringify(h.view.map.nodes), nodes);
  assert.equal(h.files(), before);
  await h.undos.at(-1).undo();
  assert.equal(JSON.stringify(h.pv.display(h.view.map.nodes)), pushed);
});

test('整理全圖 with another tree on its original: the tree on the tab does not land on it, and that tree stays', async () => {
  const h = await drawnTall('normal');
  const other = { ...h.view.map.nodes.find(node => !node.parentId), id: 'other-root', x: 0, y: 500 };
  h.view.map.nodes.push(other);
  h.view.mapCanvas.cardEls.set(other.id, { offsetHeight: 600, offsetWidth: 320 });
  h.pv.display(h.view.map.nodes);
  await h.pv.afterPaint();
  assert.equal(h.pv.tidy(), true);
  const shown = h.pv.display(h.view.map.nodes);
  const kept = shown.find(node => node.id === other.id);
  assert.deepEqual([kept.x, kept.y], [0, 500]);
  for (const node of shown.filter(node => node !== kept))
    assert.ok(node.x >= kept.x + 320 || kept.x >= node.x + 320 || node.y >= kept.y + 600 || kept.y >= node.y + 600, `${node.id} at ${node.x},${node.y}`);
});

test('folding a card on a tab is this view only: Map.md stays byte for byte, the original tree still writes its folds, and going back drops them', async () => {
  const h = await tree();
  const stored = h.view.map.nodes.find(node => node.id === h.kids[0].id);
  const original = !!stored.collapsed;
  assert.equal(h.pv.toggleFold(h.kids[0].id), false, 'with no tab shown the fold is the usual written one');
  await h.add();
  h.pv.display(h.view.map.nodes);
  const before = h.files();
  assert.equal(h.pv.toggleFold(h.kids[0].id), true);
  assert.equal(h.pv.folded(h.view.map.nodes).find(node => node.id === h.kids[0].id).collapsed, !original, 'drawn folded the other way');
  assert.equal(!!stored.collapsed, original, 'the map itself is not changed');
  assert.equal(h.files(), before, 'nothing written');
  await h.pv.select(h.root.id, null);
  assert.equal(h.pv.folded(h.view.map.nodes).find(node => node.id === h.kids[0].id).collapsed, original, 'back on the original the fold is gone, before any repaint');
});

// A tree whose cards are 100 high on the original; `onTab` shows a tab whose longer texts draw them 600 high.
async function shortThenTall(onTab) {
  const h = await tree();
  const draw = height => { h.view.mapCanvas.cardEls = new Map(h.view.map.nodes.map(node => [node.id, { offsetHeight: height, offsetWidth: 320 }])); };
  h.view.mapCanvas.zoomTier = 'normal';
  h.view.fit = () => {};
  draw(100);
  if (onTab) {
    await h.add();
    draw(600);
    await h.pv.afterPaint();
    h.view.render = () => h.pv.display(h.view.map.nodes);
  }
  // The harness runs writes at once; here they queue, so that `settled` waits for them.
  let queue = Promise.resolve();
  h.view.plugin.mutate = work => { const result = queue.then(work); queue = result.catch(() => {}); return result; };
  h.settled = () => h.view.plugin.mutate(async () => {});
  h.places = () => h.view.map.nodes.map(node => [node.x, node.y]);
  return h;
}

test('a direction or spacing chosen on a tab writes the very places it writes on the original', async () => {
  for (const patch of [{ spacing: 'spacious' }, { direction: 'down' }, { direction: 'left' }]) {
    const places = [];
    for (const onTab of [false, true]) {
      const h = await shortThenTall(onTab);
      h.view.layoutControls.setLayout(patch);
      await h.settled();
      assert.equal(h.view.mapLayout.viewHeights, null);
      assert.ok(h.view.map.layout, 'the choice was written');
      places.push(h.places());
    }
    assert.deepEqual(plain(places[1]), plain(places[0]), JSON.stringify(patch));
  }
});

test('收合全部 and 展開到第 N 層 on a tab fold the picture only: Map.md stays byte for byte', async () => {
  const h = await shortThenTall(true);
  const before = h.files();
  const nodes = JSON.stringify(h.view.map.nodes);
  const root = () => h.pv.folded(h.view.map.nodes).find(node => node.id === h.root.id);
  for (const [levels, collapsed] of [[0, true], [1, false], [0, true], [null, false]]) {
    h.view.layoutControls.collapseTo(levels);
    await h.settled();
    assert.equal(!!root().collapsed, collapsed, `level ${levels}`);
  }
  assert.equal(h.files(), before);
  assert.equal(JSON.stringify(h.view.map.nodes), nodes);
  const other = [{ id: 'o', collapsed: false }, { id: 'o-child', parentId: 'o' }];
  assert.equal(h.pv.applyLevel(other, 0), true, 'a tree on its original is still written');
  assert.equal(other[0].collapsed, true);
});

test('the wiring: a tab freezes cards (no drag, no handles, no settle write), and the zone bar and the tab texts are drawn', () => {
  const view = read('experiences/visual-map/view.ts');
  assert.match(view, /const pinned = \(!group && !rooted && !!barBox\) \|\| this\.treeProof\.plain\.any\(\)/);
  assert.match(read('styles.css'), /\.vam-plain-held \.vam-card-resize, \.vam-plain-held \.vam-card-resize-y, \.vam-plain-held \.vam-card-resize-corner \{ display: none; \}/);
  assert.match(view, /plain: \(\) => this\.treeProof\.plain\b/);
  assert.match(read('experiences/visual-map/keyboard-nav.ts'), /this\.host\.plain\(\)\.display\(placed\)/);
  assert.match(read('experiences/visual-map/card-fit.ts'), /querySelector\?\.\("\.vam-plain-held"\)\) \{[^}]*holdDetailHeights\(false\);\s*return;/);
  assert.match(read('experiences/visual-map/edge-layer.ts'), /this\.host\.plainTabBar\(\)\.paint\(zones\)/);
});

test('share and export never read a tab: only the plain modules and the view know the plain keys', () => {
  const offenders = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.') || entry.name === 'tests') continue;
      const rel = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(rel);
      else if (/^(experiences\/sharing|.*export.*)\.ts$/.test(rel) || rel.startsWith('experiences/sharing')) {
        if (/plain-summary|plainTabs|readPlain|PlainView/.test(read(rel))) offenders.push(rel);
      }
    }
  };
  walk('experiences');
  assert.equal(offenders.length, 0, offenders.join());
});

test('the tree of a tab is read-only: every entry that changes the tree waits for the original tab (actions, keys, menus, clipboard, add entries, drag)', () => {
  const view = read('experiences/visual-map/view.ts');
  assert.match(view, /private whenEditing[\s\S]{0,300}!this\.treeProof\.plain\.refuses\(\)\) action\(\);/, 'the add-topic entries and card tools');
  assert.match(view, /readOnly: this\.noteLoading\.notesLoading\(\) \|\| \(this\.treeProof\.plain\.any\(\) && "plain"\),/, 'every card action (keys, ⋯, right click, palette: remove, add, rename, move...) reads it as read-only');
  assert.match(view, /readOnly: \(\) => this\.clipboardReadOnly\(\) \|\| this\.treeProof\.plain\.any\(\),/, 'cut and paste');
  assert.match(view, /pinned = \(!group && !rooted && !!barBox\) \|\| this\.treeProof\.plain\.any\(\)/, 'a card of a tab is pinned: it cannot be dragged');
  assert.match(read('styles.css'), /\.vam-node\.is-selected:not\(\.vam-plain-held\) > \.vam-card-edge \{ opacity: 1; visibility: visible;/);
  assert.match(read('experiences/visual-map/card-text-edit.ts'), /startCardTitleEdit[\s\S]{0,400}this\.host\.tabSummary\(node\)\) return;/, 'no title typing in place');
});

test('a press that changes the tree says why it does nothing on a tab; folding a card still works there', async () => {
  const h = await tree();
  assert.equal(h.pv.refuses(), false);
  await h.add();
  const before = notices.length;
  assert.equal(h.pv.refuses(), true);
  assert.equal(notices.length, before + 1);
  assert.match(translate('zh-TW', 'ui.card_action_off_plain_tab'), /分頁只換語氣/);
  const view = read('experiences/visual-map/view.ts');
  assert.match(view, /if \(folding \|\| !this\.treeProof\.plain\.refuses\(\)\) action\(\);/);
  assert.equal(view.match(/toggleCollapsed\(node\)(;\s*\})?, true\)/g)?.length, 2, 'the button and the key');
});

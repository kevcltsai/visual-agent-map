// A step of an AI run on a map that is slow to draw (step-paint.ts), on the real map in Chrome: only the cards it changed are replaced,
// and what then stands on the map is what a redraw of the whole map would show.
const os = require('node:os');
const { fs, path, test, assert, findChrome } = require('./support-sharing-viewer.cjs');

/** Runs in the page: the tools the scenes below use. */
function tools() {
  const view = app.workspace.activeLeaf.view, canvas = view.mapCanvas;
  // The test map is small and drawn at once; the measured time is what makes a map slow, so every paint says it took a second.
  canvas.pace.drew = function () { this.cost = 1000; this.rest = 0; };
  const wait = ms => new Promise(done => setTimeout(done, ms));
  /** Everything on the map by its place in it: name, attributes, own text. Ids that count up, passing seconds and the legend's measured end (it follows a moment later) are left out. */
  const read = () => {
    const root = view.contentEl.cloneNode(true), all = {};
    root.querySelectorAll('.vam-step-slot, .vam-step-top').forEach(slot => slot.replaceWith(...slot.childNodes));
    const walk = (el, at) => { for (const one of el.children) {
      let key = `${at}/${one.dataset.nodeId ?? one.dataset.itemId ?? (one.getAttribute('class') ?? one.tagName).split(' ')[0]}`;
      while (key in all) key += '+';
      const own = [...one.attributes].filter(({ name, value }) => name !== 'style' || value).map(({ name, value }) => `${name}=${name === 'class' ? value.split(' ').sort().join(' ') : value}`).sort();
      all[key] = [one.tagName, ...own, [...one.childNodes].filter(node => node.nodeType === 3).map(node => node.data).join('')].join(' ').replace(/(vam-[a-z-]*?-)\d+/g, '$1N').replace(/\d+:\d\d/g, 'TIME').replace(/ --vam-legend-end: [^;]*;/, '');
      walk(one, key);
    } };
    walk(root, ''); return all;
  };
  /** Where everything stands on the screen. */
  window.places = () => { view.render(); return [...view.contentEl.querySelectorAll('.vam-toolbar, .vam-toolbar *, .vam-workspace, .vam-stage .vam-node, .vam-stage .vam-node *, .vam-stage .vam-text-node, .vam-stage .vam-boundary, .vam-stage .vam-summary, .vam-stage path')].map(el => { const { x, y, width, height } = el.getBoundingClientRect(); return [el.getAttribute('class'), x, y, width, height].join(' '); }); };
  /** No step is shown any more, and the last one is 400 ms ago: a moment after it the tool row of the selected card takes its place. */
  let shown = 0; const { host } = view.stepPaint, { finish } = host; host.finish = () => { finish(); shown = performance.now(); };
  const settled = async () => { const until = performance.now() + 8000; do await wait(20); while (performance.now() < until && (view.stepPaint.sweep || performance.now() - Math.max(shown, until - 8000) < 400)); };
  /** Undo and redo take their turn behind what is being written, as their buttons do. */
  const travel = redo => new Promise((done, failed) => view.mapQueue.enqueue(() => view.historyTravel.travel(redo).then(done, failed)));
  let paints = 0; const paint = view.paint.bind(view); view.paint = () => { paints++; paint(); };
  window.scene = async change => {
    view.render(); view.render(); await wait(250);
    paints = 0;
    const cards = new Map(canvas.cardEls);
    const was = read(), by = new Map(view.map.nodes.map(node => [node.id, node]));
    await change({ view, plugin: view.plugin, node: id => by.get(id), wait, travel });
    canvas.renderForRun(); await settled();
    const replaced = [...cards].filter(([id, el]) => canvas.cardEls.get(id) !== el).map(([id]) => id), whole = paints, step = read();
    view.render(); await wait(300);
    const full = read(), differs = [...new Set([...Object.keys(step), ...Object.keys(full)])].filter(key => step[key] !== full[key]).map(key => `${key}\n  step: ${step[key]}\n  full: ${full[key]}`);
    return { replaced, whole, differs, why: replaced.map(id => Object.keys(step).filter(key => key.includes(`/${id}`) && step[key] !== was[key]).slice(0, 3).map(key => `${was[key]} => ${step[key]}`)) };
  };
}
const MODEL = 'claude-sonnet';
/** What a run does to the cards, as code of the page; `replaced`: the cards that must be new, no others. The cards above a card with a new text
 * say that something below them changed, and a card without a text is marked beside a failed one: no list of what to redraw would name them. */
const SCENES = {
  'a research starts on one card': { replaced: ['leaf'], change: `({ plugin, node }) => plugin.researchProgress.begin(node('leaf').path, 'one', Date.now(), '${MODEL}')` },
  'and searches, writes, and is over with a new text': { replaced: ['root', 'open', 'leaf'], change: `async ({ view, plugin, node, wait }) => {
    const { path } = node('leaf'); plugin.researchProgress.end(path);
    await plugin.mutate(() => plugin.repo.updateNote(path, { summary: '〔新的結論，比原來的長很多，所以卡片變高〕'.repeat(6), preview: '- 〔新的重點〕' })); }` },
  'a card fails': { replaced: ['empty'], change: `({ plugin, node }) => plugin.mutate(() => plugin.repo.updateNote(node('empty').path, { status: 'error', lastError: '〔新的失敗〕' }))` },
  'a card above others gets a text': { replaced: ['root', 'open'], change: `({ plugin, node }) => plugin.mutate(() => plugin.repo.updateNote(node('open').path, { summary: '〔議題的新結論〕' }))` },
  'nothing changed': { replaced: [], change: '() => {}' },
  'another card is picked, and then none': { replaced: [], change: `({ view }) => { for (const id of ['leaf', 'open', null]) { const was = view.selection.state.selected; view.selection.state.selected = id; view.selectionState.commitSelection(was, id); } }` },
  'another card is picked': { replaced: [], change: `({ view }) => { const was = view.selection.state.selected; view.selection.state.selected = 'open'; view.selectionState.commitSelection(was, 'open'); }` },
  'a card grew and pushed others': { replaced: [], change: `({ node }) => { for (const id of ['failed', 'empty', 'guess']) node(id).y += 90; }` },
};
/** Every card at once, the topic too: with these words a card can need more room, and the reading view lays its cards out anew. */
const EVERY = {
  'a research starts on every card': `({ view, plugin }) => { for (const { path } of view.map.nodes) plugin.researchProgress.begin(path, 'all', Date.now() - 32000, '${MODEL}', undefined, { list: ['lookup', 'write', 'image'] }); }`,
  'the AI is slow on every card': `({ view, plugin }) => { for (const { path } of view.map.nodes) plugin.researchProgress.markSlow(path, 'all', true, () => {}); }`,
  'and is over on every card': `({ view, plugin }) => { for (const { path } of view.map.nodes) plugin.researchProgress.end(path); }`,
};
/** What the user does while a run goes on: the map is not drawn as a whole for it either. */
const OWN = {
  'a card is removed': `async ({ view, node, wait }) => { view.topicRemoval.removeByKey(node('leaf')); await wait(500); }`,
  'undo': `({ travel }) => travel(false)`,
  'redo': `({ travel }) => travel(true)`,
  'undo again': `({ travel }) => travel(false)`,
  'a branch is removed': `async ({ view, node, wait }) => { view.topicRemoval.removeByKey(node('under')); await wait(500); }`,
  'another step after it: the bar that offers to take it back goes': `({ view }) => { if (!view.contentEl.querySelector('.vam-removed-branch')) throw new Error('no bar'); view.history.push({ label: '〔研究的步驟〕', undo: async () => {}, redo: async () => {} }); }`,
  'the branch comes back': `async ({ travel }) => { await travel(false); await travel(false); }`,
  'a card is added and named': `async ({ view, node, wait }) => { await view.topicCreate.addNode(node('open')); await wait(300);
    const field = view.contentEl.querySelector('.vam-card-title-input'); if (document.activeElement !== field) throw new Error('the name field has no focus');
    field.value = '〔新卡的名字〕'; field.dispatchEvent(new Event('input', { bubbles: true })); view.mapCanvas.renderForRun(); await wait(400);
    if (view.contentEl.querySelector('.vam-card-title-input') !== field || document.activeElement !== field) throw new Error('a step took the field away');
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); await wait(600); }`,
  'and taken back': `({ travel }) => travel(false)`,
};
for (const [name, settings, zoom] of [['the whole map', { mapView: 'all' }, 0.8], ['the whole map from afar', { mapView: 'all' }, 0.3], ['「閱讀」', { mapView: 'levels' }, 0.8]])
  test(`a step of a run replaces only its cards and shows what a full redraw shows: ${name}`, { timeout: 120000 }, async t => {
    const chrome = findChrome();
    assert.ok(chrome || !process.env.CI, 'CI has no Chrome to look at the map with');
    if (!chrome) return t.skip('no Chrome on this machine; CI has one');
    const { onAppPage } = require('./support-app-page.cjs'), { inventoryVault } = require('./support-inventory-map.cjs');
    const given = await inventoryVault(), directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-step-'));
    try {
      await onAppPage(chrome, directory, { ...given, settings: { ...given.settings, ...settings } }, async ({ evaluate, quiet }) => {
        await evaluate(`(${tools})()`);
        await evaluate(`(() => { const { view } = app.workspace.activeLeaf; view.mapCamera.zoomBy(${zoom} / view.map.viewport.zoom); })()`); await quiet();
        // The elements each part gets for this take no room: everything stands where it stands on a map that is drawn at once.
        const followed = await evaluate('places(), places()'), slots = "document.querySelectorAll('.vam-step-slot, .vam-step-top').length";
        assert.ok(await evaluate(slots) > 9);
        await evaluate('(() => { const { view } = app.workspace.activeLeaf, { pace } = view.mapCanvas, slow = pace.drew; pace.drew = function () { this.cost = 0; }; places(); window.quick = places(); pace.drew = slow; })()');
        assert.equal(await evaluate(slots), 0);
        assert.deepEqual(followed, await evaluate('quick'));
        await evaluate('places(), 0');
        // First, because the scenes below move cards without writing it down, and VAM would ask which map to keep.
        for (const [scene, change] of Object.entries(OWN)) {
          const seen = await evaluate(`scene(${change})`);
          assert.equal(seen.whole, 0, `${scene}: the whole map was drawn again`);
          assert.deepEqual(seen.differs, [], `${scene}: a full redraw shows something else`);
        }
        for (const [scene, { change, replaced }] of Object.entries(SCENES)) {
          const seen = await evaluate(`scene(${change})`);
          assert.equal(seen.whole, 0, `${scene}: the whole map was drawn again`);
          assert.deepEqual(seen.replaced, replaced, `${scene}: the cards that were replaced`);
          assert.deepEqual(seen.differs, [], `${scene}: a full redraw shows something else`);
        }
        const every = async where => { for (const [scene, change] of Object.entries(EVERY)) {
          const seen = await evaluate(`scene(${change})`);
          assert.equal(seen.whole, 0, `${where}${scene}: the whole map was drawn again`);
          assert.deepEqual(seen.differs, [], `${where}${scene}: a full redraw shows something else`);
        } };
        await every('');
        if (settings.mapView === 'levels') {
          await evaluate("(async () => { const { view } = app.workspace.activeLeaf; await view.revealPath(view.map.nodes.find(({ id }) => id === 'guess').path); })()"); await quiet();
          assert.ok(await evaluate("!!document.querySelector('.vam-level-read')"));
          await every('a card is read, ');
        }
        assert.deepEqual(await evaluate('window.wrong'), []);
      });
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });

test('a map behind another tab waits; what the user moved or sized by hand goes back when nothing came of it; a card added is not opened for its name when the user went to another', { timeout: 120000 }, async t => {
  const chrome = findChrome();
  assert.ok(chrome || !process.env.CI, 'CI has no Chrome to look at the map with');
  if (!chrome) return t.skip('no Chrome on this machine; CI has one');
  const { onAppPage } = require('./support-app-page.cjs'), { inventoryVault } = require('./support-inventory-map.cjs');
  const given = await inventoryVault(), directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-hand-'));
  try {
    await onAppPage(chrome, directory, { ...given, settings: { ...given.settings, mapView: 'all' } }, async ({ evaluate }) => {
      await evaluate(`(${tools})()`);
      const hidden = await evaluate(`scene(async ({ view, plugin, node, wait }) => {
        const { isShown } = view.contentEl; view.contentEl.isShown = () => false;
        let listed = 0; const { syncOutline } = plugin; plugin.syncOutline = function (...given) { listed++; return syncOutline.apply(this, given); };
        await plugin.mutate(() => plugin.repo.updateNote(node('leaf').path, { summary: '〔寫在背景分頁的結論〕' }));
        view.mapCanvas.renderForRun(); await wait(400);
        const before = listed; view.closed = true; view.stepPaint.follow(); const closed = listed - before; view.closed = false;
        window.behind = { closed, listed: listed > 0, drawn: view.contentEl.textContent.includes('〔寫在背景分頁的結論〕') };
        plugin.syncOutline = syncOutline; view.contentEl.isShown = isShown; view.drawWhenShown(); await wait(300);
        window.behind.after = view.contentEl.textContent.includes('〔寫在背景分頁的結論〕');
      })`);
      assert.deepEqual(await evaluate('window.behind'), { closed: 0, listed: true, drawn: false, after: true }, 'behind another tab the map waits, the outline does not; a closed map is not listed again');
      assert.deepEqual([hidden.whole, hidden.differs], [1, []], 'drawn once, when it is shown again');
      const drag = await evaluate(`scene(async ({ view, node, wait }) => {
        const card = view.mapCanvas.cardEls.get('leaf'), at = card.getBoundingClientRect(), { left } = card.style, { mapChange } = view.mapWrite;
        card.setPointerCapture = () => {};
        const fire = (type, far) => card.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, button: 0, clientX: at.x + 20 + far, clientY: at.y + 8 + far }));
        // The layout puts the card where it was: a card of a timeline dropped at its own place does this.
        view.mapWrite.mapChange = function () { return mapChange.call(this, () => {}); };
        fire('pointerdown', 0); fire('pointermove', 60); await wait(60); window.away = card.style.left !== left; fire('pointerup', 60); await wait(600);
        view.mapWrite.mapChange = mapChange;
      })`);
      assert.ok(await evaluate('window.away'), 'the card was dragged');
      assert.deepEqual(drag.differs, [], 'a card dropped where the layout puts it back');
      assert.equal(drag.whole, 0, 'the map is not drawn as a whole for one dragged card');
      const moved = await evaluate(`scene(async ({ view, node, wait }) => {
        const card = view.mapCanvas.cardEls.get('leaf'), at = card.getBoundingClientRect(), was = { x: node('leaf').x, y: node('leaf').y };
        card.setPointerCapture = () => {};
        const fire = (type, far) => card.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, button: 0, clientX: at.x + 20 + far, clientY: at.y + 8 + far }));
        fire('pointerdown', 0); fire('pointermove', 400); await wait(60); fire('pointerup', 400); await wait(600);
        const now = view.map.nodes.find(({ id }) => id === 'leaf'); window.movedBy = [now.x - was.x, now.y - was.y];
      })`);
      assert.notDeepEqual(await evaluate('window.movedBy'), [0, 0], 'the card has a new place in the map');
      assert.deepEqual([moved.whole, moved.differs], [0, []], 'dropped somewhere else: followed, and the same as drawn as a whole');
      // Several chosen cards: selection mode, where every card has a box and the map a bar with their number.
      await evaluate(`(() => { const { view } = app.workspace.activeLeaf, pick = view.selectionState; pick.applySelectionChange(view.selection.toggleMultiSelect()); for (const id of ['leaf', 'guess', 'failed']) pick.applySelectionChange(view.selection.setChecked(id, true)); })()`);
      const several = await evaluate(`scene(async ({ view, node, wait }) => {
        const ids = ['leaf', 'guess', 'failed'], was = ids.map(id => node(id).x), card = view.mapCanvas.cardEls.get('leaf'), at = card.getBoundingClientRect();
        card.setPointerCapture = () => {};
        const fire = (type, far) => card.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, button: 0, clientX: at.x + 40 + far, clientY: at.y + 8 + far }));
        fire('pointerdown', 0); fire('pointermove', 300); await wait(60); fire('pointerup', 300); await wait(600);
        window.movedBy = ids.map((id, i) => view.map.nodes.find(node => node.id === id).x - was[i]);
      })`);
      assert.ok((await evaluate('window.movedBy')).every(far => far > 0), 'all three have a new place');
      assert.deepEqual([several.whole, several.replaced, several.differs], [0, [], []], 'several cards dropped: none is drawn again, and it is the same as drawn as a whole');
      const unpicked = await evaluate(`scene(async ({ view, plugin, node, wait }) => {
        await plugin.mutate(() => plugin.repo.updateNote(node('guess').path, { summary: '〔選取時寫好的結論〕' })); view.mapCanvas.renderForRun(); await wait(500);
        view.selectionState.applySelectionChange(view.selection.setChecked('guess', false)); view.selectionState.applySelectionChange(view.selection.setChecked('failed', false));
        window.ticked = [...view.contentEl.querySelectorAll('.vam-node-header > input')].filter(box => box.checked).map(box => box.closest('.vam-node').dataset.nodeId);
      })`);
      assert.deepEqual([await evaluate('window.ticked'), unpicked.whole, unpicked.differs], [['leaf'], 0, []], 'the boxes on the map are the ones that follow the choice');
      await evaluate(`(() => { const { view } = app.workspace.activeLeaf; view.selectionState.applySelectionChange(view.selection.toggleMultiSelect()); })()`);
      const sized = await evaluate(`scene(async ({ view, plugin, wait }) => {
        const { saveMap } = plugin.repo;
        view.cardResize.drawCardSize(['leaf'], { width: 520 });
        plugin.repo.saveMap = async () => { throw new Error('the disk is full'); };
        try { await view.mapWrite.mapChange(map => { map.nodes.find(({ id }) => id === 'leaf').width = 520; }); } catch { /* told to the user */ } finally { plugin.repo.saveMap = saveMap; }
        await wait(400);
      })`);
      assert.deepEqual(sized.differs, [], 'a size that could not be saved');
      const seen = await evaluate(`(async () => {
        const { view } = app.workspace.activeLeaf, open = view.map.nodes.find(({ id }) => id === 'open');
        view.render(); view.render();
        const { mapChangeSnapshots } = view.mapWrite; let field = false;
        const { focusInlineName } = view.cardTextEdit;
        view.cardTextEdit.focusInlineName = function () { focusInlineName.call(this); field ||= !!view.contentEl.querySelector('.vam-card-title-input'); };
        view.mapWrite.mapChangeSnapshots = function (...given) { view.selection.click('failed'); return mapChangeSnapshots.apply(this, given); };
        await view.topicCreate.addNode(open); view.mapWrite.mapChangeSnapshots = mapChangeSnapshots;
        await new Promise(done => setTimeout(done, 600));
        return { field, selected: view.selection.state.selected };
      })()`);
      assert.deepEqual(seen, { field: false, selected: 'failed' });
    });
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('what VAM itself wrote late into Map.md takes no undo step away; a change from outside does', { timeout: 120000 }, async t => {
  const chrome = findChrome();
  assert.ok(chrome || !process.env.CI, 'CI has no Chrome to look at the map with');
  if (!chrome) return t.skip('no Chrome on this machine; CI has one');
  const { onAppPage } = require('./support-app-page.cjs'), { inventoryVault } = require('./support-inventory-map.cjs');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-late-'));
  try {
    await onAppPage(chrome, directory, await inventoryVault(), async ({ evaluate }) => {
      const seen = await evaluate(`(async () => {
        const { view } = app.workspace.activeLeaf, { repo } = view.plugin, wait = ms => new Promise(done => setTimeout(done, ms));
        view.history.push({ label: 'a step of the user', undo: async () => {}, redo: async () => {} });
        let paints = 0; const paint = view.paint.bind(view); view.paint = () => { paints++; paint(); };
        const reread = async () => { view.mapSync.changed(repo.file(view.path)); await wait(900); return { undo: view.history.canUndo, paints }; };
        await repo.saveMap(view.path, structuredClone(view.map));
        const own = await reread();
        await repo.writeMapSources(view.path, [{ kind: 'folder', path: '〔資料夾〕' }]);
        const sources = await reread(), count = view.mapSourcesControl.mapSources.length; paints = 0;
        const other = structuredClone(view.map); other.nodes[1].x += 300;
        await repo.saveMap(view.path, other);
        return { own, sources, count, outside: await reread(), x: view.map.nodes[1].x === other.nodes[1].x };
      })()`);
      assert.deepEqual(seen.own, { undo: true, paints: 0 });
      assert.ok(seen.sources.undo && seen.sources.paints > 0, 'the data sources changed: the header says so, the undo step stays');
      assert.equal(seen.count, 1);
      assert.equal(seen.outside.undo, false);
      assert.ok(seen.outside.paints > 0 && seen.x, 'a card moved outside is shown where it stands now');
    });
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('a step of a run leaves the keyboard where it is and waits while the user presses or types a name', { timeout: 120000 }, async t => {
  const chrome = findChrome();
  assert.ok(chrome || !process.env.CI, 'CI has no Chrome to look at the map with');
  if (!chrome) return t.skip('no Chrome on this machine; CI has one');
  const { onAppPage } = require('./support-app-page.cjs'), { inventoryVault } = require('./support-inventory-map.cjs');
  const given = await inventoryVault(), directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-press-'));
  try {
    await onAppPage(chrome, directory, { ...given, settings: { ...given.settings, mapView: 'all' } }, async ({ evaluate }) => {
      await evaluate(`(${tools})()`);
      const seen = await evaluate(`(async () => {
        const { view } = app.workspace.activeLeaf, canvas = view.mapCanvas, wait = ms => new Promise(done => setTimeout(done, ms));
        view.render(); view.render(); await wait(250);
        const card = () => canvas.cardEls.get('leaf'), write = summary => view.plugin.mutate(() => view.plugin.repo.updateNote(view.map.nodes.find(node => node.id === 'leaf').path, { summary }));
        card().focus();
        const first = card(); await write('〔第一次〕'); canvas.renderForRun(); await wait(700);
        const focus = { replaced: card() !== first, kept: document.activeElement === card() };
        const button = () => view.contentEl.querySelector('.vam-toolbar button'), pressed = button();
        const second = card(); view.cardTextEdit.pointerHeld = true;
        await write('〔第二次〕'); canvas.renderForRun(); await wait(700);
        const held = card() === second && button() === pressed; view.cardTextEdit.pointerHeld = false; await wait(700);
        const after = card() !== second && card().textContent.includes('〔第二次〕');
        const label = () => view.contentEl.querySelector('.vam-boundary-label-input');
        view.summaries.editBoundaryLabel('frame'); label().value = '〔打到一半〕';
        await write('〔第三次〕'); canvas.renderForRun(); await wait(700);
        const typed = [label()?.value, document.activeElement === label(), view.map.canvasItems.find(item => item.id === 'frame').label];
        label().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); view.render(); await wait(250);
        // In selection mode: a color picked with the keyboard, and a step of a run while the keyboard is on a button of the bar.
        view.selection.toggleMultiSelect(); for (const id of ['leaf', 'open']) view.selection.setChecked(id, true); view.render(); await wait(250);
        const bar = () => view.contentEl.querySelector('.vam-selection-bar'), on = () => document.activeElement?.closest('.vam-selection-bar') === bar() && (document.activeElement.dataset.cardAction ?? document.activeElement.className);
        const bars = [bar()], picked = [];
        bar().querySelector('[data-card-action="batch-color"]').click(); [...bar().querySelectorAll('.vam-style-popover button')].find(one => one !== document.activeElement).click(); await wait(900); bars.push(bar()); picked.push(on());
        bar().querySelector('.vam-selection-more').focus(); await write('〔選取時〕'); canvas.renderForRun(); await wait(900); bars.push(bar()); picked.push(on());
        view.toggleMapChat(); await wait(250); const chip = () => view.contentEl.querySelector('.vam-map-chat-selected-remove'), oldChip = chip(); oldChip.focus(); await write('〔對話開著時〕'); canvas.renderForRun(); await wait(900);
        const chat = { replaced: chip() !== oldChip, kept: document.activeElement === chip() }; view.toggleMapChat(); await wait(250);
        const chosen = { drawnAnew: new Set(bars).size, picked, chat };
        view.selection.toggleMultiSelect(); view.render(); await wait(250);
        // A step that fails half way must not leave the map waiting for it for ever.
        const place = view.levels.hideCards; view.levels.hideCards = () => { view.levels.hideCards = place; throw new Error('〔壞掉〕'); };
        await write('〔第四次〕'); canvas.renderForRun(); await wait(700);
        return { focus, held, after, typed, chosen, failed: !view.stepPaint.sweep && card().textContent.includes('〔第四次〕'), told: window.wrong.length };
      })()`);
      assert.deepEqual(seen, { focus: { replaced: true, kept: true }, held: true, after: true, typed: ['〔打到一半〕', true, '〔外框的名字〕'], chosen: { drawnAnew: 3, picked: ['batch-color', 'vam-selection-more'], chat: { replaced: true, kept: true } }, failed: true, told: 1 });
    });
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

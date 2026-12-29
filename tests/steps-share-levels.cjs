// 「閱讀」 in the exported HTML: the page runs the map's own reading view (experiences/visual-map/levels/). What only the notes' Markdown
// tells travels in the file, every word that code can say is in it, and the page opens as the map stood when it was exported.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load, obsidian } = require('./support.cjs');
const { payload, ringPayload, withChrome, pageOf, dumpDomLight, pageTools, pngDataUri } = require('./support-sharing-viewer.cjs');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
const { withLevels } = load('experiences/sharing/share-levels.ts', { obsidian });
const { LEVEL_WORDS } = load('experiences/sharing/share-viewer-ui.ts');

test('every word the shared reading code can put on a page is in the file, or never comes up there', () => {
  // Editing, AI, plans that wait for a yes, suggested and related cards: none of these is in an exported page.
  const never = ['card_tool_more', 'level_drawn_in_all', 'level_fold_wait', 'map_chat_ghost_label', 'points_unchecked_why_map', 'related_cards', 'run_left_again', 'suggested_cards'];
  const shared = /assert\.deepEqual\(inputs, \[([^\]]*)\]\)/.exec(read('tests/suites/sharing-viewer.cjs'))[1].match(/experiences\/visual-map\/levels\/[^']+/g);
  assert.ok(shared.length > 10, 'the list of what the page is built from');
  const said = new Set(shared.flatMap(file => [...read(file).matchAll(/"ui\.(level_\w+|picture_\w+|anchor_\w+|list_\w+|related_\w+|suggested_\w+|run_\w+|card_\w+|map_chat_\w+|points_\w+)"/g)].map(([, key]) => key)));
  assert.deepEqual([...said].filter(key => !LEVEL_WORDS.includes(key)).sort(), never, 'a new word: add it to LEVEL_WORDS, or here when an exported page never says it');
  assert.deepEqual(plain(LEVEL_WORDS.filter(word => !said.has(word))), [], 'a word no page says any more');
});

const node = (id, parentId) => ({ id, parentId, path: `Maps/${id}.md`, x: 0, y: 0, collapsed: false });
const note = more => ({ title: 'A', summary: 'So it is.', preview: '', detail: '', detailLead: '', status: 'completed', ...more });
const map = { id: 'm', title: 'M', version: 1, viewport: { x: 0, y: 0, zoom: 1 }, nodes: [node('r', null), node('a', 'r'), node('b', 'r')] };
const file = (levels, notes, withNotes = true) =>
  plain(withLevels({ nodes: map.nodes.map(({ id }) => ({ id, detailHtml: id === 'a' ? '<h2>Why</h2><h2>Sources</h2>' : undefined })) }, { map, notes: new Map(Object.entries(notes)), levels }, withNotes));

test('the file says how the map stood; a file made without an open map stays as it was', () => {
  assert.deepEqual(file({ shown: true, tabs: false, two: true, card: 'a' }, {}).levels, { shown: true, two: true, sources: ['Sources'] }, 'the card that was open is not told: the file opens at the whole map');
  assert.deepEqual(file({ shown: false, tabs: true, two: false }, {}).levels, { tabs: true, sources: ['Sources'] });
  assert.equal('levels' in file(undefined, {}), false);
});

test('a card tells what its page shows; without the notes nothing of them travels', () => {
  const notes = { r: note(), a: note({ detail: '## Why\nBecause of this and that.\n\n## How\nLike this.' }), b: note({ preview: 'A longer preview.' }) };
  const { nodes } = file({ shown: true, tabs: false, two: false }, notes);
  const reading = id => nodes.find(item => item.id === id).reading;
  assert.equal(reading('r'), undefined);
  assert.equal(reading('a').text, true);
  assert.deepEqual(reading('a').parts, ['Why', 'How']);
  assert.equal(reading('b').preview, true);
  assert.equal(reading('b').text, undefined);
  const without = JSON.stringify(file({ shown: true, tabs: false, two: false }, notes, false).nodes.map(item => item.reading));
  assert.ok(!/Why|How|text|preview/.test(without), without);
});

test('points read from the text of a card stand on its right, and its page begins with the text', () => {
  const { pointsFromMark } = load('core/points-from.ts');
  const detail = 'A green button stood there. Nobody pressed it. Years went by. Then it spoke.';
  const summary = 'So it is.\n\n- One thing\n- Two things\n- Three things';
  const { nodes } = file({ shown: true, tabs: false, two: false }, { a: note({ summary, detail, pointsFrom: pointsFromMark(summary, detail) }), b: note({ summary, detail }) });
  const [a, b] = ['a', 'b'].map(id => nodes.find(item => item.id === id).reading);
  assert.deepEqual([a.bullets, a.preview], [['One thing', 'Two things', 'Three things'], undefined]);
  assert.deepEqual([b.bullets, b.preview, b.points], [a.bullets, true, undefined], 'those of a detailed summary too');
});

test('a new card with an empty conclusion part keeps its sentence on the page; one that says it in the text does not say it twice', () => {
  const detail = said => `### 核心結論\n\n${said}\n\n### 背景與機制\n\n本次無新增內容。\n`;
  const { nodes } = file({ shown: true, tabs: false, two: false }, { a: note({ detail: detail('本次無新增內容。') }), b: note({ detail: detail('先算，再談，因為租金最難改。') }) });
  assert.deepEqual(['a', 'b'].map(id => nodes.find(item => item.id === id).reading.opens), [undefined, true]);
});

test('what a note hides and the folders of the notes it links to do not travel in the names of its parts', () => {
  const detail = ['## Why', 'Because.', '%%', '## Hidden by percent', '%%', '<!-- ## Hidden by comment -->', '<!--', '## Hidden below', '-->', '## See [[Private/M/b]]', 'x', '## With ![[Private/pic.png]] picture', 'y', '## Called [[Private/M/b|by name]]', 'z'].join('\n');
  const { nodes } = file({ shown: true, tabs: false, two: false }, { a: note({ detail }), b: note({ detail: '- **[[Private/M/c]]**: one\n- **Two**: two\n- **Three**: three' }) });
  assert.deepEqual(nodes.find(item => item.id === 'a').reading.parts, ['Why', 'See b', 'With  picture', 'Called by name']);
  assert.ok(!/Private|Hidden/.test(JSON.stringify(nodes.map(item => item.reading))));
});

const many = n => Array.from({ length: n }, (_, i) => `Point number ${'abcdefghi'[i]}`);
const LISTED = n => `So it is.\n\n${many(n).map(name => `- ${name}`).join('\n')}`;
test('points over the text of a page, in the file: what no card shows, in the older look too, and nothing twice for a card around a picture', () => {
  const cards = { a: note({ summary: LISTED(9), detail: 'A text of its own.' }), b: note({ summary: LISTED(3), detail: 'A text of its own.' }) };
  const over = (levels, more = {}) => {
    const all = { ...map, ...more };
    const { nodes } = plain(withLevels({ nodes: all.nodes.map(({ id }) => ({ id })) }, { map: all, notes: new Map(Object.entries(cards)), levels }, true));
    return ['a', 'b'].map(id => nodes.find(item => item.id === id)?.reading?.over);
  };
  for (const tabs of [false, true]) assert.deepEqual(over({ shown: true, tabs, two: false }), [many(9).slice(6), undefined], `tabs: ${tabs}`);
  const image = { id: 'i', kind: 'annotated-image', path: 'p.png', x: 0, y: 0, w: 400, h: 300, anchors: [{ id: 'one', at: { kind: 'image-2d', x: 0.1, y: 0.5 } }, { id: 'two', at: { kind: 'image-2d', x: 0.9, y: 0.5 } }], relations: [{ id: 'r1', from: 'one', to: 'a', label: '', direction: 'none', ring: true }, { id: 'r2', from: 'two', to: 'b', label: '', direction: 'none', ring: true }] };
  assert.deepEqual(over({ shown: true, tabs: false, two: false }, { nodes: [node('a', null), node('b', null)], canvasItems: [image] }), [many(9).slice(6), undefined], 'they hang on the picture, which shows their points');
  assert.deepEqual(over({ shown: true, tabs: false, two: false }, { nodes: [node('a', null), node('b', 'a')] }), [many(9), undefined], 'a card with nothing above it says them all');
});

test('in another language the page says the points no card has room for, once', () => {
  const dom = require('./support-dom.cjs');
  const { createLevelTexts } = load('experiences/sharing/viewer/level-texts.ts');
  const over = (reading, parent, text = 'Ein eigener Text.', told = {}) => {
    const item = { id: 'a', title: 'A', reading };
    const host = { make: tag => dom.element(tag), ui: () => ({ levels: {} }), language: () => 'de', translated: () => true, info: new Map([['a', item]]), texts: new Map(), refs: [], cards: new Map(), assets: {}, markersOf: () => [], textOf: () => ({ title: 'A', summary: LISTED(9), previewHtml: '<p>x</p>' }), fillNote: into => { into.text = text; } };
    return plain(createLevelTexts(host, told)(() => ({ kids: () => [], parent: () => parent })).of('a').over ?? []);
  };
  for (const told of [{}, { tabs: true }]) {
    assert.deepEqual(over({ text: true }, 'up', undefined, told), many(9).slice(6));
    assert.deepEqual(over({ text: true }, null, undefined, told), many(9));
    assert.deepEqual(over({ text: true }, 'up', 'Ein Text: point number h.', told), ['Point number g', 'Point number i']);
  }
});

const STATE = `(() => {
  const canvas = document.querySelector('.vam-canvas'), seen = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const cards = selector => [...document.querySelectorAll(selector)].filter(seen).map(el => el.dataset.levelId);
  return {
    levels: canvas.classList.contains('is-levels-shown'),
    reading: canvas.classList.contains('is-level-reading'),
    title: document.querySelector('.vam-read-title')?.textContent ?? null,
    line: document.querySelector('.vam-read-line')?.textContent ?? '',
    text: document.querySelector('.vam-read-paper')?.textContent ?? '',
    whole: cards('.vam-node[data-level-id]:not(.vam-read-card)').length,
    names: cards('button.vam-card-name[data-level-id]').length,
    pressed: [...document.querySelectorAll('.vam-level-pick [aria-pressed=true]')].filter(seen).map(el => el.textContent),
    stage: document.querySelector('.vam-stage').style.transform
  };
})()`;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
/** The page of the fixture, exported with the reading view as `levels` says. */
const visit = (t, levels, drive, more = {}) =>
  withChrome(t, 'vam-share-levels-', async (chrome, directory) => {
    const data = payload();
    data.levels = levels;
    Object.assign(data, { treeAreas: true }, more);
    for (const item of data.nodes) if (item.detailHtml) item.reading ??= { text: true };
    await dumpDomLight(chrome, directory, await pageOf(directory, data), 60000, async send => {
      const { evaluate, click } = pageTools(send);
      const state = () => evaluate(STATE);
      const after = async act => { await act(); await pause(700); return state(); };
      await drive({ send, evaluate, click, state, after });
    });
  });
const CARD = id => `.vam-node[data-level-id="${id}"]`;

/** Presses the button on screen with this text. */
const press = text => `[...document.querySelectorAll('button')].find(el => el.getClientRects().length && el.textContent.includes(${JSON.stringify(text)})).click()`;

test('the page opens in the reading view: a card opens for reading, its parts lead on, and every way back leads back (headless Chrome)', t =>
  visit(t, { shown: true }, async ({ state, after, click, evaluate, send }) => {
    const whole = await state();
    assert.deepEqual([whole.levels, whole.reading, whole.pressed], [true, false, ['Read']]);
    const heat = await after(() => click(CARD('heat')));
    assert.deepEqual([heat.reading, heat.title], [true, 'Heat and food']);
    assert.equal(heat.text, '', 'its cards first; its own text is one press away');
    assert.equal(heat.names, 2, 'the cards two levels down stand by name');
    const text = await after(() => evaluate(press('Read text')));
    assert.match(text.text, /Heat changes proteins/, 'its note is on the page');
    assert.deepEqual([text.names, await evaluate(`document.querySelectorAll('.vam-read-card').length`)], [0, 0], 'nothing but the text');
    assert.deepEqual((await after(() => evaluate(press('Back to')))).text, '');
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await pause(700);
    const back = await state();
    assert.deepEqual([back.reading, back.stage], [false, whole.stage], 'Escape: the whole map, where it stood');
  }));

test('every card stands on the page with its key points beside it, and nothing stops the drawing (headless Chrome)', t => {
  const nodes = payload().nodes.map(item => ({ ...item })), bullets = ['Proteins set first', 'Sugars brown later'];
  const below = nodes.filter(item => item.parentId === 'heat').map(({ id }) => id);
  const under = nodes.filter(item => item.parentId === below[0]).map(({ id }) => id);
  assert.ok(below.length > 1 && under.length > 1, 'cards below the one that is opened, and below its first');
  return visit(t, { shown: true }, async ({ after, click, evaluate }) => {
    const heat = await after(() => click(CARD('heat')));
    assert.equal(heat.title, 'Heat and food');
    const points = selector => evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].map(el => el.textContent)`);
    assert.deepEqual(await evaluate(`[...document.querySelectorAll('.vam-read-card')].map(card => card.dataset.levelId)`), below, 'all of them, not only the first');
    assert.deepEqual(await points('.vam-read-card li'), below.flatMap(() => bullets));
    assert.equal(await evaluate(`[...document.querySelectorAll('button')].some(el => el.getClientRects().length && el.textContent.includes('Start with the first card below'))`), true, 'the way on stands below them');
    await after(() => click(`.vam-read-card[data-level-id="${below[0]}"]`));
    assert.deepEqual(await points('.vam-read-card li'), [...below, ...under].flatMap(() => bullets), 'a card that is unfolded shows the points of those below it too');
    await after(() => evaluate(press('Read text')));
    assert.deepEqual([await points('.vam-read-points li'), await points('.vam-read-paper .vam-point-list li')], [[], []], 'the page of the text does not say them again');
  }, { nodes: nodes.map(item => ({ ...item, reading: { text: true, bullets } })) });
});

test('the older look of the page: a card with a preview alone shows it, one with a text shows both, and points stand over neither (headless Chrome)', t => {
  const listed = '<div class="vam-hover-summary"><ul><li>Point of the summary</li></ul></div><p>Words of the preview.</p>';
  const reading = { heat: { text: true, preview: true, before: true, bullets: ['Point of the summary'] }, salt: { preview: true, points: true } };
  const nodes = payload().nodes.map(item => (reading[item.id] ? { ...item, previewHtml: listed, reading: reading[item.id] } : item));
  return visit(t, { shown: true, tabs: true }, async ({ after, evaluate }) => {
    const paper = async id => {
      await after(() => evaluate(`document.querySelector('${CARD(id)}').click()`));
      await after(() => evaluate(`[...document.querySelectorAll('.vam-read-pick button')].find(el => el.textContent === 'Text')?.click()`));
      const said = await evaluate(`document.querySelector('.vam-read-paper')?.textContent ?? ''`);
      await after(() => evaluate(`document.querySelector('.vam-read-path button').click()`));
      return said;
    };
    const heat = await paper('heat');
    assert.match(heat, /Words of the preview\.[\s\S]*Heat changes proteins/);
    assert.doesNotMatch(heat, /Point of the summary/);
    assert.match(await paper('salt'), /Point of the summary[\s\S]*Words of the preview/, 'nothing else to read there');
  }, { nodes });
});

test('in another language a card without a text still has its points to read, in both looks (headless Chrome)', async t => {
  const said = 'Une phrase.\n\n- Premier point\n- Second point';
  const nodes = payload().nodes.map(({ detailHtml: _, ...item }) => ({ ...item, previewHtml: '<ul><li>First</li></ul>', reading: { preview: true, points: true, bullets: ['First'] }, translations: { fr: { title: `FR ${item.id}`, summary: said } } }));
  for (const tabs of [false, true])
    await visit(t, { shown: true, ...(tabs ? { tabs } : {}) }, async ({ after, click, evaluate }) => {
      const heat = await after(() => click(CARD('heat')));
      assert.match(heat.title, /FR heat/);
      const names = await evaluate(`[...document.querySelectorAll('button')].filter(el => el.getClientRects().length).map(el => el.textContent)`);
      const text = await after(() => evaluate(`[...document.querySelectorAll('.vam-read-pick button, button')].filter(el => el.getClientRects().length && /^(Read text|Text|Texte|Lire le texte)$/.test(el.textContent.trim()))[0]?.click()`));
      assert.match(text.text, /Premier point\s*Second point/, names.join('|'));
      assert.doesNotMatch(text.text, /First/);
    }, { nodes, contentLanguage: 'en', languages: ['en', 'fr'], defaultLanguage: 'fr', translations: { fr: { title: 'Carte' } } });
});

test('a branch that became a map of its own keeps its place: its name is there, a press opens nothing and reading passes it by (headless Chrome)', t => {
  const { x, y } = payload().nodes.find(item => item.id === 'salt');
  const refs = [{ id: 'split-1', parentId: 'salt', title: 'Sugar in food', x: x + 300, y: y - 500 }, { id: 'other', parentId: 'salt', title: 'A plain reference', x: x + 300, y }];
  return visit(t, { shown: true }, async ({ state, after, click, evaluate }) => {
    await after(() => click(CARD('salt')));
    const names = await evaluate(`[...document.querySelectorAll('.vam-read-card')].map(el => el.textContent)`);
    assert.match(names.join('|'), /Sugar in food/);
    assert.doesNotMatch(names.join('|'), /A plain reference/, 'only a split-off branch is a card here, as on the map');
    const before = await state();
    assert.equal((await after(() => evaluate(`document.querySelector('.vam-read-card[data-level-id="split-1"]').click()`))).title, before.title);
    assert.doesNotMatch(await evaluate(`document.querySelector('.vam-read-onward')?.textContent ?? ''`), /Sugar in food/);
  }, { refs });
});

test('the third level folds, and 「all cards」 and back give each view its own place (headless Chrome)', t =>
  visit(t, { shown: true }, async ({ state, after, evaluate }) => {
    const whole = await state();
    const two = await after(() => evaluate(press('Fold third level')));
    assert.ok(two.whole < whole.whole, `${two.whole} of ${whole.whole} cards`);
    assert.equal((await after(() => evaluate(press('Unfold third level')))).whole, whole.whole);
    const all = await after(() => evaluate(press('All cards')));
    assert.deepEqual([all.levels, all.pressed, all.whole], [false, ['All cards'], 0]);
    assert.notEqual(all.stage, whole.stage, 'the map has its own camera');
    const again = await after(() => evaluate(press('Read')));
    assert.deepEqual([again.levels, again.whole], [true, whole.whole]);
    assert.equal((await after(() => evaluate(press('All cards')))).stage, all.stage);
  }));

test('a file made with a card open opens at the whole map, with the third level folded as it was; one made in the other view opens there (headless Chrome)', async t => {
  // Files made before 2026-12-28 still name the card.
  await visit(t, { shown: true, two: true, card: 'water' }, async ({ state, evaluate }) => {
    const { levels, reading, title } = await state();
    assert.deepEqual([levels, reading, title], [true, false, null]);
    assert.match(await evaluate(`document.querySelector('.vam-level-fold').textContent`), /Unfold/);
  });
  await visit(t, {}, async ({ state }) => {
    const { levels, pressed } = await state();
    assert.deepEqual([levels, pressed], [false, ['All cards']]);
  });
});

test('on a phone a finger anywhere scrolls the page of a card to its end and back, as any web page; the way back gives the map its screen again (headless Chrome)', async t => {
  const text = Array.from({ length: 40 }, (_, i) => `<p>Paragraph ${i} of a long note.</p>`).join('');
  const nodes = payload().nodes.map(item => (item.id === 'heat' ? { ...item, detailHtml: `<h2>First</h2>${text}<h2>Second</h2>${text}`, reading: { text: true, parts: ['First', 'Second'] } } : item));
  // Both looks: the one of today, and the one the settings can go back to (`tabs`).
  for (const levels of [{ shown: true }, { shown: true, tabs: true }])
    await visit(t, levels, async ({ send, evaluate, after }) => {
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 664, deviceScaleFactor: 1, mobile: true });
      await send('Emulation.setTouchEmulationEnabled', { enabled: true });
      await pageTools(send).reload();
      const swipe = async (x, y, by) => {
        await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        for (let i = 1; i <= 8; i++) await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + (by * i) / 8 }] });
        await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await pause(250);
      };
      const at = () => evaluate(`({ y: Math.round(scrollY), end: document.documentElement.scrollHeight - innerHeight, wide: document.documentElement.scrollWidth - innerWidth })`);
      const look = JSON.stringify(levels);
      assert.equal((await at()).end, 0, `${look}: the map itself does not scroll`);
      await after(() => evaluate(`document.querySelector('${CARD('heat')}').click()`));
      await after(() => evaluate(press(levels.tabs ? 'Text' : 'Read text')));
      const opened = await at();
      assert.ok(opened.y === 0 && opened.end > 1000 && opened.wide <= 0, `${look}: ${JSON.stringify(opened)}`);
      const title = await evaluate(`(() => { const r = document.querySelector('.vam-read-title').getBoundingClientRect(); return r.top + r.height / 2; })()`);
      await swipe(195, title, -100);
      assert.ok((await at()).y > 20, `${look}: from the title`);
      for (let i = 0; i < 60 && (await at()).y < opened.end - 1; i++) await swipe(6, 560, -500);
      const last = await at();
      assert.ok(last.y >= last.end - 1, `${look}: from the side to the end, ${JSON.stringify(last)}`);
      assert.ok(await evaluate(`[...document.querySelectorAll('.vam-level-read p')].at(-1).getBoundingClientRect().bottom <= innerHeight`), `${look}: the last words are on the screen`);
      for (let i = 0; i < 60 && (await at()).y > 0; i++) await swipe(195, 150, 480);
      assert.equal((await at()).y, 0, look);
      if (!levels.tabs) await after(() => evaluate(press('Back to')));
      await after(() => evaluate(`document.querySelector('.vam-read-path button').click()`));
      assert.deepEqual([(await at()).end, await evaluate(`document.querySelector('.vam-canvas').classList.contains('is-level-reading')`)], [0, false], `${look}: the map has the screen again`);
    }, { nodes });
});

test('a drag that starts on a card moves the whole map and opens nothing (headless Chrome)', t =>
  visit(t, { shown: true }, async ({ state, after, evaluate, send }) => {
    const { stage } = await state();
    const { x, y } = await evaluate(`(() => { const r = document.querySelector('${CARD('heat')}').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    const mouse = (type, dx = 0) => send('Input.dispatchMouseEvent', { type, x: x + dx, y: y + dx, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
    const moved = await after(async () => {
      await mouse('mousePressed');
      for (const dx of [10, 30, 60]) await mouse('mouseMoved', dx);
      await mouse('mouseReleased', 60);
    });
    assert.equal(moved.reading, false);
    assert.notEqual(moved.stage, stage);
  }));

test('a picture in the text of a card is as large as in its note, and a size written there counts (headless Chrome)', t => {
  const { nodes } = payload(), img = (name, size = '') => `<p>Text.</p><p><img src="vam-asset:${name}" alt="${name}"${size}></p>`;
  nodes.find(item => item.id === 'heat').detailHtml = img('square') + img('small') + img('square', ' width="500"') + '<h2>Sources</h2>' + img('square');
  const assets = { square: pngDataUri(900, 900, [60, 60, 180]), small: pngDataUri(120, 80, [180, 60, 60]) };
  return visit(t, { shown: true, sources: ['Sources'] }, async ({ evaluate, after, click }) => {
    await after(() => click(CARD('heat')));
    await after(() => evaluate(press('Read text')));
    const { sizes, cap } = await evaluate(`(() => {
      for (const part of document.querySelectorAll('.vam-read-paper details')) part.open = true;
      return { cap: Math.min(innerHeight * 0.6, 440), sizes: [...document.querySelectorAll('.vam-read-paper img')].map(el => { const box = el.getBoundingClientRect(); return [Math.round(box.width), Math.round(box.height)]; }) };
    })()`);
    const large = [Math.round(cap), Math.round(cap)];
    assert.ok(cap > 200, 'the window is high enough to tell it from the 150 px of the preview');
    assert.deepEqual(sizes, [large, [120, 80], [500, 500], large]);
  }, { nodes, assets });
});

test('cards around a picture stay as they are on the map, with their lines: no area, no switch; a tree joined to a picture keeps its lines (headless Chrome)', t => {
  const data = ringPayload(), look = `(() => {
    const seen = el => getComputedStyle(el).visibility !== 'hidden' && getComputedStyle(el).display !== 'none';
    const lines = [...document.querySelectorAll('[data-anchor-relation]')].filter(seen).map(el => el.getAttribute('d').match(/-?[\\d.]+/g).map(Number).slice(-2));
    const card = document.querySelector('.vam-node[data-level-id="t2"]')?.getBoundingClientRect();
    return { lines, zones: document.querySelectorAll('.vam-tree-zone, .vam-tree-zones text').length, levels: document.querySelector('.vam-canvas').classList.contains('is-levels-shown'), read: !!card };
  })()`;
  const of = (nodes, images) => ({ nodes: nodes.map(item => ({ ...item })), images });
  return visit(t, { shown: true }, async ({ evaluate }) => {
    const ring = await evaluate(look);
    assert.deepEqual([ring.lines.length, ring.zones, ring.levels], [3, 0, false]);
  }, of(data.nodes, data.images)).then(() => {
    // The same cards joined by hand (no ring) are a tree of their own, read as one.
    const images = [{ ...data.images[0], links: data.images[0].links.map(({ ring, ...link }) => link) }];
    return visit(t, { shown: true }, async ({ evaluate }) => {
      const tree = await evaluate(look);
      assert.ok(tree.zones > 0 && tree.levels, 'its area and 「閱讀」 stay');
      assert.ok(tree.lines.length > 0, 'and its lines');
    }, of(data.nodes, images));
  });
});

test('a phone says that nobody looked the points up: clear of the first card, nothing the reader cannot do, and one press takes it away (headless Chrome)', t =>
  visit(t, { shown: true }, async ({ evaluate, send }) => {
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 664, deviceScaleFactor: 1, mobile: true });
    await pageTools(send).reload();
    await pause(700);
    const MARK = `[...document.querySelectorAll('.vam-points-unchecked')].find(el => el.getClientRects().length)`;
    const { mark, card, why, close } = await evaluate(`(() => {
      const mark = ${MARK}, box = el => { const { left, top, right, bottom } = el.getBoundingClientRect(); return { left, top, right, bottom }; }, { left, right, bottom } = box(mark.querySelector('button'));
      return { mark: box(mark), card: box(document.querySelector('.vam-level-card')), why: mark.title, close: document.elementFromPoint((left + right) / 2, bottom - 2)?.closest('.vam-points-unchecked') !== null };
    })()`);
    assert.ok(mark.bottom <= card.top, `the words end at ${mark.bottom}, the card starts at ${card.top}`);
    assert.ok(mark.left >= 0 && mark.right <= 390, 'inside the screen');
    assert.doesNotMatch(why, /research/i, 'a page cannot run one');
    assert.equal(close, true, 'nothing lies over the ✕');
    await evaluate(`${MARK}.querySelector('button').click()`);
    assert.equal(await evaluate(`document.querySelectorAll('.vam-points-unchecked').length`), 0);
  }, { nodes: payload().nodes.map(item => ({ ...item, uncheckedPoints: true })) }));

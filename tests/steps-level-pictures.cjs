// The cover pictures of cards in 「閱讀」: which part of a picture shows, how much room it takes, which page shows it, and the exported page.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { obsidian } = require('./support.cjs');
const replay = require('./support-replay.cjs');
const dom = require('./support-dom.cjs');
const { payload, withChrome, pageOf, dumpDomLight, pageTools } = require('./support-sharing-viewer.cjs');

const base = 'experiences/visual-map/levels';
const { partFor } = replay.load(`${base}/level-picture.ts`);
const { flowColumns, placeSmall } = replay.load(`${base}/flow-layout.ts`);
const { LevelCards, embeds } = replay.load(`${base}/level-cards.ts`, { obsidian });
const { drawReadingFlow } = replay.loadLevels(`${base}/reading-flow.ts`, { obsidian });
const plain = value => JSON.parse(JSON.stringify(value));

test('a small picture shows as much as goes in of the part the user chose, never stretched', () => {
  const frames = [null, { x: 0.2, y: 0.1, w: 0.5, h: 0.8 }, { x: 0.5, y: 0.5, w: 0.5, h: 0.1 }];
  for (const shape of [0.4, 1, 1.5, 3]) for (const frame of frames) {
    const part = partFor(shape, frame, 1.5), chosen = frame ?? { x: 0, y: 0, w: 1, h: 1 };
    const said = JSON.stringify({ shape, frame, part });
    assert.ok(Math.abs((shape * part.w) / part.h - 1.5) < 1e-9, `its shape is the box's: ${said}`);
    assert.ok(Math.abs(part.w - chosen.w) < 1e-9 || Math.abs(part.h - chosen.h) < 1e-9, `no smaller than it must be: ${said}`);
    assert.ok(part.x >= chosen.x - 1e-9 && part.y >= chosen.y - 1e-9 && part.x + part.w <= chosen.x + chosen.w + 1e-9 && part.y + part.h <= chosen.y + chosen.h + 1e-9, `inside what was chosen: ${said}`);
  }
  const tall = partFor(0.5, null, 1.5);
  assert.ok(tall.y > 0 && tall.y < (1 - tall.h) / 2, 'a tall picture shows more of its top: heads are up there');
});

test('where names go over two lines the small pictures are square', () => {
  const { drawFace } = replay.loadLevels(`${base}/level-face.ts`, { obsidian });
  const face = fold => drawFace(dom.element('div'), { ...blank, id: 'a', title: 'A', line: '', picture }, { box: { x: 0, y: 0, w: 260, h: 41 }, face: 'name', font: 14, more: 0, fold });
  assert.deepEqual([true, false].map(fold => face(fold).querySelectorAll('.is-square').length), [1, 0]);
});

test('a narrow card has its picture above its words, a wider one beside them, and a name always beside', () => {
  const { drawFace } = replay.loadLevels(`${base}/level-face.ts`, { obsidian });
  const above = (w, look) => drawFace(dom.element('div'), { ...blank, id: 'a', title: 'A', line: 'So it is.', picture }, { box: { x: 0, y: 0, w, h: 80 }, face: 'full', font: 15.5, more: 0, whole: true, fluid: true, ...look }).hasClass('is-picture-above');
  assert.deepEqual([184, 269, 270, 640].map(w => above(w)), [true, true, false, false]);
  assert.deepEqual([269, 559, 560].map(w => above(w, { topic: true })), [true, true, false]);
  assert.equal(above(184, { face: 'name', whole: undefined, fluid: undefined }), false);
  assert.equal(above(224, { fluid: false }), false, 'a map in another direction has narrow cards in any window');
});

test('in a tab between two open side panels the whole map fits, so no word is cut off at its left', () => {
  // whole-measure.ts keeps 40 of the 228 for the tabs beside a tree.
  for (const small of [undefined, { across: 1, each: 284 }]) assert.ok(flowColumns(228 - 40, true, 'short', small).topic <= 228 - 40);
});

test('a small card with a picture is two lines high; on a map that is short of room it stays one line', () => {
  const cards = { across: 1, each: 284 };
  assert.equal(placeSmall([100, 100], cards).height, 24 + 4 + 24);
  assert.equal(placeSmall([100, 100], cards, [true, false]).height, 41 + 4 + 24);
  const tight = { ...cards, tight: true };
  assert.equal(placeSmall([100, 100], tight, [true, true]).height, placeSmall([100, 100], tight).height);
});

test('a text shows a picture: as a wikilink, with a size, or as a Markdown link with an escaped name', () => {
  const path = 'Maps/pictures/虱目魚 1.jpg';
  for (const text of ['x\n![[虱目魚 1.jpg]]', '![[Maps/pictures/虱目魚 1.jpg|300]]', `![a](${encodeURI(path)})`, `![](<${path}>)`]) assert.equal(embeds(text, path), true, text);
  for (const text of ['', '[[虱目魚 1.jpg]]', '![[虱目魚 11.jpg]]', '![](%E0%A4%A)']) assert.equal(embeds(text, path), false, text);
});

const picture = { src: 'app://a.jpg', key: 'Maps/a.jpg', frame: null };
const cardOf = (flows, given) => {
  const note = { title: 'A', summary: 'So it is.', preview: 'So it is.', detail: 'Its text.\n\n![[a.jpg]]' };
  const host = { session: () => ({ map: { nodes: [{ id: 'a', path: 'x/A.md' }] }, notes: { get: () => note } }), plain: () => ({ previewNote: (_, shown) => shown, lacksSummary: () => false }), runOf: () => null, mapCanvas: () => ({ cardEls: new Map() }), suggested: () => ({ cards: { textWithout: (_, text) => text } }), refs: () => ({ linked: { cardOf: () => undefined, titleOf: () => undefined } }), pictureOf: node => (node.id === 'a' ? given : undefined) };
  return new LevelCards(host, () => ({ kids: () => [], parent: () => null }), () => flows).of('a');
};
test('a card brings its picture and says when its own text shows it too; the look before this one stays without', () => {
  assert.deepEqual(plain(cardOf(true, picture).picture), { ...picture, inText: true });
  assert.equal(cardOf(true, undefined).picture, undefined);
  assert.equal(cardOf(false, picture).picture, undefined);
});

const blank = { points: '', body: '', own: '', opens: false, why: '', kind: '', tag: null, change: '', status: '', failed: '', below: [], bullets: [], parts: [], look: {}, text: false };
function page(more) {
  const into = dom.element('div'), waits = [];
  const actions = { naming: () => false, marks() {}, tools() {}, more() {}, markdown() {}, relatedBack() {}, open() {}, press() {}, menu() {}, goOn() {}, up() {}, whole() {}, show() {}, toText() {}, back() {}, read() {}, waitFor: settled => waits.push(settled) };
  const card = { ...blank, id: 'a', title: 'A', line: 'So it is.', body: 'Its text.', own: 'Its text.', picture, ...more.card };
  drawReadingFlow(into, { path: [{ id: 'r', title: 'Root' }], kids: [], show: more.kids ? 'kids' : 'text', beside: more.kids ? 'kids' : 'text', suggested: [], related: true, next: [], cameFrom: null, back: 'Root', unfolded: new Set(), asked: new Set(), below: () => [], parts: [], ...more, card }, actions);
  return { into, waits, big: into.querySelectorAll('.vam-read-picture').length, small: into.querySelectorAll('.is-small').length };
}
test('the page of a card shows its picture once, and the cards below bring their small ones', () => {
  const kid = (id, more) => ({ ...blank, id, title: id, line: 'A part.', ...more });
  assert.equal(page({}).big, 1);
  assert.equal(page({}).waits.length, 1, 'the page waits for its height');
  assert.equal(page({ card: { picture: undefined } }).big, 0);
  assert.equal(page({ card: { picture: { ...picture, inText: true } } }).big, 0, 'the text right below shows it');
  const group = page({ card: { picture: { ...picture, inText: true } }, kids: [kid('k', { picture }), kid('l')] });
  assert.deepEqual([group.big, group.small], [1, 1], 'the cards stand between it and the text');
});

test('a picture that cannot be read leaves its room to the words', () => {
  const { into } = page({ kids: [{ ...blank, id: 'k', title: 'K', line: 'A part.', picture }] });
  const card = into.querySelector('.vam-read-card'), box = card.querySelector('.is-small');
  assert.equal(card.hasClass('has-picture'), true);
  box.closest = () => null;
  box.children[0].fire('error');
  assert.equal(card.hasClass('has-picture'), false);
  assert.equal(card.querySelector('.is-small'), null);
});

const PICTURES = `(() => { const seen = el => el.getClientRects().length > 0; const all = [...document.querySelectorAll('.vam-level-picture')].filter(seen);
  return { small: all.filter(el => el.matches('.is-small')).length, page: all.filter(el => el.matches('.is-page')).length, loaded: all.every(el => el.firstChild.naturalWidth > 0), credit: document.querySelector('.vam-read-picture > a')?.textContent ?? '' }; })()`;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
test('the exported page shows the covers in the reading view too, with who made them; a file without the picture shows none (headless Chrome)', t =>
  withChrome(t, 'vam-level-pictures-', async (chrome, directory) => {
    const data = payload();
    const dot = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="60" height="40"><rect width="60" height="40" fill="red"/></svg>').toString('base64')}`;
    Object.assign(data, { levels: { shown: true }, treeAreas: true, assets: { ...data.assets, dot } });
    const heat = data.nodes.find(item => item.id === 'heat'), salt = data.nodes.find(item => item.id === 'salt');
    heat.cover = { asset: 'dot' };
    heat.previewCover = { asset: 'dot', source: 'https://commons.wikimedia.org/wiki/File:Dot.svg', credit: 'Someone' };
    salt.cover = { asset: 'gone' };
    await dumpDomLight(chrome, directory, await pageOf(directory, data), 60000, async send => {
      const { evaluate, click } = pageTools(send);
      await pause(700);
      assert.deepEqual(await evaluate(PICTURES), { small: 1, page: 0, loaded: true, credit: '' });
      await click('.vam-node[data-level-id="heat"]');
      await pause(700);
      const open = await evaluate(PICTURES);
      assert.deepEqual([open.page, open.loaded, open.credit], [1, true, 'Someone · Wikimedia Commons']);
    });
  }));
test('in a narrow window the words of a card stand below its picture, in a wider one beside it (headless Chrome)', t =>
  withChrome(t, 'vam-level-narrow-', async (chrome, directory) => {
    const data = payload();
    const dot = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="60" height="40"><rect width="60" height="40" fill="red"/></svg>').toString('base64')}`;
    Object.assign(data, { levels: { shown: true }, treeAreas: true, assets: { ...data.assets, dot } });
    for (const node of data.nodes) node.cover = { asset: 'dot' };
    const root = data.nodes.find(item => !item.parentId).id;
    await dumpDomLight(chrome, directory, await pageOf(directory, data), 60000, async send => {
      const { evaluate, click } = pageTools(send);
      const size = width => send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false });
      const cards = `[...document.querySelectorAll('.vam-read-card.has-picture')].map(card => { const [picture, said] = ['.vam-level-picture', '.vam-read-card-said'].map(name => card.querySelector(name).getBoundingClientRect()); return { below: said.top >= picture.bottom, wide: said.width / card.clientWidth > 0.7, room: said.width }; })`;
      await size(700);
      await pause(700);
      await click(`.vam-node[data-level-id="${root}"]`);
      await pause(700);
      const wide = await evaluate(cards);
      assert.ok(wide.length > 0 && wide.every(card => !card.below), `beside it: ${JSON.stringify(wide)}`);
      for (const width of [560, 400, 260]) {
        await size(width);
        await pause(700);
        const narrow = await evaluate(cards);
        assert.ok(narrow.length === wide.length && narrow.every(card => card.below && card.wide), `below it at ${width}: ${JSON.stringify(narrow)}`);
      }
    });
  }));

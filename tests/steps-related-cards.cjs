// 相關卡片: which cards of the other maps are looked at, what the two AI steps accept, how a row is named, that a search runs only when
// asked and is kept, and that the way back leads through the cards one at a time. Prepared replies only, no AI.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');
const replay = require('./support-replay.cjs');
const dom = require('./support-dom.cjs');

const base = 'experiences/visual-map/related-cards';
const find = replay.load(`${base}/find-related.ts`);
const { foldSearchText } = replay.load('i18n/han-fold.ts');
const words = replay.load('core/steps/related-words/step.ts');
const pick = replay.load('core/steps/related-pick/step.ts');
const same = (actual, expected, message) => assert.equal(JSON.stringify(actual), JSON.stringify(expected), message);
const tick = async (n = 12) => { for (let i = 0; i < n; i++) await new Promise(r => setTimeout(r, 0)); };

const corpusCard = (mapId, nodeId, title, body = '', more = {}) => ({ mapId, nodeId, title, mapTitle: `Map ${mapId}`, foldedTitle: foldSearchText(title), foldedBody: foldSearchText(body), aiLocked: false, ...more });

test('candidates: a word in the title first, no card of the own map, none that is AI-locked, five of a map, twenty in all', () => {
  const cards = [
    corpusCard('own', 'x', '總體經濟'), corpusCard('a', 'body', '別的', '講到總體經濟的一段'), corpusCard('a', 'title', '總体经济'), corpusCard('b', 'locked', '總體經濟', '', { aiLocked: true }), corpusCard('b', 'none', '做菜')
  ];
  same(find.relatedCandidates(cards, ['總體經濟', '總經'], 'own').map(c => c.nodeId), ['title', 'body'], 'Traditional and Simplified are the same word');
  const many = Array.from({ length: 60 }, (_, i) => corpusCard(`m${i % 6}`, `n${i}`, i < 48 ? `利率 ${i}` : '其他'));
  same(find.relatedCandidates(many, ['利率'], 'own'), [], 'a word most cards have says nothing');
  const some = [...many, ...Array.from({ length: 90 }, (_, i) => corpusCard('z', `z${i}`, '其他'))];
  const got = find.relatedCandidates(some, ['利率'], 'own'), per = {};
  for (const { mapId } of got) per[mapId] = (per[mapId] ?? 0) + 1;
  assert.equal(got.length, 20);
  assert.ok(Object.values(per).every(n => n <= 5));
});

test('candidates: a Latin word counts only as a word of its own; a single letter is not looked up', () => {
  const cards = [corpusCard('a', 'email', 'How to write email'), corpusCard('a', 'ai', 'What AI can do'), corpusCard('a', 'mixed', '用AI寫作')];
  same(find.relatedCandidates(cards, ['AI'], 'own').map(c => c.nodeId), ['ai', 'mixed']);
  same(find.relatedCandidates(cards, ['a', ' '], 'own'), []);
});

test('the topic in front of a row: not for the topic itself, nor when its name only repeats the map', () => {
  const card = { title: '總經分析框架與案例', mapTitle: '總體經濟知識地圖', nodeId: 'n', rootId: 'r' };
  assert.equal(find.rootLabel(card, '總體經濟'), '總體經濟');
  assert.equal(find.rootLabel({ ...card, rootId: 'n' }, card.title), '');
  assert.equal(find.rootLabel(card, '總體經濟知識地圖：六個議題'), '');
  assert.equal(find.rootLabel(card, undefined), '');
});

test('a quote is kept only when the card really says it, however the note is written in Markdown', () => {
  const note = '先寫下判斷。**總經數據**每個月都在變，見 [主計總處](https://a.b/c?d=1)，[[Maps/x|才不會]]看錯[^1]。';
  assert.equal(find.quoteIn(note, '總經數據每個月都在變，見主計總處，才不會看錯。') !== '', true);
  assert.equal(find.quoteIn(note, '總經數據每一季都在變'), '');
  assert.equal(find.quoteIn(note, '判斷'), '', 'too short to mean one place');
});

test('replies: words without repeats and at most twelve; picks only from what was offered, none twice, at most five; none is an answer', () => {
  same(words.parseRelatedWords(JSON.stringify({ words: [' 總經 ', '總經', '', ...Array.from({ length: 20 }, (_, i) => `w${i}`)] })).length, 12);
  assert.throws(() => words.parseRelatedWords('{"words":"總經"}'));
  const said = id => ({ id, why: 'Because.', quote: ' A sentence. ' });
  same(pick.parseRelatedPick(JSON.stringify({ picks: [said('c2'), said('c9'), said('c2'), said('c1')] }), ['c1', 'c2']), [{ id: 'c2', why: 'Because.', quote: 'A sentence.' }, { id: 'c1', why: 'Because.', quote: 'A sentence.' }]);
  same(pick.parseRelatedPick('{"picks":[]}', ['c1']), []);
  assert.throws(() => pick.parseRelatedPick(JSON.stringify({ picks: [said('c9')] }), ['c1']), 'only unknown ids: a broken reply, not "none"');
  const ids = Array.from({ length: 8 }, (_, i) => `c${i}`);
  assert.equal(pick.parseRelatedPick(JSON.stringify({ picks: ids.map(said) }), ids).length, 5);
});

// ---- The search itself, over a made-up vault -----------------------------------------------------------------------------------

const MAPS = () => ({
  'S/Map.md': { id: 's', title: '股票', nodes: [{ id: 's0', title: '怎麼研究股票' }, { id: 's1', parentId: 's0', title: '總經怎麼影響股價', detail: '利率先反映。' }] },
  'M/Map.md': { id: 'm', title: '總體經濟知識地圖', nodes: [{ id: 'm0', title: '總體經濟' }, { id: 'm1', parentId: 'm0', title: '怎麼判讀' }, { id: 'm2', parentId: 'm1', title: '分析框架', detail: '總經數據每個月都在變，先講好看哪幾個。' }] }
});
const { KnowledgeIndex } = load('experiences/visual-map/knowledge-retrieval.ts', { obsidian });
function vault(replies, maps = MAPS()) {
  const pathOf = (map, id) => `${map.replace('/Map.md', '')}/${id}.md`;
  const noteAt = path => Object.entries(maps).flatMap(([map, { nodes }]) => nodes.map(node => [pathOf(map, node.id), node])).find(([at]) => at === path)?.[1];
  const io = {
    mapPaths: async () => Object.keys(maps),
    readMap: async path => maps[path] ? { ...maps[path], nodes: maps[path].nodes.map(node => ({ id: node.id, parentId: node.parentId ?? null, path: pathOf(path, node.id) })) } : null,
    noteFrontmatter: async path => (noteAt(path) ? { 'agent-map-node': true } : null),
    readNote: async path => { const note = noteAt(path); return note ? { title: note.title, summary: '', detail: note.detail ?? '' } : null; }
  };
  const calls = [], store = new Map();
  const plugin = {
    settings: { language: 'zh-TW' }, repo: { knowledgeRefIO: () => io }, knowledgeIndex: new KnowledgeIndex(() => io), views: () => [],
    app: { loadLocalStorage: key => store.get(key) ?? null, saveLocalStorage: (key, value) => store.set(key, JSON.parse(JSON.stringify(value))) },
    currentModelChoice: () => ({ model: 'm', reasoning: 'low' }), confirmAiUsage: async (_model, run) => { await run(); return true; },
    aiCalls: { run: async (step, options, finish) => { calls.push({ task: options.taskName, prompt: step.prompt, options }); const reply = await replies[options.taskName]?.(step.prompt, options.signal); return finish(JSON.stringify(reply)); } }
  };
  return { plugin, maps, calls, store };
}
const { RelatedCards } = load(`${base}/related-cards.ts`, { obsidian }, { window: { setTimeout, clearTimeout } });
const CARD = { mapId: 's', mapPath: 'S/Map.md', nodeId: 's1', notePath: 'S/s1.md' };
const REPLIES = {
  'related-words': () => ({ words: ['總經', '總體經濟'] }),
  'related-pick': prompt => { const at = JSON.parse(prompt.split('Candidates (JSON array):\n')[1]).find(c => c.title === '分析框架').id; return { picks: [{ id: at, why: '看數據前先定標準', quote: '總經數據每個月都在變，先講好看哪幾個。' }] }; }
};

test('a search asks AI twice, only when its button is pressed; the row names topic, card, reason and map; the next time nothing is asked', async () => {
  const h = vault(REPLIES), related = new RelatedCards(h.plugin);
  await related.count();
  assert.equal(related.offered, true);
  await tick();
  assert.equal(h.calls.length, 0, 'nothing runs by itself');
  related.show(CARD);
  await tick();
  same(related.stateOf(CARD), { phase: 'new' });
  assert.equal(h.calls.length, 0, 'an opened list does not search by itself');
  related.again(CARD);
  same(related.stateOf(CARD), { phase: 'busy', slow: false });
  await tick();
  same(h.calls.map(c => c.task), ['related-words', 'related-pick']);
  assert.ok(h.calls.every(c => c.options.noContentLog && c.options.task.searchBudget === 0 && c.options.usage.mapPath === 'S/Map.md'));
  const state = related.stateOf(CARD);
  assert.equal(state.phase, 'found');
  assert.equal(state.old, false);
  same(state.rows.map(r => [r.root, r.card.title, r.why, r.card.mapTitle, r.quote]), [['總體經濟', '分析框架', '看數據前先定標準', '總體經濟知識地圖', '總經數據每個月都在變，先講好看哪幾個。']]);
  // Another start of Obsidian: the kept list, read from this device.
  const later = new RelatedCards(h.plugin);
  later.show(CARD);
  await tick();
  assert.equal(later.stateOf(CARD).rows.length, 1);
  assert.equal(h.calls.length, 2);
  // The card says something else now, and the picked one is gone.
  h.maps['S/Map.md'].nodes[1].title = '匯率怎麼影響股價';
  h.maps['M/Map.md'].nodes.pop();
  h.plugin.knowledgeIndex.invalidate();
  later.show(CARD);
  await tick();
  same([later.stateOf(CARD).old, later.stateOf(CARD).rows.length], [true, 0]);
  assert.equal(h.calls.length, 2, 'an old list is never looked up again by itself');
  later.again(CARD);
  await tick();
  assert.equal(h.calls.filter(c => c.task === 'related-words').length, 2);
});

test('nothing found without a second call; a failure and a stop say so and keep nothing; one map alone offers no list', async () => {
  const none = vault({ 'related-words': () => ({ words: ['和弦'] }) }), a = new RelatedCards(none.plugin);
  none.maps['S/Map.md'].nodes[1].title = '和弦';
  a.again(CARD);
  await tick();
  same([a.stateOf(CARD).phase, a.stateOf(CARD).rows.length, none.calls.length], ['found', 0, 1]);
  const bad = vault({ 'related-words': () => { throw new Error('offline'); } }), b = new RelatedCards(bad.plugin);
  b.again(CARD);
  await tick();
  assert.equal(b.stateOf(CARD).phase, 'failed');
  const slow = vault({ 'related-words': () => new Promise(() => {}) }), c = new RelatedCards(slow.plugin);
  c.again(CARD);
  await tick();
  c.stop(CARD);
  await tick();
  same(c.stateOf(CARD), { phase: 'stopped' });
  assert.equal(slow.store.size + bad.store.size, 0);
  const one = MAPS();
  delete one['M/Map.md'];
  const d = new RelatedCards(vault({}, one).plugin);
  await d.count();
  assert.equal(d.offered, false);
  one['New/Map.md'] = { id: 'new', title: '未命名', nodes: [] };
  await d.count();
  assert.equal(d.offered, false, 'a second map without a card has nothing to find');
  one['New/Map.md'].nodes.push({ id: 'new0', title: '總經' });
  await d.count();
  assert.equal(d.offered, true);
});

// ---- On the screen ---------------------------------------------------------------------------------------------------------------

test('the list: a row opens its card; nothing yet says nothing, a long wait offers Stop, no result offers another search', () => {
  const { drawRelatedList } = replay.load(`${base}/related-list.ts`, { obsidian });
  const draw = state => { const into = dom.element('div'), did = []; drawRelatedList(into, state, { go: row => did.push(row.card.title), again: () => did.push('again'), stop: () => did.push('stop') }); return { into, did }; };
  assert.equal(draw({ phase: 'busy', slow: false }).into.children.length, 0);
  const wait = draw({ phase: 'busy', slow: true });
  wait.into.querySelector('button').click();
  same(wait.did, ['stop']);
  const none = draw({ phase: 'found', rows: [], old: false });
  none.into.querySelector('button').click();
  same(none.did, ['again']);
  const row = { card: { title: 'Card', mapTitle: 'Map' }, root: 'Topic', why: 'Why.', quote: '' };
  const list = draw({ phase: 'found', rows: [row], old: true });
  const [open, again] = list.into.querySelectorAll('button');
  open.click(); again.click();
  same(list.did, ['Card', 'again']);
  assert.match(dom.texts(open).join('|'), /Topic … \|Card\|Why\.\|Map/);
});

test('the way back: one card at a time, to the place that was left; gone once another map is opened', async () => {
  const { RelatedJumps } = replay.load(`${base}/related-jumps.ts`, { obsidian });
  let session = { path: 'S/Map.md', map: { id: 's', nodes: [{ id: 's1', path: 'S/s1.md' }] }, notes: new Map([['s1', { title: 'One' }]]) };
  const at = { s: ['S/s1.md', 's1', 'One'], m: ['M/m2.md', 'm2', 'Two'], k: ['K/k1.md', 'k1', 'Three'] };
  const show = id => { const [path, node, title] = at[id]; session = { path: `${id}/Map.md`, map: { id, nodes: [{ id: node, path }] }, notes: new Map([[node, { title }]]) }; };
  const did = [], levels = { reading: true, refresh() {}, place: () => ({ id: at[session.map.id][1], show: 'text', scrolls: new Map([['x', 7]]) }), land: (id, quote) => did.push(['land', id, quote]), restore: place => did.push(['restore', place.id, place.scrolls.get('x')]) };
  const jumps = new RelatedJumps({ home: () => null, session: () => session, plugin: () => ({}), levels: () => levels, mapCanvas: () => ({ viewportEl: null }), contentEl: () => dom.element('div'), openCard: async card => { show(card.mapId); return { relatedJumps: jumps }; } });
  const go = (id, quote) => jumps.go({ card: { mapId: id, mapPath: '', notePath: '', nodeId: at[id][1] }, quote });
  assert.equal(jumps.backTitle(), null);
  await go('m', 'q'); await go('k', '');
  assert.equal(jumps.backTitle(), 'Two');
  await jumps.back();
  assert.equal(jumps.backTitle(), 'One');
  await jumps.back();
  assert.equal(jumps.backTitle(), null);
  same(did, [['land', 'm2', 'q'], ['land', 'k1', ''], ['restore', 'm2', 7], ['restore', 's1', 7]]);
  await go('m', '');
  show('k');
  assert.equal(jumps.backTitle(), null, 'the user opened another map by hand');
  show('m');
  assert.equal(jumps.backTitle(), null);
});

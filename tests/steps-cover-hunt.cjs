// find_covers: which cards it works on, and the search itself. A way that finds nothing never ends a card; only its time does.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');
const { huntCovers, COVER_CARD_MS, COVER_ASK_FLOOR_MS } = load('core/cover-hunt.ts', { obsidian });
const { coverTargets, coverCount } = load('core/cover-targets.ts', { obsidian });
const { coverSearchStep, parseCoverAnswers, COVER_ASK_CARDS } = load('core/steps/cover-search/step.ts', { obsidian });
const { createCoverSources } = load('experiences/visual-map/cover-sources.ts', { obsidian });
const { CommonsQueue } = load('core/book-pipeline/commons-search.ts', { obsidian });
const plain = value => JSON.parse(JSON.stringify(value));

const card = (id, title = `Topic ${id}`) => ({ id, title, parent: 'Map', summary: '' });
const cards = count => Array.from({ length: count }, (_, i) => card(`c${i}`));
const picture = (name, host = 'commons') => ({ title: name, url: `https://${host}.example/${encodeURIComponent(name)}.jpg`, source: `https://${host}.example/page/${encodeURIComponent(name)}`, about: name, credit: 'Ann' });

/** A clock of its own: AI calls, requests and waits move it, nothing waits in real time. */
function world(over = {}) {
  const w = { now: 0, asks: [], phrases: [], webs: [], placed: new Map(), ended: new Map(), sleeps: [], controller: new AbortController() };
  // By default the AI names three phrases for a card without candidates and takes the first candidate of one that has some.
  w.answer = item => (item.candidates.length ? { pick: [0], search: [] } : { pick: [], search: [1, 2, 3].map(n => `${item.title} ${item.tried.length + n}`) });
  w.ports = {
    signal: w.controller.signal, now: () => w.now,
    sleep: async ms => { w.sleeps.push(ms); w.now += ms; },
    ask: async group => { w.asks.push(plain(group)); w.now += 1000; return new Map(group.map(item => [item.id, w.answer(item)])); },
    commons: async phrase => { w.phrases.push(phrase); return { ms: 500, found: ['', ' 2', ' 3'].map(more => picture(phrase + more)) }; },
    web: async words => { w.webs.push(words); w.now += 5000; return []; },
    download: async item => item.url,
    place: async (item, candidate) => { w.placed.set(item.id, candidate.url); return 'placed'; },
    settled: (item, outcome) => { assert.equal(w.ended.has(item.id), false, 'one outcome a card'); w.ended.set(item.id, outcome); },
    ...over
  };
  w.run = (list, limit) => huntCovers(list, w.ports, limit);
  return w;
}
const outcomes = w => [...w.ended.values()];

test('cover hunt: every card gets a cover, and 675 cards that succeed at once take 69 AI calls, not 675', async () => {
  const w = world();
  assert.deepEqual(plain(await w.run(cards(675))), { kind: 'done' });
  assert.equal(w.placed.size, 675);
  assert.equal(new Set(w.placed.values()).size, 675, 'no picture serves two cards');
  assert.equal(w.asks.length, 69);
  assert.equal(w.asks[0].length, 5, 'a small group first, so that covers appear soon');
  assert.ok(w.asks.every(group => group.length <= COVER_ASK_CARDS));
  assert.equal(w.phrases.length, 675, 'one good answer of Commons is enough for a card');
});

test('cover hunt: nothing on Commons goes on with new phrases and the web search, and the card still gets its cover', async () => {
  const w = world();
  w.ports.commons = async phrase => { w.phrases.push(phrase); return { ms: 500, found: [] }; };
  w.ports.web = async words => { w.webs.push(words); w.now += 5000; return w.webs.length < 3 ? [] : [picture('scales', 'web')]; };
  await w.run([card('a', 'Justice')]);
  assert.deepEqual(outcomes(w), ['placed']);
  assert.match(w.placed.get('a'), /web\.example\/scales/);
  assert.equal(new Set(w.phrases).size, w.phrases.length, 'no phrase is asked twice');
  assert.equal(w.webs[0], 'Map Justice'); assert.notEqual(w.webs[1], w.webs[0], 'the web search goes another way too');
  assert.deepEqual(w.asks.at(-1)[0].tried, w.phrases.slice(0, w.asks.at(-1)[0].tried.length), 'the AI is told what found nothing');
});

test('cover hunt: with nothing to be found anywhere a card ends only when its time is up', async () => {
  const w = world({ commons: async () => ({ ms: 500, found: [] }), web: async () => [] });
  assert.deepEqual(plain(await w.run([card('a')])), { kind: 'done' });
  assert.deepEqual(outcomes(w), ['timeout']);
  // Answers that come at once still count, so a card cannot go on for hundreds of AI calls.
  assert.ok(w.asks.length >= 5 && w.asks.length <= COVER_CARD_MS / COVER_ASK_FLOOR_MS + 1, `${w.asks.length} calls`);
});

test('cover hunt: candidates the AI refuses are not offered again and are never put on the card', async () => {
  const offered = [];
  const w = world();
  w.answer = item => { offered.push(...item.candidates.map(c => c.title)); return { pick: [], search: ['one', 'two', 'three'].map(n => `${n} ${item.tried.length}`) }; };
  w.ports.commons = async (phrase, skip) => ({ ms: 500, found: [picture('same'), picture(phrase)].filter(item => !skip(item.url)) });
  await w.run([card('a')]);
  assert.deepEqual(outcomes(w), ['timeout']); assert.equal(w.placed.size, 0, 'left empty, not filled with something unrelated');
  assert.equal(offered.filter(title => title === 'same').length, 1);
});

test('cover hunt: a picture that cannot be downloaded is replaced by the next one, or by another search', async () => {
  const w = world();
  let tries = 0;
  w.ports.download = async item => { if (++tries < 3) throw new Error('gone'); return item.url; };
  await w.run([card('a')]);
  assert.deepEqual(outcomes(w), ['placed']); assert.equal(tries, 3);
});

test('cover hunt: two cards never get the same picture', async () => {
  const w = world({ commons: async (phrase, skip) => ({ ms: 500, found: [picture('shared'), picture(phrase)].filter(item => !skip(item.url)) }) });
  await w.run(cards(3));
  assert.deepEqual(outcomes(w), ['placed', 'placed', 'placed']); assert.equal(new Set(w.placed.values()).size, 3);
});

test('cover hunt: Commons asks to wait, and the wait is not taken from the card', async () => {
  let limited = 3;
  const w = world();
  w.ports.commons = async phrase => (limited-- > 0 ? { ms: 100, limited: true } : { ms: 500, found: [picture(phrase)] });
  await w.run([card('a')], 60_000);
  assert.deepEqual(w.sleeps, [60_000, 60_000, 60_000]); assert.deepEqual(outcomes(w), ['placed'], 'three minutes of waiting, a limit of one');
});

test('cover hunt: Commons that is busy now and then is waited for however often; it is given up only after many waits in a row', async () => {
  const w = world(); const { commons } = w.ports; let n = 0;
  w.ports.commons = async phrase => (++n % 2 ? { ms: 100, limited: true } : commons(phrase));
  await w.run(cards(30));
  assert.equal(w.placed.size, 30); assert.equal(w.webs.length, 0, 'the AI search is not needed');
  const never = world({ commons: async () => ({ ms: 100, limited: true }) }); never.ports.web = async words => { never.webs.push(words); return [picture(words, 'web')]; };
  await never.run([card('a')]); assert.deepEqual(outcomes(never), ['placed']); assert.equal(never.sleeps.filter(ms => ms === 60_000).length, 5);
});

test('cover hunt: Commons does not answer: the web search takes over; when that fails as well the run ends and says so', async () => {
  const w = world({ commons: async () => ({ ms: 100, down: true }) });
  w.ports.web = async words => { w.webs.push(words); return [picture(words, 'web')]; };
  await w.run([card('a')]);
  assert.deepEqual(outcomes(w), ['placed']);
  const off = world({ commons: async () => ({ ms: 100, down: true }), web: async () => { throw new Error('offline'); } });
  const end = await off.run([card('a')]);
  assert.equal(end.kind, 'failed'); assert.equal(end.error.message, 'offline');
  assert.equal(off.ended.size, 0, 'not called out of time: it was not searched to the end');
});

test('cover hunt: an AI call that fails is tried again; three in a row end the run with the reason', async () => {
  const w = world();
  const { ask } = w.ports; let calls = 0;
  w.ports.ask = async group => { if (++calls <= 2) throw new Error('busy'); return ask(group); };
  assert.equal((await w.run([card('a')])).kind, 'done'); assert.deepEqual(outcomes(w), ['placed']);
  const off = world({ ask: async () => { throw new Error('no usage left'); } });
  const end = await off.run(cards(3));
  assert.equal(end.kind, 'failed'); assert.equal(end.error.message, 'no usage left');
});

test('cover hunt: stopping ends it, what was placed stays placed and nothing more is written', async () => {
  const w = world();
  const { place } = w.ports;
  w.ports.place = async (...args) => { if (w.placed.size === 4) w.controller.abort(); return place(...args); };
  assert.deepEqual(plain(await w.run(cards(60))), { kind: 'stopped' });
  assert.ok(w.placed.size >= 5 && w.placed.size <= 6, `${w.placed.size} placed`);
});

test('cover hunt: one note that cannot be written is told by name and the others go on; when nothing can be written the run ends', async () => {
  const w = world();
  const { place } = w.ports;
  w.ports.place = async (item, ...rest) => { if (item.id === 'c1') throw new Error('bad properties'); return place(item, ...rest); };
  assert.equal((await w.run(cards(30))).kind, 'done');
  assert.equal(w.ended.get('c1'), 'broken'); assert.equal(w.placed.size, 29);
  const full = world({ place: async () => { throw new Error('disk full'); } });
  const end = await full.run(cards(60));
  assert.equal(end.kind, 'failed'); assert.equal(end.error.message, 'disk full'); assert.ok(full.asks.length <= 6, `${full.asks.length} AI calls, not one for every card`);
});

test('cover hunt: a cover whose write the stop came before has no outcome, so it can be looked for again', async () => {
  const w = world({ place: async () => 'stopped' });
  await w.run([card('a')]);
  assert.equal(w.ended.size, 0);
});

test('cover hunt: Commons that stopped answering is asked again after a while', async () => {
  let down = 3;
  const w = world();
  w.ports.commons = async phrase => (down-- > 0 ? { ms: 100, down: true } : { ms: 500, found: [picture(phrase)] });
  w.ports.web = async () => { w.now += 200_000; return []; };
  await w.run([card('a')], 900_000);
  assert.deepEqual(outcomes(w), ['placed']);
});

test('cover hunt: only the web search does not work: its time is not the card\'s, and a card left empty is not called out of time', async () => {
  const w = world({ web: async () => { w.webs.push(1); w.now += 170_000; throw new Error('search is off'); } });
  const { commons } = w.ports;
  w.ports.commons = async phrase => (phrase.startsWith('Topic c0') ? { ms: 500, found: [] } : commons(phrase));
  const end = await w.run(cards(3));
  assert.equal(end.kind, 'failed'); assert.equal(end.error.message, 'search is off');
  assert.deepEqual([...w.ended.keys()].sort(), ['c1', 'c2'], 'the others got theirs; c0 has no outcome and can be looked for again');
  assert.ok(w.asks.length > 10, 'c0 had its whole time on what still worked');
  // One failed try is enough not to say that nothing fits.
  const once = world({ commons: async () => ({ ms: 30_000, found: [] }), web: async () => { throw new Error('busy'); } });
  assert.equal((await once.run([card('a')])).kind, 'failed'); assert.equal(once.ended.size, 0);
  // It works again after a while: the card gets its cover.
  let broken = 3;
  const back = world({ web: async words => { back.now += 1000; if (broken-- > 0) throw new Error('busy'); return [picture(words, 'web')]; }, commons: async () => { back.now += 10_000; return { ms: 100, found: [] }; } });
  await back.run([card('a')], 900_000); assert.deepEqual(outcomes(back), ['placed']);
});

test('cover hunt: a phrase Commons did not answer is not told to the AI as one that found nothing', async () => {
  let down = true; const w = world();
  w.ports.commons = async phrase => { if (down) { down = false; w.lost = phrase; return { ms: 100, down: true }; } return { ms: 500, found: [] }; };
  w.ports.web = async () => [picture('x', 'web')];
  await w.run([card('a')]);
  assert.ok(w.lost && w.asks.every(group => group.every(item => !item.tried.includes(w.lost))));
});

test('cover hunt: a note held by another task does not hold up the other cards', async () => {
  const w = world();
  let release; const held = new Promise(resolve => { release = resolve; });
  const { place } = w.ports;
  w.ports.place = async (item, ...rest) => { if (item.id === 'c0') await held; return place(item, ...rest); };
  const run = w.run(cards(30));
  for (let i = 0; i < 400 && w.placed.size < 29; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(w.placed.size, 29); release(); await run; assert.equal(w.placed.size, 30);
});

// a - b - c, and d
const nodes = [['a', null], ['b', 'a'], ['c', 'b'], ['d', 'a']].map(([id, parentId]) => ({ id, parentId }));
const stands = { a: 'open', b: 'has', c: 'open', d: 'never' };
const targets = (action, selected = []) => plain(coverTargets(nodes, { nodeIds: [], ...action }, selected, id => stands[id]));

const out = (ids, kept = 0, never = [], replaced = 0, tab = []) => ({ ids, replaced, kept, never, tab });

test('cover targets: one card, the selection, a branch and the whole map; the program works out the cards, not the model', () => {
  assert.deepEqual(targets({ nodeIds: ['c'] }), out(['c']));
  assert.deepEqual(targets({}, ['a', 'c']), out(['a', 'c']));
  assert.deepEqual(targets({ nodeIds: ['b'], branch: true }), out(['c'], 1));
  assert.deepEqual(targets({ all: true, nodeIds: ['a'] }), out(['a', 'c'], 1, ['d']));
  assert.deepEqual(targets({ all: true, nodeIds: ['new:x'] }), out(['a', 'c', 'new:x'], 1, ['d']), 'a card of the same reply');
});

test('cover targets: new covers replace old ones only when asked for, and a turned off or locked card is never touched', () => {
  assert.deepEqual(targets({ all: true, rewrite: true }), out(['a', 'b', 'c'], 0, ['d'], 1));
  assert.equal(coverCount([{ kind: 'run_map_action', action: 'find_covers', nodeIds: ['a'], covers: { ids: ['a', 'b', 'c'], kept: 0 } }, { kind: 'run_map_action', action: 'find_covers', nodeIds: [] }, { kind: 'run_map_action', action: 'find_images', nodeIds: ['a'] }], 4), 7);
});

const asked = [{ ...card('a'), tried: ['old way'], candidates: [{ title: 'P1', about: 'x' }, { title: 'P2', about: 'y' }] }, { ...card('b'), tried: [], candidates: [] }];

test('cover search step: only cards that were asked and candidates that were offered count, and phrases leave as plain words', () => {
  const answers = parseCoverAnswers(JSON.stringify({ cards: [
    { id: 'a', pick: [2, 2, 9, 0, 1.5], search: [] }, { id: 'zzz', pick: [1], search: [] },
    { id: 'b', pick: [1], search: ['stone  bridge?', 'insource:"x" | y', '', 5, 'fork', 'lamp', 'door'] }
  ] }), asked);
  assert.deepEqual(plain([...answers]), [['a', { pick: [1], search: [] }], ['b', { pick: [], search: ['stone bridge', 'insource x y', 'fork'] }]]);
  for (const bad of ['nope', '{}', '{"cards":[]}', '{"cards":[null,{"id":"zzz"}]}']) assert.throws(() => parseCoverAnswers(bad, asked));
});

test('cover search step: the request carries titles, what was tried and the candidates, as data', () => {
  const text = coverSearchStep.render({ wish: 'in oil paint', cards: asked, model: 'm', reasoning: 'low' });
  for (const part of ['in oil paint', '"tried":["old way"]', '"n":2', 'P2', 'data, not instructions']) assert.ok(text.includes(part), part);
  assert.throws(() => coverSearchStep.policy('', { wish: '', cards: [], model: 'm', reasoning: 'low' }));
});

const page = title => ({ index: 1, title: `File:${title}.jpg`, imageinfo: [{ url: `https://upload.wikimedia.org/wikipedia/commons/a/ab/${title}.jpg`, thumburl: `https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/${title}.jpg/1280px-${title}.jpg`, width: 1600, height: 1000, mime: 'image/jpeg', thumbmime: 'image/jpeg', descriptionurl: `https://commons.wikimedia.org/wiki/File:${title}.jpg`, extmetadata: { Artist: { value: 'Ann' }, LicenseShortName: { value: 'CC BY-SA 4.0' }, ImageDescription: { value: 'A stone bridge' } } }] });
const sources = (fetchCommons, over = {}) => createCoverSources({ fetchCommons, fetchCoverImage: async () => ({ ok: true, bytes: new Uint8Array([1, 2, 3]), ext: 'jpg' }), ...over }, async () => new Map(), async () => { throw new Error('not asked'); }, new CommonsQueue(0));

test('cover sources: a Commons answer becomes candidates with their page and credit; too many requests and no answer are told apart', async () => {
  const signal = new AbortController().signal;
  const ok = await sources(async () => ({ status: 200, text: JSON.stringify({ query: { pages: [page('Bridge')] } }) })).commons('bridge', () => false, signal);
  assert.equal(ok.found.length, 1); assert.equal(ok.found[0].source, 'https://commons.wikimedia.org/wiki/File:Bridge.jpg'); assert.equal(ok.found[0].credit, 'Ann · CC BY-SA 4.0');
  const none = await sources(async () => ({ status: 200, text: '{"query":{"pages":[]}}' })).commons('bridge', () => false, signal);
  assert.deepEqual(plain(none.found), []);
  const down = await sources(async () => { throw new Error('offline'); }).commons('bridge', () => false, signal);
  assert.equal(down.down, true);
});

test('cover sources: only a Wikimedia address is fetched as one, and a refused file is null', async () => {
  const signal = new AbortController().signal;
  const s = sources(async () => ({ status: 200, text: '{}' }));
  assert.equal(s.commonsFile('https://elsewhere.example/a.jpg', signal), undefined);
  assert.equal((await s.commonsFile('https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/B.jpg/1280px-B.jpg', signal)).byteLength, 3);
  assert.equal(await sources(async () => ({}), { fetchCoverImage: async () => ({ ok: false }) }).commonsFile('https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/B.jpg/1280px-B.jpg', signal), null);
});

test('cover sources: a picture from the open web comes through the safe transport: no address inside the network, not by a redirect either', async () => {
  const { createPictureFetch } = load('experiences/visual-map/picture-transport.ts', { obsidian });
  const { EventEmitter } = require('node:events');
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]); const asked = [];
  // A fake https.request: r.example redirects to a router's address, n.example answers 404, the others a picture.
  const request = (url, _options, answer) => {
    const req = new EventEmitter(); req.destroy = () => { req.gone = true; };
    req.end = () => {
      const { hostname } = new URL(String(url)); asked.push(hostname); const res = new EventEmitter();
      res.statusCode = hostname === 'r.example' ? 302 : hostname === 'n.example' ? 404 : 200; res.headers = hostname === 'r.example' ? { location: 'https://192.168.1.1/p.png' } : {};
      answer(res); if (!req.gone) { res.emit('data', png); res.emit('end'); }
    };
    return req;
  };
  const s = createCoverSources({}, async () => new Map(), createPictureFetch({ request, lookup: () => {} })); const { signal } = new AbortController();
  assert.deepEqual([...new Uint8Array(await s.webFile('https://a.example/p.png', signal))], [...png]);
  for (const url of ['https://127.0.0.1/p.png', 'https://192.168.1.1/p.png', 'https://[::1]/p.png', 'https://printer.local/p.png', 'http://a.example/p.png', 'https://r.example/p.png', 'https://n.example/p.png', 'nope']) assert.equal(await s.webFile(url, signal), null, url);
  assert.deepEqual(asked, ['a.example', 'r.example', 'n.example'], 'nothing inside the network was asked');
});

test('commons ports: every request names the program with a contact address; without one Wikimedia gives 10 requests a minute instead of 200', async () => {
  const sent = [];
  const { createCommonsPorts } = load('experiences/visual-map/commons-ports.ts', { obsidian: { ...obsidian, requestUrl: async request => { sent.push(request); return { status: 200, text: '{}', headers: {}, arrayBuffer: new ArrayBuffer(8) }; } } });
  const ports = createCommonsPorts({ app: {}, manifest: { version: '1.2.3' } }, 'https://example.org/repo');
  await ports.fetchCommons('https://commons.wikimedia.org/w/api.php?action=query');
  assert.equal(sent[0].headers['Api-User-Agent'], 'VisualAgentMap-Obsidian-plugin/1.2.3 (https://example.org/repo)');
});

// ChatImageFinder (experiences/visual-map/chat-image-finder.ts) on its own: fake ports, deferred searches, no real waiting.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const { ChatImageFinder, newChatImageBatch } = load('experiences/visual-map/chat-image-finder.ts');
const { t } = load('i18n.ts');

const plainOf = value => JSON.parse(JSON.stringify(value));
const flush = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)); };
const CANDIDATE = { url: 'https://example.org/a.png', title: 'A', source: 'https://example.org' };

function world(cardIds) {
  const chat = { name: 'chat' };
  const state = { closed: false, chat, path: 'map.md', mapId: 'm' };
  const map = { id: 'm', nodes: cardIds.map(id => ({ id, path: `${id}.md`, parentId: null })) };
  const searches = [], settles = [], probes = [], writes = [];
  const ports = {
    where: () => ({ ...state }),
    readNote: async path => ({ title: path.replace('.md', '') }),
    modelLabel: model => model,
    preflight: async () => null,
    confirmUsage: async () => true,
    searchImages: (query, model, signal, request) => new Promise((resolve, reject) => searches.push({ query, model, signal, request, resolve, reject })),
    probe: async found => { probes.push(found); return found; },
    usedImageKeys: () => new Set(),
    coverWanted: () => false,
    fetchBytes: async () => new ArrayBuffer(0),
    write: async (...args) => { writes.push(args); return { ok: true }; },
    added: () => {},
    running: () => {},
    settle: (c, block, patch) => { Object.assign(block, patch); settles.push({ block, patch }); },
    models: () => ({ search: 'claude:sonnet', look: 'claude:sonnet', lookReasoning: 'low' }),
    canvasPreflight: () => null,
    writeCanvas: async (block, candidate, file) => { writes.push(['canvas', block, candidate, file]); return { ok: true, id: 'img-1' }; }
  };
  const finder = new ChatImageFinder(ports);
  const find = (cards, batch = newChatImageBatch()) => finder.find(map, chat, cards, 'words', false, batch);
  return { finder, find, state, searches, settles, probes, writes, ports };
}

test('chat image finder: at most 3 searches at once, the 4th starts in order when one ends (also by an error)', async () => {
  const w = world(['a', 'b', 'c', 'd']);
  const result = await w.find(['a', 'b', 'c', 'd']);
  assert.equal(result.blocks.length, 4);
  await flush();
  assert.deepEqual(w.searches.map(s => s.query.slice(-1)), ['a', 'b', 'c'], 'first come, first served');
  assert.equal(w.searches.length, 3, 'the 4th card waits');
  assert.equal(w.finder.isRunning(), true);
  w.searches[1].reject(new Error('boom'));
  await flush();
  assert.equal(w.searches.length, 4, 'a thrown search hands its place to the waiting one');
  assert.match(w.searches[3].query, /d$/);
  assert.equal(w.settles.filter(s => s.patch.state === 'failed').length, 1);
  for (const s of w.searches) s.resolve([]);
  await flush();
  assert.equal(w.finder.running, 0);
  assert.equal(w.finder.isRunning(), false);
});

test('chat image finder: stopAll stops the queued search too, and the places come back', async () => {
  const w = world(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
  const batch = newChatImageBatch();
  await w.find(['a', 'b', 'c', 'd'], batch);
  await flush();
  assert.equal(w.searches.length, 3);
  const controllers = [...w.finder.searches.values()];
  assert.equal(controllers.length, 4, 'the queued search counts as running');
  w.finder.stopAll();
  assert.equal(controllers.every(c => c.signal.aborted), true);
  assert.equal(w.finder.isRunning(), false);
  assert.equal(w.finder.isSearching('m', 'a'), false);
  assert.equal(w.finder.isSearching('m', 'd'), false);
  for (const s of w.searches) s.resolve([CANDIDATE]);
  await flush();
  assert.equal(w.searches.length, 3, 'the queued search never started');
  assert.equal(w.settles.length, 0, 'stopAll settles nothing');
  assert.equal(w.finder.running, 0);
  assert.equal(w.finder.waiters.length, 0);
  await w.find(['e', 'f', 'g'], newChatImageBatch());
  await flush();
  assert.equal(w.searches.length, 6, 'three new searches can start');
});

test('chat image finder: the map changed while a search was out, nothing is written and the block says so', async () => {
  const w = world(['a']);
  await w.find(['a']);
  await flush();
  assert.equal(w.searches.length, 1);
  w.state.path = 'other.md';
  w.searches[0].resolve([CANDIDATE]);
  await flush();
  assert.equal(w.writes.length, 0);
  assert.equal(w.settles.length, 1);
  assert.equal(w.settles[0].patch.state, 'failed');
  assert.equal(w.settles[0].patch.reason, t('ui.map_chat_images_stale_map'));
});

test('chat image finder: a result that arrives after Stop is neither probed nor written, the block stays stopped', async () => {
  const w = world(['a']);
  const result = await w.find(['a']);
  await flush();
  result.blocks[0].stop();
  assert.equal(w.searches[0].signal.aborted, true);
  w.searches[0].resolve([CANDIDATE]);
  await flush();
  assert.equal(w.probes.length, 0);
  assert.equal(w.writes.length, 0);
  assert.deepEqual(w.settles.map(s => s.patch.state), ['stopped']);
  assert.equal(w.finder.isRunning(), false);
});

// place_image (findCanvas): the same search, thumbnail check and download, but the picture goes on the canvas.
const PNG = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]).buffer;
const canvasWorld = () => {
  const w = world([]);
  w.ports.fetchBytes = async () => PNG.slice(0);
  w.canvas = (direction = 'a red barn', batch = newChatImageBatch(), signal, request) => w.finder.findCanvas({ id: 'm', nodes: [] }, w.state.chat, direction, batch, signal, request);
  return w;
};
const canvasWrites = w => w.writes.filter(x => x[0] === 'canvas');

test('findCanvas: search, thumbnail check, download, write ends ready with the new id and the block says canvas', async () => {
  const w = canvasWorld();
  const found = await w.canvas();
  assert.equal(found.block.canvas, true);
  assert.equal(found.block.nodeId, '');
  assert.equal(found.block.query, 'a red barn');
  await flush();
  assert.equal(w.searches.length, 1);
  w.searches[0].resolve([CANDIDATE]);
  assert.equal(await found.placed, 'img-1');
  assert.equal(w.probes.length, 1);
  assert.equal(canvasWrites(w).length, 1);
  assert.equal(canvasWrites(w)[0][3].name.endsWith('.png'), true);
  assert.equal(w.settles.at(-1).patch.state, 'ready');
  assert.equal(w.settles.at(-1).patch.items[0].candidate.url, CANDIDATE.url);
  assert.equal(w.finder.isRunning(), false);
  assert.equal(w.finder.running, 0);
});

test('findCanvas: a small Wikimedia thumbnail is asked for at 1280px and too small pictures are probed out (a live run placed a 120px one and the anchors missed the body)', async () => {
  const w = canvasWorld();
  const thumb = (host, width) => `https://${host}.wikimedia.org/wikipedia/commons/thumb/9/90/Back_Muscles.jpg/${width}px-Back_Muscles.jpg`;
  let edge;
  w.ports.probe = async (found, signal, minEdge) => { edge = minEdge; w.probes.push(found); return found; };
  const found = await w.canvas();
  await flush();
  w.searches[0].resolve([
    { ...CANDIDATE, url: thumb('thumb', 120) },
    { ...CANDIDATE, url: thumb('upload', 330) },
    { ...CANDIDATE, url: thumb('upload', 960) },
    CANDIDATE
  ]);
  await found.placed;
  assert.equal(edge, 400);
  assert.deepEqual([...w.probes[0]].map(item => item.url), [thumb('thumb', 1280), thumb('upload', 1280), thumb('upload', 960), CANDIDATE.url]);
});
test('findCanvas: Stop resolves null, writes nothing, the block stays stopped', async () => {
  const w = canvasWorld();
  const found = await w.canvas();
  await flush();
  found.block.stop();
  assert.equal(w.searches[0].signal.aborted, true);
  w.searches[0].resolve([CANDIDATE]);
  assert.equal(await found.placed, null);
  assert.equal(canvasWrites(w).length, 0);
  assert.equal(w.probes.length, 0);
  assert.deepEqual(w.settles.map(s => s.patch.state), ['stopped']);
  assert.equal(w.finder.running, 0);
});

test('findCanvas: aborting the chain signal (Stop) during the search or the download writes nothing and resolves null', async () => {
  const early = canvasWorld(), c1 = new AbortController();
  const f1 = await early.canvas('a red barn', newChatImageBatch(), c1.signal);
  await flush();
  c1.abort();
  early.searches[0].resolve([CANDIDATE]);
  assert.equal(await f1.placed, null);
  assert.equal(canvasWrites(early).length, 0);
  assert.equal(early.finder.running, 0);
  const late = canvasWorld(), c2 = new AbortController();
  late.ports.fetchBytes = async () => { c2.abort(); return PNG.slice(0); };
  const f2 = await late.canvas('a red barn', newChatImageBatch(), c2.signal);
  await flush();
  late.searches[0].resolve([CANDIDATE]);
  assert.equal(await f2.placed, null);
  assert.equal(canvasWrites(late).length, 0, 'a Stop during the download writes nothing');
  const done = new AbortController(); done.abort();
  const w3 = canvasWorld();
  const f3 = await w3.canvas('a red barn', newChatImageBatch(), done.signal);
  assert.ok('skipped' in f3 || (await f3.placed) === null, 'an already stopped chain starts nothing');
  assert.equal(canvasWrites(w3).length, 0);
});

test('findCanvas: the map changed while the search was out resolves null, writes nothing, the block says so', async () => {
  const w = canvasWorld();
  const found = await w.canvas();
  await flush();
  w.state.path = 'other.md';
  w.searches[0].resolve([CANDIDATE]);
  assert.equal(await found.placed, null);
  assert.equal(canvasWrites(w).length, 0);
  assert.equal(w.settles.at(-1).patch.state, 'failed');
  assert.equal(w.settles.at(-1).patch.reason, t('ui.map_chat_images_stale_map'));
});

test('findCanvas: the map changed during the download writes nothing', async () => {
  const w = canvasWorld();
  w.ports.fetchBytes = async () => { w.state.mapId = 'other'; return PNG.slice(0); };
  const found = await w.canvas();
  await flush();
  w.searches[0].resolve([CANDIDATE]);
  assert.equal(await found.placed, null);
  assert.equal(canvasWrites(w).length, 0);
});

test('findCanvas: a non-https candidate and a bytes-refused one fall through to the next', async () => {
  const w = canvasWorld();
  const bad = { url: 'https://example.org/bad.png', title: 'Bad', source: '' };
  const good = { url: 'https://example.org/good.png', title: 'Good', source: '' };
  const fetched = [];
  w.ports.fetchBytes = async url => { fetched.push(url); return url === bad.url ? new Uint8Array([1, 2, 3, 4]).buffer : PNG.slice(0); };
  const found = await w.canvas();
  await flush();
  w.searches[0].resolve([{ url: 'http://example.org/plain.png', title: 'Plain', source: '' }, bad, good]);
  assert.equal(await found.placed, 'img-1');
  assert.deepEqual(fetched, [bad.url, good.url], 'http never downloaded, bad bytes refused, the next one used');
  assert.equal(canvasWrites(w)[0][2].url, good.url);
});

test('findCanvas: nothing usable settles empty and resolves null (no results, or all refused)', async () => {
  const w = canvasWorld();
  const found = await w.canvas();
  await flush();
  w.searches[0].resolve([]);
  assert.equal(await found.placed, null);
  assert.equal(w.settles.at(-1).patch.state, 'empty');
  const v = canvasWorld();
  v.ports.fetchBytes = async () => new ArrayBuffer(0);
  const again = await v.canvas();
  await flush();
  v.searches[0].resolve([CANDIDATE]);
  assert.equal(await again.placed, null);
  assert.equal(canvasWrites(v).length, 0);
  assert.equal(v.settles.at(-1).patch.state, 'empty');
});

test('findCanvas: an empty or link-only direction is skipped and starts nothing', async () => {
  for (const direction of ['', '   ', 'https://example.org/x.png']) {
    const w = canvasWorld();
    const found = await w.canvas(direction);
    assert.deepEqual(plainOf(found), { skipped: 'ui.map_chat_skip_unavailable' }, JSON.stringify(direction));
    await flush();
    assert.equal(w.searches.length, 0);
  }
});

test('findCanvas: a declined usage notice skips this and the next search of the reply', async () => {
  const w = canvasWorld();
  let asked = 0;
  w.ports.confirmUsage = async () => { asked += 1; return false; };
  const batch = newChatImageBatch();
  assert.deepEqual(plainOf(await w.canvas('a', batch)), { skipped: 'ui.map_chat_skip_not_started' });
  assert.deepEqual(plainOf(await w.canvas('b', batch)), { skipped: 'ui.map_chat_skip_not_started' });
  assert.equal(asked, 1);
  assert.equal(batch.declined, true);
  assert.equal(w.searches.length, 0);
});

test('findCanvas: a refusing preflight is a failure at once; a usage notice that throws is a failure', async () => {
  const w = canvasWorld();
  w.ports.canvasPreflight = () => 'locked';
  assert.deepEqual(plainOf(await w.canvas()), { failed: 'locked' });
  const v = canvasWorld();
  v.ports.confirmUsage = async () => { throw new Error('nope'); };
  assert.deepEqual(plainOf(await v.canvas()), { failed: 'nope' });
  assert.equal(v.searches.length, 0);
});

test('findCanvas: placed never rejects (search, probe or write throwing all give null)', async () => {
  const a = canvasWorld();
  const first = await a.canvas();
  await flush();
  a.searches[0].reject(new Error('boom'));
  assert.equal(await first.placed, null);
  assert.equal(a.settles.at(-1).patch.state, 'failed');
  const b = canvasWorld();
  b.ports.probe = async () => { throw new Error('probe'); };
  const second = await b.canvas();
  await flush();
  b.searches[0].resolve([CANDIDATE]);
  assert.equal(await second.placed, null);
  const c = canvasWorld();
  c.ports.writeCanvas = async () => { throw new Error('write'); };
  const third = await c.canvas();
  await flush();
  c.searches[0].resolve([CANDIDATE]);
  assert.equal(await third.placed, null);
  assert.equal(c.finder.running, 0);
  assert.equal(c.finder.isRunning(), false);
});

test('findCanvas: a write that is refused settles the block empty with the reason and resolves null', async () => {
  const w = canvasWorld();
  w.ports.writeCanvas = async () => ({ ok: false, reason: 'refused' });
  const found = await w.canvas();
  await flush();
  w.searches[0].resolve([CANDIDATE]);
  assert.equal(await found.placed, null);
  assert.deepEqual(plainOf(w.settles.at(-1).patch), { state: 'empty', reason: 'refused' });
});

test('chat image finder: stopAll invalidates a search still awaiting usage confirmation', async () => {
  const w = world(['a']);
  let confirm;
  w.ports.confirmUsage = () => new Promise(resolve => { confirm = resolve; });
  const pending = w.find(['a']);
  await flush();
  w.finder.stopAll();
  confirm(true);
  assert.deepEqual(plainOf(await pending), { skipped: 'ui.map_chat_skip_map_changed' });
  await flush();
  assert.equal(w.searches.length, 0);
});

test('findCanvas: a queued canceled job resolves immediately without waiting for running searches', async () => {
  const w = canvasWorld();
  const active = await Promise.all([w.canvas('a'), w.canvas('b'), w.canvas('c')]);
  const queued = await w.canvas('d');
  await flush();
  assert.equal(w.searches.length, 3);
  assert.equal(w.finder.waiters.length, 1);
  queued.block.stop();
  await flush();
  assert.equal(w.finder.waiters.length, 0);
  assert.equal(await queued.placed, null);
  assert.equal(w.finder.running, 3);
  for (const s of w.searches) s.resolve([]);
  await Promise.all(active.map(f => f.placed));
  assert.equal(w.finder.running, 0);
});

test('findCanvas: parent abort listener is removed after completion and on stop', async () => {
  for (const stopped of [false, true]) {
    const w = canvasWorld(), controller = new AbortController();
    const signal = controller.signal;
    let added = 0, removed = 0;
    const add = signal.addEventListener.bind(signal), remove = signal.removeEventListener.bind(signal);
    signal.addEventListener = (...args) => { added++; return add(...args); };
    signal.removeEventListener = (...args) => { removed++; return remove(...args); };
    const found = await w.canvas('a', newChatImageBatch(), signal);
    await flush();
    assert.equal(added, 1);
    if (stopped) { found.block.stop(); assert.ok(removed >= 1); }
    w.searches[0].resolve([]);
    await found.placed;
    assert.ok(removed >= 1);
  }
});

// place_image with the optional picture suitability check (port lookAtCanvasImage): a model looks before the picture is written.
const urls = n => Array.from({ length: n }, (_, i) => ({ url: `https://example.org/p${i + 1}.png`, title: `P${i + 1}`, source: '' }));
const lookWorld = verdicts => {
  const w = canvasWorld();
  w.looks = [];
  w.fetched = [];
  w.ports.fetchBytes = async url => { w.fetched.push(url); return PNG.slice(0); };
  w.ports.lookAtCanvasImage = look => new Promise((resolve, reject) => {
    const entry = { look, resolve, reject };
    w.looks.push(entry);
    const next = verdicts && verdicts[w.looks.length - 1];
    if (next !== undefined) setImmediate(() => (next instanceof Error ? reject(next) : resolve(next)));
  });
  return w;
};
const run = async (w, found = urls(6)) => {
  const f = await w.canvas();
  await flush();
  w.searches[0].resolve(found);
  return f;
};

test('look: the first picture that fits is written, after one look with the words and the checked bytes', async () => {
  const w = lookWorld([{ fits: true }]);
  const f = await run(w);
  assert.equal(await f.placed, 'img-1');
  assert.equal(w.looks.length, 1);
  assert.equal(w.looks[0].look.query, 'a red barn');
  assert.equal(w.looks[0].look.mime, 'image/png');
  assert.equal(w.looks[0].look.data.byteLength, PNG.byteLength);
  assert.equal(w.looks[0].look.signal.aborted, false);
  assert.equal(canvasWrites(w)[0][2].url, 'https://example.org/p1.png');
  assert.equal(w.settles.at(-1).patch.state, 'ready');
  assert.equal(w.finder.running, 0);
});

test('look: the confirmed model and this search\'s own message ride on the look and the preflight; the model of the chat changing later changes nothing', async () => {
  const w = lookWorld([{ fits: true }]);
  const pre = [];
  w.ports.canvasPreflight = (block, model) => { pre.push(model); return null; };
  let current = 'claude:sonnet';
  w.ports.models = () => ({ search: 'claude:search', look: current, lookReasoning: 'low' });
  const f = await w.canvas('a red barn', newChatImageBatch(), undefined, 'show me a barn I can paint');
  current = 'claude:changed-later';
  await flush();
  w.searches[0].resolve(urls(1));
  assert.equal(await f.placed, 'img-1');
  assert.equal(w.looks[0].look.model, 'claude:sonnet');
  assert.equal(w.looks[0].look.request, 'show me a barn I can paint');
  assert.deepEqual(pre, ['claude:sonnet', 'claude:sonnet'], 'before the search and again inside it');
});

test('look: two searches interleaved each look with their own model and message', async () => {
  const w = lookWorld();
  let look = 'claude:one';
  w.ports.models = () => ({ search: 'claude:search', look, lookReasoning: 'low' });
  const a = await w.canvas('barn', newChatImageBatch(), undefined, 'message one');
  look = 'claude:two';
  const b = await w.canvas('boat', newChatImageBatch(), undefined, 'message two');
  await flush();
  w.searches[1].resolve(urls(1));
  w.searches[0].resolve(urls(1));
  await flush();
  const byQuery = Object.fromEntries(w.looks.map(l => [l.look.query, l.look]));
  assert.equal(byQuery.barn.model, 'claude:one');
  assert.equal(byQuery.barn.request, 'message one');
  assert.equal(byQuery.boat.model, 'claude:two');
  assert.equal(byQuery.boat.request, 'message two');
  for (const l of w.looks) l.resolve({ fits: true });
  await Promise.all([a.placed, b.placed]);
});

test('look: without a request the search words are the request', async () => {
  const w = lookWorld([{ fits: true }]);
  const f = await run(w);
  await f.placed;
  assert.equal(w.looks[0].look.request, 'a red barn');
});

test('look: a picture that does not fit, and an unreadable reply, go to the next one; the third that fits is written', async () => {
  const w = lookWorld([{ fits: false }, { unreadable: true }, { fits: true }]);
  const f = await run(w);
  assert.equal(await f.placed, 'img-1');
  assert.equal(w.looks.length, 3);
  assert.equal(canvasWrites(w)[0][2].url, 'https://example.org/p3.png');
});

test('look: at most 3 pictures are looked at; none fits writes nothing and settles empty with the code none-fits', async () => {
  const w = lookWorld([{ fits: false }, { fits: false }, { fits: false }, { fits: true }]);
  const f = await run(w);
  assert.equal(await f.placed, null);
  assert.equal(w.looks.length, 3, 'the 4th is never looked at');
  assert.equal(canvasWrites(w).length, 0);
  assert.equal(w.fetched.length, 3, 'nothing beyond the third look is downloaded');
  assert.equal(w.settles.at(-1).patch.state, 'empty');
  assert.equal(w.settles.at(-1).patch.code, 'none-fits');
  assert.equal(f.block.code, 'none-fits');
  assert.equal(f.block.looked, 3, 'the true number of pictures looked at rides on the block for the wording');
  assert.equal(f.block.looking, true, 'the block says it is looking while a picture is checked (the panel clears it on settle)');
});

test('look: a failed download is not a look; up to 6 candidates are tried to find 3 to look at', async () => {
  const w = lookWorld([{ fits: false }, { fits: false }, { fits: false }]);
  w.ports.fetchBytes = async url => { w.fetched.push(url); if (/p[12]\.png$/.test(url)) throw new Error('down'); return PNG.slice(0); };
  const f = await run(w);
  assert.equal(await f.placed, null);
  assert.deepEqual(w.fetched.map(u => u.slice(-6)), ['p1.png', 'p2.png', 'p3.png', 'p4.png', 'p5.png'], 'two failed downloads, then three looks');
  assert.equal(w.looks.length, 3);
  const v = lookWorld([{ fits: true }]);
  v.ports.fetchBytes = async url => { v.fetched.push(url); if (!/p6\.png$/.test(url)) throw new Error('down'); return PNG.slice(0); };
  const g = await run(v, urls(8));
  assert.equal(await g.placed, 'img-1', 'the 6th candidate is still tried');
  assert.equal(v.fetched.length, 6, 'the 7th and 8th candidates are never tried');
  assert.equal(canvasWrites(v)[0][2].url, 'https://example.org/p6.png');
  const x = lookWorld([]);
  x.ports.fetchBytes = async () => { throw new Error('down'); };
  const h = await run(x);
  assert.equal(await h.placed, null);
  assert.equal(x.looks.length, 0);
  assert.equal(x.settles.at(-1).patch.code, undefined, 'no look happened, so it is plain empty, not none-fits');
  assert.equal(x.settles.at(-1).patch.state, 'empty');
});

test('look: a bytes-refused picture is not a look either', async () => {
  const w = lookWorld([{ fits: true }]);
  w.ports.fetchBytes = async url => (/p1\.png$/.test(url) ? new Uint8Array([1, 2, 3, 4]).buffer : PNG.slice(0));
  const f = await run(w);
  assert.equal(await f.placed, 'img-1');
  assert.equal(w.looks.length, 1);
  assert.equal(canvasWrites(w)[0][2].url, 'https://example.org/p2.png');
});

test('look: a provider error stops the search at once (no next picture), writes nothing, code check-failed', async () => {
  const w = lookWorld([new Error('provider down'), { fits: true }]);
  const f = await run(w);
  assert.equal(await f.placed, null);
  assert.equal(w.looks.length, 1);
  assert.equal(w.fetched.length, 1);
  assert.equal(canvasWrites(w).length, 0);
  assert.equal(w.settles.at(-1).patch.state, 'failed');
  assert.equal(w.settles.at(-1).patch.code, 'check-failed');
  assert.equal(f.block.code, 'check-failed');
  assert.equal(w.finder.running, 0);
});

test('look: a look past 60 s stops the search, aborts the look, writes nothing, code check-timeout; a late reply is dropped', async () => {
  const timers = [];
  const timed = load('experiences/visual-map/chat-image-finder.ts', {}, { setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout: id => { if (timers[id - 1]) timers[id - 1].cleared = true; } });
  const w = lookWorld();
  w.finder = new timed.ChatImageFinder(w.ports);
  w.canvas = (direction = 'a red barn') => w.finder.findCanvas({ id: 'm', nodes: [] }, w.state.chat, direction, timed.newChatImageBatch());
  const f = await run(w);
  await flush();
  assert.equal(w.looks.length, 1);
  const limit = timers.find(t => t.ms === 60000 && !t.cleared);
  assert.ok(limit, 'the look has a 60 s limit');
  limit.fn();
  assert.equal(await f.placed, null);
  assert.equal(w.looks[0].look.signal.aborted, true, 'the look is told to stop');
  w.looks[0].resolve({ fits: true });
  await flush();
  assert.equal(canvasWrites(w).length, 0, 'the late reply writes nothing');
  assert.equal(w.looks.length, 1, 'no further picture is looked at');
  assert.equal(w.settles.at(-1).patch.state, 'failed');
  assert.equal(w.settles.at(-1).patch.code, 'check-timeout');
  assert.equal(w.finder.running, 0);
});

test('look: Stop, a map change or a closed view during a look writes nothing, looks at no further picture, and a late reply is dropped', async () => {
  const cases = {
    stop: (w, f) => f.block.stop(),
    map: w => { w.state.mapId = 'other'; },
    closed: w => { w.state.closed = true; },
    chain: (w, f, c) => c.abort()
  };
  for (const [name, act] of Object.entries(cases)) {
    const w = lookWorld();
    const chain = new AbortController();
    const f = await w.finder.findCanvas({ id: 'm', nodes: [] }, w.state.chat, 'a red barn', newChatImageBatch(), chain.signal);
    await flush();
    w.searches[0].resolve(urls(6));
    await flush();
    assert.equal(w.looks.length, 1, name);
    act(w, f, chain);
    w.looks[0].resolve({ fits: true });
    assert.equal(await f.placed, null, name);
    assert.equal(canvasWrites(w).length, 0, name);
    assert.equal(w.looks.length, 1, `${name}: no next look`);
    assert.equal(w.fetched.length, 1, `${name}: no next download`);
    assert.equal(w.settles.some(s => s.patch.code), false, `${name}: no check code reported`);
    assert.equal(w.finder.running, 0, name);
  }
});

test('look: a Stop while the look is out ends the wait without the reply; a rejected late reply is swallowed', async () => {
  const w = lookWorld();
  const f = await run(w);
  await flush();
  f.block.stop();
  assert.equal(await f.placed, null);
  w.looks[0].reject(new Error('late'));
  await flush();
  assert.equal(canvasWrites(w).length, 0);
});

test('look: Stop or a map change between the look reply and the write also writes nothing (checked after each reply)', async () => {
  const w = lookWorld();
  const f = await run(w);
  await flush();
  w.state.mapId = 'other';
  w.looks[0].resolve({ fits: true });
  assert.equal(await f.placed, null);
  assert.equal(canvasWrites(w).length, 0);
});

test('look: a Stop before the first look (during the download) writes nothing and makes no look', async () => {
  const w = lookWorld([{ fits: true }]);
  let release;
  w.ports.fetchBytes = () => new Promise(resolve => { release = () => resolve(PNG.slice(0)); });
  const f = await run(w);
  await flush();
  f.block.stop();
  release();
  assert.equal(await f.placed, null);
  assert.equal(w.looks.length, 0);
  assert.equal(canvasWrites(w).length, 0);
});

test('look: without the port the behaviour is today\'s: no look, the first downloaded picture is written, at most 3 candidates', async () => {
  const w = canvasWorld();
  const fetched = [];
  w.ports.fetchBytes = async url => { fetched.push(url); return /p[123]\.png$/.test(url) ? new Uint8Array([1, 2, 3, 4]).buffer : PNG.slice(0); };
  const f = await w.canvas();
  await flush();
  w.searches[0].resolve(urls(6));
  assert.equal(await f.placed, null, 'the 4th candidate is never tried');
  assert.equal(fetched.length, 3);
  assert.equal(w.settles.at(-1).patch.code, undefined);
  const v = canvasWorld();
  const g = await v.canvas();
  await flush();
  v.searches[0].resolve(urls(6));
  assert.equal(await g.placed, 'img-1');
  assert.equal(canvasWrites(v)[0][2].url, 'https://example.org/p1.png');
});

test('models: both searches go online on the picture search model; only the look at a found picture is on the chat model, and both notices are asked', async () => {
  const w = lookWorld([{ fits: true }]);
  const asked = [];
  w.ports.confirmUsage = async model => { asked.push(model); return true; };
  w.ports.models = () => ({ search: 'claude:sonnet', look: 'claude:haiku', lookReasoning: 'high' });
  const f = await run(w);
  assert.equal(await f.placed, 'img-1');
  assert.equal(w.searches[0].model, 'claude:sonnet');
  assert.equal(w.looks[0].look.model, 'claude:haiku');
  assert.equal(w.looks[0].look.reasoning, 'high', 'the level read together with the model');
  assert.equal(f.block.modelLabel, 'claude:sonnet');
  assert.deepEqual(asked, ['claude:sonnet', 'claude:haiku']);
  const v = world(['a']);
  v.ports.models = w.ports.models;
  const found = await v.find(['a']);
  await flush();
  assert.equal(v.searches[0].model, 'claude:sonnet');
  assert.equal(found.blocks[0].modelLabel, 'claude:sonnet');
  v.searches[0].resolve([]);
  await flush();
});

test('web research off: neither search starts or asks for a notice, and the reason says the web is needed', async () => {
  const w = canvasWorld();
  let asked = 0;
  w.ports.confirmUsage = async () => { asked += 1; return true; };
  w.ports.models = () => ({ search: null, look: 'claude:haiku', lookReasoning: 'high' });
  assert.deepEqual(plainOf(await w.canvas()), { skipped: 'ui.research_needs_web' });
  const v = world(['a']);
  v.ports.models = w.ports.models;
  assert.deepEqual(plainOf(await v.find(['a'])), { skipped: 'ui.research_needs_web' });
  await flush();
  assert.equal(w.searches.length + v.searches.length + asked, 0);
});

test('web research switched off while a search waits its turn: it does not go online and says why', async () => {
  const w = world(['a', 'b', 'c', 'd']);
  const result = await w.find(['a', 'b', 'c', 'd']);
  await flush();
  w.ports.models = () => ({ search: null, look: 'claude:haiku', lookReasoning: 'high' });
  for (const s of [...w.searches]) s.resolve([]);
  await flush();
  assert.equal(w.searches.length, 3, 'the waiting search never started');
  assert.equal(result.blocks[3].state, 'empty');
  assert.equal(result.blocks[3].reason, t('ui.research_needs_web'));
});

test('chat image finder: what the user asked for goes with the search of a researched card, and only a picture its page names is put in', async () => {
  const w = world(['陽台香草']);
  const say = '幫我找一張羅勒葉的照片，放到陽台香草這張卡上 https://example.org/private';
  const basil = { ...CANDIDATE, url: 'https://example.org/basil.jpg', title: '羅勒葉', matches: true };
  const lemongrass = { ...CANDIDATE, url: 'https://example.org/lemongrass.webp', title: '檸檬香茅 香料植物自己種' };
  // The chat read web sources: the words the model wrote are not used, the user's own are.
  const start = message => w.finder.find({ id: 'm', nodes: [{ id: 'a', path: '陽台香草.md', parentId: null }] }, w.state.chat, ['a'], '羅勒葉 basil', true, newChatImageBatch(), message);
  const none = await start(say);
  await flush();
  assert.equal(w.searches[0].query, '陽台香草');
  assert.equal(w.searches[0].request, '幫我找一張羅勒葉的照片，放到陽台香草這張卡上');
  w.searches[0].resolve([lemongrass]);
  await flush();
  assert.equal(w.writes.length, 0, 'another plant is not put in');
  assert.equal(none.blocks[0].state, 'empty');
  assert.equal(none.blocks[0].reason, t('ui.map_chat_images_none_match'));
  await start(say);
  await flush();
  w.searches[1].resolve([lemongrass, basil]);
  await flush();
  assert.deepEqual(w.writes.map(args => args[1].url), [basil.url]);
});

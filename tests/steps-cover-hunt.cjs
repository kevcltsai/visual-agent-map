// find_covers: which cards it works on, and the search itself. A way that finds nothing never ends a card; only its time does.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');
const { huntCovers, WEB_MAX, COVER_CARD_MS, COVER_ASK_FLOOR_MS } = load('core/cover-hunt.ts', { obsidian });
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

test('cover hunt: every card gets a cover, and 675 cards that succeed at once take 137 AI calls, not 675', async () => {
  const w = world();
  assert.deepEqual(plain(await w.run(cards(675))), { kind: 'done' });
  assert.equal(w.placed.size, 675);
  assert.equal(new Set(w.placed.values()).size, 675, 'no picture serves two cards');
  assert.equal(w.asks.length, 137);
  assert.equal(w.asks[0].length, 3, 'a small group first, so that covers appear soon');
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

test('cover hunt: many cards and Commons busy: no minute is waited while the web search can go on', async () => {
  const w = world({ commons: async () => ({ ms: 100, limited: true }) });
  w.ports.web = async words => { w.webs.push(words); return [picture(words, 'web')]; };
  assert.equal((await w.run(cards(10))).kind, 'done');
  assert.equal(w.placed.size, 10); assert.deepEqual(w.sleeps, []);
});

test('cover hunt: many cards: 20 web searches in a run; while Commons stays busy the run then ends and says why, and what the last ones found is on the cards', async () => {
  const w = world({ commons: async () => ({ ms: 100, limited: true }) }); let open = 0;
  // A web search takes longer than Commons takes to say it is busy.
  w.ports.web = async words => { w.webs.push(words); open++; for (let i = 0; i < 200; i++) await new Promise(resolve => setImmediate(resolve)); open--; return [picture(words, 'web')]; };
  const end = await w.run(cards(60));
  assert.equal(end.kind, 'failed'); assert.equal(end.error.why, 'webLimit');
  assert.equal(w.webs.length, WEB_MAX); assert.equal(open, 0);
  assert.equal(w.placed.size, WEB_MAX, 'no paid search is thrown away'); assert.equal(w.ended.size, WEB_MAX, 'the others have no outcome and can be looked for again');
  assert.ok(w.sleeps.length <= 5, `${w.sleeps.length} waits`);
});

test('cover hunt: many cards: with the web searches used up, Commons that is busy now and then is waited for, and every card gets its cover', async () => {
  const w = world(); const { commons } = w.ports; let n = 0;
  w.ports.commons = async phrase => (++n % 2 ? { ms: 100, limited: true } : commons(phrase));
  w.ports.web = async words => { w.webs.push(words); return []; };
  assert.equal((await w.run(cards(60), 900_000)).kind, 'done');
  assert.equal(w.placed.size, 60); assert.equal(w.webs.length, WEB_MAX); assert.ok(w.sleeps.length > 0);
});

test('cover hunt: many cards: Commons that was busy for a while is asked again once the web searches are used up; the run does not end early', async () => {
  for (const busy of [6, 40]) {
    const w = world(); const { commons } = w.ports; let n = 0;
    w.ports.commons = async phrase => (++n <= busy ? { ms: 100, limited: true } : commons(phrase));
    w.ports.web = async words => { w.webs.push(words); return [picture(words, 'web')]; };
    // The clock runs with the waits of all groups, so one wait of a group is a quarter of a minute here.
    w.ports.sleep = async ms => { w.sleeps.push(ms); w.now += ms / 4; };
    const end = await w.run(cards(60));
    if (busy === 6) { assert.equal(end.kind, 'done'); assert.equal(w.placed.size, 60); }
    else assert.equal(end.error?.why, 'webLimit', 'busy for longer than two minutes');
  }
});

test('cover hunt: many cards: the web search does not work and Commons is busy for a moment: Commons is waited for and every card gets its cover', async () => {
  const w = world({ web: async () => { throw new Error('offline'); } }); const { commons } = w.ports; let n = 0;
  w.ports.commons = async phrase => (++n <= 6 ? { ms: 100, limited: true } : commons(phrase));
  assert.equal((await w.run(cards(60))).kind, 'done'); assert.equal(w.placed.size, 60);
});

test('cover hunt: many cards: the AI fails for all groups at the same moment: that is one failure, and it is asked again', async () => {
  const w = world(); const { ask } = w.ports; let failing = true;
  w.ports.ask = async (...args) => { if (failing) { await new Promise(resolve => setImmediate(resolve)); w.now += 1; throw new Error('offline'); } return ask(...args); };
  w.ports.sleep = async ms => { w.sleeps.push(ms); await settle(); failing = false; w.now += ms; };
  assert.equal((await w.run(cards(60))).kind, 'done'); assert.equal(w.placed.size, 60);
});

test('cover hunt: many cards: whatever ends the run, a web search that still goes on puts its cover on the card first', async () => {
  // Neither service works, but the fourth search was on its way.
  const w = world({ commons: async () => ({ ms: 100, down: true }) }); const web = held(); w.ports.web = web.port;
  const run = w.run(cards(60)); await settle(); assert.equal(web.calls.length, 4);
  for (const call of web.calls.slice(0, 3)) call.reject(new Error('offline'));
  await settle(); w.ports.web = async () => { throw new Error('offline'); }; web.calls[3].resolve([picture('late', 'web')]);
  const end = await run; assert.equal(end.kind, 'failed'); assert.equal(end.error.message, 'offline'); assert.equal(w.placed.size, 1);
  // The AI stops answering while a search goes on.
  const x = world({ commons: async () => ({ ms: 100, limited: true }) }); const slow = held(); x.ports.web = slow.port; const { ask } = x.ports; let asks = 0;
  x.ports.ask = async (...args) => { if (++asks > 1) { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)); throw new Error('no usage left'); } return ask(...args); };
  const other = x.run(cards(60)); await settle(); assert.equal(slow.calls.length, 1); slow.calls[0].resolve([picture('late', 'web')]);
  assert.equal((await other).error.message, 'no usage left'); assert.equal(x.placed.size, 1);
});

test('cover hunt: many cards the AI finds nothing fitting for do not go on searching the web without end', async () => {
  const w = world({ commons: async () => ({ ms: 500, found: [] }) });
  assert.equal((await w.run(cards(60))).kind, 'done');
  assert.equal(w.webs.length, WEB_MAX); assert.equal(outcomes(w).filter(outcome => outcome === 'timeout').length, 60);
});

test('cover hunt: pictures of five different cards in a row that cannot be downloaded end the run with the reason; one that can starts the count anew', async () => {
  const w = world({ download: async () => null });
  const end = await w.run(cards(130));
  assert.equal(end.kind, 'failed'); assert.equal(end.error.why, 'downloads'); assert.equal(w.ended.size, 0); assert.ok(w.asks.length <= 12, `${w.asks.length} AI calls`);
  // Every other card's pictures cannot be had, four in all: no reason to stop.
  const some = world(); some.ports.download = async item => (/^Topic c\d*[02468] /.test(item.title) ? item.url : null);
  assert.equal((await some.run(cards(9))).kind, 'done'); assert.equal(some.placed.size, 5);
  // One card with pictures that are all gone is not five cards.
  const one = world({ download: async () => null }); assert.equal((await one.run(cards(3))).kind, 'done');
});

test('cover hunt: four cards that cannot be downloaded, one that can, four more: the run goes on', async () => {
  const w = world(); const bad = new Set(['c0', 'c1', 'c2', 'c3', 'c5', 'c6', 'c7', 'c8']); const tried = new Set();
  // Each of these cards loses its first picture only.
  w.ports.download = async item => { const id = /c\d+/.exec(item.title)[0]; if (bad.has(id) && !tried.has(id)) { tried.add(id); return null; } return item.url; };
  assert.equal((await w.run(cards(9))).kind, 'done'); assert.equal(w.placed.size, 9);
});

test('cover hunt: up to ten cards are one group; with more a group of three goes first, and at most four groups work at once', async () => {
  for (const [count, groups] of [[10, [10]], [11, [3, 8]], [35, [3, 10, 10, 10]]]) {
    const w = world(); const { ask } = w.ports; const release = []; w.ports.ask = async (...args) => { if (release.length < groups.length) await new Promise(resolve => release.push(resolve)); return ask(...args); };
    const sizes = []; const wait = w.ports.ask; w.ports.ask = (group, ...rest) => { sizes.push(group.length); return wait(group, ...rest); };
    const run = w.run(cards(count)); await settle(); assert.deepEqual(sizes, groups); release.forEach(go => go());
    assert.equal((await run).kind, 'done'); assert.equal(w.placed.size, count);
  }
});

test('cover hunt: the web search works again after Commons was busy for long: both are used again', async () => {
  let offline = true; let busy = true; const w = world(); const { commons } = w.ports; const slow = held(); let webs = 0;
  w.ports.commons = async (...args) => (busy ? { ms: 100, limited: true } : commons(...args));
  w.ports.web = async (words, signal) => { if (++webs === 1) return slow.port(words, signal); if (offline) throw new Error('offline'); return [picture(words, 'web')]; };
  const run = w.run(cards(60)); await settle(); assert.equal(w.ended.size, 0, 'the end waits for the search that still goes on');
  offline = false; busy = false; slow.calls[0].resolve([picture('late', 'web')]);
  assert.equal((await run).kind, 'done'); assert.equal(w.placed.size, 60); assert.ok(webs <= WEB_MAX, `${webs} web searches`);
});

test('cover hunt: it tells which step goes on and counts only real results as progress', async () => {
  const w = world(); const told = []; const moves = [];
  Object.assign(w.ports, { doing: step => told.push(step), moved: searched => moves.push(searched) });
  await w.run(cards(3));
  assert.deepEqual([...new Set(told)], ['words', 'commons', 'pick', 'download', 'place']); assert.equal(moves.at(-1), 3);
  assert.deepEqual(moves, [...moves].sort((a, b) => a - b));
  // Busy, retries and failures are no progress.
  const x = world({ commons: async () => ({ ms: 100, limited: true }), web: async () => { throw new Error('offline'); } }); const none = []; const steps = [];
  let asked = 0; const { ask } = x.ports; x.ports.ask = async (...args) => { asked++; return ask(...args); };
  Object.assign(x.ports, { doing: step => steps.push(step), moved: searched => none.push(searched) });
  assert.equal((await x.run(cards(3))).kind, 'failed');
  assert.equal(none.length, asked, 'only the answers of the AI'); assert.ok(none.every(n => n === 0)); assert.ok(steps.includes('webBusy') && steps.includes('busy'));
});

test('cover line: step, cards searched and the seconds since the last result; two quiet minutes are said; an earlier search is waited for', () => {
  const { coverLiveWords, coverWords } = load('experiences/visual-map/map-chat-types.ts', { obsidian });
  const live = { step: 'pick', searched: 12, startedAt: 900_000, movedAt: 1_000_000 };
  const at = seconds => coverLiveWords(live, 1_000_000 + seconds * 1000);
  assert.match(at(8), /12/); assert.match(at(8), /8/); assert.notEqual(at(8), at(9)); assert.notEqual(at(8), coverLiveWords({ ...live, step: 'webBusy' }, 1_008_000));
  assert.doesNotMatch(at(119), /stuck/); assert.match(at(120), /2 min.*stuck/); assert.match(at(300), /5 min/);
  assert.doesNotMatch(coverLiveWords({ step: null, searched: 0, startedAt: 0, movedAt: null }, 1_000_000), /stuck|ago/);
  const first = seconds => coverLiveWords({ ...live, searched: 0, movedAt: null }, 900_000 + seconds * 1000);
  assert.match(first(5), /5 s/); assert.doesNotMatch(first(5), /progress/, 'nothing came back yet'); assert.match(first(120), /stuck/);
  const block = { total: 130, kept: 9, never: [], tab: [], placed: 0, missed: [], broken: [], undone: 0, unfinished: 130, state: 'searching', modelLabel: '' };
  assert.equal(coverWords(block).more.length, 0, 'the cards that keep their cover are told at the end'); assert.equal(coverWords({ ...block, state: 'done' }).more.length, 1);
});

/** A port call that a test answers by hand; it ends with its signal, as the real ones do. */
function held() {
  const calls = [];
  const port = (...args) => new Promise((resolve, reject) => {
    const signal = args.at(-1); const call = { args, resolve, reject, ended: false }; calls.push(call);
    signal.addEventListener('abort', () => { call.ended = true; reject(new Error('aborted')); }, { once: true });
  });
  return { calls, port };
}
const settle = async () => { for (let i = 0; i < 50; i++) await new Promise(resolve => setImmediate(resolve)); };

test('cover hunt: one or two cards are looked for on Commons and the web at the same time; with three the web search waits its turn', async () => {
  for (const [count, searches] of [[1, 1], [2, 2], [3, 0]]) {
    const w = world(); const web = held(); const ask = held(); w.ports.web = web.port; w.ports.ask = ask.port;
    const run = w.run(cards(count)); await settle();
    assert.equal(web.calls.length, searches, `${count} cards, before the AI named a phrase`);
    assert.ok(ask.calls.length > 0); w.controller.abort(); ask.calls.forEach(call => call.reject(new Error('aborted')));
    assert.equal((await run).kind, 'stopped');
  }
});

test('cover hunt: Commons is busy: the web picture goes on the card at once, with no wait of a minute', async () => {
  const w = world({ commons: async () => ({ ms: 100, limited: true }) });
  w.ports.web = async words => { w.webs.push(words); return [picture(words, 'web')]; };
  assert.equal((await w.run([card('a')])).kind, 'done');
  assert.deepEqual(outcomes(w), ['placed']); assert.deepEqual(w.sleeps, []);
  // The first web search found nothing: the next one goes another way, still without the wait.
  const again = world({ commons: async () => ({ ms: 100, limited: true }) });
  again.ports.web = async words => { again.webs.push(words); return again.webs.length < 2 ? [] : [picture(words, 'web')]; };
  await again.run([card('a')]); assert.deepEqual(outcomes(again), ['placed']); assert.deepEqual(again.sleeps, []);
  assert.notEqual(again.webs[1], again.webs[0]);
});

test('cover hunt: the first picture that can be used wins, the other search is stopped, and what comes late is dropped', async () => {
  // Commons first: the web search is stopped, which is no failure of it.
  const w = world(); const web = held(); w.ports.web = web.port;
  assert.deepEqual(plain(await w.run([card('a')])), { kind: 'done' });
  assert.match(w.placed.get('a'), /commons\.example/); assert.equal(web.calls[0].ended, true); assert.deepEqual(outcomes(w), ['placed']);
  // The web first, while the AI still thinks of phrases.
  const x = world({ web: async words => [picture(words, 'web')] }); const ask = held(); x.ports.ask = ask.port;
  assert.deepEqual(plain(await x.run([card('a')])), { kind: 'done' });
  assert.match(x.placed.get('a'), /web\.example/); assert.equal(ask.calls[0].ended, true); assert.deepEqual(outcomes(x), ['placed']);
  // Both download at once: one write, one outcome.
  const both = world(); const files = held(); let writes = 0;
  both.ports.web = async () => [picture('late', 'web')]; both.ports.download = files.port;
  both.ports.place = async (item, candidate) => { writes++; both.placed.set(item.id, candidate.url); return 'placed'; };
  const run = both.run([card('a')]); await settle();
  assert.equal(files.calls.length, 2); files.calls[1].resolve('b'); files.calls[0].resolve('a');
  await run; assert.equal(writes, 1); assert.deepEqual(outcomes(both), ['placed']);
});

test('cover hunt: when one search fails or finds nothing the card waits for the other', async () => {
  // The web search does not work: Commons brings it.
  const w = world({ web: async () => { throw new Error('search is off'); } });
  assert.equal((await w.run([card('a')])).kind, 'done'); assert.match(w.placed.get('a'), /commons\.example/);
  // The AI that names phrases does not work: the web search, still running, brings it.
  const x = world({ ask: async () => { throw new Error('busy'); } }); const web = held(); x.ports.web = web.port;
  const run = x.run([card('a')]); await settle();
  assert.equal(x.ended.size, 0); web.calls[0].resolve([picture('late', 'web')]);
  assert.deepEqual(plain(await run), { kind: 'done' }); assert.deepEqual(outcomes(x), ['placed']);
  // The time of the card is up on Commons: not said before the web search ended.
  const y = world({ commons: async () => ({ ms: 200_000, found: [] }) }); const slow = held(); y.ports.web = slow.port;
  const waiting = y.run([card('a')]); await settle();
  assert.equal(y.ended.size, 0); slow.calls[0].resolve([picture('late', 'web')]);
  await waiting; assert.deepEqual(outcomes(y), ['placed']);
});

test('cover hunt: a card that has its cover does not stop the search for the other one', async () => {
  const w = world(); const { commons } = w.ports; const web = held(); w.ports.web = web.port;
  w.ports.commons = async (phrase, ...rest) => (phrase.startsWith('Topic c1') ? { ms: 100, limited: true } : commons(phrase, ...rest));
  const run = w.run(cards(2)); await settle();
  assert.deepEqual([...w.ended], [['c0', 'placed']]);
  const other = web.calls.find(call => !call.ended); assert.equal(other.args[0], 'Map Topic c1'); other.resolve([picture('lamp', 'web')]);
  await run; assert.match(w.placed.get('c1'), /lamp/);
});

test('cover hunt: two cards and a service that fails: the run does not end while the web search of the other card may still bring its cover', async () => {
  // The AI that names phrases does not work; the search for c0 finds nothing first, the one for c1 brings a picture later.
  const w = world({ ask: async () => { throw new Error('busy'); } }); const web = held(); w.ports.web = web.port;
  const run = w.run(cards(2)); await settle();
  web.calls[0].resolve([]); await settle(); web.calls[1].resolve([picture('late', 'web')]);
  assert.equal((await run).kind, 'failed', 'c0 was not looked for to the end'); assert.deepEqual([...w.ended], [['c1', 'placed']]);
  // Commons and the web search both fail for c0, while the first search for c1 is still going on.
  const x = world({ commons: async () => ({ ms: 100, down: true }) }); const slow = held();
  x.ports.web = async (words, signal) => { if (words.includes('c1')) return slow.port(words, signal); throw new Error('offline'); };
  const both = x.run(cards(2)); await settle();
  slow.calls[0].resolve([picture('late', 'web')]);
  assert.equal((await both).kind, 'failed'); assert.deepEqual([...x.ended], [['c1', 'placed']]);
});

test('cover hunt: Stop ends both searches, and nothing is written after it', async () => {
  const w = world(); const web = held(); const ask = held(); w.ports.web = web.port; w.ports.ask = ask.port;
  const run = w.run([card('a')]); await settle(); w.controller.abort();
  assert.equal((await run).kind, 'stopped'); assert.ok(web.calls[0].ended && ask.calls[0].ended); assert.equal(w.ended.size, 0); assert.equal(w.placed.size, 0);
  // Stopped while a found picture is being downloaded.
  const x = world({ web: async () => [picture('x', 'web')] }); const files = held(); const idle = held(); x.ports.ask = idle.port;
  x.ports.download = candidate => files.port(candidate, new AbortController().signal);
  const late = x.run([card('a')]); await settle(); x.controller.abort(); files.calls[0].resolve('file');
  assert.equal((await late).kind, 'stopped'); await settle(); assert.equal(x.placed.size, 0);
});

test('cover hunt: Commons busy and the web search not working ends with the reason, not in an endless round', async () => {
  const w = world({ commons: async () => ({ ms: 100, limited: true }), web: async () => { throw new Error('offline'); } });
  const end = await w.run([card('a')]);
  assert.equal(end.kind, 'failed'); assert.equal(end.error.message, 'offline'); assert.equal(w.ended.size, 0); assert.ok(w.asks.length <= 8, `${w.asks.length} AI calls`);
  assert.ok(w.sleeps.includes(60_000), 'with the web search off, Commons is waited for as before');
  // Neither has anything: the card ends when its time is up.
  const none = world({ commons: async () => ({ ms: 100, limited: true }) });
  assert.equal((await none.run([card('a')])).kind, 'done'); assert.deepEqual(outcomes(none), ['timeout']);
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

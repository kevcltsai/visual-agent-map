// Tree kinds P7a: the run of 全部校對 (waves of families, calls, guarded writes, aligned-to, stop) with fake ports.
const { test } = require('node:test');
const assert = require('node:assert/strict');
// The overload waits run at once here (as in steps-research-overload-retry.cjs); set before support.cjs loads the product code.
const waits = [];
const realSetTimeout = global.setTimeout;
global.setTimeout = (run, ms, ...rest) => {
  if (ms !== 60_000 && ms !== 120_000) return realSetTimeout(run, ms, ...rest);
  waits.push(ms);
  return realSetTimeout(run, 0, ...rest);
};
const { load } = require('./support.cjs');
const run = load('experiences/visual-map/tree-proof-run.ts');
const tc = load('experiences/visual-map/tree-changes.ts');
const { BookStepError, OVER_BUDGET_MESSAGE } = load('core/steps/book-pipeline/base.ts');

const plain = value => JSON.parse(JSON.stringify(value));
const wait = () => new Promise(resolve => realSetTimeout(resolve, 0));
const settle = async () => { for (let i = 0; i < 20; i++) await wait(); };
const tooLong = () => new BookStepError(OVER_BUDGET_MESSAGE);
const empty = { edits: [], missing: [], lookup: [] };
const edit = (id, old, next, calc = [], extra = {}) => ({ id, old, new: next, why: `why ${id}`, calc, answerChanged: false, ...extra });
const NOT_YET = Symbol('not yet');

/**
 * A map in memory. `tree`: [id, parent, basis ids beyond the children, text, extra]; basis = children + the extra ones.
 * `reply(head, request, nth)` answers a call of the family of `head`; the request cards are the texts the call read.
 */
function world(rows, reply = () => empty, opts = {}) {
  const notes = new Map(rows.map(([id, , , detail, extra = {}]) => [id, { summary: id, detail, researched: true, locked: false, ai: false, ...extra }]));
  const cards = rows.map(([id, parentId, sources = [], , extra = {}]) => ({
    id, parentId, title: id, kind: extra.kind ?? 'question', researched: extra.researched ?? true,
    summary: id, detail: rows.find(row => row[0] === id)[3], basisIds: [...rows.filter(row => row[1] === id).map(row => row[0]), ...sources]
  }));
  const log = { asked: [], writes: [], aligned: [], looked: [], backups: [], progress: [], active: 0, peak: 0 };
  const stored = id => notes.get(id);
  const ports = {
    read: async id => { await wait(); return notes.has(id) ? plain(stored(id)) : null; },
    isBusy: id => !!opts.busy?.has(id),
    backup: async id => { log.backups.push(id); return !opts.noBackup?.has(id); },
    write: async (id, read, next) => {
      const now = stored(id);
      if (now.locked) return 'locked';
      if (now.summary !== read.summary || now.detail !== read.detail) return 'edited';
      if (opts.writeFails?.has(id)) return 'failed';
      notes.set(id, { ...now, ...next });
      log.writes.push(id);
      return 'written';
    },
    ask: async (request, signal) => {
      const head = request.cards[0].id;
      log.asked.push({ head, found: request.found, kind: request.kind, cards: plain(request.cards) });
      log.active++; log.peak = Math.max(log.peak, log.active);
      try {
        const nth = log.asked.filter(item => item.head === head).length;
        const out = await reply(head, request, nth, signal);
        return out ?? empty;
      } finally { log.active--; }
    },
    lookUp: async about => { log.looked.push(plain(about)); return opts.found ?? []; },
    writeAligned: async (id, value) => { log.aligned.push([id, plain(value)]); opts.onAligned?.(id); },
    progress: event => { log.progress.push(plain(event)); opts.onProgress?.(event); }
  };
  const scope = opts.scope ?? new Set(cards.map(card => card.id));
  return { notes, cards, log, ports, options: { cards, scope } };
}
const go = async (w, signal = new AbortController().signal) => plain(await run.runTreeProofs(w.ports, w.options, signal));
const alignOf = (w, ...ids) => plain(tc.alignmentOf(ids.map(id => ({ id, ...w.notes.get(id) }))));

// The mockup's tree: profit root R <- cost C (rent a, staff b), revenue V (guests d, price p).
const mock = (reply, opts) => world([
  ['R', null, [], 'Revenue is 36萬 and cost is 30萬, so the shop earns a profit.'],
  ['C', 'R', [], 'Cost is 30萬 a month.'],
  ['V', 'R', [], 'Revenue is 36萬 a month.'],
  ['a', 'C', [], 'Rent is 12萬 a month.'],
  ['b', 'C', [], 'Staff cost is 36萬 a month.'],
  ['d', 'V', [], 'There are 90 guests a day.'],
  ['p', 'V', [], 'Each guest pays 150 on average.']
], reply, opts);
const mockReply = (head, request, nth) => {
  if (head === 'C') return { ...empty, edits: [edit('C', 'Cost is 30萬 a month.', 'Cost is 48萬 a month.', ['12萬+36萬=48萬'])] };
  if (head === 'V') return { ...empty, edits: [edit('V', 'Revenue is 36萬 a month.', 'Revenue is 40.5萬 a month.', ['90×150×30=40.5萬'])] };
  return { ...empty, edits: [edit('R', 'Revenue is 36萬 and cost is 30萬, so the shop earns a profit.', 'Revenue is 40.5萬 and cost is 48萬, so the shop makes a loss.', [], { answerChanged: true })] };
};

test('the 7 card example: cost 48, revenue 40.5, the root flips; the staff card is not touched', async () => {
  const w = mock(mockReply);
  const staff = JSON.stringify(w.notes.get('b'));
  const out = await go(w);
  assert.deepEqual(w.log.writes.sort(), ['C', 'R', 'V']);
  assert.equal(w.notes.get('C').detail, 'Cost is 48萬 a month.');
  assert.equal(w.notes.get('V').detail, 'Revenue is 40.5萬 a month.');
  assert.match(w.notes.get('R').detail, /loss/);
  assert.equal(JSON.stringify(w.notes.get('b')), staff);
  assert.deepEqual(plain(out.answerChanged), ['R']);
  assert.deepEqual(out.changed.map(item => item.card).sort(), ['C', 'R', 'V']);
  assert.deepEqual(plain(out.changed.find(item => item.card === 'C').edits), [{ before: 'Cost is 30萬 a month.', after: 'Cost is 48萬 a month.', why: 'why C' }]);
  assert.equal(out.calls, 3);
  assert.equal(out.stopped, false);
  assert.deepEqual(out.notChanged.concat(out.notProofread, out.missing), []);
  // Each head takes the alignment of what its call read plus what the run wrote.
  const aligned = new Map(w.log.aligned);
  assert.deepEqual(aligned.get('R'), [...alignOf(w, 'C', 'V'), ...alignOf(w, 'R')], 'nobody is built on R: its own text is in its list');
  assert.deepEqual(aligned.get('C'), alignOf(w, 'a', 'b'));
  assert.deepEqual(aligned.get('V'), alignOf(w, 'd', 'p'));
  assert.deepEqual([...aligned.keys()].sort(), ['C', 'R', 'V']);
  assert.equal(w.log.asked.length, 3, 'nobody is asked twice: the run did not make a family fall behind');
  assert.deepEqual(w.log.asked.map(item => item.kind), ['question', 'question', 'question']);
  assert.deepEqual(w.log.backups.sort(), ['C', 'R', 'V'], 'one backup before the first change of a card');
});

test('the call of an upper family reads the text its lower family just wrote', async () => {
  const w = mock(mockReply);
  await go(w);
  const upper = w.log.asked.find(item => item.head === 'R');
  const text = id => upper.cards.find(card => card.id === id).detail;
  assert.equal(text('C'), 'Cost is 48萬 a month.');
  assert.equal(text('V'), 'Revenue is 40.5萬 a month.');
  assert.equal(w.log.asked.findIndex(item => item.head === 'R'), 2, 'asked after both lower families');
});

test('progress counts cards: 7 of 7 at the end, and the cards being checked are named', async () => {
  const w = mock(mockReply);
  await go(w);
  const last = w.log.progress.at(-1);
  assert.deepEqual([last.phase, last.done, last.total], ['checked', 7, 7]);
  const checking = w.log.progress.filter(item => item.phase === 'checking');
  assert.equal(checking.length, 3);
  assert.deepEqual(checking.find(item => item.cards[0] === 'C').cards.sort(), ['C', 'a', 'b']);
  assert.ok(w.log.progress.every(item => item.total === 7));
});

test('nothing to change: no write, but the aligned-to is written (once, and not again when it is the same)', async () => {
  const w = mock(() => empty);
  const out = await go(w);
  assert.deepEqual(w.log.writes, []);
  assert.deepEqual(w.log.backups, []);
  assert.deepEqual(out.changed, []);
  assert.equal(w.log.aligned.length, 3);
  const again = world(w.cards.map(card => [card.id, card.parentId, [], card.detail]), () => empty);
  again.options.cards.forEach(card => { card.alignedTo = w.log.aligned.find(([id]) => id === card.id)?.[1]; });
  await go(again);
  assert.deepEqual(again.log.aligned, [], 'the same value is not written again');
});

test('Stop after the first family: it stays, a late reply is dropped, the others write nothing and no aligned-to', async () => {
  const controller = new AbortController();
  let release;
  const slow = new Promise(resolve => { release = resolve; });
  const w = mock(async (head, request, nth) => {
    if (head === 'V') { await slow; return mockReply('V'); }
    return mockReply(head);
  }, { onProgress: event => { if (event.phase === 'checked' && event.cards[0] === 'C') { controller.abort(); release(); } } });
  const out = await go(w, controller.signal);
  await settle();
  assert.equal(out.stopped, true);
  assert.deepEqual(w.log.writes, ['C'], 'C was written before Stop; the late reply of V is dropped; R never asked');
  assert.deepEqual(out.changed.map(item => item.card), ['C']);
  assert.deepEqual(w.log.aligned.map(([id]) => id), ['C']);
  assert.equal(w.log.asked.some(item => item.head === 'R'), false);
  assert.equal(w.notes.get('V').detail, 'Revenue is 36萬 a month.');
});

test('a locked card is named and not written; the others of the family go on', async () => {
  const w = world([
    ['R', null, [], 'The total is 40萬 a month.', { locked: true }],
    ['a', 'R', [], 'Rent is 12萬 a month.'],
    ['b', 'R', [], 'Staff is 36萬 a month.']
  ], head => ({ ...empty, edits: [edit('R', 'The total is 40萬 a month.', 'The total is 48萬 a month.', ['12萬+36萬=48萬']), edit('a', 'Rent is 12萬 a month.', 'Rent is 12萬 a month. Paid monthly.')] }));
  const out = await go(w);
  assert.deepEqual(out.outdated, ['R']);
  assert.deepEqual(w.log.writes, ['a']);
  assert.deepEqual(plain(out.notChanged), [{ card: 'R', reason: 'locked' }]);
  assert.equal(w.notes.get('R').detail, 'The total is 40萬 a month.');
});

test('a card of an AI kind, a relation source and an unresearched card are never written; a missing card is only listed', async () => {
  const w = world([
    ['R', null, ['K'], 'The total is 40萬 a month.'],
    ['a', 'R', [], 'Rent is 12萬 a month.', { ai: true }],
    ['u', 'R', [], 'Not researched yet.', { researched: false }],
    ['K', null, [], 'Seats: 55.', { kind: 'knowledge' }]
  ], () => ({ edits: [edit('a', 'Rent is 12萬 a month.', 'Rent is 12萬 a month. More.'), edit('K', 'Seats: 55.', 'Seats: 55. More.'), edit('u', 'Not researched yet.', 'Not researched yet. More.')], missing: [{ topic: 'Insurance', why: 'cost without it' }, { topic: 'Insurance', why: 'again' }], lookup: [] }));
  const nodes = w.cards.length;
  const out = await go(w);
  assert.deepEqual(w.log.writes, []);
  assert.deepEqual(plain(out.notChanged).sort((x, y) => (x.card < y.card ? -1 : 1)), [{ card: 'K', reason: 'readonly' }, { card: 'a', reason: 'readonly' }]);
  assert.deepEqual(w.log.asked[0].cards.map(card => [card.id, card.readonly]), [['R', false], ['a', true], ['K', true]], 'the unresearched card is not in the call');
  assert.deepEqual(plain(out.missing), [{ card: 'R', topic: 'Insurance', why: 'cost without it' }]);
  assert.equal(w.cards.length, nodes);
});

test('busy or queued: the family is skipped with its reason and no call; nothing researched: skipped; a gone note: skipped', async () => {
  const rows = [['R', null, [], 'T 40萬.'], ['a', 'R', [], 'Rent 12萬.'], ['S', null, [], 'T.'], ['s', 'S', [], 'x', { researched: false }]];
  const w = world(rows, () => empty, { busy: new Set(['a']) });
  const out = await go(w);
  assert.deepEqual(w.log.asked, []);
  assert.deepEqual(plain(out.notProofread), [{ card: 'R', reason: 'busy' }]);
  assert.deepEqual(w.log.aligned, []);
  const gone = world(rows, () => empty);
  gone.notes.delete('a');
  assert.deepEqual(plain((await go(gone)).notProofread), [{ card: 'R', reason: 'gone' }]);
});

test('the user changes a card during the call: his version stays, the edit is listed, the head is not aligned', async () => {
  const w = mock((head, request, nth) => { if (head === 'C') w.notes.get('C').detail = 'Cost is 31萬 a month, I think.'; return mockReply(head, request, nth); });
  const out = await go(w);
  assert.equal(w.notes.get('C').detail, 'Cost is 31萬 a month, I think.');
  // The root has no 48萬 to take its number from, so its edit is refused too.
  assert.deepEqual(plain(out.notChanged), [{ card: 'C', reason: 'edited' }, { card: 'R', reason: 'refused' }]);
  assert.equal(w.log.aligned.some(([id]) => id === 'C'), false);
  assert.deepEqual(w.log.writes, ['V']);
});

test('a backup that fails: that card is not changed and is listed', async () => {
  const w = mock(mockReply, { noBackup: new Set(['V']) });
  const out = await go(w);
  assert.equal(w.notes.get('V').detail, 'Revenue is 36萬 a month.');
  assert.deepEqual(plain(out.notChanged), [{ card: 'V', reason: 'backup' }, { card: 'R', reason: 'refused' }]);
  assert.deepEqual(w.log.writes, ['C']);
  assert.equal(w.log.aligned.some(([id]) => id === 'V'), false);
});

test('a family that fails writes no aligned-to and the others go on; a bad reply is the same', async () => {
  const w = mock((head, request, nth) => { if (head === 'V') throw new Error('The reply is not JSON'); return mockReply(head, request, nth); });
  const out = await go(w);
  assert.deepEqual(plain(out.notProofread), [{ card: 'V', reason: 'failed' }]);
  assert.deepEqual(w.log.aligned.map(([id]) => id).sort(), ['C'], 'the upper family still runs, but its head edit is refused (V did not change), so R is not aligned either');
  assert.deepEqual(w.log.writes, ['C']);
});

test('an edit the guard refuses on a member leaves the head of that family not aligned; another family is not touched', async () => {
  const w = world([['R', null, [], 'Top.'], ['a', 'R', [], 'Rent is 12萬 a month.'], ['K', null, [], 'Other top.'], ['k', 'K', [], 'Fine.']],
    head => head === 'R'
      ? { ...empty, edits: [edit('a', 'Rent is 12萬 a month.', 'Rent is 99萬 a month.')] }
      : empty);
  const out = await go(w);
  assert.deepEqual(plain(out.notChanged), [{ card: 'a', reason: 'refused' }]);
  assert.deepEqual(w.log.aligned.map(([id]) => id), ['K']);
});

test('overloaded: the one call is sent again after 60 s; another failure is not', async () => {
  waits.length = 0;
  let tries = 0;
  const w = mock((head, request, nth) => {
    if (head === 'C' && tries++ === 0) throw new Error('API Error: 529 Overloaded');
    return mockReply(head, request, nth);
  });
  const out = await go(w);
  assert.deepEqual(waits, [60_000]);
  assert.equal(out.calls, 4, 'the refused call counts');
  assert.equal(out.notProofread.length, 0);
  assert.equal(w.notes.get('C').detail, 'Cost is 48萬 a month.');
});

test('too long: the lower cards go in halves, each with the head; one lower card that is still too long is skipped', async () => {
  const rows = [['R', null, [], 'Total 40萬.'], ['a', 'R', [], 'One 10萬.'], ['b', 'R', [], 'Two 10萬.'], ['c', 'R', [], 'Three 10萬.'], ['d', 'R', [], 'Four 10萬.']];
  const w = world(rows, (head, request) => { if (request.cards.length > 3) throw tooLong(); return empty; });
  const out = await go(w);
  assert.deepEqual(w.log.asked.map(item => item.cards.map(card => card.id).join('')), ['Rabcd', 'Rab', 'Rcd']);
  assert.equal(out.calls, 2, 'a request over the limit is no call');
  assert.deepEqual(out.notProofread, []);
  assert.deepEqual(w.log.aligned.map(([id, value]) => [id, value.length]), [['R', 5]], 'the four lower cards and its own text');
  const single = world(rows.slice(0, 2), () => { throw tooLong(); });
  const result = await go(single);
  assert.deepEqual(plain(result.notProofread), [{ card: 'R', reason: 'too long' }]);
  assert.deepEqual(single.log.aligned, []);
  const one = world(rows, (head, request) => { if (request.cards.some(card => card.id === 'd')) throw tooLong(); return empty; });
  const partial = await go(one);
  assert.deepEqual(plain(partial.notProofread), [{ card: 'R', reason: 'too long' }]);
  assert.deepEqual(one.log.aligned, [], 'a family with a skipped half is not aligned');
});

const rent = { fact: 'Rent per month', value: '13萬', date: '2026', url: 'https://example.com/rent', title: 'Rent', opened: true };
test('data is asked for: exactly one look-up and a second call that takes the found facts; a new link only from an opened page', async () => {
  const rows = [['R', null, [], 'The total is 40萬 a month.'], ['a', 'R', [], 'Rent is 12萬 a month.']];
  const reply = (head, request) => request.found
    ? { ...empty, edits: [edit('a', 'Rent is 12萬 a month.', 'Rent is 13萬 a month. [Rent](https://example.com/rent)'), edit('R', 'The total is 40萬 a month.', 'The total is 40萬 a month. [Other](https://example.com/other)')] }
    : { ...empty, lookup: [{ id: 'a', question: 'rent?' }], edits: [edit('a', 'Rent is 12萬 a month.', 'Rent is 99萬 a month.')] };
  const w = world(rows, reply, { found: [{ card: 'a', question: 'rent?', facts: [rent, { ...rent, url: 'https://example.com/other', opened: false }], notFound: [] }] });
  const out = await go(w);
  assert.equal(out.calls, 3);
  assert.equal(w.log.asked.length, 2);
  assert.deepEqual(plain(w.log.looked), [[{ card: 'a', question: 'rent?' }]]);
  assert.equal(w.log.asked[1].found[0].facts[0].value, '13萬');
  assert.match(w.notes.get('a').detail, /13萬 a month\. \[Rent\]\(https:\/\/example\.com\/rent\)/);
  assert.equal(w.notes.get('R').detail, 'The total is 40萬 a month.', 'a link to a page that was not opened is refused');
  assert.deepEqual(plain(out.notChanged), [{ card: 'R', reason: 'refused' }]);
  assert.equal(w.notes.get('a').detail.includes('99萬'), false, 'the first reply is not applied when it asked for data');
});

test('two edits to one card in one reply go in as one write; one refused edit does not stop the other', async () => {
  const w = world([['R', null, [], 'Top.'], ['a', 'R', [], 'Rent is 12萬 a month. Staff is 36萬 a month. Tax is 5萬.']],
    () => ({ ...empty, edits: [
      edit('a', 'Rent is 12萬 a month.', 'Rent is 12萬 a month. Fixed.'),
      edit('a', 'Staff is 36萬 a month.', 'Staff is 99萬 a month.'),
      edit('a', 'Tax is 5萬.', 'Tax is 5萬. Paid yearly.')
    ] }));
  const out = await go(w);
  assert.equal(w.notes.get('a').detail, 'Rent is 12萬 a month. Fixed. Staff is 36萬 a month. Tax is 5萬. Paid yearly.');
  assert.deepEqual(w.log.writes, ['a']);
  assert.deepEqual(plain(out.changed[0].edits.map(item => item.after)), ['Rent is 12萬 a month. Fixed.', 'Tax is 5萬. Paid yearly.']);
  assert.equal(out.notChanged.length, 1);
  assert.equal(w.log.backups.length, 1);
});

test('one card in two families: the second family reads and edits what the first wrote', async () => {
  // c is the head of its own family (below it x) and a child of P, whose family comes after it.
  const w = world([
    ['P', null, [], 'Top.'],
    ['c', 'P', [], 'Cost is 30萬 a month.'],
    ['e', 'P', [], 'Other.'],
    ['x', 'c', [], 'Rent is 12萬 a month. Staff is 36萬 a month.']
  ], head => head === 'c'
    ? { ...empty, edits: [edit('c', 'Cost is 30萬 a month.', 'Cost is 48萬 a month.', ['12萬+36萬=48萬'])] }
    : { ...empty, edits: [edit('c', 'Cost is 48萬 a month.', 'Cost is 48萬 a month. Checked.')] });
  const out = await go(w);
  assert.equal(w.notes.get('c').detail, 'Cost is 48萬 a month. Checked.');
  assert.deepEqual(w.log.writes, ['c', 'c']);
  assert.equal(w.log.backups.length, 1, 'backed up once per card for the run');
  assert.deepEqual(out.changed.map(item => item.card), ['c', 'c']);
  assert.deepEqual(w.log.asked.map(item => item.head), ['c', 'P']);
});

test('a source that another family of the same wave writes during the call: its aligned-to is from what the call read; it is run once more', async () => {
  // Tree T: P <- [k, e]. Tree U: A <- [z], and a relation line from k into A (read only for A). P and A are in one wave.
  let releaseA, aAsked;
  const gate = new Promise(resolve => { releaseA = resolve; });
  const asked = new Promise(resolve => { aAsked = resolve; });
  const w = world([
    ['P', null, [], 'Top.'],
    ['k', 'P', [], 'Seats: 55.'],
    ['e', 'P', [], 'Other.'],
    ['A', null, ['k'], 'Answer.'],
    ['z', 'A', [], 'Zed.']
  ], async (head, request, nth) => {
    if (head === 'P') { await asked; const out = { ...empty, edits: [edit('k', 'Seats: 55.', 'Seats: 55. Standing room too.')] }; return out; }
    if (nth === 1) { aAsked(); await gate; }
    return empty;
  }, { onAligned: () => {} });
  const before = [...alignOf(w, 'k', 'z'), ...alignOf(w, 'A')];
  const promise = go(w);
  await settle();
  releaseA();
  const out = await promise;
  const aligned = w.log.aligned.filter(([id]) => id === 'A');
  assert.deepEqual(aligned[0][1], before, 'the first one is from the text the call read, not from a re-read');
  assert.equal(w.log.asked.filter(item => item.head === 'A').length, 2, 'once more, and once only');
  assert.deepEqual(aligned[1][1], [...alignOf(w, 'k', 'z'), ...alignOf(w, 'A')]);
  assert.notDeepEqual(aligned[0][1], aligned[1][1]);
  assert.equal(out.calls, 3);
});

test('circular relations end: each family at most twice', async () => {
  const w = world([
    ['A', null, ['B'], 'A says 10萬.'],
    ['B', null, ['A'], 'B says 10萬.']
  ], (head, request, nth) => ({ ...empty, edits: [edit(head, `${head} says 10萬.`, `${head} says 10萬. Round ${nth}.`)] }));
  const out = await go(w);
  const count = head => w.log.asked.filter(item => item.head === head).length;
  assert.ok(count('A') <= 2 && count('B') <= 2, `${count('A')} ${count('B')}`);
  assert.ok(out.calls <= 4);
  assert.equal(out.stopped, false);
});

test('at most 12 families at the same time; a wave waits for the wave it depends on', async () => {
  const rows = [];
  for (let i = 0; i < 13; i++) rows.push([`r${i}`, null, [], `Top ${i}.`], [`c${i}`, `r${i}`, [], `Child ${i}.`]);
  let live = 0, peak = 0;
  const w = world(rows, async () => { live++; peak = Math.max(peak, live); await settle(); live--; return empty; });
  await go(w);
  assert.equal(peak, 12);
  assert.equal(w.log.asked.length, 13);
  const chain = world([['T', null, [], 'T.'], ['M', 'T', [], 'M.'], ['L', 'M', [], 'L.']], () => empty);
  await go(chain);
  assert.deepEqual(chain.log.asked.map(item => item.head), ['M', 'T']);
});

test('only the picked trees run', async () => {
  const w = world([['R', null, [], 'T.'], ['a', 'R', [], 'a.'], ['S', null, [], 'T.'], ['b', 'S', [], 'b.']], () => empty, { scope: new Set(['S', 'b']) });
  await go(w);
  assert.deepEqual(w.log.asked.map(item => item.head), ['S']);
});

test('a knowledge tree is asked as a knowledge tree and its root is no answer', async () => {
  const w = world([['R', null, [], 'Top 10萬.', { kind: 'knowledge' }], ['a', 'R', [], 'a 10萬.', { kind: 'knowledge' }]],
    () => ({ ...empty, edits: [edit('R', 'Top 10萬.', 'Top 10萬. More.', [], { answerChanged: true })] }));
  const out = await go(w);
  assert.equal(w.log.asked[0].kind, 'knowledge');
  assert.deepEqual(out.answerChanged, []);
  assert.deepEqual(w.log.writes, ['R']);
});

test('a root the user changed is sent as changed; what the run itself writes to a root that stays out of step is not the user\'s change', async () => {
  const rows = [['R', null, [], 'Rent is 12萬. Total is 30萬.'], ['a', 'R', [], 'Rent is 10萬 a month.']];
  const now = w => w.cards.map(card => ({ ...card, ...w.notes.get(card.id), alignedTo: new Map(w.log.aligned).get(card.id) ?? card.alignedTo }));
  const seen = w => { w.cards[0].alignedTo = [...alignOf(w, 'a'), ...alignOf(w, 'R')]; return w; };
  // One edit of R goes in, the other is refused: R is not aligned.
  const half = () => ({ ...empty, edits: [edit('R', 'Rent is 12萬.', 'Rent is 10萬.'), edit('R', 'Total is 30萬.', 'Total is 99萬.')] });
  const calm = seen(world(rows, half));
  await go(calm);
  assert.equal(calm.log.asked[0].cards[0].changed, false);
  assert.equal(calm.notes.get('R').detail, 'Rent is 10萬. Total is 30萬.');
  assert.equal(tc.changedCards(now(calm)).has('R'), false, 'the run wrote it, not the user');
  const edited = seen(world(rows, half));
  const text = 'Rent is 12萬. Total is 30萬. Mine.';
  edited.notes.get('R').detail = text; edited.cards[0].detail = text;
  await go(edited);
  assert.equal(edited.log.asked[0].cards[0].changed, true);
  assert.equal(edited.log.aligned.length, 0);
  assert.equal(tc.changedCards(now(edited)).has('R'), true, 'the user\'s change still counts');
});

test('a chart of a written card follows the number the edit replaced; an uncertain one is named, the text is written', async () => {
  const fence = values => `\n\n\`\`\`mermaid\nxychart-beta\n  y-axis "萬" 0 --> 600000\n  bar [${values}]\n\`\`\``;
  const w = world([
    ['R', null, [], 'Cost is 30.5萬 a month.'],
    ['a', 'R', [], 'Rent is 12.5萬 a month.'],
    ['b', 'R', [], 'Staff cost is 36萬 a month.']
  ], () => ({ ...empty, edits: [edit('R', 'Cost is 30.5萬 a month.', 'Cost is 48.5萬 a month.', ['12.5萬+36萬=48.5萬'])] }));
  w.notes.get('R').detail += fence('125000, 305000');
  const out = await go(w);
  assert.match(w.notes.get('R').detail, /^Cost is 48.5萬 a month\./);
  assert.match(w.notes.get('R').detail, /bar \[125000, 485000\]/);
  assert.deepEqual(plain(out.changed[0].edits[1]), { before: 'bar [125000, 305000]', after: 'bar [125000, 485000]', why: 'chart' });
  assert.deepEqual(out.notChanged, []);

  const twice = world([
    ['R', null, [], 'Cost is 30.5萬 a month.'],
    ['a', 'R', [], 'Rent is 12.5萬 a month.'],
    ['b', 'R', [], 'Staff cost is 36萬 a month.']
  ], () => ({ ...empty, edits: [edit('R', 'Cost is 30.5萬 a month.', 'Cost is 48.5萬 a month.', ['12.5萬+36萬=48.5萬'])] }));
  twice.notes.get('R').detail += fence('305000, 305000');
  const uncertain = await go(twice);
  assert.match(twice.notes.get('R').detail, /^Cost is 48.5萬 a month\./, 'the text is written');
  assert.match(twice.notes.get('R').detail, /bar \[305000, 305000\]/, 'the chart is left as it is');
  assert.deepEqual(plain(uncertain.notChanged), [{ card: 'R', reason: 'chart' }]);
});

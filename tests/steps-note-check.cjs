'use strict';
// 核對 on its own: from "check this card" to what the user is shown, what the note file has, and how often the AI was asked. The real run, the
// real repository and the real write path; the AI and the web are doubles. The judge below answers from what the test says each page holds.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, core, fixture, obsidian, DEFAULT_SETTINGS } = require('./support.cjs');
const { NoteChecks } = load('experiences/visual-map/note-check-run.ts', { obsidian });
const { AiNoteWriter } = load('experiences/visual-map/ai-note-write.ts');
const { noteUndoStep } = load('experiences/visual-map/note-undo.ts');
const { trustLevel } = load('core/card-trust.ts');
const { noteCheckCalls } = load('core/research-calls.ts');
const { fullyResearched, keepsFullResearch } = load('core/card-depth.ts');

const MAP = 'Agent Workspace/Topics/map-a/Map.md';
const A = 'https://e.org/a', B = 'https://e.org/b', FOUND = 'https://found.org/x';
const forever = signal => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
const plain = value => JSON.parse(JSON.stringify(value));

/**
 * `pages`: address to text. `judge`: what the AI answers for a sentence, { verdict, says?, quotes?: [[address, words]] }; without one: the same when a page has
 * the sentence word for word, else absent. `fixes`: a sentence to its better one. `found`: what the search tool returns.
 */
async function world({ summary = 'Towers.', detail = '', preview, pages = {}, judge = {}, fixes = {}, found = [], names = found, recheck = () => 'same', fail = {}, title = 'Tower', patch = {}, language = 'en' } = {}) {
  const { repo, app, contents } = fixture('en');
  const map = { id: 'map-a', title: 'map-a', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-a');
  await app.vault.create(MAP, core.serializeMap(map));
  const node = await repo.createNote(title, 'gpt-6-luna', map, MAP, 'workspace');
  map.nodes.push(node);
  await repo.saveMap(MAP, map);
  await repo.updateNote(node.path, { summary, detail, ...(preview === undefined ? {} : { previewSection: preview }), ...patch });
  const log = { calls: [], opened: [], failures: [], steps: [] };
  const hooks = {};
  const judged = ({ id, text }, sources) => {
    const key = Object.keys(judge).find(words => text.includes(words));
    const said = key === undefined ? undefined : judge[key];
    if (said) {
      const proofs = (said.quotes ?? []).flatMap(([url, quote]) => { const source = sources.find(item => item.url === url); return source ? [{ source: source.id, quote }] : []; });
      return proofs.length || !said.quotes ? { id, verdict: said.verdict, proofs, year: '', says: said.says ?? '' } : { id, verdict: 'absent', proofs: [], year: '', says: '' };
    }
    const page = sources.find(source => source.text?.includes(text));
    return page ? { id, verdict: 'same', proofs: [{ source: page.id, quote: text }], year: '', says: '' } : { id, verdict: 'absent', proofs: [], year: '', says: '' };
  };
  const aiCalls = {
    run: async (prepared, options, finish) => {
      const { topic } = options, { input } = prepared;
      const kind = topic === 'Note check' ? 'compare' : topic === 'Note check search' ? 'search' : topic.endsWith('recheck') ? 'recheck' : 'fix';
      log.calls.push({ kind, input, options });
      const at = log.calls.filter(call => call.kind === kind).length;
      await hooks[kind]?.(at, options);
      if (fail[kind]?.(at)) throw new Error(`${kind} is down`);
      if (kind === 'search') {
        options.task.onWebSearchEvent({ method: 'item/completed', params: { item: { type: 'webSearch', action: { type: 'search', structured: true, urls: found } } } });
        return finish(JSON.stringify({ pages: names }), {});
      }
      if (kind === 'compare') return finish(JSON.stringify({ facts: input.cited.filter(item => !it.silent?.(item.text)).map(item => judged(item, input.sources)), checks: [], prior: [] }), {});
      if (kind === 'fix') return finish(JSON.stringify({ edits: input.targets.flatMap(({ id, chapter, quote }) => { const key = Object.keys(fixes).find(words => quote.includes(words)); return key ? [{ id, chapter, quote, replacement: fixes[key] }] : []; }) }), {});
      return finish(JSON.stringify({ facts: input.items.map(({ id, text }) => ({ id, verdict: recheck(text) })) }), {});
    }
  };
  const settings = { ...DEFAULT_SETTINGS, language };
  repo.settings = settings;
  const read = path => repo.readNote(path, map);
  const raw = () => contents.get(node.path);
  const checks = new NoteChecks({
    proof: () => ({ aiCalls: () => aiCalls, parseHtml: x => x, timeoutMs: () => 60_000, pageFetch: () => async request => {
      log.opened.push(request.url);
      if (!(request.url in pages)) return { status: 404, url: request.url, headers: { 'content-type': 'text/plain' }, text: '' };
      return { status: 200, url: request.url, headers: { 'content-type': 'text/plain' }, text: pages[request.url] };
    } }),
    repository: () => repo, busy: () => false, model: () => ({ model: 'gpt-6-luna', reasoning: 'low' }), language: () => language,
    writer: () => new AiNoteWriter({ repository: () => repo, mutate: () => async work => { if (it.broken) throw new Error('disk'); return work(); }, clearOtherHistory() {} }),
    plain: () => ({
      read: async path => { if (!contents.has(path)) throw new Error('gone'); return contents.get(path); },
      locked: async path => it.lockedNote === path,
      write: async (path, before, after) => { if (contents.get(path) !== before) return 'edited'; contents.set(path, after); return 'written'; }
    }),
    readRaw: async path => (await repo.readNoteSnapshot(path)).content,
    recordFailure: error => void log.failures.push(error)
  });
  const card = { id: node.id, path: node.path, title, mapId: map.id, mapPath: MAP };
  const how = { origin: null, record: (path, before, after, exact) => log.steps.push(noteUndoStep({ repo, path, before, after, label: 'x', followsAligned: true, exact })) };
  const it = {
    lock: path => { it.lockedNote = path; },
    repo, contents, node, log, hooks, fixes, checks, card, raw, note: () => read(node.path),
    start: rest => checks.start(card, rest),
    count: () => plain(log.calls.reduce((all, { kind }) => ({ ...all, [kind]: (all[kind] ?? 0) + 1 }), {})),
    press: (action, ...states) => checks.press(node.id, checks.of(node.id).items.filter(item => states.includes(item.state) && !item.done).map(item => item.id), action, how),
    undo: async () => { await log.steps.pop().undo(); },
    type: edit => contents.set(node.path, edit(raw())),
    level: async () => trustLevel(await read(node.path))
  };
  return it;
}
const states = check => plain(check.items.map(item => [item.text, item.state]));
const withoutRecord = raw => raw.replace(/^research-(?:checked|unsourced):\n(?:  - .*\n)+/gm, '');
const TOWER = 'The tower was built in 1530 by the guild.', RIGHT = 'The tower was built in 1503 by the guild.';
const wrongYear = { verdict: 'different', says: 'Built in 1503.', quotes: [[A, 'The tower was built in 1503']] };

test('the note stays byte for byte as it was but for its record, also with code, footnotes, links and the user\'s words, and also the second time', async () => {
  const detail = `### Key insights\n\nThe guild met every spring. [a](${A})\n\nI think it is **too** tall.[^1]\n\n\`\`\`js\nconst x  =  1;\n\`\`\`\n\n- one   item\n\n[^1]: my note`;
  const w = await world({ detail, pages: { [A]: 'The guild met every spring.' }, judge: { 'I think': { verdict: 'own' } } });
  w.type(raw => raw.replace('I think', 'My own   line.\n\nI think'));
  const before = w.raw();
  await w.start();
  assert.notEqual(w.raw(), before, 'it has a record');
  assert.equal(withoutRecord(w.raw()), before);
  const once = w.raw();
  await w.start();
  assert.equal(w.raw(), once);
});
test('each sentence is told as what it is, with the words of the page and an address that opens there', async () => {
  const detail = `${TOWER} [a](${A})\n\nThe walls are thick. [a](${A})\n\nIt has nine floors. [a](${A})\n\nThe guild met every spring. [a](${A})\n\nI find it beautiful.`;
  const w = await world({
    detail, pages: { [A]: 'The tower was built in 1503. The guild met every spring. Walls of two metres.', [B]: 'The walls are rather thin.' }, found: [B],
    judge: { 1530: wrongYear, 'walls are thick': { verdict: 'disputed', says: 'One says two metres, one says thin.', quotes: [[A, 'Walls of two metres.'], [B, 'The walls are rather thin.']] }, beautiful: { verdict: 'own' }, 'Towers.': { verdict: 'own' } }
  });
  const check = await w.start();
  assert.deepEqual(states(check).filter(([, state]) => state !== 'own'), [[TOWER, 'different'], ['The walls are thick.', 'unfound'], ['It has nine floors.', 'unfound'], ['The guild met every spring.', 'match']]);
  const [wrong] = check.items.filter(item => item.state === 'different');
  assert.equal(wrong.says, 'Built in 1503.');
  assert.ok(wrong.pages[0].href.startsWith(`${A}#:~:text=`), wrong.pages[0].href);
});
test('pages that disagree: both must have the words, one page is not enough', async () => {
  const detail = `The walls are thick. [a](${A}) [b](${B})`;
  const judge = { 'walls are thick': { verdict: 'disputed', says: 'Thick or thin.', quotes: [[A, 'The walls are thick'], [B, 'The walls are thin']] } };
  const two = await (await world({ summary: 'The walls are thick.', detail, pages: { [A]: 'The walls are thick', [B]: 'The walls are thin' }, judge })).start();
  assert.deepEqual(states(two), [['The walls are thick.', 'disputed']]);
  const one = await (await world({ detail, pages: { [A]: 'The walls are thick', [B]: 'Something else' }, judge })).start();
  assert.notEqual(one.items.find(item => item.text.includes('walls')).state, 'disputed');
});
test('only the addresses of the note and those the search tool gave are opened, never one the AI wrote', async () => {
  const w = await world({ detail: `It has nine floors. [a](${A})`, pages: { [A]: 'Nothing.', [FOUND]: 'It has nine floors.' }, found: [FOUND], names: [FOUND, 'https://evil.org/?q=secret'] });
  const check = await w.start();
  assert.deepEqual([...new Set(w.log.opened)].sort(), [A, FOUND].sort());
  assert.equal(check.items.find(item => item.text.includes('nine')).state, 'match');
  const { task } = w.log.calls.find(call => call.kind === 'search').options;
  assert.deepEqual([task.webSearchOnly, task.webFetch], [true, false]);
});
test('a card without a page is searched for once; what no page has says so, and a page found now holds it at 中', async () => {
  const w = await world({ summary: 'It has nine floors and 40 rooms.', detail: 'It has two doors.', pages: { [FOUND]: 'It has nine floors and 40 rooms.' }, found: [FOUND] });
  assert.equal(await w.level(), 1);
  const check = await w.start();
  assert.deepEqual(w.count(), { search: 1, compare: 1 });
  const [rooms, doors] = check.items;
  assert.deepEqual([rooms.state, rooms.notCited, doors.state, doors.searched], ['match', true, 'unfound', true]);
  assert.equal(await w.level(), 2);
});
test('a page that cannot be opened is not a page that says nothing', async () => {
  const w = await world({ detail: `It has nine floors. [a](${A})` });
  const check = await w.start();
  assert.deepEqual(plain(check.items.filter(item => item.text.includes('nine')).map(({ state, why }) => [state, why])), [['unfound', 'unread']]);
  await w.press('mark', 'unfound');
  assert.match((await w.note()).detail, /source/i);
});

test('a mistake in the summary, the detail and the preview goes with one press and comes back with one undo', async () => {
  const w = await world({ summary: TOWER, detail: `The guild built it in 1530, they say. [a](${A})`, preview: 'Its year is 1530, on the gate.', pages: { [A]: 'The tower was built in 1503 by masons' },
    judge: { 1530: wrongYear }, fixes: { 'The tower': RIGHT, 'The guild built': 'The guild built it in 1503, they say.', 'Its year': 'Its year is 1503, on the gate.' } });
  const before = w.raw();
  const check = await w.start();
  const recorded = w.raw();
  assert.equal(check.items.length, 1, 'one mistake');
  assert.deepEqual(plain(check.items[0].places.map(place => place.part)), [1, 2, 3]);
  assert.equal(await w.level(), 2);
  assert.equal(await w.press('fix', 'different'), 'written');
  assert.doesNotMatch(w.raw(), /1530/);
  assert.match(w.raw(), /The guild built it in 1503, they say\. \[a\]/);
  assert.equal(await w.level(), 3, 'put right: worked out again without the AI');
  assert.equal(w.log.steps.length, 1);
  await w.undo();
  assert.equal(w.raw(), recorded);
  assert.equal(withoutRecord(w.raw()), before);
  await w.checks.refresh(w.node.id);
  assert.equal(w.checks.of(w.node.id).items[0].done, undefined, 'it waits again');
});
test('one place that does not come out right: no button, and nothing is changed', async () => {
  const w = await world({ summary: TOWER, detail: `The guild built it in 1530, they say. [a](${A})`, pages: { [A]: 'The tower was built in 1503 by masons' }, judge: { 1530: wrongYear },
    fixes: { 'The tower': RIGHT, 'The guild built': 'The guild built it in 1503, they say.' }, recheck: text => (text.startsWith('The guild') ? 'different' : 'same') });
  const check = await w.start();
  assert.equal(w.checks.can(check, check.items[0], 'fix'), false);
  const before = w.raw();
  assert.equal(await w.press('fix', 'different'), 'edited');
  assert.equal(w.raw(), before);
});
test('a better sentence that adds a number is not offered', async () => {
  const w = await world({ detail: `${TOWER} [a](${A})`, pages: { [A]: 'The tower was built in 1503' }, judge: { 1530: wrongYear }, fixes: { 'The tower': 'The tower was built in 1503 by 12 guilds.' } });
  const check = await w.start();
  const wrong = check.items.find(item => item.state === 'different');
  assert.equal(w.checks.can(check, wrong, 'fix'), false);
  assert.equal(w.count().recheck, undefined);
});
test('a sentence the user changed meanwhile has no result, the others have; nothing is recorded and no button writes over it', async () => {
  const w = await world({ detail: `${TOWER} [a](${A})\n\nThe guild met every spring. [a](${A})`, pages: { [A]: 'The tower was built in 1503. The guild met every spring.' }, judge: { 1530: wrongYear }, fixes: { 'The tower': RIGHT } });
  w.hooks.fix = () => w.type(raw => raw.replace('built in 1530', 'built, I am sure, in 1531'));
  const check = await w.start();
  assert.deepEqual(plain(check.items.filter(item => item.state !== 'unfound').map(item => [item.state, item.done])), [['different', 'edited'], ['match', null]].map(([a, b]) => [a, b ?? undefined]).map(x => plain(x)));
  assert.doesNotMatch(w.raw(), /research-checked/);
  const before = w.raw();
  assert.equal(await w.checks.press(w.node.id, check.items.filter(item => item.state === 'different').map(item => item.id), 'fix', { origin: null, record() {} }), 'edited');
  assert.equal(w.raw(), before);
});
test('the user\'s own sentence: untouched without a press, gone for good after one, back after one undo', async () => {
  const MINE = 'The lift was added in 1999.';
  const w = await world({ detail: `The guild met every spring. [a](${A})`, pages: { [A]: 'The guild met every spring.' }, patch: { aiDetail: 'result' } });
  w.type(raw => raw.replace('The guild met every spring.', `${MINE}\n\nThe guild met every spring.`));
  await w.start();
  assert.ok(w.raw().includes(MINE));
  const recorded = w.raw();
  const check = w.checks.of(w.node.id);
  const mine = check.items.find(item => item.text === MINE);
  assert.equal(await w.checks.press(w.node.id, [mine.id], 'remove', { origin: null, record: (path, before, after, exact) => w.log.steps.push(noteUndoStep({ repo: w.repo, path, before, after, label: 'x', followsAligned: true, exact })) }), 'written');
  assert.equal(w.raw().includes(MINE), false);
  assert.ok(w.raw().includes('The guild met every spring.'));
  await w.undo();
  assert.equal(w.raw(), recorded);
});
test('six presses, each undone: the text and the level are those of the beginning', async () => {
  const lines = [1, 2, 3, 4, 5, 6].map(i => `Gate ${i} opened in 170${i}.`);
  const w = await world({ summary: 'Gates.', detail: lines.map(line => `${line} [a](${A})`).join('\n\n'), pages: { [A]: 'Nothing here.' }, judge: { 'Gates.': { verdict: 'own' } } });
  await w.start();
  const recorded = w.raw(), level = await w.level();
  for (const line of lines) {
    const item = w.checks.of(w.node.id).items.find(entry => entry.text === line);
    assert.equal(await w.checks.press(w.node.id, [item.id], 'mark', { origin: null, record: (path, before, after, exact) => w.log.steps.push(noteUndoStep({ repo: w.repo, path, before, after, label: 'x', followsAligned: true, exact })) }), 'written');
  }
  while (w.log.steps.length) await w.undo();
  assert.equal(w.raw(), recorded);
  assert.equal(await w.level(), level);
});

test('trust: a card the user wrote, and one that was marked 查不到來源, are no longer 低 when everything is found', async () => {
  const w = await world({ detail: `${RIGHT} [a](${A})`, pages: { [A]: RIGHT }, judge: { 'Towers.': { verdict: 'own' } }, patch: { researchUnsourced: { count: 4 } } });
  assert.equal(await w.level(), 1);
  assert.match(w.raw(), /research-unsourced/);
  await w.start();
  assert.equal(await w.level(), 3);
  assert.doesNotMatch(w.raw(), /research-unsourced/);
});
test('trust: a 高 card without a mistake stays 高, also when its page cannot be opened this time; a mistake takes it down', async () => {
  const high = { patch: { status: 'completed', researchMode: 'research', aiDetail: 'result', researchChecked: true }, judge: { 'Towers.': { verdict: 'own' } } };
  const good = await world({ ...high, detail: `${RIGHT} [a](${A})`, pages: { [A]: RIGHT } });
  if (await good.level() !== 3) assert.fail(`the card of this test begins at ${await good.level()}`);
  await good.start();
  assert.equal(await good.level(), 3);
  const closed = await world({ ...high, detail: `${RIGHT} [a](${A})` });
  await closed.start();
  assert.equal(await closed.level(), 3);
  const bad = await world({ ...high, detail: `${TOWER} [a](${A})`, pages: { [A]: 'The tower was built in 1503' }, judge: { ...high.judge, 1530: wrongYear } });
  await bad.start();
  assert.equal(await bad.level(), 2);
});
test('trust: a check is no full research', async () => {
  const w = await world({ detail: `${RIGHT} [a](${A})`, pages: { [A]: RIGHT } });
  await w.start();
  const note = await w.note();
  assert.deepEqual([!!(fullyResearched ?? (() => false))(note), !!keepsFullResearch(note)], [false, false]);
});
test('a locked card is compared, and neither its words nor its record is written', async () => {
  const w = await world({ detail: `${TOWER} [a](${A})`, pages: { [A]: 'The tower was built in 1503' }, judge: { 1530: wrongYear }, fixes: { 'The tower': RIGHT } });
  w.type(raw => raw.replace('---\n', '---\nai-locked: true\n'));
  const before = w.raw();
  const check = await w.start();
  assert.equal(check.locked, true);
  assert.equal(await w.press('fix', 'different'), 'locked');
  assert.equal(w.raw(), before);
});

test('never more calls than the cap: all steps at once', async () => {
  const many = Array.from({ length: 20 }, (_, i) => `Gate ${i + 1} opened in ${1700 + i}.`);
  const w = await world({ detail: [...many.map(line => `${line} [a](${A})`), `${TOWER} [a](${A})`].join('\n\n'), pages: { [A]: 'The tower was built in 1503', [FOUND]: 'Nothing.' }, found: [FOUND], judge: { 1530: wrongYear }, fixes: { 'The tower': RIGHT } });
  await w.start();
  assert.deepEqual(w.count(), { compare: 4, search: 1, fix: 1, recheck: 1 });
  assert.equal(w.log.calls.length, noteCheckCalls());
});
test('two groups: the second has all the pages too, so it can tell that two of them disagree', async () => {
  const many = Array.from({ length: 20 }, (_, i) => `Gate ${i + 1} opened in ${1700 + i}.`);
  const w = await world({ detail: [...many.map(line => `${line} [a](${A})`), `The walls are thick. [b](${B})`].join('\n\n'), pages: { [A]: `${many.join(' ')} The walls are thin`, [B]: 'The walls are thick' },
    judge: { 'walls are thick': { verdict: 'disputed', says: 'Thick or thin.', quotes: [[A, 'The walls are thin'], [B, 'The walls are thick']] } } });
  const check = await w.start();
  assert.equal(check.items.find(item => item.text.includes('walls')).state, 'disputed');
});
test('one group fails: the other stands, the rest waits, and is done later without asking again about the first', async () => {
  const many = Array.from({ length: 20 }, (_, i) => `Gate ${i + 1} opened in ${1700 + i}.`);
  let down = true;
  const w = await world({ summary: 'Gates.', detail: many.map(line => `${line} [a](${A})`).join('\n\n'), pages: { [A]: many.join(' ') }, judge: { 'Gates.': { verdict: 'own' } }, fail: { compare: at => down && at === 2 } });
  const check = await w.start();
  assert.equal(check.why, 'failed');
  assert.ok(check.items.length > 5 && check.left.length > 5 && check.items.length + check.left.length === 21, `${check.items.length} ${check.left.length}`);
  assert.doesNotMatch(w.raw(), /research-checked/, 'half a check says nothing of the card');
  down = false;
  const left = check.left.map(item => item.text), before = w.log.calls.length;
  const whole = await w.start(true);
  assert.deepEqual([whole.why, whole.left.length, whole.items.length], [undefined, 0, 21]);
  assert.deepEqual(plain(w.log.calls.slice(before).flatMap(call => call.input.cited?.map(item => item.text) ?? [])).sort(), plain(left).sort());
  assert.equal(await w.level(), 3);
  assert.equal(new Set(whole.items.map(item => item.id)).size, 21);
});
test('Stop keeps what was compared; before that it says that nothing was changed', async () => {
  const early = await world({ detail: `${TOWER} [a](${A})`, pages: { [A]: 'x' } });
  early.hooks.compare = (_at, options) => { early.checks.stop(early.node.id); return forever(options.signal); };
  const before = early.raw();
  const none = await early.start();
  assert.deepEqual([none.why, none.items.length, none.left.length > 0], ['stopped', 0, true]);
  assert.equal(early.raw(), before);
  assert.doesNotMatch(early.raw(), /research-checked/);
  const late = await world({ detail: `${TOWER} [a](${A})`, pages: { [A]: 'The tower was built in 1503' }, judge: { 1530: wrongYear } });
  late.hooks.fix = (_at, options) => { late.checks.stop(late.node.id); return forever(options.signal); };
  const some = await late.start();
  assert.deepEqual([some.why, some.items.some(item => item.state === 'different')], ['stopped', true]);
  assert.doesNotMatch(late.raw(), /research-checked/, 'half a check says nothing of the card');
  // 「把剩下的做完」: the sentence is compared once more, and now has its better one.
  late.hooks.fix = undefined;
  Object.assign(late.fixes, { 'The tower': RIGHT });
  const whole = await late.start(true);
  assert.deepEqual([whole.why, whole.items.length, new Set(whole.items.map(item => item.text)).size], [undefined, some.items.length, some.items.length]);
  assert.equal(late.checks.can(whole, whole.items.find(item => item.state === 'different'), 'fix'), true);
  assert.match(late.raw(), /research-checked/);
});
test('Stop while the pages are opened still names what was not compared', async () => {
  const w = await world({ detail: `${TOWER} [a](${A})` });
  w.checks.watch(() => w.checks.stop(w.node.id));
  const check = await w.start();
  assert.deepEqual([check.why, check.items.length], ['stopped', 0]);
  assert.ok(check.left.length > 0);
});
test('more sentences than one check takes: the rest is named and goes on with the button', async () => {
  const many = Array.from({ length: 170 }, (_, i) => `Gate ${i + 1} opened in ${1500 + i}.`);
  const w = await world({ summary: 'Gates.', detail: many.map(line => `${line} [a](${A})`).join('\n\n'), pages: { [A]: many.join(' ') }, judge: { 'Gates.': { verdict: 'own' } } });
  const check = await w.start();
  assert.deepEqual([check.items.length, check.left.length, check.why], [150, 21, undefined]);
  assert.equal(await w.level(), 1);
  const whole = await w.start(true);
  assert.deepEqual([whole.items.length, whole.left.length], [171, 0]);
  assert.equal(await w.level(), 3);
});
test('an old mark is not part of the sentence; found this time, it can be taken away', async () => {
  const w = await world({ detail: `${RIGHT} (no source found) [a](${A})\n\n${RIGHT.replace('tower', 'gate')} [a](${A})`, pages: { [A]: `${RIGHT} ${RIGHT.replace('tower', 'gate')}` } });
  const { translateNote } = load('i18n.ts');
  const mark = translateNote('en', 'note.sentence_unsourced');
  w.type(raw => raw.replace(' (no source found)', '').replace(`${RIGHT} [a](${A})`, `${RIGHT} [a](${A})${mark}`));
  assert.ok(w.raw().includes(mark), w.raw());
  const check = await w.start();
  const old = check.items.find(item => item.marked);
  assert.deepEqual([old.text, old.state], [RIGHT, 'match']);
  assert.equal(await w.checks.press(w.node.id, [old.id], 'unmark', { origin: null, record() {} }), 'written');
  assert.equal(w.raw().includes(mark), false);
});
test('an undo on the map, or the user in the note, changes what is said of the check; its own write says nothing twice', async () => {
  const w = await world({ detail: `${TOWER} [a](${A})`, pages: { [A]: 'The tower was built in 1503 by the guild.' }, judge: { 1530: wrongYear }, fixes: { 1530: RIGHT } });
  await w.start();
  let told = 0;
  w.checks.watch(() => told++);
  assert.deepEqual(plain(w.checks.ofNote(w.node.path)), [w.node.id]);
  assert.deepEqual(plain(w.checks.ofNote('other.md')), []);
  await w.checks.follow(w.node.id);
  assert.equal(told, 0, 'nothing changed');
  await w.press('fix', 'different');
  assert.equal(told, 1);
  await w.checks.follow(w.node.id);
  assert.equal(told, 1, 'its own write');
  await w.undo();
  await w.checks.follow(w.node.id);
  const item = w.checks.of(w.node.id).items.find(entry => entry.state === 'different');
  assert.deepEqual([told, item.done], [2, undefined], 'open again');
});

// ---- what a review of 2026-12-28 found -------------------------------------------------------------------------------
test('stopped while it searched: a sentence nobody searched for waits, it is not called 查不到, and the card gets no record', async () => {
  const w = await world({ detail: `${TOWER} [a](${A})\n\nIt has nine floors. [a](${A})`, pages: { [A]: 'The tower was built in 1503', [FOUND]: 'It has nine floors.' }, found: [FOUND], judge: { 1530: wrongYear, 'Towers.': { verdict: 'own' } } });
  w.hooks.search = (_at, options) => { w.checks.stop(w.node.id); return forever(options.signal); };
  const check = await w.start();
  assert.deepEqual([check.why, check.left.map(item => item.text)].map(plain), ['stopped', ['It has nine floors.']]);
  assert.equal(check.items.some(item => item.state === 'unfound'), false);
  assert.doesNotMatch(w.raw(), /research-checked/);
  w.hooks.search = undefined;
  const whole = await w.start(true);
  assert.deepEqual([whole.why, whole.left.length], [undefined, 0]);
  assert.equal(whole.items.find(item => item.text.includes('nine')).state, 'match');
});
test('a page that could not be read stays one after the search opened another, and so does the mark', async () => {
  const w = await world({ detail: `It has nine floors. [a](${A})`, pages: { [FOUND]: 'Nothing of it.' }, found: [FOUND], judge: { nine: { verdict: 'absent', says: 'It speaks of doors.' } } });
  const check = await w.start();
  const item = check.items.find(entry => entry.text.includes('nine'));
  assert.deepEqual([item.state, item.why, item.searched], ['unfound', 'unread', true]);
  await w.press('mark', 'unfound');
  assert.ok(w.raw().includes(load('i18n.ts').translateNote('en', 'note.sentence_source_unread')), w.raw());
});
test('a sentence the second round gave no answer for waits; it is not said that no page has it', async () => {
  const w = await world({ detail: `It has nine floors. [a](${A})\n\nIt has two doors. [a](${A})`, pages: { [A]: 'Nothing.', [FOUND]: 'Nothing here either.' }, found: [FOUND] });
  let round = 0;
  w.hooks.compare = () => { round++; };
  w.silent = text => round > 1 && text.includes('doors');
  const check = await w.start();
  assert.deepEqual(plain(check.left.map(item => item.text)), ['It has two doors.']);
  assert.equal(check.items.find(item => item.text.includes('nine')).searched, true);
  assert.doesNotMatch(w.raw(), /research-checked/);
});
test('a sentence that was right and that the user changed meanwhile is not called right', async () => {
  const w = await world({ detail: `${TOWER} [a](${A})\n\nThe guild met every spring. [a](${A})`, pages: { [A]: 'The tower was built in 1503. The guild met every spring.' }, judge: { 1530: wrongYear }, fixes: { 'The tower': RIGHT } });
  w.hooks.fix = () => w.type(raw => raw.replace('every spring', 'every summer'));
  const check = await w.start();
  assert.equal(check.items.find(item => item.text.includes('guild met')).done, 'edited');
});
test('a sentence that waited and was changed before the rest was done says so', async () => {
  const w = await world({ detail: `${TOWER} [a](${A})`, pages: { [A]: 'x' } });
  w.hooks.compare = (_at, options) => { w.checks.stop(w.node.id); return forever(options.signal); };
  await w.start();
  w.hooks.compare = undefined;
  w.type(raw => raw.replace('built in 1530', 'built, I am sure, in 1531'));
  const check = await w.start(true);
  assert.deepEqual(plain(check.items.filter(item => item.done).map(item => [item.text, item.done])), [[TOWER, 'edited']]);
  await w.checks.refresh(w.node.id);
  assert.equal(check.items.find(item => item.text === TOWER).done, 'edited');
});
test('trust: a 高 card does not fall for a number whose page, or one page of the card, could not be read; it falls when they all were', async () => {
  const high = { patch: { status: 'completed', researchMode: 'research', aiDetail: 'result', researchChecked: true }, judge: { 'Towers.': { verdict: 'own' } } };
  const level = async (detail, pages) => { const w = await world({ ...high, detail, pages }); assert.equal(await w.level(), 3); await w.start(); return w.level(); };
  assert.equal(await level(`${RIGHT} [a](${A})`, { [A]: 'Nothing.' }), 2);
  assert.equal(await level(`${RIGHT} [a](${A}) [b](${B})`, { [A]: 'Nothing.' }), 3, 'one of its own two pages');
  assert.equal(await level(`${RIGHT}\n\nThe guild met every spring. [a](${A}) [b](${B})`, { [A]: 'The guild met every spring.' }), 3, 'a sentence without a page');
});
test('trust: a page found now holds the card at 中 only for a sentence with a number', async () => {
  const w = await world({ summary: 'The guild met every spring.', detail: 'It has a gate.', pages: { [FOUND]: 'The guild met every spring. It has a gate.' }, found: [FOUND] });
  await w.start();
  assert.equal(await w.level(), 3);
});
test('trust: the old 查不到來源 goes when the last sentence without a source is taken out', async () => {
  const w = await world({ detail: `${RIGHT} [a](${A})\n\nIt has 12 floors. [a](${A})`, pages: { [A]: RIGHT }, judge: { 'Towers.': { verdict: 'own' } }, patch: { researchUnsourced: { count: 4 } } });
  await w.start();
  assert.match(w.raw(), /research-unsourced/);
  assert.equal(await w.press('remove', 'unfound'), 'written');
  assert.equal(await w.level(), 3);
  assert.doesNotMatch(w.raw(), /research-unsourced/);
});
test('trust: a press does not take in a sentence nobody compared', async () => {
  const w = await world({ detail: `${RIGHT} [a](${A})\n\nIt has 12 floors. [a](${A})\n\nIt has 13 gates. [a](${A})`, pages: { [A]: RIGHT }, judge: { 'Towers.': { verdict: 'own' } } });
  const check = await w.start();
  w.type(raw => raw.replace('It has 12 floors.', 'My new line of 1999. It has 12 floors.'));
  const press = part => w.checks.press(w.node.id, [check.items.find(item => item.text.includes(part)).id], 'remove', { origin: null, record() {} });
  assert.equal(await press('floors'), 'written');
  assert.equal(await press('gates'), 'written');
  assert.ok(w.raw().includes('My new line of 1999.'));
  assert.notEqual(await w.level(), 3);
});
test('checked again and stopped at once: the result of the last time can still be opened', async () => {
  const w = await world({ detail: `${TOWER} [a](${A})`, pages: { [A]: 'The tower was built in 1503' }, judge: { 1530: wrongYear } });
  const first = await w.start();
  w.hooks.compare = (_at, options) => { w.checks.stop(w.node.id); return forever(options.signal); };
  const again = await w.start();
  assert.deepEqual([again.why, again.items.length], ['stopped', 0]);
  assert.equal(w.checks.result(w.node.id), first);
  assert.equal(w.checks.look(w.node.id), first);
  assert.equal(await w.press('fix', 'different'), 'edited', 'no better sentence was written, and nothing breaks');
});
test('the new sentence holds the old one: it is changed once, and stays changed', () => {
  const { refreshed } = load('core/note-check.ts');
  const place = { part: 2, raw: 'the tower was built', core: 'the tower was built', fix: 'so the tower was built in 1503' };
  const item = { id: '1', text: 'x', state: 'different', places: [place], pages: [], done: 'changed' };
  const texts = detail => ({ summary: '', detail, preview: '' });
  assert.equal(refreshed([item], texts('so the tower was built in 1503'))[0].done, 'changed');
  assert.equal(refreshed([item], texts('the tower was built'))[0].done, undefined, 'taken back');
});
test('a write that breaks says so and changes nothing, and what the user left alone meanwhile stays left alone', async () => {
  const w = await world({ detail: `${TOWER} [a](${A})\n\nIt has 12 gates. [a](${A})`, pages: { [A]: 'The tower was built in 1503' }, judge: { 1530: wrongYear }, fixes: { 'The tower': RIGHT } });
  const check = await w.start();
  const before = w.raw();
  w.broken = true;
  assert.equal(await w.press('fix', 'different'), 'failed');
  assert.equal(w.raw(), before);
  assert.equal(w.log.failures.length, 1);
  w.broken = false;
  const pressing = w.press('fix', 'different');
  w.checks.keep(w.node.id, [check.items.find(item => item.text.includes('gates')).id]);
  assert.equal(await pressing, 'written');
  assert.deepEqual(plain(w.checks.of(w.node.id).items.filter(item => item.done).map(item => item.done)).sort(), ['changed', 'kept']);
});
test('the note is away for a moment: it says so, and forgets it when the note is back; why it stopped stays', async () => {
  const w = await world({ detail: `${TOWER} [a](${A})`, pages: { [A]: 'The tower was built in 1503' }, judge: { 1530: wrongYear } });
  await w.start();
  const real = w.repo.readNote;
  w.repo.readNote = async () => { throw new Error('ENOENT'); };
  assert.equal((await w.checks.refresh(w.node.id)).gone, true);
  const left = await w.start();
  assert.deepEqual([left.gone, left.items.length], [true, 0]);
  w.repo.readNote = real;
  assert.equal((await w.checks.refresh(w.node.id)).gone, undefined);
});
test('what an exported note says of the check is what the card shows', async () => {
  const { proofOf } = load('core/note-export/author.ts');
  const good = await world({ detail: `${RIGHT} [a](${A})`, pages: { [A]: RIGHT }, judge: { 'Towers.': { verdict: 'own' } } });
  await good.start();
  assert.deepEqual([await good.level(), proofOf(await good.note(), 'user', false)], [3, 'matched']);
  const part = await world({ detail: `${TOWER} [a](${A})`, pages: { [A]: 'The tower was built in 1503' }, judge: { 1530: wrongYear } });
  await part.start();
  assert.deepEqual([await part.level(), proofOf(await part.note(), 'user', false)], [2, 'part']);
});
test('stopped while it wrote the better sentences: the rest takes up every place of a mistake, also in other words', async () => {
  const w = await world({ summary: TOWER, detail: `The guild built it in 1530, they say. [a](${A})`, preview: 'Its year is 1530, on the gate.', pages: { [A]: 'The tower was built in 1503 by masons' },
    judge: { 1530: wrongYear }, fixes: { 'The tower': RIGHT, 'The guild built': 'The guild built it in 1503, they say.', 'Its year': 'Its year is 1503, on the gate.' } });
  w.hooks.fix = (_at, options) => { w.checks.stop(w.node.id); return forever(options.signal); };
  const some = await w.start();
  assert.equal(some.items[0].places.length, 3);
  w.hooks.fix = undefined;
  const whole = await w.start(true);
  assert.deepEqual([whole.items.length, whole.items[0].places.length, whole.left.length], [1, 3, 0]);
  assert.equal(await w.press('fix', 'different'), 'written');
  assert.doesNotMatch(w.raw(), /1530/);
});
test('stopped, one place of a mistake changed by hand, then the rest: the place that is gone says so', async () => {
  const w = await world({ summary: TOWER, detail: `The guild built it in 1530, they say. [a](${A})`, pages: { [A]: 'The tower was built in 1503 by masons' }, judge: { 1530: wrongYear }, fixes: { 'The tower': RIGHT, 'The guild built': 'The guild built it in 1503, they say.' } });
  w.hooks.fix = (_at, options) => { w.checks.stop(w.node.id); return forever(options.signal); };
  await w.start();
  w.hooks.fix = undefined;
  w.type(raw => raw.replace('The guild built it in 1530, they say.', 'I say it was the guild.'));
  const whole = await w.start(true);
  assert.deepEqual(plain(whole.items.map(item => [item.text, item.done ?? 'open'])), [['The guild built it in 1530, they say.', 'edited'], [TOWER, 'open']]);
});
test('a sentence without a page of its own, on a card with a page nobody could read, is not called 查不到 either', async () => {
  const w = await world({ detail: `It has nine floors.\n\nThe guild met every spring. [a](${A})`, pages: {} });
  const check = await w.start();
  const item = check.items.find(entry => entry.text.includes('nine'));
  assert.equal(item.why, 'card_unread');
  await w.checks.press(w.node.id, [item.id], 'mark', { origin: null, record() {} });
  assert.ok(w.raw().includes(`It has nine floors.${load('i18n.ts').translateNote('en', 'note.sentence_source_unread')}`), w.raw());
});
test('pages are said to disagree but only one has the words: what the AI says of both is not shown', async () => {
  const w = await world({ detail: `The walls are thick. [a](${A})`, pages: { [A]: 'The walls are thick' }, judge: { 'walls are thick': { verdict: 'disputed', says: 'Thick or thin.', quotes: [[A, 'The walls are thick']] } } });
  const item = (await w.start()).items.find(entry => entry.text.includes('walls'));
  assert.deepEqual([item.state, item.says, item.pages.length], ['unfound', undefined, 0]);
});
test('twice stopped at once, the second time in the rest: the result before both can still be opened', async () => {
  const w = await world({ detail: `${TOWER} [a](${A})`, pages: { [A]: 'The tower was built in 1503' }, judge: { 1530: wrongYear } });
  const first = await w.start();
  w.hooks.compare = (_at, options) => { w.checks.stop(w.node.id); return forever(options.signal); };
  await w.start();
  await w.start(true);
  assert.equal(w.checks.result(w.node.id), first);
});

// ---- only the sentences the user selected ----------------------------------------------------------------------------------------------------
const GUILD = 'The guild met every spring.';
/** Checks what is selected; the text around it is taken from the note's file unless given. */
const pickOf = (w, text, card = w.card) => {
  const all = w.contents.get(card.path), at = all.indexOf(text);
  assert.ok(at >= 0, text);
  return { before: all.slice(0, at), text, after: all.slice(at + text.length) };
};
const checkPicked = async (w, text, card = w.card) => w.checks.start(card, false, await w.checks.keysOf(card, pickOf(w, text, card)));
const asked = w => plain(w.log.calls.filter(call => call.kind === 'compare').flatMap(call => call.input.cited.map(item => item.text)));

test('half a sentence is selected: the whole one is checked, the others are neither asked about nor named as left, and the trust level stays', async () => {
  const w = await world({ detail: `${TOWER} [a](${A})\n\n${GUILD} [a](${A})\n\nIt has two doors.`, pages: { [A]: `The tower was built in 1503. ${GUILD}` }, judge: { 1530: wrongYear } });
  const before = w.raw(), level = await w.level();
  const check = await checkPicked(w, 'built in 15');
  assert.deepEqual([states(check), plain(check.left), check.part], [[[TOWER, 'different']], [], true]);
  assert.deepEqual([asked(w), w.raw(), await w.level()], [[TOWER], before, level], 'and the note has no record of it');
});
test('a press on a picked sentence changes that sentence, says nothing of the whole card, and goes with one undo', async () => {
  const w = await world({ detail: `${TOWER} [a](${A})\n\n${GUILD}`, pages: { [A]: 'The tower was built in 1503.' }, judge: { 1530: wrongYear }, fixes: { 1530: RIGHT } });
  const before = w.raw();
  await checkPicked(w, '1530');
  assert.equal(await w.press('fix', 'different'), 'written');
  assert.match(w.raw(), /1503/);
  assert.doesNotMatch(w.raw(), /research-checked/);
  await w.undo();
  assert.equal(withoutRecord(w.raw()), before);
});
test('trust: a press on a picked sentence leaves a 高 card at 高, and seven of them undone lead back to the beginning', async () => {
  const lines = [1, 2, 3, 4, 5, 6, 7].map(i => `Gate ${i} opened in 170${i}.`);
  const w = await world({ patch: { status: 'completed', researchMode: 'research', aiDetail: 'result', researchChecked: true }, summary: 'Gates.', detail: lines.map(line => `${line} [a](${A})`).join('\n\n'), pages: { [A]: lines.map(line => line.replace('170', '180')).join(' ') }, judge: Object.fromEntries(lines.map((line, i) => [line, { verdict: 'different', says: `180${i + 1}`, quotes: [[A, line.replace('170', '180')]] }])), fixes: Object.fromEntries(lines.map(line => [line, line.replace('170', '180')])) });
  const before = w.raw();
  assert.equal(await w.level(), 3);
  for (const line of lines) {
    await checkPicked(w, line);
    assert.equal(await w.press('fix', 'different'), 'written');
    assert.equal(await w.level(), 3);
  }
  while (w.log.steps.length) await w.undo();
  assert.equal(await w.level(), 3);
  assert.equal(withoutRecord(w.raw()), withoutRecord(before));
});
test('a selection over the end of one sentence and the start of the next takes both; one letter too many does not', async () => {
  const w = await world({ detail: `${TOWER} ${GUILD} It has two doors.` });
  const keys = async text => (await w.checks.keysOf(w.card, pickOf(w, text))).length;
  assert.deepEqual([await keys('the guild. The guild'), await keys('1530 by the guild. T'), await keys('. ')], [2, 1, 0]);
});
test('the same few words stand in two sentences: the one that was selected is checked, not the first', async () => {
  const w = await world({ detail: 'The north tower has nine floors.\n\nThe south tower has nine floors.' });
  const all = w.raw(), at = all.lastIndexOf('nine floors');
  const keys = await w.checks.keysOf(w.card, { before: all.slice(0, at), text: 'nine floors', after: all.slice(at + 11) });
  const check = await w.checks.start(w.card, false, keys);
  assert.deepEqual(plain(check.items.map(item => item.text)), ['The south tower has nine floors.']);
});
test('what is selected on the screen has no marks of the note: bold words, a link and a list still lead to the sentence', async () => {
  const w = await world({ detail: `- The **tower** of [[Notes/Rome|Rome]] was built by [the guild](${A}).\n- ${GUILD}` });
  const keys = await w.checks.keysOf(w.card, { before: '•The ', text: 'tower of Rome was built', after: ' by the guild.' + GUILD });
  assert.equal(keys.length, 1);
  assert.deepEqual(plain(await w.checks.keysOf(w.card, { before: '', text: 'words of another note', after: '' })), []);
});
test('picked in a card that was checked before: these are said anew, the others stay, and the level the full check gave stays', async () => {
  const w = await world({ detail: `${TOWER} [a](${A})\n\n${GUILD} [a](${A})`, pages: { [A]: `The tower was built in 1503. ${GUILD}` }, judge: { 1530: wrongYear, 'Towers.': { verdict: 'own' } } });
  const whole = states(await w.start());
  const level = await w.level(), before = w.raw();
  w.log.calls.length = 0;
  const check = await checkPicked(w, 'met every');
  assert.deepEqual([[...states(check)].sort(), check.part ?? false, asked(w)], [[...whole].sort(), false, [GUILD]]);
  assert.deepEqual([await w.level(), w.raw()], [level, before]);
});
test('picked and stopped at once: the result there was can still be opened', async () => {
  const w = await world({ detail: `${TOWER} [a](${A})\n\n${GUILD} [a](${A})`, pages: { [A]: `The tower was built in 1503. ${GUILD}` }, judge: { 1530: wrongYear } });
  const whole = states(await w.start());
  w.hooks.compare = (_at, { signal }) => { w.checks.stop(w.node.id); return forever(signal); };
  const check = await checkPicked(w, 'met every');
  assert.equal(check.why, 'stopped');
  assert.deepEqual(states(w.checks.look(w.node.id)), whole);
});

test('one sentence, then another, then the first again: a press on one of them leaves the other word for word', async () => {
  const other = 'The gate was built in 1530 too.';
  const w = await world({ detail: `${TOWER} [a](${A})\n\n${other} [a](${A})\n\n${GUILD}`, pages: { [A]: 'The tower was built in 1503. The gate was built in 1503.' }, judge: { 1530: wrongYear }, fixes: { 'The tower': RIGHT, 'The gate': 'The gate was built in 1503 too.' } });
  for (const words of ['tower was', 'gate was', 'tower was']) await checkPicked(w, words);
  const { items } = w.checks.of(w.node.id);
  assert.deepEqual([items.length, new Set(items.map(item => item.id)).size], [2, 2]);
  const press = items.find(item => item.text === other);
  assert.equal(await w.checks.press(w.node.id, [press.id], 'fix', { origin: null, record() {} }), 'written');
  assert.ok(w.raw().includes(TOWER) && !w.raw().includes(other), w.raw());
});
test('a whole check that stopped, some sentences picked, then the rest: it is a whole check again and the level follows', async () => {
  const w = await world({ detail: `${TOWER} [a](${A})\n\n${GUILD} [a](${A})`, pages: { [A]: `The tower was built in 1503. ${GUILD} Towers.` }, judge: { 1530: wrongYear } });
  w.hooks.fix = () => { throw new Error('down'); };
  await w.start();
  assert.ok(w.checks.of(w.node.id).why);
  w.hooks.fix = undefined;
  await checkPicked(w, 'met every');
  await w.start(true);
  const check = w.checks.of(w.node.id);
  assert.deepEqual([check.picked ?? false, check.left.length], [false, 0]);
});

// ---- a note that is no card ------------------------------------------------------------------------------------------------------------------
const NOTE = { id: 'note:Notes/Rome.md', path: 'Notes/Rome.md', title: 'Rome', mapId: '', mapPath: 'Notes/Rome.md', plain: true };
const noteWorld = async text => {
  const w = await world({ pages: { [A]: 'The tower was built in 1503.' }, judge: { 1530: wrongYear }, fixes: { 1530: RIGHT } });
  w.contents.set(NOTE.path, text);
  const steps = [];
  const press = async () => w.checks.press(NOTE.id, w.checks.of(NOTE.id).items.map(item => item.id), 'fix', { origin: null, record() { throw new Error('no card'); }, recordPlain: (...step) => steps.push(step) });
  return { ...w, steps, pressNote: press };
};
test('a note that is no card: only the sentence the user pressed changes; properties, line ends of both kinds and the space at the end stay byte for byte', async () => {
  const text = `---\r\ntags:  [a,  b]\r\ncreated: 1530\r\n---\r\n# Rome\r\n\r\n${TOWER} [a](${A})\n\nMy   own line.  \r\n\r\n`;
  const w = await noteWorld(text);
  const check = await checkPicked(w, 'by the guild', NOTE);
  assert.deepEqual([states(check), w.contents.get(NOTE.path) === text], [[[TOWER, 'different']], true]);
  assert.equal(await w.pressNote(), 'written');
  assert.equal(w.contents.get(NOTE.path), text.replace(TOWER, RIGHT));
  assert.deepEqual(plain(w.steps), [[NOTE.path, text, text.replace(TOWER, RIGHT)]]);
});
test('a note that is no card, changed or deleted meanwhile: nothing is written over it and the reason is there', async () => {
  const w = await noteWorld(`${TOWER} [a](${A})\n`);
  await checkPicked(w, '1530', NOTE);
  w.contents.set(NOTE.path, 'All new.\n');
  assert.equal(await w.pressNote(), 'edited');
  assert.deepEqual([w.contents.get(NOTE.path), w.steps.length], ['All new.\n', 0]);
  w.contents.delete(NOTE.path);
  assert.equal(await w.pressNote(), 'failed');
  assert.equal(w.checks.of(NOTE.id).gone, true);
});
test('a note that is no card: a fix that would change code of the user\'s own is not made, and the reason is that code', async () => {
  const mine = 'The tower of `= this.town` was built in 1530 by the guild.', text = `${mine} [a](${A})\n`;
  const w = await world({ pages: { [A]: 'The tower was built in 1503.' }, judge: { 1530: wrongYear }, fixes: { 1530: mine.replace('this.town', 'this.city').replace('1530', '1503') } });
  w.contents.set(NOTE.path, text);
  const check = await checkPicked(w, 'by the guild', NOTE), ids = check.items.map(item => item.id);
  assert.equal(await w.checks.press(NOTE.id, ids, 'fix', { origin: null, record() {} }), 'code');
  assert.equal(w.contents.get(NOTE.path), text);
});
test('a note locked against AI is compared, and a press writes nothing', async () => {
  const text = `${TOWER} [a](${A})\n`, w = await noteWorld(text);
  await checkPicked(w, '1530', NOTE);
  w.lock(NOTE.path);
  assert.equal(await w.pressNote(), 'locked');
  assert.equal(w.contents.get(NOTE.path), text);
  assert.equal((await w.checks.refresh(NOTE.id)).locked, true);
});
test('a selection that begins inside a link still finds its sentence', async () => {
  const w = await world({ detail: `The [old tower](${A}) has nine floors. ${GUILD}` });
  const all = w.raw(), at = all.indexOf('tower](');
  assert.equal((await w.checks.keysOf(w.card, { before: all.slice(0, at), text: all.slice(at, all.indexOf(' has nine')), after: all.slice(all.indexOf(' has nine')) })).length, 1);
});

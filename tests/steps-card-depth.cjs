// 疊紙: how much there is to read in a card (core/card-depth.ts), and what a research leaves on the map (just-done.ts). No AI call.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');
const dom = require('./support-dom.cjs');

const { cardDepth, integratedDepth, keepsFullResearch, readDepthMark } = load('core/card-depth.ts');
const depth = (detail, extra = {}) => cardDepth({ detail, ...extra });

test('no text, or a template nobody filled in, is the lowest level whatever the marks say', () => {
  assert.equal(cardDepth(undefined), 0);
  assert.equal(depth(''), 0);
  assert.equal(depth('## 重點\n\n### 做法\n', { researchDepthMark: 'full' }), 0);
});

test('a card written since the mark exists says it itself', () => {
  assert.equal(depth('x', { researchDepthMark: 'quick', researchChecked: ['h'] }), 1);
  assert.equal(depth('x', { researchDepthMark: 'full', researchOverview: true }), 2);
  assert.deepEqual({ ...readDepthMark({ 'researched-as': 'full' }) }, { researchDepthMark: 'full' });
  assert.deepEqual({ ...readDepthMark({ 'researched-as': 'odd', 'research-depth': 'deep' }) }, {}, 'an unknown value and the old key say nothing');
});

test('an older card: quick by its mark, full by its proofread or by the day it was looked up, anything else in the middle', () => {
  assert.equal(depth('x', { researchOverview: true, researchRetrievedAt: '2026-12-20T00:00:00Z' }), 1);
  assert.equal(depth('x', { researchChecked: ['h'] }), 2);
  assert.equal(depth('x', { researchUnsourced: ['h'] }), 2);
  assert.equal(depth('x', { researchRetrievedAt: '2026-12-16T00:00:00Z' }), 2);
  assert.equal(depth('x', { researchRetrievedAt: '2026-12-14T23:59:00Z' }), 1, 'before quick ones were marked: cannot be told');
  assert.equal(depth('x', { researchRetrievedAt: '2026-12-16T00:00:00Z', webBasis: 'children' }), 1, 'put together from other cards');
  assert.equal(depth('typed by hand'), 1);
});

test('a card put together from the ones below: full in a full research, else as deep as it was', () => {
  assert.equal(integratedDepth({ detail: '' }, true), 'full');
  assert.equal(integratedDepth({ detail: '' }, false), 'quick');
  assert.equal(integratedDepth({ detail: 'x', researchDepthMark: 'full' }, false), 'full');
});

const { JustDone, RunLeftModal } = load('experiences/visual-map/just-done.ts', { obsidian: { ...obsidian, Modal: dom.makeModal() } });
const nodes = [{ id: 'r', parentId: null }, { id: 'a', parentId: 'r' }, { id: 'b', parentId: 'a' }];
const notes = new Map(nodes.map(({ id }) => [id, { status: 'completed' }]));
const plugin = () => {
  const kept = new Map();
  return { kept, app: { loadLocalStorage: key => kept.get(key) ?? null, saveLocalStorage: (key, data) => void (data === null ? kept.delete(key) : kept.set(key, JSON.parse(JSON.stringify(data)))) } };
};
const left = store => store.left('m', nodes, []).map(item => `${item.kind}:${item.id}`).join();

test('only a full research keeps a quick one away: an integration of quick cards does not count as one', () => {
  assert.equal(keepsFullResearch({ status: 'completed', researchOverview: false, researchDepthMark: 'quick' }), false);
  assert.equal(keepsFullResearch({ status: 'completed', researchDepthMark: 'full' }), true);
  assert.equal(keepsFullResearch({ status: 'completed' }), true, 'an older note cannot be told: its text stays');
  assert.equal(keepsFullResearch({ status: 'completed', researchOverview: true, researchDepthMark: 'quick' }), false);
  assert.equal(keepsFullResearch({ status: 'idea' }), false);
});

test('a quick research that did not come out is known as one, also after closing Obsidian; until it is written or a full one starts', () => {
  const host = plugin(), store = new JustDone(host);
  store.begin('m', { depth: 'quick', ids: ['a', 'b'] });
  store.failed('m', 'a', 'Network');
  store.written('m', 'b');
  store.sawList('m');
  const later = new JustDone(host);
  assert.deepEqual([later.wasQuick('m', 'a'), later.wasQuick('m', 'b')], [true, false]);
  later.begin('m', { depth: 'full', ids: ['a'] });
  assert.equal(later.wasQuick('m', 'a'), false);
});

test('a card edited while it was researched, and a text an integration replaced, say so with the next step', () => {
  const host = plugin(), store = new JustDone(host), calls = [];
  store.skipped('m', 'b', 'changed');
  store.backedUp('A.md', 'Backups/a.md');
  store.textReplaced('m', 'a', 'A.md');
  const modal = new RunLeftModal({}, new JustDone(host).left('m', nodes, []), {
    titleOf: id => id, show() {}, openBackup: path => calls.push(path), sawUnsure() {}, again: id => calls.push(id), proofread: null, retry() {}, seen() {}, quiet() {}
  });
  modal.open();
  const rows = modal.contentEl.querySelectorAll('.vam-trust-left-row');
  assert.equal(rows[0].children[1].text, 'The text inside was replaced. The original is kept.');
  dom.button(rows[0], 'Open the earlier version').click();
  dom.button(rows[1], 'Research again').click();
  assert.deepEqual(calls, ['Backups/a.md', 'b']);
});

test('the marks survive closing Obsidian; a click takes one, ✕ all, and ✕ leaves the list', () => {
  const host = plugin();
  const first = new JustDone(host);
  first.begin('m'); first.written('m', 'r'); first.written('m', 'a'); first.failed('m', 'b', 'why');
  const store = new JustDone(host);
  assert.equal(store.cards('m', nodes, notes).join(), 'r,a');
  store.see('m', 'r');
  assert.equal(store.cards('m', nodes, notes).join(), 'a');
  store.seeAll('m');
  assert.equal(store.cards('m', nodes, notes).join(), '');
  assert.equal(left(store), 'failed:b');
  store.sawList('m');
  assert.equal(left(store), '');
  assert.equal(host.kept.size, 0, 'nothing is left on the device');
});

test('the cards a research was closed on are kept to be finished; one that came out, was undone by a stop or left the map is not', () => {
  const host = plugin();
  const first = new JustDone(host);
  const rest = store => { const kept = store.restOf('m', nodes); return kept ? `${kept.depth}:${kept.ids}` : ''; };
  first.begin('m', { depth: 'quick', ids: ['r', 'a', 'b', 'deleted'] });
  first.written('m', 'r');
  // Obsidian closes: what the cut-off run still reports about its cards is not kept.
  first.close(); first.failed('m', 'a', 'aborted'); first.dropRest('m');
  const second = new JustDone(host);
  assert.equal(rest(second), 'quick:a,b');
  assert.equal(left(second), '', 'the cut-off cards are not told as failed');
  second.failed('m', 'a', 'why');
  assert.equal(rest(second), 'quick:b', 'a card that failed is listed as failed, not twice');
  second.dropRest('m');
  assert.equal(rest(second), '', 'the user stopped it, or it ended');
  second.begin('m', { depth: 'full', ids: ['a'] }); second.begin('m');
  assert.equal(rest(second), '', 'a new research replaces it');
});

test('a merged or integrated card is marked alone, with the step that takes it back; that undo takes the mark too', () => {
  const store = new JustDone(plugin());
  store.begin('m'); store.written('m', 'r');
  const step = {}, later = {};
  store.made('m', 'a', step);
  assert.equal(store.cards('m', nodes, notes).join(), 'a');
  assert.equal(store.stepOf('m'), step);
  store.undone('m', later);
  assert.equal(store.stepOf('m'), step, 'another step says nothing about it');
  store.undone('m', step);
  assert.equal(store.cards('m', nodes, notes).join(), ''); assert.equal(store.stepOf('m'), undefined);
});

test('an undone research takes the mark of its card along, a redo brings it back; a card that was looked at stays unmarked', () => {
  const store = new JustDone(plugin()), step = {}, seen = {}; const cards = () => store.cards('m', nodes, notes).join();
  store.begin('m'); store.written('m', 'a', step); store.written('m', 'b', seen); store.see('m', 'b'); assert.equal(cards(), 'a');
  store.undone('m', seen); store.redone('m', seen); assert.equal(cards(), 'a');
  store.undone('m', step); assert.equal(cards(), ''); store.redone('m', step); assert.equal(cards(), 'a'); store.redone('m', {}); assert.equal(cards(), 'a');
  store.see('m', 'a'); const early = {}; store.written('m', 'a', early, true); assert.equal(cards(), '', 'undone before the card ended'); store.redone('m', early); assert.equal(cards(), 'a');
});

test('a replaced summary comes first and stays through a new research and a look at the list, until its row is used or all are put away', () => {
  const store = new JustDone(plugin());
  store.failed('m', 'a'); store.backedUp('b.md', 'Backups/b.md'); store.unsure('m', 'b', 'b.md');
  assert.equal(left(store), 'unsure:b,failed:a');
  assert.equal(store.left('m', nodes, [])[0].backup, 'Backups/b.md');
  store.sawList('m'); store.begin('m');
  assert.equal(left(store), 'unsure:b');
  store.sawUnsure('m', 'b');
  assert.equal(left(store), '');
});

test('an undone card, a deleted card and a skip the user can do nothing about are not shown', () => {
  const store = new JustDone(plugin());
  store.written('m', 'a'); store.written('m', 'gone'); store.skipped('m', 'b', 'busy'); store.failed('m', 'gone');
  assert.equal(store.cards('m', nodes, new Map([...notes, ['a', { status: 'idea' }]])).join(), '');
  assert.equal(left(store), '');
});

test('a written chapter of a book is shown though its note is still an "idea"', () => {
  const store = new JustDone(plugin()), step = {};
  const chapter = new Map([...notes, ['a', { status: 'idea', pipelineStage: 'checked' }]]);
  store.made('m', 'a', step);
  assert.equal(store.cards('m', nodes, chapter).join(), 'a');
  store.undone('m', step);
  assert.equal(store.cards('m', nodes, chapter).join(), '');
});

test('a card in a folded branch lights the nearest card that is drawn', () => {
  const store = new JustDone(plugin());
  store.written('m', 'b');
  const card = dom.element('div');
  card.querySelector = () => null;
  store.paint('m', nodes, notes, new Map([['r', card]]));
  assert.ok(card.hasClass('is-just-done'));
  assert.equal(card.children[0].cls, 'vam-done-glow');
});

test('a research that started nothing leaves each card that held it back, or that nothing began', () => {
  const store = new JustDone(plugin());
  store.notStarted('m', new Map([['a', 'locked'], ['b', 'busy'], ['r', 'researched']]));
  assert.equal(left(store), 'locked:a,busy:b');
  store.begin('m'); store.notStarted('m', new Map([['r', 'researched']])); store.crossLeft('m');
  assert.equal(left(store), 'not-started:,cross:');
});

test('「N 件要看」: a failed card and an unfinished comparison have their own button, and nothing starts before its window', () => {
  const calls = [];
  const items = [{ kind: 'unsure', id: 'r', backup: 'Backups/r.md' }, { kind: 'unsure', id: 'x' }, { kind: 'failed', id: 'a', why: 'Network' }, { kind: 'cross', id: '' }];
  const open = proofread => {
    const modal = new RunLeftModal({}, items, {
      titleOf: id => id, show: id => calls.push(`show ${id}`), openBackup: path => calls.push(`backup ${path}`), sawUnsure: id => calls.push(`saw ${id}`),
      again: id => calls.push(`again ${id}`), report: why => calls.push(`report ${why}`), proofread, retry() {}, seen: () => calls.push('closed'), quiet() {}
    });
    modal.open();
    return modal.contentEl;
  };
  const rows = open(() => calls.push('proofread')).querySelectorAll('.vam-trust-left-row');
  assert.deepEqual(rows.map(row => row.children.slice(row.children[0].tag === 'button' ? 1 : 0).map(el => el.text)), [
    ['The summary was replaced with a new one. The old one is kept.', 'Open the earlier version'],
    ['The summary was replaced with a new one.'],
    ['Network', 'Research again', 'Report this problem'],
    ['These cards were not all compared with each other, so they may disagree.', 'Proofread all']
  ]);
  dom.button(rows[2], 'Report this problem').click();
  assert.deepEqual(calls.splice(0), ['report Network'], 'the list stays open: the other cards are still to be looked at');
  dom.button(rows[2], 'Research again').click(); dom.button(rows[3], 'Proofread all').click();
  assert.deepEqual(calls, ['again a', 'proofread']);
  assert.equal(dom.button(open(null), 'Proofread all'), undefined, 'not offered where the trees get no areas');
});

test('cards without anything from the web: the reason and the button stand there once for all of them; the button takes them all', () => {
  const calls = [], many = Array.from({ length: 11 }, (_, i) => ({ kind: 'no-web', id: `n${i}` }));
  const modal = new RunLeftModal({}, [...many, { kind: 'locked', id: 'a' }], {
    titleOf: id => id, show: id => calls.push(`show ${id}`), openBackup() {}, sawUnsure() {}, again() {}, lookUp: ids => calls.push(`again ${ids.join()}`), proofread: null, retry() {}, seen: went => calls.push(`seen ${went}`), quiet() {}
  });
  modal.open();
  const rows = modal.contentEl.querySelectorAll('.vam-trust-left-row');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].children.length, 13, 'eleven names, one reason, one button');
  assert.match(rows[0].children[0].text, /^Nothing was found on the web/);
  rows[0].children[5].click();
  assert.deepEqual(calls.splice(0), ['seen n3', 'show n3']);
  const again = new RunLeftModal({}, many, modal.actions); again.open();
  again.contentEl.querySelectorAll('.vam-trust-left-row')[0].children[1].click();
  // Its window may be cancelled: the list is not put away by it.
  assert.deepEqual(calls, [`again ${many.map(item => item.id).join()}`]);
});

test('"nothing from the web" outlives the card coming out, and goes when the card is looked up or the list is closed', () => {
  const store = new JustDone(plugin());
  store.searched('m', 'a', false); store.written('m', 'a'); store.searched('m', 'b', false);
  assert.equal(left(store), 'no-web:a,no-web:b');
  store.searched('m', 'a', true);
  assert.equal(left(store), 'no-web:b');
  store.sawList('m', 'x'); assert.equal(left(store), 'no-web:b', 'pressing one name in the list keeps the others');
  store.sawList('m', 'b'); assert.equal(left(store), '');
  store.searched('m', 'b', false); store.begin('m', { depth: 'quick', ids: ['a', 'b'] }); assert.equal(left(store), 'no-web:b', 'a run stopped at once wrote nothing: it still holds');
  store.searched('m', 'b', true); assert.equal(left(store), '');
  store.searched('m', 'b', false); store.skipped('m', 'a', 'locked'); store.sawList('m', undefined, new Set(['no-web']));
  assert.equal(left(store), 'locked:a', 'a list that showed one kind puts only that away');
});

test('what a research says of its text: each thing once with all its cards; the two that say what it rests on are to be looked at, the older lines are not', () => {
  const store = new JustDone(plugin()), kinds = () => store.left('m', nodes, []);
  for (const id of ['a', 'b']) { store.searched('m', id, false); store.lookedAt('m', id, false, { summary: 'old', detail: '' }); store.putBack('m', id, id === 'a' ? 2 : 3); store.written('m', id); }
  store.failed('m', 'a', 'Network');
  assert.equal(left(store), 'kept:a,kept:b,failed:a,no-web:a,no-web:b,no-picture:a,no-picture:b', 'none of them takes the place of another');
  const open = items => { const modal = new RunLeftModal({}, items, { titleOf: id => id, show() {}, openBackup() {}, sawUnsure() {}, again() {}, lookUp() {}, proofread: null, retry() {}, seen() {}, quiet() {} }); modal.open(); return modal; };
  const grey = open(kinds().filter(item => item.kind === 'kept'));
  assert.match(grey.titleEl.textContent, /^2 with new text/);
  const row = grey.contentEl.querySelectorAll('.vam-trust-left-row');
  assert.equal(row.length, 1);
  assert.match(row[0].children[0].text, /dropped 5 old numbers/, 'one number for all of them');
  const orange = open(kinds().filter(item => item.kind === 'no-picture')).contentEl.querySelectorAll('.vam-trust-left-row');
  assert.equal(orange.length, 1);
  assert.match(orange[0].children[0].text, /did not look at the picture/);
  assert.equal(orange[0].children.length, 3, 'no button: researching again would not look at it either');
  assert.match(open(kinds().filter(item => item.kind !== 'kept')).titleEl.textContent, /^2 to look at/, 'two cards, five reasons');
  store.sawList('m'); assert.equal(left(store), 'kept:a,kept:b', 'the grey ones have their own way out');
  store.dropReplaced('m', new Set(['no-web'])); assert.equal(left(store), 'kept:a,kept:b', 'not shown there, so not put away there');
  store.begin('m', { depth: 'quick', ids: ['a'] }); store.putBack('m', 'a', 0); assert.equal(left(store), 'kept:a,kept:b', 'the note itself says whether they still stand there');
  store.dropReplaced('m'); assert.equal(left(store), '');
});

test('a card on a picture stays one to finish until it is through; an integration of it says nothing of the picture any more', () => {
  const store = new JustDone(plugin());
  store.begin('m', { depth: 'quick', ids: ['a', 'b'] });
  store.lookedAt('m', 'a', false, { summary: '', detail: '' }); store.putBack('m', 'a', 1);
  assert.equal(store.restOf('m', nodes).ids.length, 2);
  store.written('m', 'a');
  assert.equal(store.restOf('m', nodes).ids.length, 1);
  store.made('m', 'a'); assert.equal(left(store), 'kept:a');
});

test('a button of the list that opens a window the user may cancel puts nothing else away', () => {
  const calls = [];
  const modal = items => { const m = new RunLeftModal({}, items, { titleOf: id => id, show() {}, openBackup() {}, sawUnsure() {}, again() {}, lookUp() {}, proofread: () => calls.push('proofread'), retry: (el, close) => el.addEventListener('click', close), seen: went => calls.push(`seen ${JSON.stringify(went)}`), quiet() {} }); m.open(); return m; };
  modal([{ kind: 'failed', id: 'a' }, { kind: 'no-web', id: 'b' }]).contentEl.querySelectorAll('.vam-run-left-retry')[0].click();
  assert.deepEqual(calls, []);
  dom.button(modal([{ kind: 'cross', id: '' }, { kind: 'no-web', id: 'b' }]).contentEl, 'Proofread all').click();
  assert.deepEqual(calls, ['seen ""', 'proofread'], 'only the line about the proofread goes');
});

test('sixteen replaced texts are put away at once, and what is left to do stays', () => {
  const host = plugin(), store = new JustDone(host), many = Array.from({ length: 16 }, (_, i) => ({ id: `n${i}`, parentId: null }));
  const kinds = kept => [...kept.left('m', [...many, ...nodes], [])].map(item => item.kind);
  for (const { id } of many) store.unsure('m', id, `${id}.md`);
  store.failed('m', 'a', 'Network');
  assert.equal(kinds(store).length, 17);
  store.dropReplaced('m');
  assert.deepEqual(kinds(store), ['failed']);
  assert.deepEqual(kinds(new JustDone(host)), ['failed'], 'also after closing Obsidian');
  store.unsure('m', 'n1', 'n1.md');
  assert.deepEqual(kinds(store), ['unsure', 'failed'], 'a text replaced later is told');
});

test('failed cards put away stay away, also after closing Obsidian, until they fail again; replaced texts are not touched', () => {
  const host = plugin(), failing = ['a', 'b'].map(id => ({ kind: 'failed', id })), store = new JustDone(host);
  const seen = (kept, now = failing) => kept.left('m', nodes, now).map(item => `${item.kind}:${item.id}`).join();
  store.unsure('m', 'r', 'r.md'); store.failed('m', 'a');
  store.dropLeft('m', ['a', 'b']);
  assert.equal(seen(store), 'unsure:r');
  const later = new JustDone(host);
  assert.equal(seen(later), 'unsure:r');
  later.failed('m', 'a', 'again');
  assert.equal(seen(later), 'unsure:r,failed:a');
  later.failedNoMore('m', ['b']);
  assert.equal(seen(later), 'unsure:r,failed:a,failed:b');
});

test('the list of replaced texts and the one with a failed card end with one button that puts all away; the others go when it is closed', () => {
  const calls = [];
  const open = items => {
    const modal = new RunLeftModal({}, items, {
      titleOf: id => id, show: id => calls.push(`show ${id}`), openBackup() {}, sawUnsure: id => calls.push(`saw ${id}`), again() {}, proofread: null, retry() {}, seen() {}, quiet: () => calls.push('quiet')
    });
    modal.open();
    return modal;
  };
  const replaced = open([{ kind: 'unsure', id: 'r' }, { kind: 'unsure', id: 'a' }]);
  assert.equal(replaced.titleEl.text, '2 with new text');
  dom.button(replaced.contentEl, 'Clear these reminders').click();
  dom.button(open([{ kind: 'failed', id: 'a' }]).contentEl, 'Clear these reminders').click();
  dom.button(replaced.contentEl.querySelectorAll('.vam-trust-left-row')[0] ?? open([{ kind: 'unsure', id: 'r' }]).contentEl, 'r').click();
  assert.deepEqual(calls, ['quiet', 'quiet', 'show r'], 'going to the card does not count as having seen the earlier version');
  assert.equal(dom.button(open([{ kind: 'locked', id: 'a' }]).contentEl, 'Clear these reminders'), undefined);
});

test('the earlier version of a card is found by the card it says it is, the newest one, and never another map\'s', () => {
  const { TFile, TFolder } = obsidian;
  const { latestNoteBackup } = load('experiences/visual-map/note-backup.ts', { obsidian });
  const front = new Map(), files = new Map(), add = (path, topic, node, ctime = 0) => { const file = Object.assign(new TFile(path), { stat: { ctime } }); files.set(path, file); front.set(file, { 'topic-id': topic, 'node-id': node }); return file; };
  const folder = path => { const made = Object.assign(new TFolder(path), { children: [] }); files.set(path, made); return made; };
  folder('Styles/Backups'); const kept = folder('Styles/Backups/Notes');
  add('M/Notes/new name.md', 't1', 'c7'); add('M/Notes/none.md', 't1', 'c8'); add('M/plain.md');
  kept.children = [add('Styles/Backups/Notes/c7 1.md', 't1', 'c7', 1), add('Styles/Backups/Notes/c7 3.md', 't1', 'c7', 3), add('Styles/Backups/Notes/c7 2.md', 't1', 'c7', 2), add('Styles/Backups/Notes/c7 9.md', 't2', 'c7', 9), add('Styles/Backups/Notes/x.md')];
  const app = { vault: { getAbstractFileByPath: path => files.get(path) ?? null }, metadataCache: { getFileCache: file => ({ frontmatter: front.get(file) }) } };
  const of = path => latestNoteBackup(app, { styleFolder: 'Styles', language: 'en', path });
  assert.equal(of('M/Notes/new name.md'), 'Styles/Backups/Notes/c7 3.md');
  assert.equal(of('M/Notes/none.md'), null); assert.equal(of('M/plain.md'), null); assert.equal(of('gone.md'), null);
});

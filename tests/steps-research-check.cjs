// 研究後檢查 (P2): the preview of one suggestion, the seven steps of Apply through ports, and the window. The tree is invented
// (a pop-up bakery). Fake ports and a fake DOM only: no vault, no Obsidian, no AI. One counterexample per step of Apply.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./support-replay.cjs');
const { load, obsidian, DEFAULT_SETTINGS, fixture } = require('./support.cjs');
const dom = require('./support-dom.cjs');
const { hasCls, find, findAll, button, tick } = dom;

const S = loadSource(`
export * from "./core/steps/research-proof/step";
export * from "./core/research-proof";
export * from "./core/research-check";
export { detailAiHash, matchesAiHash } from "./core/detail-ai-hash";
export { standardTemplate, sourcesHeadingKeys } from "./ai/detail-templates";
export { appendUpdateLog } from "./ai/note-writeback";
`);
const plain = value => JSON.parse(JSON.stringify(value));

// ---- an invented tree ----
const note = ({ core, more = '' }) => [
  '### Core conclusion', '', core, '', '### Details', '', more || 'Nothing more.', '', '### Sources', '',
  '[^1]: Shop, 2026-01-01, https://example.com/a', '', '### Update log', '', '- 2026-01-01: created'
].join('\n');
const TABLE = '| Area | Rent |\n|---|---|\n| A | 40,000 |\n| B | 90,000 |';
const WORKING = 'Oven working: price 12,000 + 8,000 install = 20,000; second-hand 12,000.';
const cardsData = () => [
  { id: 'startup', title: 'Startup cost', summary: 'A pop-up bakery needs about 480,000–900,000 NT$ in total, the oven at 12,000–35,000 NT$.', leaf: false, editable: true,
    reported: [{ name: 'Total startup', value: '480,000–900,000 NT$' }],
    detail: note({ core: '- Total: 480,000–900,000 NT$ (assumption: 20 seats).\n- Oven: 12,000–35,000 NT$ (see [[Oven]]).', more: WORKING }) },
  { id: 'oven', title: 'Oven', summary: 'A deck oven costs 12,000–30,000 NT$.', leaf: true, editable: true,
    reported: [{ name: 'Oven price', value: '12,000–30,000 NT$' }],
    detail: note({ core: '- Deck oven: 12,000–30,000 NT$ [^1]\n- Install: 8,000.', more: 'Delivery 3,500 and install 8,000.' }) },
  { id: 'rent', title: 'Rent', summary: 'Monthly rent is 40,000–90,000 NT$.', leaf: true, editable: true,
    reported: [{ name: 'Monthly rent', value: '40,000–90,000 NT$' }],
    detail: note({ core: '- Monthly rent: 40,000–95,000 NT$.', more: TABLE }) },
  { id: 'staff', title: 'Staff', summary: 'Part-time wage is 190 NT$ per hour.', leaf: true, editable: true,
    reported: [{ name: 'Hourly wage', value: '183 NT$' }],
    detail: note({ core: '- Wage 183 NT$ per hour, 20 hours a week [^1].' }) },
  { id: 'breakeven', title: 'Breakeven', summary: 'Breakeven needs 120 cups a day.', leaf: false, editable: true, reported: [],
    detail: note({ core: '- A flour sack costs 800 NT$ (see [[Flour]]).\n- Rent by area:\n\n' + TABLE, more: WORKING }) },
  { id: 'menu', title: 'Menu', summary: 'Five breads, 60 NT$ each.', leaf: true, editable: false, reported: [], detail: note({ core: '- Five breads.' }) }
].map(card => ({ link: card.title, sourcesHeadings: [], logHeadings: [], ...card }));
const figures = [{ name: 'Total startup', owner: 'startup' }, { name: 'Oven price', owner: 'oven' }, { name: 'Monthly rent', owner: 'rent' }, { name: 'Hourly wage', owner: 'staff' }];
const edit = (card, field, find, replace) => ({ card, field, find, replace });
const issue = (kind, edits, message = 'm') => ({ kind, message, cards: [...new Set(edits.map(e => e.card))], edits });
const FIX = {
  rent: issue('number', [edit('rent', 'detail', '40,000–95,000 NT$', '40,000–90,000 NT$')], 'Rent: 95,000 is not the reported 90,000.'),
  oven: issue('number', [edit('startup', 'summary', '12,000–35,000', '12,000–30,000'), edit('startup', 'detail', '12,000–35,000', '12,000–30,000')]),
  // One suggestion that changes two cards.
  multi: issue('number', [edit('rent', 'detail', '40,000–95,000 NT$', '40,000–90,000 NT$'), edit('staff', 'summary', '190 NT$', '183 NT$')]),
  rentName: issue('number', [edit('rent', 'detail', 'Monthly rent', 'Rent per month')]),
  working: issue('duplicate', [edit('startup', 'detail', WORKING, 'The oven working is in [[Oven]].')]),
  back: issue('duplicate', [edit('oven', 'detail', 'Delivery 3,500 and install 8,000.', 'See [[Startup cost]].')]),
  unsure: { ...issue('unresolved', [], 'The total does not match the table.'), cards: ['rent'] }
};

// ---- a fake note store, backup folder and ports ----
const template = S.standardTemplate('en');
const rawOf = f => `updated: ${f.updated}\nsummary: ${JSON.stringify(f.summary)}\nhash: ${f.hash}\n---\n${f.detail}`;
function world({ issues = [FIX.rent], failBackup, failWrite, mangle, throwMutate, busy = new Set() } = {}) {
  const cards = cardsData();
  const request = S.buildProofRequest({ rootQuestion: 'What does a pop-up bakery cost?', language: 'en', model: 'm', reasoning: 'low', assumptions: [{ name: 'Seats', value: '20' }], figures, cards });
  const files = new Map(cards.map(card => [card.id, { path: `Cards/${card.title}.md`, updated: 1, summary: card.summary, detail: card.detail, hash: S.detailAiHash(card.detail), locked: false, gone: false }]));
  const check = { mapPath: 'Maps/Bakery.md', mapId: 'map-1', rootId: 'startup', state: 'done', controller: new AbortController(), request, reply: { issues }, own: new Map(cards.filter(card => card.editable).map(card => [card.id, card.summary])), applied: new Set(), pointedAt: [], structure: [], structureApplied: new Set(), structureVersions: new Map() };
  const w = { cards, files, check, request, backups: new Map(), calls: [], current: { mapId: 'map-1' }, busy, inMutate: 0, outsideMutate: [], afterWrite: null };
  const snapshots = new Map();
  const titleOf = id => cards.find(card => card.id === id).title;
  const guard = name => { if (!w.inMutate) w.outsideMutate.push(name); };
  w.userEdit = (id, change) => { Object.assign(files.get(id), change); files.get(id).updated++; };
  w.snapshotOf = id => { const f = files.get(id); return { summary: f.summary, detail: f.detail, hash: f.hash, raw: rawOf(f) }; };
  w.ports = {
    mutate: async work => { if (throwMutate) throw new Error('mutate failed'); w.inMutate++; try { await work(); } finally { w.inMutate--; } },
    mapId: () => w.current.mapId,
    now: () => new Date(2026, 0, 2, 3, 4, 5),
    log: { language: 'en', text: 'Changed the text following a post-research check suggestion.' },
    isBusy: id => w.busy.has(id),
    readCard: async id => {
      guard('read'); const f = files.get(id);
      if (!f || f.gone) return null;
      const raw = rawOf(f); snapshots.set(`${id}\u0000${raw}`, { ...f });
      return { id, title: titleOf(id), path: f.path, raw, summary: f.summary, detail: f.detail, detailAiHash: f.hash, locked: f.locked, template };
    },
    backup: async ({ id, title, path, content }) => {
      guard('backup'); w.calls.push(['backup', id]);
      if (failBackup === id) return { ok: false };
      const to = `Backups/${title} backup.md`; w.backups.set(to, content); return { ok: true, path: to };
    },
    write: async (card, patch, options) => {
      guard('write'); w.calls.push(['write', card.id]);
      const f = files.get(card.id);
      if (failWrite === card.id || rawOf(f) !== options.expectedContent || !options.authorize()) return { outcome: 'discarded' };
      assert.equal(patch.aiDetail, 'follow-up');
      assert.ok(options.detailTemplate);
      if (patch.summary !== undefined) f.summary = patch.summary;
      f.detail = mangle ? mangle(patch.detail) : patch.detail;
      f.hash = S.detailAiHash(f.detail); f.updated++;
      const written = rawOf(f);
      w.afterWrite?.(card.id);
      return { outcome: 'written', written };
    },
    restore: async (card, written) => {
      guard('restore'); w.calls.push(['restore', card.id]);
      const f = files.get(card.id);
      if (rawOf(f) !== written) return 'discarded';
      Object.assign(f, snapshots.get(`${card.id}\u0000${card.raw}`));
      return 'written';
    }
  };
  w.states = () => new Map(cards.map(card => { const f = files.get(card.id); return [card.id, f.gone ? null : { summary: f.summary, detail: f.detail, detailAiHash: f.hash, locked: f.locked }]; }));
  w.preview = index => S.previewIssue(check, index, w.states());
  w.apply = async (index, shown) => S.applyIssue(w.ports, check, index, shown ?? w.preview(index).edits);
  return w;
}
const writes = w => w.calls.filter(call => call[0] === 'write').length;

// ---------------------------------------------------------------------------------------------------------------------
// Preview
// ---------------------------------------------------------------------------------------------------------------------
test('preview: one suggestion is checked alone and lists every edit with the card, the sentence before and after', () => {
  const w = world({ issues: [FIX.unsure, FIX.oven, FIX.rent] });
  const preview = w.preview(1);
  assert.equal(preview.kind, 'edit');
  assert.deepEqual(plain(preview.shown.map(item => [item.card, item.field])), [['startup', 'summary'], ['startup', 'detail']]);
  assert.match(preview.shown[0].before, /the oven at 12,000–35,000 NT\$\./);
  assert.match(preview.shown[0].after, /the oven at 12,000–30,000 NT\$\./);
  assert.equal(preview.confirmSource, false, 'a sentence with no source says nothing');
  assert.equal(w.preview(2).kind, 'edit', 'the other suggestion is not affected by this one');
  assert.equal(w.preview(0).kind, 'look');
  assert.equal(w.preview(0).reason, 'unsure');
});

test('preview: a sentence that had a source asks for confirmation', () => {
  const w = world({ issues: [issue('number', [edit('oven', 'detail', 'Deck oven: 12,000–30,000 NT$ [^1]', 'Deck oven: 12,000–30,000 NT$')])] });
  const preview = w.preview(0);
  assert.equal(preview.kind, 'edit');
  assert.equal(preview.confirmSource, true);
  assert.equal(preview.edits[0].footnote, 'dropped');
});

test('preview: a card that is no longer ours (Detail edited, summary edited, locked, deleted) is read-only: only listed, as "changed"', () => {
  for (const [name, change] of [
    ['Detail edited', f => { f.detail += '\nMy own line.'; }],
    ['summary edited', f => { f.summary = 'My summary.'; }],
    ['locked', f => { f.locked = true; }],
    ['deleted', f => { f.gone = true; }]
  ]) {
    const w = world();
    assert.equal(w.preview(0).kind, 'edit', name);
    change(w.files.get('rent'));
    const preview = w.preview(0);
    assert.equal(preview.kind, 'look', name);
    assert.equal(preview.reason, 'changed', name);
  }
});

test('preview: the pointers of earlier applies are used (the card that was pointed to may not lose its text)', () => {
  const w = world({ issues: [FIX.working, FIX.back] });
  assert.equal(w.preview(1).kind, 'edit');
  w.check.pointedAt = ['oven'];
  const preview = w.preview(1);
  assert.equal(preview.kind, 'look');
  assert.equal(preview.listed, 'cited');
  assert.equal(preview.reason, 'unsure');
});

test('reasons: all 21 internal reasons become one of the five sentences, and every sentence is reached', () => {
  const all = ['unresolved', 'no-edits', 'card', 'read-only', 'shape', 'marker', 'not-found', 'ambiguous', 'protected', 'not-shown', 'new-number', 'new-url', 'new-footnote', 'new-link', 'lost-reported', 'overlap', 'limit', 'too-many-edits', 'self-link', 'cited', 'empty-result'];
  assert.equal(all.length, 21);
  const keys = all.map(reason => S.userReason(reason));
  assert.deepEqual([...new Set(keys)].sort(), ['changed', 'not_found', 'protected', 'too_many', 'unsure']);
  assert.equal(S.userReason('not-found'), 'not_found');
  assert.equal(S.userReason('limit'), 'too_many');
  assert.equal(S.userReason('card'), 'changed');
});

test('counts: open suggestions are the not applied note suggestions (the look ones too) plus the structure ones still valid', () => {
  const w = world({ issues: [FIX.unsure, FIX.rent, FIX.oven] });
  w.check.structure = [{ kind: 'merge', targetId: 'oven', mergeIntoId: 'rent', reason: 'r', basis: {} }, { kind: 'reduce', targetId: 'staff', reason: 'r', basis: {} }];
  assert.equal(S.openSuggestionCount(w.check), 5);
  w.check.applied.add(1);
  w.check.structureApplied.add(0);
  assert.equal(S.openSuggestionCount(w.check), 3);
  assert.equal(S.openSuggestionCount(w.check, suggestion => suggestion.kind === 'reduce'), 2, 'a stale structure suggestion is not counted');
  w.check.state = 'failed';
  assert.equal(S.openSuggestionCount(w.check), 1, 'a failed check has no note suggestions');
});

// ---- showing text that is not ours ----
test('visible: invisible characters are written as marks; line ends and tabs stay; the marks themselves cannot be faked', () => {
  assert.equal(S.visibleText('a​b'), 'a⟦U+200B⟧b');
  assert.equal(S.visibleText('x‮y'), 'x⟦U+202E⟧y');
  assert.equal(S.visibleText('a﻿b c­z'), 'a⟦U+FEFF⟧b⟦U+2028⟧c⟦U+00AD⟧z');
  assert.equal(S.visibleText('a\r\nb\rc'), 'a\r\nb⟦U+000D⟧c');
  assert.equal(S.visibleText('line\n\ttab'), 'line\n\ttab');
  assert.equal(S.visibleText('fake ⟦U+200B⟧'), 'fake ⟦U+27E6⟧U+200B⟦U+27E7⟧', 'a literal mark is marked itself');
  assert.equal(S.visibleText('\ud800'), '⟦U+D800⟧');
});

test('visible: a change of white space only is shown with symbols; a change with words is not', () => {
  const shown = S.shownEdit({ issueIndexes: [0], card: 'rent', field: 'detail', before: 'Rent  40,000\n\n- x', after: 'Rent 40,000\n- x', footnote: 'none' });
  assert.equal(shown.whitespaceOnly, true);
  assert.equal(shown.before, 'Rent··40,000↵\n↵\n-·x');
  assert.equal(shown.after, 'Rent·40,000↵\n-·x');
  const tab = S.shownEdit({ issueIndexes: [0], card: 'rent', field: 'detail', before: 'a\tb', after: 'a b', footnote: 'none' });
  assert.equal(tab.before, 'a→b');
  assert.equal(tab.after, 'a⟦U+00A0⟧b');
  const words = S.shownEdit({ issueIndexes: [0], card: 'rent', field: 'detail', before: 'Rent 40,000', after: 'Rent 50,000', footnote: 'none' });
  assert.equal(words.whitespaceOnly, false);
  assert.equal(words.before, 'Rent 40,000');
});

// ---------------------------------------------------------------------------------------------------------------------
// appendUpdateLog
// ---------------------------------------------------------------------------------------------------------------------
test('update log: one dated line is added at the end of the log section, with no values, and the rest of the note is untouched', () => {
  const detail = note({ core: '- A 1,000.' });
  const out = S.appendUpdateLog(detail, { template, language: 'en', now: new Date(2026, 0, 2), text: 'Changed the text after a check.' });
  assert.equal(out, detail + '\n- 2026-01-02　Changed the text after a check.', 'the list marker of the old lines is copied');
  assert.equal(S.appendUpdateLog(out, { template, language: 'en', now: new Date(2026, 0, 3), text: 'Again.' }).split('\n').slice(-2).join('|'), '- 2026-01-02　Changed the text after a check.|- 2026-01-03　Again.');
});

test('update log: a Detail with CRLF line ends gets a CRLF line, and the lines it had keep their ends', () => {
  const detail = note({ core: '- A 1,000.' }).replace(/\n/g, '\r\n');
  const out = S.appendUpdateLog(detail, { template, language: 'en', now: new Date(2026, 0, 2), text: 'Changed.' });
  assert.equal(out, detail + '\r\n- 2026-01-02　Changed.');
  assert.equal(/(^|[^\r])\n/.test(out), false, 'no bare LF anywhere');
  const missing = S.appendUpdateLog('### Core conclusion\r\n\r\n- A.', { template, language: 'en', now: new Date(2026, 0, 2), text: 'Changed.' });
  assert.equal(/(^|[^\r])\n/.test(missing), false, 'a log section added to a CRLF Detail is CRLF too');
});

test('update log: a note with no log section gets one at the end; a long line is not cut', () => {
  const out = S.appendUpdateLog('### Core conclusion\n\n- A.', { template, language: 'en', now: new Date(2026, 0, 2), text: 'x'.repeat(120) });
  assert.match(out, /^### Core conclusion\n\n- A\.\n\n### [^\n]+\n\n2026-01-02　x{120}$/);
});

// ---------------------------------------------------------------------------------------------------------------------
// Apply: the seven steps, one counterexample each
// ---------------------------------------------------------------------------------------------------------------------
test('apply: backups of every card come first, then the writes in the order of the result; the log line has no values; read back; state recorded', async () => {
  const w = world({ issues: [FIX.multi, FIX.rent] });
  const before = { rent: w.snapshotOf('rent'), staff: w.snapshotOf('staff') };
  const outcome = await w.apply(0);
  assert.equal(outcome.status, 'applied');
  assert.deepEqual(w.calls, [['backup', 'rent'], ['backup', 'staff'], ['write', 'rent'], ['write', 'staff']].map(call => call), 'both backups before the first write');
  assert.deepEqual(w.outsideMutate, [], 'every note access is inside the writer lock');
  assert.equal(w.backups.get('Backups/Rent backup.md'), before.rent.raw, 'the backup is the note byte for byte');
  assert.equal(w.backups.get('Backups/Staff backup.md'), before.staff.raw);
  const rent = w.files.get('rent'); const staff = w.files.get('staff');
  assert.match(rent.detail, /Monthly rent: 40,000–90,000 NT\$\./);
  assert.equal(staff.summary, 'Part-time wage is 183 NT$ per hour.');
  assert.ok(rent.detail.endsWith('- 2026-01-01: created\n- 2026-01-02　Changed the text following a post-research check suggestion.'));
  assert.equal(rent.detail.includes('95,000'), false, 'no old value in the log line or anywhere');
  assert.ok(S.matchesAiHash({ detail: rent.detail, detailAiHash: rent.hash }));
  assert.ok(S.matchesAiHash({ detail: staff.detail, detailAiHash: staff.hash }));
  assert.equal(w.check.own.get('staff'), staff.summary, 'own follows the new summary');
  assert.deepEqual([...w.check.applied], [0]);
  assert.deepEqual(plain(outcome.cards.map(card => [card.id, card.before.summary === w.cards.find(c => c.id === card.id).summary, card.after.detailAiHash === w.files.get(card.id).hash, card.backupPath])), [['rent', true, true, 'Backups/Rent backup.md'], ['staff', true, true, 'Backups/Staff backup.md']]);
  // The other suggestion is recomputed: its sentence is already right, so it can no longer be found.
  const rest = S.previewAll(w.check, w.states());
  assert.deepEqual([...rest.keys()], [1]);
  assert.equal(rest.get(1).kind, 'look');
});

test('apply step 1: a switched map writes nothing (no read of notes, no backup)', async () => {
  const w = world();
  const shown = w.preview(0).edits;
  w.current.mapId = 'map-2';
  assert.equal((await w.apply(0, shown)).status, 'not-available');
  assert.deepEqual(w.calls, []);
});

test('apply step 1: a note edited, locked or deleted since the window opened writes nothing; a busy card writes nothing', async () => {
  for (const [name, change, status, reason] of [
    ['edited Detail', f => { f.detail += '\nMine.'; }, 'not-applicable', 'changed'],
    ['edited summary', f => { f.summary = 'Mine.'; }, 'not-applicable', 'changed'],
    ['locked', f => { f.locked = true; }, 'not-applicable', 'changed'],
    ['deleted', f => { f.gone = true; }, 'card-gone']
  ]) {
    const w = world();
    const shown = w.preview(0).edits;
    change(w.files.get('rent'));
    const before = w.snapshotOf('rent');
    const outcome = await w.apply(0, shown);
    assert.equal(outcome.status, status, name);
    if (reason) assert.equal(outcome.preview.reason, reason, name);
    assert.equal(writes(w), 0, name);
    assert.equal(w.calls.filter(call => call[0] === 'backup').length, 0, name);
    if (name !== 'deleted') assert.equal(w.snapshotOf('rent').raw, before.raw, name);
  }
  const busy = world({ busy: new Set(['rent']) });
  const shown = busy.preview(0).edits;
  assert.equal((await busy.apply(0, shown)).status, 'busy');
  assert.deepEqual(busy.calls, []);
});

test('apply step 1: a renamed note is found by id and written at its new path', async () => {
  const w = world();
  const shown = w.preview(0).edits;
  w.files.get('rent').path = 'Cards/Renamed rent.md';
  const outcome = await w.apply(0, shown);
  assert.equal(outcome.status, 'applied');
  assert.equal(outcome.cards[0].path, 'Cards/Renamed rent.md');
});

test('apply step 2: edits that are not the ones on screen write nothing and ask for another press', async () => {
  // Applying the first suggestion changes the sentence the second one shows.
  const w = world({ issues: [FIX.rent, FIX.rentName] });
  const shownBefore = w.preview(1).edits;
  assert.equal((await w.apply(0)).status, 'applied');
  const calls = w.calls.length;
  const outcome = await w.apply(1, shownBefore);
  assert.equal(outcome.status, 'preview-changed');
  assert.equal(outcome.preview.kind, 'edit');
  assert.match(outcome.preview.shown[0].before, /40,000–90,000/, 'the new preview shows the sentence as it is now');
  assert.equal(w.calls.length, calls, 'nothing was backed up or written');
  assert.equal((await w.apply(1, outcome.preview.edits)).status, 'applied', 'pressing again with the new preview applies');
});

test('apply step 2: a suggestion that no longer passes is only listed with its reason', async () => {
  const w = world({ issues: [FIX.rent, FIX.rent] });
  const shown = w.preview(1).edits;
  assert.equal((await w.apply(0)).status, 'applied');
  const outcome = await w.apply(1, shown);
  assert.equal(outcome.status, 'not-applicable');
  assert.equal(outcome.preview.reason, 'not_found');
  assert.equal(writes(w), 1);
});

test('apply step 3: a failed backup (first or second card) writes nothing at all', async () => {
  for (const id of ['rent', 'staff']) {
    const w = world({ issues: [FIX.multi], failBackup: id });
    const before = [w.snapshotOf('rent').raw, w.snapshotOf('staff').raw];
    assert.equal((await w.apply(0)).status, 'backup-failed');
    assert.equal(writes(w), 0, id);
    assert.deepEqual([w.snapshotOf('rent').raw, w.snapshotOf('staff').raw], before, id);
    assert.equal(w.check.applied.size, 0);
  }
});

test('apply step 4+6: the second card cannot be written: the first is put back byte for byte, nothing is recorded', async () => {
  const w = world({ issues: [FIX.multi], failWrite: 'staff' });
  const before = [w.snapshotOf('rent').raw, w.snapshotOf('staff').raw];
  const outcome = await w.apply(0);
  assert.deepEqual(plain(outcome), { status: 'write-failed', restored: true, blocked: [] });
  assert.deepEqual([w.snapshotOf('rent').raw, w.snapshotOf('staff').raw], before);
  assert.deepEqual(w.calls.filter(call => call[0] !== 'backup'), [['write', 'rent'], ['write', 'staff'], ['restore', 'rent']]);
  assert.equal(w.check.applied.size, 0);
  assert.equal(w.check.own.get('staff'), 'Part-time wage is 190 NT$ per hour.');
});

test('apply step 4+6: a port that throws is a failed write, not an exception; a switched map in the commit discards it', async () => {
  const w = world({ issues: [FIX.multi] });
  const original = w.ports.write;
  w.ports.write = async (card, patch, options) => { if (card.id === 'staff') throw new Error('disk full'); return original(card, patch, options); };
  const before = w.snapshotOf('rent').raw;
  assert.equal((await w.apply(0)).restored, true);
  assert.equal(w.snapshotOf('rent').raw, before);
  const v = world({ issues: [FIX.multi] });
  v.afterWrite = () => { v.current.mapId = 'map-2'; };
  const first = v.snapshotOf('rent').raw;
  const outcome = await v.apply(0);
  assert.equal(outcome.status, 'write-failed', 'authorize said no for the second card');
  assert.equal(writes(v), 2);
  assert.equal(v.snapshotOf('rent').raw, first, 'the first card was put back');
});

test('apply step 6: a restore blocked by a newer user edit never overwrites it and reports the card and the backup path', async () => {
  const w = world({ issues: [FIX.multi], failWrite: 'staff' });
  w.afterWrite = id => { if (id === 'rent') w.userEdit('rent', { summary: 'My newer summary.' }); };
  const outcome = await w.apply(0);
  assert.equal(outcome.status, 'write-failed');
  assert.equal(outcome.restored, false);
  assert.deepEqual(plain(outcome.blocked), [{ id: 'rent', title: 'Rent', path: 'Cards/Rent.md', backupPath: 'Backups/Rent backup.md' }]);
  assert.equal(w.files.get('rent').summary, 'My newer summary.', 'the user edit is still there');
  assert.ok(w.backups.has('Backups/Rent backup.md'), 'the backup of the note as it was exists');
});

test('apply step 5: a read-back that differs (the store changed the text) is a failure and the written cards are put back', async () => {
  const w = world({ issues: [FIX.multi], mangle: detail => detail.replace('Update log', 'Log') });
  const before = [w.snapshotOf('rent').raw, w.snapshotOf('staff').raw];
  const outcome = await w.apply(0);
  assert.equal(outcome.status, 'write-failed');
  assert.equal(outcome.restored, true);
  assert.deepEqual([w.snapshotOf('rent').raw, w.snapshotOf('staff').raw], before);
  assert.equal(w.check.applied.size, 0);
});

test('apply step 5: a note whose hash does not match after the write is a failure', async () => {
  const w = world();
  const original = w.ports.write;
  w.ports.write = async (...args) => { const result = await original(...args); w.files.get('rent').hash = 'v1:00000000000000'; return { ...result, written: rawOf(w.files.get('rent')) }; };
  const before = w.snapshotOf('rent').raw;
  const outcome = await w.apply(0);
  assert.equal(outcome.status, 'write-failed');
  assert.equal(w.snapshotOf('rent').raw, before);
});

test('apply step 7: after applying one suggestion the pointers are remembered, so a mutual pointer is refused in the next apply', async () => {
  const w = world({ issues: [FIX.working, FIX.back] });
  const shownBack = w.preview(1).edits;
  assert.equal((await w.apply(0)).status, 'applied');
  assert.deepEqual(plain(w.check.pointedAt), ['oven']);
  const outcome = await w.apply(1, shownBack);
  assert.equal(outcome.status, 'not-applicable');
  assert.equal(outcome.preview.listed, 'cited');
  assert.equal(writes(w), 1);
});

test('apply: a suggestion that is only listed, an applied one, a failed check and an unknown index write nothing', async () => {
  const w = world({ issues: [FIX.unsure, FIX.rent] });
  assert.equal((await w.apply(0, [])).status, 'not-applicable');
  assert.equal((await w.apply(5, [])).status, 'not-available');
  assert.equal((await w.apply(1)).status, 'applied');
  assert.equal((await w.apply(1)).status, 'not-available', 'twice is refused');
  w.check.state = 'failed';
  assert.equal((await w.apply(0, [])).status, 'not-available');
  assert.equal(writes(w), 1);
});

test('apply: the writer lock failing is a result, not an exception, and writes nothing', async () => {
  const w = world({ throwMutate: true });
  const outcome = await w.apply(0);
  assert.equal(outcome.status, 'write-failed');
  assert.equal(writes(w), 0);
});

test('apply: the writes are the previewed cards and fields only; the other cards stay byte for byte', async () => {
  const w = world({ issues: [FIX.rent] });
  const others = ['startup', 'oven', 'staff', 'breakeven', 'menu'].map(id => [id, w.snapshotOf(id).raw]);
  await w.apply(0);
  for (const [id, raw] of others) assert.equal(w.snapshotOf(id).raw, raw, id);
  assert.equal(w.files.get('rent').summary, 'Monthly rent is 40,000–90,000 NT$.', 'a field that was not previewed is the same');
});

// ---------------------------------------------------------------------------------------------------------------------
// Apply against the real repository: the real guarded write, the real read-back (invented notes, in-memory vault)
// ---------------------------------------------------------------------------------------------------------------------
const { Repository } = load('repository.ts', { obsidian });
const START = '<!-- visual-agent-map:detail:start -->', END = '<!-- visual-agent-map:detail:end -->';
const LABELS = {
  standardEn: { language: 'en', core: 'Core conclusions', sources: 'Sources', log: 'Update log' },
  standardZh: { language: 'zh-TW', core: '核心結論', sources: '來源', log: '更新紀錄' },
  customEn: { language: 'en', core: 'Findings', sources: 'Origins', log: 'Change log', custom: true },
  customZh: { language: 'zh-TW', core: '發現', sources: '出處', log: '變更紀錄', custom: true },
  // The note was written with zh-TW headings while the vault language is English: the headings stay as written.
  zhInEn: { language: 'en', core: '核心結論', sources: '來源', log: '更新紀錄', noteTemplate: 'zh-TW' }
};
function templateOf(label) {
  const base = S.standardTemplate(label.noteTemplate ?? label.language);
  if (!label.custom) return base;
  return { ...base, id: 'custom', name: 'Custom', sections: base.sections.map(section => ({ ...section, name: { core: label.core, sources: label.sources, log: label.log }[section.id] ?? section.name, aliases: [] })) };
}
const eolOf = text => (text.includes('\r\n') ? '\r\n' : '\n');
async function realWorld({ label = LABELS.standardEn, crlf = false, plan = false, preview = 'auto', issues = [FIX.multi] } = {}) {
  const data = fixture(label.language, {});
  const repo = new Repository(data.app, { ...DEFAULT_SETTINGS, language: label.language });
  const mapPath = await repo.createMap('Bakery');
  const doc = await repo.readMap(mapPath);
  const template = templateOf(label);
  const textOf = core => [`### ${label.core}`, '', core, '', `### ${label.sources}`, '', '[^1]: Shop, 2026-01-01, https://example.com/a', '', `### ${label.log}`, '', '- 2026-01-01: created'].join('\n');
  const made = [
    { key: 'rent', title: 'Rent', summary: 'Monthly rent is 40,000–90,000 NT$.', core: '- Monthly rent: 40,000–95,000 NT$ [^1].' },
    { key: 'staff', title: 'Staff', summary: 'Part-time wage is 190 NT$ per hour.', core: '- Wage 183 NT$ per hour, 20 hours a week.' }
  ];
  const ids = new Map(), paths = new Map();
  for (const item of made) {
    const node = await repo.createNote(item.title, 'model-a', doc, mapPath, 'workspace');
    doc.nodes.push(node);
    ids.set(item.key, node.id); paths.set(node.id, node.path);
    await repo.updateNote(node.path, { summary: item.summary, detail: textOf(item.core), aiDetail: 'result' }, { detailTemplate: template });
    if (preview === 'manual') await repo.updateNote(node.path, { preview: 'My own preview, kept.' });
    if (plan) assert.equal(await repo.updatePlanBlock(node.path, () => ['> Plan line one', '> Plan line two']), 'written');
    if (crlf) {
      data.contents.set(node.path, data.contents.get(node.path).replace(/\r?\n/g, '\r\n'));
      // 'hashed': the hash line is the one of the Detail as it reads now (CRLF); otherwise it is the old one, as after an editor or git converted the file.
      if (crlf === 'hashed') {
        const { note } = await repo.readNoteSnapshot(node.path);
        data.contents.set(node.path, data.contents.get(node.path).replace(/^detail-ai-hash: .*$/m, () => `detail-ai-hash: ${S.detailAiHash(note.detail)}`));
      }
    }
  }
  await repo.saveMap(mapPath, doc);
  const contents = data.contents;
  const cards = [];
  for (const item of made) {
    const { note } = await repo.readNoteSnapshot(paths.get(ids.get(item.key)));
    if (crlf !== true) assert.ok(S.matchesAiHash(note), `${item.key}: the notes start as written by the AI`);
    cards.push({ id: ids.get(item.key), title: item.title, link: item.title, summary: note.summary, detail: note.detail, leaf: true, editable: true, reported: [], sourcesHeadings: [...S.sourcesHeadingKeys(template)], logHeadings: template.sections.filter(section => section.role === 'log').flatMap(section => [section.name, ...section.aliases]) });
  }
  const request = S.buildProofRequest({ rootQuestion: 'What does a pop-up bakery cost?', language: label.language, model: 'm', reasoning: 'low', assumptions: [], figures: [], cards });
  // The issue's card names are the keys above; the ids are the real ones.
  const real = { ...issues[0], cards: issues[0].cards.map(key => ids.get(key)), edits: issues[0].edits.map(item => ({ ...item, card: ids.get(item.card) })) };
  const check = { mapPath, mapId: 'map-1', rootId: ids.get('rent'), state: 'done', controller: new AbortController(), request, reply: { issues: [real] }, own: new Map(cards.map(card => [card.id, card.summary])), applied: new Set(), pointedAt: [], structure: [], structureApplied: new Set(), structureVersions: new Map() };
  const w = { repo, contents, ids, paths, check, template, backups: new Map(), calls: [], hooks: {} };
  const pathOf = key => paths.get(ids.get(key));
  w.rawOf = key => contents.get(pathOf(key));
  w.pathOf = pathOf;
  w.ports = {
    mutate: work => work(),
    mapId: () => 'map-1',
    now: () => new Date(2026, 0, 2, 3, 4, 5),
    log: { language: label.language, text: 'Changed the text following a post-research check suggestion.' },
    isBusy: () => false,
    readCard: async id => {
      const path = paths.get(id);
      if (!path) return null;
      const { note, content } = await repo.readNoteSnapshot(path);
      return { id, title: note.title, path, raw: content, summary: note.summary, detail: note.detail, detailAiHash: note.detailAiHash, locked: !!note.aiLocked, template };
    },
    backup: async ({ id, title, content }) => { w.calls.push(['backup', id]); const to = `Backups/${title}.md`; w.backups.set(to, content); return { ok: true, path: to }; },
    write: async (card, patch, options) => {
      w.calls.push(['write', card.id]);
      const outcome = await repo.updateNoteGuarded(card.path, patch, { expectedContent: options.expectedContent, rejectAiCard: true, authorize: options.authorize, detailTemplate: options.detailTemplate });
      if (outcome !== 'written') return { outcome: 'discarded' };
      const written = contents.get(card.path);
      w.hooks.afterWrite?.(card.id, written);
      return { outcome: 'written', written };
    },
    restore: async (card, written) => { w.calls.push(['restore', card.id]); return repo.updateNoteRawGuarded(card.path, () => card.raw, { expectedContent: written }); }
  };
  w.states = async () => new Map(await Promise.all(cards.map(async card => { const state = await w.ports.readCard(card.id); return [card.id, { summary: state.summary, detail: state.detail, detailAiHash: state.detailAiHash, locked: state.locked }]; })));
  w.apply = async () => { const preview = S.previewIssue(check, 0, await w.states()); assert.equal(preview.kind, 'edit', 'the suggestion is applicable'); return S.applyIssue(w.ports, check, 0, preview.edits); };
  return w;
}
const normalised = raw => raw.replace(/^(updated|detail-ai-hash|preview-auto-hash): .*$/gm, '$1: *');
/**
 * The file text a note should have after the suggestion. The repository writes the lines outside Detail with LF (it normalises
 * them on every write); the lines of Detail keep their ends. So: the old file in LF, the edit, the new summary where it is
 * mirrored and the log line, the Detail lines back to CRLF when they were, and what follows the Detail block as it was.
 */
const expectedRaw = (old, { summary, replacements, line }) => {
  const crlf = old.includes('\r\n');
  let text = old.replace(/\r\n/g, '\n');
  if (summary) text = text.split(summary[0]).join(summary[1]);
  for (const [from, to] of replacements) { assert.ok(text.includes(from), from); text = text.replace(from, () => to); }
  if (line) { assert.ok(text.includes(`created\n${END}`)); text = text.replace(`created\n${END}`, () => `created\n${line}\n${END}`); }
  if (crlf) {
    const from = text.indexOf(`${START}\n`) + START.length + 1, to = text.indexOf(`\n${END}`);
    text = text.slice(0, from) + text.slice(from, to).replace(/\n/g, '\r\n') + text.slice(to);
  }
  // What follows the Detail block (the plan block) is kept byte for byte, its line ends too.
  const after = old.slice(old.indexOf(END) + END.length).replace(/^\r?\n/, '');
  return text.slice(0, text.indexOf(END) + END.length) + '\n' + after;
};
const LOG_LINE = '- 2026-01-02　Changed the text following a post-research check suggestion.';

const REAL_CASES = [
  ['zh-TW standard headings', { label: LABELS.standardZh }],
  ['en standard headings', { label: LABELS.standardEn }],
  ['a template with its own English headings', { label: LABELS.customEn }],
  ['a template with its own zh-TW headings', { label: LABELS.customZh }],
  ['a zh-TW note in an English vault', { label: LABELS.zhInEn }],
  ['CRLF line ends with the hash of the CRLF Detail (en)', { label: LABELS.standardEn, crlf: 'hashed' }],
  ['CRLF line ends with the hash of the CRLF Detail (zh-TW)', { label: LABELS.standardZh, crlf: 'hashed' }],
  ['a plan block and the auto preview', { label: LABELS.standardEn, plan: true }],
  ['a plan block and a preview the user wrote, CRLF', { label: LABELS.standardZh, plan: true, preview: 'manual', crlf: 'hashed' }]
];
for (const [name, options] of REAL_CASES) {
  test(`real repository: apply reads back strictly and changes only the summary mirrors, Detail, hash, updated and the log line: ${name}`, async () => {
    const w = await realWorld(options);
    const old = { rent: w.rawOf('rent'), staff: w.rawOf('staff') };
    const outcome = await w.apply();
    assert.equal(outcome.status, 'applied', JSON.stringify(plain(outcome)).slice(0, 300));
    assert.deepEqual(w.calls, [['backup', w.ids.get('rent')], ['backup', w.ids.get('staff')], ['write', w.ids.get('rent')], ['write', w.ids.get('staff')]]);
    // The backup is the old file, byte for byte.
    assert.equal(w.backups.get('Backups/Rent.md'), old.rent);
    assert.equal(w.backups.get('Backups/Staff.md'), old.staff);
    const rentNow = w.rawOf('rent'), staffNow = w.rawOf('staff');
    // What the repository wrote is the old file with only those changes (the line ends of the old file kept, or what the repository made of them).
    assert.equal(normalised(rentNow), normalised(expectedRaw(old.rent, { replacements: [['40,000–95,000 NT$', '40,000–90,000 NT$']], line: LOG_LINE })), 'Rent');
    assert.equal(normalised(staffNow), normalised(expectedRaw(old.staff, { summary: ['Part-time wage is 190 NT$ per hour.', 'Part-time wage is 183 NT$ per hour.'], replacements: [], line: LOG_LINE })), 'Staff');
    // The frontmatter lines that moved: updated, and the hash(es); nothing else.
    for (const [key, before, after] of [['rent', old.rent, rentNow], ['staff', old.staff, staffNow]]) {
      assert.notEqual(after.match(/^detail-ai-hash: .*$/m)[0], before.match(/^detail-ai-hash: .*$/m)[0], `${key}: the hash follows the new Detail`);
      const { note } = await w.repo.readNoteSnapshot(w.pathOf(key));
      assert.ok(S.matchesAiHash(note), `${key}: the hash matches the Detail as read`);
      assert.ok(note.detail.endsWith(LOG_LINE), key);
    }
    // The plan block and the user's preview are still there as they were.
    if (options.plan) assert.ok(rentNow.includes('> Plan line one') && rentNow.includes('> Plan line two'));
    if (options.preview === 'manual') assert.ok(rentNow.includes('My own preview, kept.') && staffNow.includes('My own preview, kept.'));
    assert.deepEqual([...w.check.applied], [0]);
    assert.equal(w.check.own.get(w.ids.get('staff')), 'Part-time wage is 183 NT$ per hour.');
  });
}

test('real repository: the second card cannot be written (the user typed in it): the first card is back byte for byte, the user\'s line stays', async () => {
  for (const options of [{ label: LABELS.standardEn }, { label: LABELS.standardZh, crlf: 'hashed', plan: true }]) {
    const w = await realWorld(options);
    const old = { rent: w.rawOf('rent'), staff: w.rawOf('staff') };
    w.hooks.afterWrite = id => { if (id === w.ids.get('rent')) w.contents.set(w.pathOf('staff'), `${old.staff}${eolOf(old.staff)}My own line.`); };
    const outcome = await w.apply();
    assert.deepEqual(plain(outcome), { status: 'write-failed', restored: true, blocked: [] }, options.label.language);
    assert.equal(w.rawOf('rent'), old.rent, 'the first card has exactly the old bytes');
    assert.equal(w.rawOf('staff'), `${old.staff}${eolOf(old.staff)}My own line.`, 'the second card holds what the user typed');
    assert.deepEqual(w.calls.filter(call => call[0] !== 'backup').map(call => call[0]), ['write', 'write', 'restore']);
    assert.equal(w.check.applied.size, 0);
    assert.equal(w.check.own.get(w.ids.get('rent')), 'Monthly rent is 40,000–90,000 NT$.');
    assert.equal(w.backups.get('Backups/Rent.md'), old.rent);
  }
});

test('real repository: a note that changed after our write is never put back over: the restore is refused and the backup is named', async () => {
  const w = await realWorld();
  const old = { rent: w.rawOf('rent'), staff: w.rawOf('staff') };
  w.hooks.afterWrite = (id, written) => {
    if (id !== w.ids.get('rent')) return;
    w.contents.set(w.pathOf('rent'), `${written}${eolOf(written)}Typed after.`);
    w.contents.set(w.pathOf('staff'), `${old.staff}${eolOf(old.staff)}Typed before.`);
  };
  const outcome = await w.apply();
  assert.equal(outcome.status, 'write-failed');
  assert.equal(outcome.restored, false);
  assert.deepEqual(plain(outcome.blocked.map(card => [card.title, card.backupPath])), [['Rent', 'Backups/Rent.md']]);
  assert.ok(w.rawOf('rent').endsWith('Typed after.'), 'the newer text is not overwritten');
  assert.equal(w.backups.get('Backups/Rent.md'), old.rent);
});

test('real repository: Detail edited between the window opening and the press: not written; a line typed outside Detail is kept', async () => {
  const w = await realWorld();
  const preview = S.previewIssue(w.check, 0, await w.states());
  const typed = w.rawOf('rent').replace('- Monthly rent:', () => '- My own rent:');
  w.contents.set(w.pathOf('rent'), typed);
  const outcome = await S.applyIssue(w.ports, w.check, 0, preview.edits);
  assert.equal(outcome.status, 'not-applicable');
  assert.equal(outcome.preview.reason, 'changed');
  assert.equal(w.calls.length, 0, 'no backup, no write');
  assert.equal(w.rawOf('rent'), typed);
  // A line below the Detail block is not part of what was checked: it is not in the way, and the write keeps it.
  const v = await realWorld();
  const shown = S.previewIssue(v.check, 0, await v.states()).edits;
  v.contents.set(v.pathOf('rent'), `${v.rawOf('rent')}Typed below.\n`);
  assert.equal((await S.applyIssue(v.ports, v.check, 0, shown)).status, 'applied');
  assert.ok(v.rawOf('rent').endsWith('Typed below.\n'));
  assert.ok(v.rawOf('rent').includes('40,000–90,000 NT$'));
});

// ---------------------------------------------------------------------------------------------------------------------
// The window
// ---------------------------------------------------------------------------------------------------------------------
const Modal = dom.makeModal();
const M = load('experiences/visual-map/research-check-modal.ts', { obsidian: { ...obsidian, Modal } });
const all = (root, cls) => findAll(root, item => hasCls(item, cls));
function windowOf(w, over = {}) {
  const log = { applied: [], opened: [], changed: 0, structure: [], highlight: [] };
  const host = {
    check: w.check,
    ports: w.ports,
    readStates: async () => w.states(),
    titleOf: id => w.cards.find(card => card.id === id)?.title ?? id,
    applied: cards => log.applied.push(cards),
    openNote: id => log.opened.push([id, modal.isOpen]),
    structure: {
      titleOf: id => w.cards.find(card => card.id === id)?.title ?? id,
      staleReason: () => null,
      apply: async suggestion => { log.structure.push(suggestion.kind); return true; },
      highlight: ids => log.highlight.push(ids)
    },
    changed: () => { log.changed++; },
    ...over
  };
  const modal = new M.ResearchCheckModal({}, host);
  return { modal, host, log };
}
const open = async (w, over) => { const h = windowOf(w, over); h.modal.open(); await tick(); await tick(); return h; };
const rowsOf = modal => all(modal.contentEl, 'vam-check-row');
const primary = row => find(row, item => hasCls(item, 'vam-check-primary'));

test('window: both groups with a row each as in the mockup; kind, card name, before and after, the explanation and the source warning', async () => {
  const w = world({ issues: [FIX.rent, FIX.unsure, issue('number', [edit('oven', 'detail', 'Deck oven: 12,000–30,000 NT$ [^1]', 'Deck oven: 12,000–30,000 NT$')])] });
  w.check.structure = [{ kind: 'merge', targetId: 'oven', mergeIntoId: 'rent', reason: 'Both count the same numbers.', basis: {} }];
  const { modal } = await open(w);
  assert.equal(modal.titleEl.text, 'Post-research check');
  assert.ok(find(modal.contentEl, item => item.text === 'Found 4 suggestions. Your notes have not changed yet.'));
  assert.deepEqual(findAll(modal.contentEl, item => item.tag === 'h4').map(item => item.text), ['Note content', 'Mind map structure']);
  const rows = rowsOf(modal);
  assert.deepEqual(rows.map(row => find(row, item => hasCls(item, 'vam-check-kind')).text), ['Edit text', 'Please take a look', 'Edit text']);
  assert.deepEqual(rows.map(row => find(row, item => hasCls(item, 'vam-check-title')).text), ['Rent', 'Rent', 'Oven']);
  assert.deepEqual(rows.map(row => primary(row).text), ['Apply', 'Open note', 'Apply']);
  const edits = all(rows[0], 'vam-check-text');
  assert.deepEqual(edits.map(item => find(item, i => hasCls(i, 'vam-check-label')).text), ['Before: ', 'After: ']);
  assert.match(find(edits[0], i => hasCls(i, 'vam-check-body')).text, /40,000–95,000 NT\$/);
  assert.match(find(edits[1], i => hasCls(i, 'vam-check-body')).text, /40,000–90,000 NT\$/);
  assert.equal(find(rows[0], i => hasCls(i, 'vam-check-message')).text, 'Rent: 95,000 is not the reported 90,000.');
  assert.equal(find(rows[0], i => hasCls(i, 'vam-check-source')), undefined);
  assert.equal(find(rows[2], i => hasCls(i, 'vam-check-source')).text, 'The original sentence has a source. Please confirm before applying.');
  assert.equal(find(rows[1], i => hasCls(i, 'vam-check-note')).text, 'The AI was not sure how to change this, so there is no Apply button.');
  assert.equal(all(rows[1], 'vam-check-edit').length, 0, 'a look row shows the message and the reason only, not the edits');
  assert.equal(all(modal.contentEl, 'vam-structure-apply').length, 1, 'the structure group uses the structure review rows');
});

test('window: the first focus is on Close, every Apply names its suggestion, scrolling text can be reached by keyboard, focus order follows the page', async () => {
  const w = world({ issues: [FIX.rent, FIX.oven] });
  const { modal } = await open(w);
  assert.ok(button(modal.modalEl, 'Close').focused);
  const rows = rowsOf(modal);
  assert.equal(primary(rows[0]).attrs['aria-label'], 'Apply: Rent');
  assert.equal(primary(rows[1]).attrs['aria-label'], 'Apply: Startup cost');
  const order = findAll(modal.contentEl, item => item.tag === 'button' || item.attrs.tabindex === '0');
  assert.equal(order[0], primary(rows[0]), 'the row button comes before its text');
  assert.ok(order.indexOf(primary(rows[1])) > order.indexOf(all(rows[0], 'vam-check-text').at(-1)), 'rows in page order');
  assert.ok(all(rows[0], 'vam-check-text').every(item => item.attrs.role === 'group' && /^(Before|After): Rent$/.test(item.attrs['aria-label'])));
  assert.equal(findAll(modal.contentEl, item => item.attrs['aria-live'] === 'polite').length > 0, true, 'results are announced');
});

test('window: Apply writes through the ports, shows the result in a live region, moves focus to the next suggestion, recomputes the others', async () => {
  const w = world({ issues: [FIX.working, FIX.back, FIX.rent] });
  const { modal, log } = await open(w);
  const rows = rowsOf(modal);
  primary(rows[0]).click();
  await tick(); await tick(); await tick();
  assert.equal(writes(w), 1);
  assert.equal(log.applied.length, 1);
  assert.equal(log.applied[0][0].id, 'startup');
  const note = find(rows[0], item => hasCls(item, 'vam-check-note'));
  assert.equal(note.text, 'Applied. Use Undo on the mind map to go back; the notes were also backed up before the change.');
  assert.equal(note.attrs['aria-live'], 'polite');
  assert.equal(primary(rows[0]).disabled, true);
  assert.equal(primary(rows[0]).text, 'Applied');
  assert.equal(primary(rows[0]).attrs['aria-label'], 'Applied: Startup cost');
  // The second suggestion points back at the first: its Apply is gone, replaced by the reason.
  assert.equal(primary(rows[1]).text, 'Open note', 'no Apply any more, only Open note');
  assert.equal(find(rows[1], item => hasCls(item, 'vam-check-kind')).text, 'Please take a look');
  assert.ok(primary(rows[2]).focused, 'focus goes to the next suggestion that can be applied');
  assert.ok(log.changed >= 1);
});

test('window: while an apply runs every button is disabled and the list is busy; a second press does nothing', async () => {
  const w = world({ issues: [FIX.rent, FIX.oven] });
  let release; const gate = new Promise(resolve => { release = resolve; });
  const original = w.ports.backup;
  w.ports.backup = async (...args) => { await gate; return original(...args); };
  const { modal } = await open(w);
  const rows = rowsOf(modal);
  primary(rows[0]).click();
  await tick();
  assert.equal(primary(rows[0]).disabled && primary(rows[1]).disabled, true);
  assert.equal(find(modal.contentEl, item => item.attrs['aria-busy'] === 'true') !== undefined, true);
  primary(rows[1]).click();
  release();
  await tick(); await tick(); await tick();
  assert.equal(writes(w), 1, 'only the first suggestion was written');
  assert.equal(find(modal.contentEl, item => item.attrs['aria-busy'] === 'true'), undefined);
});

test('window: when the notes changed the row says why and offers no Apply; a changed preview is shown and needs another press', async () => {
  const w = world({ issues: [FIX.rent, FIX.rentName] });
  const { modal } = await open(w);
  const rows = rowsOf(modal);
  w.userEdit('rent', { locked: true });
  primary(rows[0]).click();
  await tick(); await tick(); await tick();
  assert.equal(writes(w), 0);
  assert.equal(primary(rows[0]).text, 'Open note', 'no Apply any more');
  assert.equal(find(rows[0], item => hasCls(item, 'vam-check-note')).text, 'This card was edited or locked after the check, so there is no Apply button.');
  const second = world({ issues: [FIX.rent, FIX.rentName] });
  const h = await open(second);
  const rows2 = rowsOf(h.modal);
  // The user's window still shows the second suggestion from before the first apply.
  primary(rows2[0]).click();
  await tick(); await tick(); await tick();
  assert.equal(writes(second), 1);
  assert.equal(primary(rows2[1]).disabled, false, 'recomputed: the second suggestion is still applicable on the new sentence');
  assert.match(find(find(rows2[1], item => hasCls(item, 'vam-check-before')), item => hasCls(item, 'vam-check-body')).text, /40,000–90,000/);
});

test('window: busy and a failed backup are shown in the row; an incomplete restore names the card and the backup path', async () => {
  const w = world({ busy: new Set(['rent']) });
  const { modal } = await open(w);
  primary(rowsOf(modal)[0]).click();
  await tick(); await tick(); await tick();
  assert.equal(find(rowsOf(modal)[0], item => hasCls(item, 'vam-check-note')).text, 'AI is using this card. Try again when it finishes.');
  const f = world({ failBackup: 'rent' });
  const h = await open(f);
  primary(rowsOf(h.modal)[0]).click();
  await tick(); await tick(); await tick();
  assert.equal(find(rowsOf(h.modal)[0], item => hasCls(item, 'vam-check-note')).text, 'The backup failed, so nothing was written.');
  assert.equal(writes(f), 0);
  const r = world({ issues: [FIX.multi], failWrite: 'staff' });
  r.afterWrite = id => { if (id === 'rent') r.userEdit('rent', { summary: 'Newer.' }); };
  const g = await open(r);
  primary(rowsOf(g.modal)[0]).click();
  await tick(); await tick(); await tick();
  assert.equal(find(rowsOf(g.modal)[0], item => hasCls(item, 'vam-check-note')).text, 'Some notes could not be put back: Rent. Their backups are at: Backups/Rent backup.md');
});

test('window: Open note closes the window first, then opens the card; closing keeps the result and an applied suggestion is not listed again', async () => {
  const w = world({ issues: [FIX.unsure, FIX.rent] });
  w.check.reply.issues[0].cards = ['startup'];
  const first = await open(w);
  primary(rowsOf(first.modal)[0]).click();
  assert.deepEqual(first.log.opened, [['startup', false]], 'closed before opening the note');
  const second = await open(w);
  primary(rowsOf(second.modal)[1]).click();
  await tick(); await tick(); await tick();
  second.modal.close();
  const third = await open(w);
  assert.deepEqual(rowsOf(third.modal).map(row => primary(row).text), ['Open note'], 'the applied one is gone, the rest is kept');
  assert.ok(find(third.modal.contentEl, item => item.text === 'Found 1 suggestions. Your notes have not changed yet.'));
});

test('window: an apply that finishes after the window was closed still reaches the host (the notes did change)', async () => {
  const w = world();
  let release; const gate = new Promise(resolve => { release = resolve; });
  const original = w.ports.backup;
  w.ports.backup = async (...args) => { await gate; return original(...args); };
  const { modal, log } = await open(w);
  primary(rowsOf(modal)[0]).click();
  await tick();
  modal.close();
  release();
  await tick(); await tick(); await tick();
  assert.equal(log.applied.length, 1);
  assert.equal(w.check.applied.has(0), true);
});

test('window: structure suggestions are applied through the host and then not listed again; closing clears the marks', async () => {
  const w = world({ issues: [] });
  w.check.structure = [{ kind: 'merge', targetId: 'oven', mergeIntoId: 'rent', reason: 'r', basis: {} }, { kind: 'reduce', targetId: 'staff', reason: 'r2', basis: {} }];
  const first = await open(w);
  assert.equal(all(first.modal.contentEl, 'vam-check-row').length, 0);
  assert.deepEqual(findAll(first.modal.contentEl, item => item.tag === 'h4').map(item => item.text), ['Mind map structure']);
  const applies = all(first.modal.contentEl, 'vam-structure-apply');
  applies[1].click();
  await tick(); await tick();
  assert.deepEqual(first.log.structure, ['reduce']);
  assert.deepEqual([...w.check.structureApplied], [1]);
  assert.ok(find(first.modal.contentEl, item => item.text === 'Found 1 suggestions. Your notes have not changed yet.'));
  first.modal.close();
  assert.deepEqual(plain(first.log.highlight.at(-1)), []);
  const second = await open(w);
  assert.equal(all(second.modal.contentEl, 'vam-structure-apply').length, 1, 'the applied one is not shown again');
});

const HOSTILE = 'Total ![[x]] <img src=x onerror=alert(1)> $$ ‮evil​ zero';
const rentSentence = '- Monthly rent: 40,000–95,000 NT$.';
/** Puts `inside` into the sentence the edit changes (the window of an edit is its own sentence: text in the next sentence is not shown). */
const intoRent = (w, inside) => {
  const f = w.files.get('rent');
  f.detail = f.detail.replace(rentSentence, () => `- Monthly rent: ${inside} 40,000–95,000 NT$.`);
  f.hash = S.detailAiHash(f.detail);
};
const REPLACE_RENT = [edit('rent', 'detail', '40,000–95,000 NT$', '40,000–90,000 NT$')];

test('window: an edit the checker lets through is shown as plain text: no Markdown, no HTML, invisible characters as marks', async () => {
  const w = world({ issues: [issue('number', REPLACE_RENT, `${HOSTILE} [[Rent]] **bold**`)] });
  w.cards.find(card => card.id === 'rent').title = 'Rent‮';
  intoRent(w, '![[x]] Zero​width ‮evil **b** [[Rent]]');
  assert.equal(w.preview(0).kind, 'edit', 'what the checker lets through: the sentence has an embed, a link, Markdown marks and control marks in it');
  const { modal } = await open(w);
  assert.deepEqual(all(modal.contentEl, 'vam-check-message').map(item => item.text), ['Total ![[x]] <img src=x onerror=alert(1)> $$ ⟦U+202E⟧evil⟦U+200B⟧ zero [[Rent]] **bold**']);
  const body = all(modal.contentEl, 'vam-check-body').map(item => item.text);
  assert.equal(body.length, 2);
  // The window of an edit starts after the "!" (a sentence end for the checker); the rest is shown as it is, marks included.
  assert.ok(body[0].includes('[[x]] Zero⟦U+200B⟧width ⟦U+202E⟧evil **b** [[Rent]] 40,000–95,000'), body[0]);
  assert.ok(body[1].includes('[[x]] Zero⟦U+200B⟧width ⟦U+202E⟧evil **b** [[Rent]] 40,000–90,000'), body[1]);
  assert.equal(findAll(modal.contentEl, item => ['img', 'a', 'script', 'iframe', 'strong', 'em'].includes(item.tag)).length, 0, 'nothing became an element');
  assert.equal(findAll(modal.contentEl, item => item.innerHTML !== undefined || item.innerText !== undefined).length, 0, 'no HTML was assigned');
  assert.ok(findAll(modal.contentEl, item => item.text.includes('Rent⟦U+202E⟧')).length > 0, 'a card name is a text too');
});

test('window: an issue the checker lists (the sentence has an HTML tag) is only listed: its message is plain text, no before or after', async () => {
  const w = world({ issues: [issue('number', REPLACE_RENT, `${HOSTILE} [[Rent]]`)] });
  intoRent(w, '<img src=x onerror=alert(1)>');
  const preview = w.preview(0);
  assert.equal(preview.kind, 'look', 'a "<" in the note makes the card read-only for the checker');
  assert.equal(preview.listed, 'read-only');
  const { modal } = await open(w);
  const [row] = rowsOf(modal);
  assert.equal(find(row, item => hasCls(item, 'vam-check-kind')).text, 'Please take a look');
  assert.equal(all(row, 'vam-check-edit').length + all(row, 'vam-check-body').length, 0, 'no before or after');
  assert.equal(find(row, item => hasCls(item, 'vam-check-message')).text, 'Total ![[x]] <img src=x onerror=alert(1)> $$ ⟦U+202E⟧evil⟦U+200B⟧ zero [[Rent]]');
  assert.equal(findAll(modal.contentEl, item => ['img', 'a', 'script', 'iframe'].includes(item.tag)).length, 0);
  assert.equal(findAll(modal.contentEl, item => item.innerHTML !== undefined || item.innerText !== undefined).length, 0);
});

test('window: the edit row renders hostile strings as text (direct render, whatever the checker would let through)', () => {
  const hostile = '<img src=x onerror=alert(1)> ![[x]] [[Rent]] **b** <script>1</script>';
  const w = world();
  const { modal } = windowOf(w, { titleOf: () => `${hostile} Zero​` });
  const root = modal.contentEl;
  const holder = root.createDiv({ cls: 'vam-check-row' });
  const shown = S.shownEdit({ issueIndexes: [0], card: 'rent', field: 'detail', before: `${hostile}\n  indented\tTab`, after: `${hostile}‮ after`, footnote: 'dropped' });
  modal.render({ index: 0, element: holder, message: hostile, settled: false, preview: { kind: 'edit', index: 0, issue: { kind: 'number', message: hostile, cards: ['rent'], edits: [] }, result: {}, edits: [], shown: [shown], confirmSource: true } });
  const texts = all(holder, 'vam-check-body').map(item => item.text);
  assert.deepEqual(texts, [`${hostile}\n  indented\tTab`, `${hostile}⟦U+202E⟧ after`], 'one text node each, kept as written, marks for invisible ones');
  assert.equal(all(holder, 'vam-check-message')[0].text, hostile);
  assert.equal(all(holder, 'vam-check-note')[0].text, hostile, 'the row message is text too');
  assert.equal(findAll(holder, item => ['img', 'script', 'a', 'iframe'].includes(item.tag)).length, 0, 'no element came from the strings');
  assert.equal(findAll(holder, item => item.innerHTML !== undefined || item.innerText !== undefined).length, 0);
  assert.ok(all(holder, 'vam-check-source').length === 1, 'the source warning shows');
});

test('window: a change of white space only is visible in the row', async () => {
  const w = world({ issues: [issue('number', [edit('oven', 'detail', 'Delivery 3,500 and install 8,000.', 'Delivery 3,500  and install 8,000.')])] });
  const { modal } = await open(w);
  const texts = all(modal.contentEl, 'vam-check-body').map(item => item.text);
  assert.equal(texts.length, 2);
  assert.match(texts[0], /Delivery·3,500·and·install·8,000\./);
  assert.match(texts[1], /Delivery·3,500··and/);
});

test('window: long text in the edited sentence is not cut and can be reached by keyboard', async () => {
  const w = world({ issues: [FIX.rent] });
  const long = 'x'.repeat(5000);
  intoRent(w, long);
  const preview = w.preview(0);
  assert.equal(preview.kind, 'edit', 'what the checker lets through: a very long sentence');
  assert.ok(preview.shown[0].before.includes(long));
  const { modal } = await open(w);
  const bodies = all(modal.contentEl, 'vam-check-body');
  assert.equal(bodies.length, 2);
  assert.ok(bodies.every(item => item.text.includes(long)), 'both texts hold the whole sentence');
  assert.ok(all(modal.contentEl, 'vam-check-text').every(item => item.attrs.tabindex === '0'), 'the scrolling regions take the keyboard');
});

test('window: text in the next sentence is not part of the edit (the window is one sentence), long or hostile', async () => {
  const w = world({ issues: [FIX.rent] });
  const f = w.files.get('rent');
  f.detail = f.detail.replace(rentSentence, () => `${rentSentence} ${'y'.repeat(300)} ![[x]]`);
  f.hash = S.detailAiHash(f.detail);
  const { modal } = await open(w);
  assert.ok(all(modal.contentEl, 'vam-check-body').every(item => !item.text.includes('yyy') && !item.text.includes('![[x]]')));
});

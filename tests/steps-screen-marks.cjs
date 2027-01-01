// Every mark that only tells something can be cleared in one go, however many there are, and stays cleared when Obsidian is opened again.
// Kevin, 2026-12-24: 16 things to look at after a research, and no way to clear them; every test until then had put one there.
// The driver (support-screen-marks.cjs) is not told what to press: it tries what is on the screen. scripts/screen-marks.json says which marks
// there are, and scripts/check-screen-marks.mjs that none is missing from it. No AI call.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { load, obsidian } = require('./support.cjs');
const { loadLevels } = require('./support-replay.cjs');
const dom = require('./support-dom.cjs');
const { page } = require('./support-live-dom.cjs');
const { fewestLeft, openView, words, Notice, openNotices } = require('./support-screen-marks.cjs');

const { marks } = JSON.parse(readFileSync(path.join(__dirname, '../scripts/screen-marks.json'), 'utf8'));
const { aiProofKey } = load('core/book-pipeline/ai-proof.ts');
const { bookProofKey } = load('core/book-pipeline/round-plan.ts');
const { patchWebBasis, WEB_BASIS_KEY } = load('core/web-basis.ts');
const { unsourcedHash } = load('core/research-unsourced.ts');
const { otherLanguageNotice } = load('ui/other-language-notice.ts', { obsidian: { ...obsidian, Notice } });

const english = Object.values(load('i18n/en.ts')).find(value => value?.['ui.close']);
/** Whether a text on the screen is one of these keys, whatever stands in its places. */
const saysOneOf = keys => { const forms = keys.map(key => new RegExp(`^${english[key].split(/\{\d\}/).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 's')); return text => forms.some(form => form.test(text)); };

const { LevelSwitch } = loadLevels('experiences/visual-map/levels/level-switch.ts', { obsidian });
const { hasUncheckedPoints } = load('core/unchecked-points.ts');
const { summaryTextHash } = load('core/detail-ai-hash.ts');
const POINTS = 'Says it.\n\n- One\n- Two\n- Three';
/** The switch beside the name of the tree, with what it says about the points of its cards. */
const besideTree = (view, stageEl) => (stageEl.style.getPropertyValue ??= () => '1') && new LevelSwitch(
  { session: () => ({ map: view.map, notes: view.notes }), plugin: () => ({ app: view.app, settings: { mapView: 'levels' } }), mapCanvas: () => ({ stageEl, viewportEl: null, zoneEls: new Map([['c1', { label: { textContent: 'Tree', getAttribute: () => '0', getBBox: () => ({ width: 40 }) } }]]) }), edgeLayer: () => ({ zoneTreesNow: () => [{ rootId: 'c1', kind: 'topdown', ids: [...view.map.nodes.map(node => node.id), 'c0'] }] }), suspended: () => false },
  { unchecked: id => hasUncheckedPoints(view.notes.get(id)) },
  { order: () => ['c1'], flows: () => true, readable: () => true, choose() {}, levelsShown: () => null, pickedBelow: () => false, showLevels() {} }
).place();

const HOW_MANY = [1, 16, 100];
/** More presses than this for all of them together is no longer "in one go": open the list, press the button, and one to spare. */
const PRESSES = 3;

const ids = n => Array.from({ length: n }, (_, i) => `c${i + 1}`);
/** What stands over the map, on its cards and in its bars: a control that clears a mark may be in any of the three. */
const screen = view => {
  const el = dom.element('div');
  view.researchPaint.renderResearchProgress(el.createDiv(), null);
  view.mapExport.asNotes.renderTold(el.createDiv());
  view.backgroundBars.renderBackgroundBars(el.createDiv());
  if (view.map.bookPipeline) view.bookBar.renderBookPipelineBar(el.createDiv());
  // A page of its own: the dots need places on the screen (support-live-dom.cjs).
  if (view.guidePage) { view.guide.refresh(); el.children.push(view.guidePage); }
  if (view.pointsShown) besideTree(view, el.createDiv());
  const cards = el.createDiv();
  for (const node of view.map.nodes) {
    const card = cards.createDiv('vam-node'), note = view.notes.get(node.id);
    view.cardMarks.paintTreeTag(card, node.id);
    if (view.map.bookPipeline) view.cardBookFace.paintBookHeader(card.createDiv('vam-node-header'), node, note, view.cardBookFace.bookCardOf(node, note));
    if (note.titleSuggestion) view.titleSuggest.paintTitleSuggestion(card, node, note, note.titleSuggestion);
  }
  return el;
};
const all = (el, cls) => dom.findAll(el, item => dom.hasCls(item, cls));
/** Things on the screen with this class. */
const shown = cls => el => all(el, cls).length;
/** The number a text with this class gives: "16 things to look at". */
const said = cls => el => all(el, cls).reduce((sum, item) => sum + Number(/\d+/.exec(words(item))?.[0] ?? 1), 0);
const bar = text => el => all(el, 'vam-background-statusbar').filter(item => words(item).includes(text)).length;

const scenes = new Map();
/** `cases`: the kinds of one mark, each { put?, open?, count } as fewestLeft takes them; `few`: how many show when n are there. */
const scene = (id, cases) => scenes.set(id, cases);
/** What only names a button or stands in many places says nothing about whether the mark is gone. */
const own = mark => mark.keys.filter(key => !(key in (mark.notShown ?? {})));

const left = (kind, count) => ({
  put: (disk, n) => { disk.storage['vam-just-done:m'] = { done: [], left: ids(n).map((card, i) => ({ kind, id: card, backup: `Backup/${i + 1}.md` })) }; },
  count
});
/** Whatever the screen says about cards a run left: the orange count, and any other text over the map with a number in it. */
const overMap = el => said('vam-research-progress-open')(el) + said('vam-run-replaced')(el);
scene('run-left', {
  replaced: left('unsure', overMap),
  'replaced, old text not saved': { open: (view, _plugin, n, again) => { if (!again) for (const id of ids(n)) view.noteRecord.justDone.unsure('m', id, `${id}.md`); }, count: overMap },
  ...Object.fromEntries(['locked', 'vague', 'nothing', 'changed', 'busy'].map(kind => [kind, left(kind, overMap)])),
  // Said once for the whole run, whatever the number of cards.
  ...Object.fromEntries(['cross', 'not-started'].map(kind => [kind, { put: disk => { disk.storage['vam-just-done:m'] = { done: [], left: [{ kind, id: '' }] }; }, count: overMap, few: () => 1 }])),
  failed: { put: (disk, n) => { for (const note of disk.notes.slice(1, n + 1)) Object.assign(note, { status: 'error', lastError: 'x' }); }, count: overMap }
});
/** The text of a card that nothing from the web stands behind, as its note says it; an edited one is no longer that text. */
const fromMemory = edited => ({
  ...left('no-web', overMap),
  put: (disk, n) => {
    left('no-web').put(disk, n);
    for (const note of disk.notes.slice(1, n + 1)) {
      const fm = {}, text = { summary: note.summary ?? '', detail: note.detail ?? '' };
      patchWebBasis(fm, { webBasis: 'memory' }, () => text, () => text);
      Object.assign(note, text, { webBasis: fm[WEB_BASIS_KEY] }, edited ? { summary: 'My own words' } : {});
    }
  }
});
scenes.get('run-left')['nothing from the web'] = fromMemory(false);
scenes.get('run-left')['the picture was not looked at'] = left('no-picture', overMap);
/** Cards whose note ends with lines of its earlier version; `gone`: the user deleted them. */
const withOldLines = gone => {
  const scene = left('kept', overMap);
  return { ...scene, put: (disk, n) => { scene.put(disk, n); if (!gone) for (const note of disk.notes.slice(1, n + 1)) note.detail = 'D\n\n> [!note] Earlier version (not kept in the rewrite)\n> 12 seats'; } };
};
// Closing the list keeps them: only taking one, 「不要」 or clearing them all together does away with them.
scenes.get('run-left')['AI drafts'] = { open: (view, _plugin, n, again) => { if (!again) for (const id of ids(n)) view.noteRecord.justDone.keepDraft('m', { ids: [id], title: id, about: '', text: 'T', use: async () => 'no' }); }, count: overMap };
scenes.get('run-left')['old numbers put back'] = withOldLines(false);
scene('just-done', { done: { put: (disk, n) => { disk.storage['vam-just-done:m'] = { done: ids(n), left: [] }; }, count: said('vam-just-done') } });
const saved = what => ({ open: (view, _plugin, n, again) => { if (!again) for (const id of ids(n)) view.noteRecord.justDone.tellSaved('m', what(id)); }, count: shown('vam-saved-card'), few: () => 1 });
scene('points-unchecked', { points: { put: (disk, n) => { disk.notes = ids(n).map(id => ({ ...disk.notes[0], id, status: 'idea', detail: '', summary: POINTS, summaryTextHash: summaryTextHash(POINTS) })); }, open: view => { view.pointsShown = true; }, count: shown('vam-points-unchecked'), few: () => 1 } });
scene('saved-card', { saved: saved(id => ({ id })), 'not saved': saved(() => ({ failed: 'card', why: 'disk full' })), chat: saved(id => ({ path: `Backup/${id.slice(1)}.md` })), 'chat not saved': saved(() => ({ failed: 'chat', why: 'disk full' })) });
const checked = item => ({ open: (view, plugin, n, again) => { if (again) return; plugin.register ??= () => {}; plugin.app.workspace.on ??= () => ({}); view.containerEl ??= { isShown: () => true }; const { checks } = view.noteCheck; for (const id of ids(n)) checks.checks.set(id, { card: { id, path: `${id}.md`, title: id, mapId: 'm', mapPath: 'm.md' }, running: false, seen: false, left: [], texts: { summary: '', detail: '', preview: '' }, ...item }); }, count: shown('vam-check-line'), few: () => 1 });
const wrong = { id: '1', text: 'S', state: 'different', places: [{ part: 1, raw: 'S', core: 'S' }], pages: [] };
/** The same cards checked with one press: one line for all of them. */
const together = item => { const one = checked(item); return { ...one, open: (view, plugin, n, again) => { one.open(view, plugin, n, again); if (!again) view.noteCheck.desk.batches.batches.set('m', { mapId: 'm', mapPath: 'm.md', cards: ids(n).map(id => ({ id, path: `${id}.md`, title: id, mapId: 'm', mapPath: 'm.md' })), waiting: [], now: new Set(), ended: new Map(ids(n).map(id => [id, view.noteCheck.checks.of(id)])), was: new Map(), ending: false, running: false, seen: false }); } }; };
scene('note-check', { 'several cards': together({ items: [wrong] }), 'several clean': together({ items: [{ ...wrong, state: 'match' }] }), 'several at the limit': together({ items: [], why: 'budget', left: [{ key: 'T', text: 'T' }] }), 'several not finished': together({ items: [], why: 'stopped', left: [{ key: 'T', text: 'T' }] }), 'to look at': checked({ items: [wrong] }), clean: checked({ items: [{ ...wrong, state: 'match' }] }), 'not finished': checked({ items: [wrong], why: 'budget', left: [{ key: 'T', text: 'T' }] }), 'nothing compared': checked({ items: [], why: 'budget', left: [{ key: 'T', text: 'T' }] }), 'more than one check takes': checked({ items: [wrong], left: [{ key: 'T', text: 'T' }] }), stopped: checked({ items: [], why: 'stopped', left: [{ key: 'T', text: 'T' }] }) });
const exported = last => ({ open: (view, _plugin, n, again) => { if (!again) view.mapExport.asNotes.tell('m', last(n)); }, count: el => all(el, 'vam-note-export-told').filter(line => words(line)).length, few: () => 1 });
const came = (added, updated, index) => exported(n => ({ result: { added: added * n, updated: updated * n, index, first: 'a.md', batch: { root: '/gone', at: 0, steps: [], folders: [], before: {} } }, vault: { name: 'Brain', root: '/gone' }, folder: 'Read', root: '/map' }));
scene('note-export-told', { added: came(1, 0, 'none'), updated: came(0, 1, 'none'), contents: came(0, 0, 'made'), 'contents updated': came(0, 0, 'updated'), 'contents left': came(0, 0, 'edited'), nothing: came(0, 0, 'none'), kept: exported(n => ({ stayed: n })) });
scene('research-rest', { rest: { put: (disk, n) => { disk.storage['vam-just-done:m'] = { done: [], left: [], rest: { depth: 'full', ids: ids(n) } }; }, count: said('vam-research-rest') } });
/** `n` cards whose number changed, each quoted by the first card, or a finished fix that left `n` cards; shown as one line. */
const behind = by => ({
  put: (disk, n) => {
    const link = disk.notes.slice(1, n + 1).map(note => `It is 312,000 (see [[${note.id}]]).`);
    disk.notes[0].detail = link.join('\n');
    disk.storage['vam-number-changes:m'] = Object.fromEntries(disk.notes.slice(1, n + 1).map(note => [note.id, { before: { summary: 's', detail: 'It is 312,000.' } }]));
    for (const note of disk.notes.slice(1)) Object.assign(note, by(note));
  },
  open: view => { view.researchBar.numberFix.start = () => {}; view.researchAll.zonesAllowed = () => true; },
  count: shown('vam-number-fix'), few: () => 1
});
const { detailAiHash } = load('core/detail-ai-hash.ts');
const aiWrote = () => ({ detail: 'It is 284,000.', detailAiHash: detailAiHash('It is 284,000.') });
scene('numbers-behind', {
  ai: behind(aiWrote), you: { ...behind(() => ({ detail: 'It is 284,000.', detailAiHash: detailAiHash('x') })), counts: [16] },
  both: { ...behind(note => (note.id === 'c1' ? aiWrote() : { detail: 'It is 284,000.', detailAiHash: detailAiHash('x') })), counts: [16] },
  done: { ...behind(aiWrote), open: (view, _plugin, n, again) => { behind(aiWrote).open(view); if (!again) view.researchBar.numberFix.done = { mapId: 'm', changed: [...ids(n), 'finished'].map(card => ({ card, edits: [] })), kept: ids(n), left: ids(n).flatMap(id => [{ id, why: 'ui.number_fix_left_none' }, { id: `${id} look`, why: 'ui.number_fix_left_unsure', sentences: ['It is 312,000.'] }]), sources: new Set(ids(n)), step: null }; } }
});
/** `n` cards that say they are affected, with this reason; `manual`: why the proofread keeps them as they are. */
const affected = (why, manual, notes = () => {}) => ({
  put: (disk, n) => disk.notes.slice(1, n + 1).forEach(notes),
  open: (view, _plugin, n) => {
    const changes = { changed: new Set(), affected: new Set(ids(n)), why: new Map(why ? ids(n).map(id => [id, { kind: 'affected', viaChanged: false, ...why }]) : []) };
    view.treeAlignment.treeChanges = () => changes;
    if (manual) view.treeProof.manualReasonOf = () => manual;
  },
  count: shown('vam-change-tag')
});
/** The other reasons differ in their words, not in what can be pressed: one number of them is enough. */
const reasons = kinds => Object.fromEntries(Object.entries(kinds).map(([name, kind]) => [name, { ...kind, counts: [16], presses: 2 }]));
scene('tag-affected', { affected: affected(), ...reasons({
  'one below': affected({ below: ['c0'] }), 'more below': affected({ below: ['c0', 'c1'] }), 'cards came or went': affected({ below: [] }),
  ...Object.fromEntries(['calc', 'source', 'refused', 'own'].map(reason => [reason, affected(undefined, reason)])),
  locked: affected(undefined, undefined, note => { note.aiLocked = true; })
}) });
const proof = mark => ({ put: (disk, n) => { const view = openView(disk); view.treeProof.keptMarks.save(view.map, [], { answer: [], outdated: [], [mark]: ids(n) }); }, count: shown(`is-${mark}`) });
scene('tag-answer', { answer: proof('answer') });
scene('tag-outdated', { outdated: proof('outdated') });
const unsourced = count => ({ put: disk => { for (const note of disk.notes.slice(1)) note.researchUnsourced = [{ count, hash: unsourcedHash(note) }]; }, count: shown('is-unsourced') });
scene('tag-unsourced', { unsourced: unsourced(3), 'no source opens': unsourced(0) });
scene('format-unmet', { format: { put: disk => { for (const note of disk.notes.slice(1)) note.detailFormatIssues = ['3 points asked, 1 found']; }, count: shown('is-format') } });
/**
 * A finished book with one thing left in each chapter (`reason` says of what kind), or with all of them in the whole-book proofread; `locked`:
 * the chapters the AI may not touch. The proofread is of the text as it stands (`key`), else VAM checks again before it says who must act.
 */
const book = ({ reason = () => 'unfixable', locked = () => false, whole = false }) => (disk, n) => {
  const slot = (key, open) => ({ key, attempts: 0, round: 2, step: 'proof', done: true, checked: 1, fixed: n, open });
  const item = i => ({ id: `${i}`, quote: `q${i}`, problem: 'p', reason: reason(i) });
  disk.notes.forEach((note, i) => { Object.assign(note, { pipelineStage: 'checked', ...(locked(i) ? { aiLocked: true } : {}) }); });
  const at = '2026-12-24T00:00:00.000Z', order = disk.notes.map(note => note.id), texts = disk.notes.map(note => note.detail);
  disk.book = { v: 1, runId: 'r1', phase: 'done', status: 'running', order, globalPlanned: true, attempts: { global: 1 }, revisions: {}, budget: { used: 1, limit: 300 }, revision: 1, startedAt: at, phaseStartedAt: at,
    bookProof: slot(bookProofKey(texts), whole ? ids(n).map((_id, i) => item(i + 1)) : []),
    aiProof: Object.fromEntries(order.map((id, i) => [id, slot(aiProofKey(0, texts[i]), i && !whole ? [item(i)] : [])])) };
};
const noticed = el => Number(/(\d+) notices/.exec(all(el, 'vam-book-done-counts').map(words).join())?.[1] ?? 0);
/** The rows still to do, the number the title of the bar gives, and the count of notices that skipping may not leave behind. */
const rows = el => Math.max(all(el, 'vam-book-unfinished-item').filter(item => !dom.hasCls(item, 'is-skipped')).length, Number(/(\d+) left for you/.exec(all(el, 'vam-book-bar-title').map(words).join())?.[1] ?? 0), noticed(el));
/** A book is slow to draw over and over: two presses are enough for it, and in one of a hundred chapters only the control the smaller one was cleared with is tried. */
const small = kind => ({ ...kind, counts: [1, 16], presses: 2 });
const hundred = (kind, only) => ({ ...kind, counts: [100], only });
const must = kind => ({ put: book(kind), count: rows });
scene('book-must', {
  'the user must': small(must({})), 'a hundred': hundred(must({}), /skip-all/),
  ...reasons({ 'the whole book': must({ whole: true }), locked: must({ reason: () => 'not_fixed', locked: () => true }), both: must({ locked: i => i % 2 === 0 }) })
});
const notices = { put: book({ reason: () => 'source_unreachable' }), count: noticed };
scene('book-left', { notices: small(notices), 'a hundred': hundred(notices, /hints-close/) });
const seams = { put: (disk, n) => { book({})(disk, n); Object.assign(disk.book, { phase: 'gate2' }); for (const note of disk.notes.slice(1, n + 1)) note.pipelineSeam = 'v2'; }, count: shown('is-seam') };
scene('book-seam', { seams: small(seams), 'a hundred': hundred(seams, /Check seam|checked all/) });
const titles = disk => { for (const note of disk.notes.slice(1)) note.titleSuggestion = { title: `New ${note.id}`, reason: 'r', for: note.title }; };
scene('title-bar', { titles: { put: titles, count: bar('title'), few: n => (n > 1 ? 1 : 0) } });
scene('tree-bar', {
  proposals: {
    open: (_view, plugin, n) => plugin.pendingTreeProposals.set('m', ids(n).map(id => ({ kind: 'strengthen', targetId: id, reason: 'r', title: `T${id}`, basis: { targetTitle: 'x', targetParentId: 'c0' } }))),
    count: shown('vam-background-statusbar'), few: () => 1
  }
});
// Opening the outline ends the bar as well; its × must do it for someone who does not want to look.
const outline = task => ({ only: /×/, open: (view, _plugin, _n, again) => { if (!again) view.outlineAi.task = { mapPath: view.path, inputs: { target: {}, placement: 'tree' }, ...task }; }, count: shown('vam-background-statusbar'), few: () => 1 });
scene('outline-bar', { ready: outline({ state: 'done', markdown: '# A' }), stopped: outline({ state: 'stopped' }) });
scene('other-language', { notice: { open: (_view, _plugin, n, again) => { if (!again) for (const id of ids(n)) otherLanguageNotice(`Card ${id}`, 'ja'); }, count: () => openNotices().length, few: () => 1 } });

const { DamagedMapsNotice } = load('ui/damaged-maps-notice.ts', { obsidian: { ...obsidian, Notice } }, { createFragment: dom.createFragment });
scene('damaged-maps', { notice: { open: (_view, _plugin, n, again) => { if (again) return; const offers = new DamagedMapsNotice(() => {}); for (const id of ids(n)) offers.offer(id, { title: `Map ${id}`, savedAt: 1 }); }, count: () => openNotices().length, few: () => 1 } });

/** The map in a page with `n` buttons that each have a new feature nobody saw yet, or with the line of the first tasks. */
const guided = (view, n, tasks) => {
  const root = (view.guidePage = page().body).createDiv('vam-view');
  view.contentEl = root;
  const lit = Array.from({ length: n }, (_, i) => `vam-f${i + 1}`);
  for (const cls of lit) root.createEl('button', { cls, text: 'Share' });
  view.guide.host.features = lit.map(cls => ({ id: cls, name: 'ui.share', place: { kind: 'press', button: `.${cls}` }, tip: 'ui.guide_read_tip', text: 'ui.guide_read_text', help: 'read' }));
  if (!tasks) return;
  const controls = root.createDiv('vam-canvas-controls'), help = controls.createDiv('vam-map-legend');
  controls.box = { width: 1000, height: 700 }; help.box = { top: 650, width: 100, height: 30 };
  Object.defineProperty(view.layoutControls, 'legend', { value: { helpShown: false } });
};
scene('feature-dots', { dots: { only: /vam-guide-clear|vam-f1 /, presses: 2, open: (view, _plugin, n) => guided(view, n), count: shown('is-on-button') } });
const tasks = seen => ({ only: /vam-guide-(end|more)/, put: disk => { disk.guide = { firstTasks: 'on', guideSeen: seen }; }, open: view => guided(view, 0, true), count: shown('vam-guide-line'), few: () => 1 });
scene('first-tasks', { going: tasks([]), 'all seen': tasks(['task-read', 'task-ask', 'task-research', 'task-book', 'task-basics']) });

// The program remembers the last 500 closed hints. More of them than that in one bar can not be closed (Leon, 2026-12-24).
scene('bars-over-500', { titles: { counts: [600], presses: 1, put: titles, count: bar('title'), few: () => 1 } });

test('beside the bar of a picture book the meter shows nothing but what a research says of the text it wrote', () => {
  const beside = put => {
    const disk = { notes: ids(4).map((id, i) => ({ id: i ? `c${i}` : 'c0', title: id, summary: 'S', detail: 'D', status: 'completed' })), storage: {}, closedHints: [], files: [] };
    put(disk, 3);
    const el = dom.element('div'), view = openView(disk);
    view.bookBar.showsBookBar = () => true;
    view.researchPaint.renderResearchProgress(el, null);
    return overMap(el) + said('vam-just-done')(el);
  };
  assert.equal(beside(fromMemory(false).put), 3);
  assert.equal(beside(left('no-picture').put), 3);
  assert.equal(beside(withOldLines(false).put), 3);
  assert.equal(beside(left('locked').put), 0);
  assert.equal(beside(disk => { disk.storage['vam-just-done:m'] = { done: ids(3), left: [] }; }), 0);
});

test('old lines the user deleted from the note, or an undone research, are not told any more', () => {
  const shown = (scene, change = () => {}) => {
    const disk = { notes: ids(4).map((id, i) => ({ id: i ? `c${i}` : 'c0', title: id, summary: 'S', detail: 'D', status: 'completed' })), storage: {}, closedHints: [], files: [] };
    scene.put(disk, 3); disk.notes.slice(1).forEach(change);
    return overMap(screen(openView(disk)));
  };
  assert.deepEqual([shown(withOldLines(false)), shown(withOldLines(true))], [3, 0]);
  const picture = left('no-picture', overMap);
  const { textMark } = load('experiences/visual-map/just-done.ts', { obsidian });
  const before = textMark({ summary: 'Old', detail: 'D' });
  const written = { ...picture, put: (disk, n) => { picture.put(disk, n); for (const item of disk.storage['vam-just-done:m'].left) item.before = before; } };
  assert.deepEqual([shown(written), shown(written, note => { note.summary = 'Old'; })], [3, 0], 'the text it had before is back');
});

test('a card said to have nothing from the web is not told any more once its text is another one', () => {
  const shownAfter = edited => {
    const disk = { notes: ids(4).map((id, i) => ({ id: i ? `c${i}` : 'c0', title: id, summary: 'S', detail: 'D', status: 'completed' })), storage: {}, closedHints: [], files: [] };
    fromMemory(edited).put(disk, 3);
    return overMap(screen(openView(disk)));
  };
  assert.deepEqual([shownAfter(false), shownAfter(true)], [3, 0]);
});

test('the list and the scenes name the same marks', () => {
  assert.deepEqual([...scenes.keys()].filter(id => !marks.some(mark => mark.id === id)), []);
  assert.deepEqual(marks.filter(mark => mark.kind === 'tell' && !mark.red?.notTried && !scenes.has(mark.id)).map(mark => mark.id), []);
});

test('the driver itself: a way counts only when all go, stay away after a restart, and nothing of the user is lost', () => {
  const put = (disk, n) => { disk.storage.x = n; };
  const only = press => ({ put, draw: view => { const el = dom.element('div'); el.createEl('button', { text: 'x' }).addEventListener('click', () => press(view)); el.left = view.gone ? 0 : view.app.loadLocalStorage('x') ?? 0; return el; }, count: el => el.left });
  assert.equal(fewestLeft(only(view => view.app.saveLocalStorage('x', null)), 16).left, 0);
  assert.equal(fewestLeft(only(view => view.app.saveLocalStorage('x', view.app.loadLocalStorage('x') - 1)), 16).left, 13, 'one at a time');
  assert.equal(fewestLeft(only(view => { view.gone = true; }), 16).left, 16, 'gone only until Obsidian is opened again');
  assert.equal(fewestLeft(only(view => { view.app.saveLocalStorage('x', null); view.notes.delete('c1'); }), 16).left, 16, 'takes a card with it');
  assert.equal(fewestLeft(only(view => { view.app.saveLocalStorage('x', null); void view.app.vault.delete({ path: 'Backup/1.md' }); }), 16).left, 16, 'takes the saved old text with it');
});

for (const [id, cases] of scenes) {
  const mark = marks.find(item => item.id === id);
  test(`${id}: ${mark?.red ? 'known to be red' : 'all of them go in one go, and stay away'}`, () => {
    const stuck = [], seen = new Set(), says = saysOneOf(own(mark));
    for (const [name, one] of Object.entries(cases))
      for (const n of one.counts ?? HOW_MANY) {
        const result = fewestLeft({ ...one, draw: screen, says }, n, one.presses ?? PRESSES);
        for (const text of result.seen) seen.add(text);
        assert.equal(result.before, one.few ? one.few(n) : n, `${name}: ${n} must be on the screen before anything is pressed`);
        if (result.left) stuck.push(`${name}: of ${result.before} (${n} cards) at best ${result.left} are left, after ${result.tried} ways to press${result.by.length ? ` (best: ${result.by.join(', ')})` : ''}`);
      }
    const unseen = mark.red ? [] : own(mark).filter(key => ![...seen].some(saysOneOf([key])));
    assert.deepEqual(unseen, [], `"${id}" lists texts none of its scenes ever shows, so nobody knows whether they can be cleared. Show them in a scene, or say in "notShown" why not.`);
    if (mark.red) assert.notEqual(stuck.length, 0, `"${id}" can be cleared now: take "red" off it in scripts/screen-marks.json, so that it stays that way`);
    else assert.deepEqual(stuck, [], `"${id}" can not be cleared in one go.\n${stuck.join('\n')}`);
  });
}

module.exports = { scenes, screen };

test('points the AI wrote without looking anything up are told of; looked up, or written by the user, they are not', () => {
  const quick = { status: 'idea', detail: '', summary: POINTS, summaryTextHash: summaryTextHash(POINTS) };
  assert.equal(hasUncheckedPoints(quick), true);
  for (const change of [{ status: 'completed' }, { detail: 'Mine.' }, { researchRetrievedAt: '2026-12-28' }, { summary: `${POINTS}\n- Mine` }, { summary: 'Says it.', summaryTextHash: summaryTextHash('Says it.') }])
    assert.equal(hasUncheckedPoints({ ...quick, ...change }), false, JSON.stringify(change));
  assert.equal(hasUncheckedPoints(undefined), false);
  assert.equal(hasUncheckedPoints({ ...quick, status: 'error' }), true, 'a research that failed looked nothing up');
  const { cardLook } = load('experiences/sharing/share-card-look.ts', { obsidian });
  assert.equal(cardLook(quick).uncheckedPoints, true, 'the exported page is told too');
  assert.equal('uncheckedPoints' in cardLook({ ...quick, status: 'completed' }), false);
});

test('the switch in sight says it, also when only another tree has such points', () => {
  const said = [], draw = LevelSwitch.prototype.draw;
  const trees = ['done', 'new'].map(rootId => ({ rootId, kind: 'knowledge', ids: [rootId, `${rootId}1`] }));
  LevelSwitch.prototype.draw = (_parent, unchecked) => { said.push(unchecked); return { dataset: {}, isConnected: true, remove() {}, setCssProps() {}, querySelector: () => null }; };
  const label = { textContent: 'Tree', getAttribute: () => '0', getBBox: () => ({ width: 40 }) };
  const place = (unchecked, mapView = 'levels') => { said.length = 0; new LevelSwitch(
    { session: () => ({ map: { id: 'm', nodes: [] } }), plugin: () => ({ settings: { mapView } }), mapCanvas: () => ({ stageEl: { style: { getPropertyValue: () => '1' } }, zoneEls: new Map(trees.map(({ rootId }) => [rootId, { label }])) }), edgeLayer: () => ({ zoneTreesNow: () => trees }), suspended: () => false },
    { unchecked },
    { order: () => [], flows: () => true, readable: () => true, levelsShown: () => null, pickedBelow: () => false }).place(); return [...said]; };
  try {
    assert.deepEqual(place(id => id === 'new1'), [true, true]);
    assert.deepEqual(place(() => false), [false, false]);
    assert.deepEqual(place(() => true, 'all'), [false, false], 'editing shows no points');
  } finally { LevelSwitch.prototype.draw = draw; }
});

// Every mark that only tells something can be cleared in one go, however many there are, and stays cleared when Obsidian is opened again.
// Kevin, 2026-12-24: 16 things to look at after a research, and no way to clear them; every test until then had put one there.
// The driver (support-screen-marks.cjs) is not told what to press: it tries what is on the screen. scripts/screen-marks.json says which marks
// there are, and scripts/check-screen-marks.mjs that none is missing from it. No AI call.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { load, obsidian } = require('./support.cjs');
const dom = require('./support-dom.cjs');
const { fewestLeft, openView, words, Notice, openNotices } = require('./support-screen-marks.cjs');

const { marks } = JSON.parse(readFileSync(path.join(__dirname, '../scripts/screen-marks.json'), 'utf8'));
const { unsourcedHash } = load('core/research-unsourced.ts');
const { otherLanguageNotice } = load('ui/other-language-notice.ts', { obsidian: { ...obsidian, Notice } });

const HOW_MANY = [1, 16, 100];
/** More presses than this for all of them together is no longer "in one go": open the list, press the button, and one to spare. */
const PRESSES = 3;

const ids = n => Array.from({ length: n }, (_, i) => `c${i + 1}`);
/** What stands over the map, on its cards and in its bars: a control that clears a mark may be in any of the three. */
const screen = view => {
  const el = dom.element('div');
  view.researchPaint.renderResearchProgress(el.createDiv(), null);
  view.backgroundBars.renderBackgroundBars(el.createDiv());
  const cards = el.createDiv();
  for (const node of view.map.nodes) {
    const card = cards.createDiv('vam-node'), note = view.notes.get(node.id);
    view.cardMarks.paintTreeTag(card, node.id);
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

const left = (kind, count) => ({
  put: (disk, n) => { disk.storage['vam-just-done:m'] = { done: [], left: ids(n).map((card, i) => ({ kind, id: card, backup: `Backup/${i + 1}.md` })) }; },
  count
});
/** Whatever the screen says about cards a run left: the orange count, and any other text over the map with a number in it. */
const overMap = el => said('vam-research-progress-open')(el) + said('vam-run-replaced')(el);
scene('run-left', {
  replaced: left('unsure', overMap),
  ...Object.fromEntries(['locked', 'vague', 'nothing', 'changed', 'busy'].map(kind => [kind, left(kind, overMap)])),
  failed: { put: (disk, n) => { for (const note of disk.notes.slice(1, n + 1)) Object.assign(note, { status: 'error', lastError: 'x' }); }, count: overMap }
});
scene('just-done', { done: { put: (disk, n) => { disk.storage['vam-just-done:m'] = { done: ids(n), left: [] }; }, count: said('vam-just-done') } });
scene('research-rest', { rest: { put: (disk, n) => { disk.storage['vam-just-done:m'] = { done: [], left: [], rest: { depth: 'full', ids: ids(n) } }; }, count: said('vam-research-rest') } });
scene('tag-affected', {
  affected: { open: (view, _plugin, n) => { const changes = { changed: new Set(), affected: new Set(ids(n)), why: new Map() }; view.treeAlignment.treeChanges = () => changes; }, count: shown('vam-change-tag') }
});
const proof = mark => ({ put: (disk, n) => { const view = openView(disk); view.treeProof.keptMarks.save(view.map, [], { answer: [], outdated: [], [mark]: ids(n) }); }, count: shown(`is-${mark}`) });
scene('tag-answer', { answer: proof('answer') });
scene('tag-outdated', { outdated: proof('outdated') });
scene('tag-unsourced', { unsourced: { put: disk => { for (const note of disk.notes.slice(1)) note.researchUnsourced = [{ count: 1, hash: unsourcedHash(note) }]; }, count: shown('is-unsourced') } });
const titles = disk => { for (const note of disk.notes.slice(1)) note.titleSuggestion = { title: `New ${note.id}`, reason: 'r', for: note.title }; };
scene('title-bar', { titles: { put: titles, count: bar('title'), few: n => (n > 1 ? 1 : 0) } });
scene('tree-bar', {
  proposals: {
    open: (_view, plugin, n) => plugin.pendingTreeProposals.set('m', ids(n).map(id => ({ kind: 'strengthen', targetId: id, reason: 'r', title: `T${id}`, basis: { targetTitle: 'x', targetParentId: 'c0' } }))),
    count: shown('vam-background-statusbar'), few: () => 1
  }
});
// Opening the outline ends the bar as well; its × must do it for someone who does not want to look.
scene('outline-bar', { ready: { only: /×/, open: (view, _plugin, _n, again) => { if (!again) view.outlineAi.task = { mapPath: view.path, state: 'done', markdown: '# A', inputs: { target: {}, placement: 'tree' } }; }, count: shown('vam-background-statusbar'), few: () => 1 } });
scene('other-language', { notice: { open: (_view, _plugin, n, again) => { if (!again) for (const id of ids(n)) otherLanguageNotice(`Card ${id}`, 'ja'); }, count: () => openNotices().length, few: () => 1 } });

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
    const stuck = [];
    for (const [name, one] of Object.entries(cases))
      for (const n of HOW_MANY) {
        const result = fewestLeft({ ...one, draw: screen }, n, PRESSES);
        assert.equal(result.before, one.few ? one.few(n) : n, `${name}: ${n} must be on the screen before anything is pressed`);
        if (result.left) stuck.push(`${name}: of ${result.before} (${n} cards) at best ${result.left} are left, after ${result.tried} ways to press${result.by.length ? ` (best: ${result.by.join(', ')})` : ''}`);
      }
    if (mark.red) assert.notEqual(stuck.length, 0, `"${id}" can be cleared now: take "red" off it in scripts/screen-marks.json, so that it stays that way`);
    else assert.deepEqual(stuck, [], `"${id}" can not be cleared in one go.\n${stuck.join('\n')}`);
  });
}

module.exports = { scenes, screen };

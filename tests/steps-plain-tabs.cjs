// 白話 tabs (W2): the choices a tab is made of, the tab a tree shows, and what showing it may and may not touch. The picture only; Map.md and the notes stay.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load, obsidian } = require('./support.cjs');
const { fast, raHarness, settled, notices } = require('./support-research-plan.cjs');
const opts = load('core/plain-language/style-options.ts', { obsidian });
const tabs = load('core/plain-language/tabs.ts', { obsidian });
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const words = {
  group: g => `G-${g}`, value: (g, v) => `V-${g}-${v}`, line: (g, v) => `${g}=${v}.`, extra: x => `EXTRA ${x}.`, facts: 'FACTS.'
};

test('the instruction is composed from the six choices, the extra sentence and the rule that facts stay, within the limit', () => {
  const text = opts.composeInstruction(opts.PLAIN_PRESETS.kid, '多用做菜當例子', words);
  assert.match(text, /^G-aud=V-aud-kid\. G-tone=V-tone-gentle\./);
  assert.ok(text.includes('EXTRA 多用做菜當例子.'));
  assert.ok(text.endsWith('FACTS.'));
  assert.ok(text.length <= tabs.PLAIN_INSTRUCTION_MAX);
  assert.ok(opts.composeInstruction(opts.PLAIN_PRESETS.plain, 'x'.repeat(500), words).length <= tabs.PLAIN_INSTRUCTION_MAX);
  assert.ok(!opts.composeInstruction(opts.PLAIN_PRESETS.plain, '  ', words).includes('EXTRA'));
});

test('stored choices come back, anything unknown falls back to the Plain preset, and the extra sentence is cut', () => {
  const back = opts.readChoices(opts.choiceOptions({ ...opts.PLAIN_PRESETS.kid, tone: 'nonsense' }, 'abc'));
  assert.equal(back.choices.aud, 'kid');
  assert.equal(back.choices.tone, opts.PLAIN_PRESETS.plain.tone);
  assert.equal(back.extra, 'abc');
  assert.deepEqual(opts.readChoices(undefined).choices, opts.PLAIN_PRESETS.plain);
  assert.equal(opts.readChoices({ extra: 'y'.repeat(500) }).extra.length, opts.PLAIN_EXTRA_MAX);
});

test('deleting the last tab keeps an empty list, so the tree is not offered the default tab again; other trees stay', () => {
  const t = { id: 'plain', name: 'P', instruction: 'i', preview: true };
  const stored = tabs.withPlainTabs(undefined, 'r1', [t]);
  assert.equal(tabs.hasPlainTabs(stored, 'r1'), true);
  assert.equal(tabs.hasPlainTabs(stored, 'r2'), false);
  assert.equal(tabs.withPlainTabs(stored, 'r1', []), undefined, 'without keepEmpty the key goes');
  const kept = tabs.withPlainTabs(tabs.withPlainTabs(stored, 'r2', [t]), 'r1', [], true);
  assert.equal(tabs.hasPlainTabs(kept, 'r1'), true);
  assert.equal(tabs.readPlainTabs(kept, 'r1').length, 0);
  assert.equal(tabs.readPlainTabs(kept, 'r2').length, 1);
});

const plainOf = (summary, tag = '白話') => ({ summary: `${tag}：${summary} 整整一大段話`, preview: `${tag}預覽：${summary}` });
async function tree({ children = 2 } = {}) {
  const h = await fast({ make: raHarness, knowledge: true, children });
  h.calls = [];
  h.confirms = [];
  h.mode = 'all';
  h.view.treeProof.levels.plainRun.confirm = async text => { h.confirms.push(text); return h.mode; };
  h.view.treeProof.levels.plainRun.call = async request => {
    h.calls.push(request);
    return { texts: new Map(request.cards.map(card => [card.id, plainOf(card.summary)])), rejected: new Map() };
  };
  h.sync = async () => { for (const node of h.view.map.nodes) h.view.notes.set(node.id, await h.repo.readNote(node.path, h.view.map)); };
  h.view.mapWrite.hydrate = h.sync;
  for (const node of [h.root, ...h.kids]) await h.repo.updateNote(node.path, { summary: `原文 ${node.id}`, autoPreview: `原文預覽 ${node.id}` });
  await h.sync();
  h.view.render = () => {};
  h.pv = h.view.treeProof.plain;
  h.files = () => JSON.stringify([...h.contents.entries()]);
  return h;
}

test('showing a tab writes nothing: Map.md and every note stay byte for byte, and going back draws the cards as they were', async () => {
  const h = await tree();
  await h.pv.select(h.root.id, 'plain');
  assert.equal(h.confirms.length, 1, JSON.stringify([notices, h.calls.length]));
  assert.equal(h.pv.activeTab(h.root.id), 'plain');
  const before = h.files();
  const nodes = h.view.map.nodes.map(node => ({ ...node }));
  const shown = h.pv.display(h.view.map.nodes);
  assert.ok(shown.every(node => node.height === undefined));
  assert.match(h.pv.summaryOf(h.kids[0].id), /^白話：原文/);
  assert.match(h.pv.previewOf(h.kids[0].id), /^白話預覽：/);
  assert.ok(h.pv.holds(h.kids[0].id));
  await h.pv.select(h.root.id, null);
  await h.pv.select(h.root.id, 'plain');
  assert.equal(h.confirms.length, 1, 'after that a click is enough: no second question');
  await h.pv.select(h.root.id, null);
  assert.equal(h.pv.any(), false);
  assert.equal(JSON.stringify(h.pv.display(h.view.map.nodes)), JSON.stringify(h.view.map.nodes));
  assert.equal(JSON.stringify(h.view.map.nodes), JSON.stringify(nodes), 'the map in memory is the same');
  assert.equal(h.files(), before, 'Map.md and the notes did not change');
  assert.equal(h.pv.holds(h.kids[0].id), false);
});

test('a refused confirmation shows nothing and changes nothing', async () => {
  const h = await tree();
  h.mode = null;
  const before = h.files();
  await h.pv.select(h.root.id, 'plain');
  assert.equal(h.pv.any(), false);
  assert.equal(h.files(), before);
  assert.match(notices.at(-1), /plain version yet|還沒有/);
});

test('the hover preview shows the tab\'s preview; a card with none shows the original, marked', async () => {
  const h = await tree();
  await h.pv.select(h.root.id, 'plain');
  h.pv.display(h.view.map.nodes);
  const note = { summary: 'S', preview: 'ORIGINAL' };
  const shown = h.pv.previewNote(h.kids[0].id, note);
  assert.match(shown.preview, /^白話預覽/);
  assert.match(shown.summary, /^白話/);
  assert.equal(h.pv.previewNote('someone-else', note), note);
});

test('a tab added with the dialog is saved with the map, written after its own confirmation, and at most three per tree', async () => {
  const h = await tree();
  const draft = n => ({ name: n, instruction: `風格${n} 十歲小孩`, preview: true, options: { aud: 'kid' } });
  await h.pv.addTab(h.root.id, draft('B'));
  assert.equal(h.pv.tabsOf(h.root.id).length, 2, 'the default tab is kept beside the new one');
  assert.equal(h.calls.at(-1).style, '風格B 十歲小孩');
  assert.equal(h.pv.activeTab(h.root.id), h.pv.tabsOf(h.root.id)[1].id);
  await h.pv.addTab(h.root.id, draft('C'));
  assert.equal(h.pv.tabsOf(h.root.id).length, 3);
  const calls = h.calls.length;
  await h.pv.addTab(h.root.id, draft('D'));
  assert.equal(h.pv.tabsOf(h.root.id).length, 3);
  assert.equal(h.calls.length, calls, 'no call for a fourth tab');
  assert.match(notices.at(-1), /3/);
});

test('changing the style writes every card again; changing only the name does not', async () => {
  const h = await tree();
  await h.pv.select(h.root.id, 'plain');
  const calls = h.calls.length;
  const tab = h.pv.tabsOf(h.root.id)[0];
  await h.pv.editTab(h.root.id, 'plain', { ...tab, name: '新名字' }, false);
  assert.equal(h.pv.tabsOf(h.root.id)[0].name, '新名字');
  assert.equal(h.calls.length, calls);
  await h.pv.editTab(h.root.id, 'plain', { ...tab, instruction: '新風格 說明' }, true);
  assert.equal(h.calls.length, calls + 1);
  assert.equal(h.calls.at(-1).cards.length, 3, 'every card, not only the missing ones');
  assert.equal(h.confirms.at(-1).missing, h.confirms.at(-1).all, 'one way to start: the whole tree');
});

test('deleting a tab removes it and the picture goes back to the tree; the default tab does not come back', async () => {
  const h = await tree();
  await h.pv.select(h.root.id, 'plain');
  await h.pv.deleteTab(h.root.id, 'plain');
  h.pv.display(h.view.map.nodes);
  assert.equal(h.pv.any(), false);
  assert.equal(h.pv.tabsOf(h.root.id).length, 0);
  assert.equal(h.pv.holds(h.kids[0].id), false);
});

test('the cards are placed on a copy for the longer texts: only what a taller card covers moves, and the map itself is never changed', async () => {
  const h = await tree();
  await h.pv.select(h.root.id, 'plain');
  const before = JSON.stringify(h.view.map.nodes);
  const cards = new Map();
  for (const node of h.view.map.nodes) cards.set(node.id, { offsetHeight: 600, offsetWidth: 320 });
  h.view.mapCanvas.cardEls = cards;
  h.view.mapCanvas.zoomTier = 'normal';
  h.pv.display(h.view.map.nodes);
  let painted = 0;
  h.view.render = () => painted++;
  await h.pv.afterPaint();
  const shown = h.pv.display(h.view.map.nodes);
  assert.ok(painted >= 1, 'a paint follows the new places');
  assert.ok(shown.some((node, at) => node.y !== h.view.map.nodes[at].y), 'a card moved on screen');
  assert.equal(JSON.stringify(h.view.map.nodes), before, 'the stored places did not');
  painted = 0;
  await h.pv.afterPaint();
  assert.equal(painted, 0, 'the same places and heights paint nothing more');
});

test('the wiring: a tab freezes cards (no drag, no handles, no settle write), and the zone bar and the tab texts are drawn', () => {
  const view = read('experiences/visual-map/view.ts');
  assert.match(view, /const pinned = \(!group && !rooted && !!barBox\) \|\| this\.treeProof\.plain\.any\(\)/);
  assert.match(read('styles.css'), /\.vam-plain-held \.vam-card-resize, \.vam-plain-held \.vam-card-resize-y, \.vam-plain-held \.vam-card-resize-corner \{ display: none; \}/);
  assert.match(view, /plain: \(\) => this\.treeProof\.plain\b/);
  assert.match(read('experiences/visual-map/keyboard-nav.ts'), /this\.host\.plain\(\)\.display\(placed\)/);
  assert.match(read('experiences/visual-map/card-fit.ts'), /querySelector\?\.\("\.vam-plain-held"\)\) return;/);
  assert.match(read('experiences/visual-map/edge-layer.ts'), /this\.host\.plainTabBar\(\)\.paint\(zones\)/);
  assert.match(read('experiences/visual-map/card-body.ts'), /plainSummary \|\|/);
});

test('share and export never read a tab: only the plain modules and the view know the plain keys', () => {
  const offenders = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.') || entry.name === 'tests') continue;
      const rel = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(rel);
      else if (/^(experiences\/sharing|.*export.*)\.ts$/.test(rel) || rel.startsWith('experiences/sharing')) {
        if (/plain-summary|plainTabs|readPlain|PlainView/.test(read(rel))) offenders.push(rel);
      }
    }
  };
  walk('experiences');
  assert.equal(offenders.length, 0, offenders.join());
});

test('a new tab whose confirmation is refused is not left behind; refusing for an existing tab keeps its settings', async () => {
  const h = await tree();
  const before = h.files();
  h.mode = null;
  const count = h.pv.tabsOf(h.root.id).length;
  let repaints = 0;
  h.view.render = () => repaints++;
  await h.pv.addTab(h.root.id, { name: 'B', instruction: '風格B 十歲小孩', preview: true, options: {} });
  assert.equal(h.pv.tabsOf(h.root.id).length, count, 'no empty tab after a cancel');
  assert.ok(repaints > 0, 'Z2: the tab bar is painted again, so the cancelled tab is not shown');
  assert.equal(h.pv.any(), false);
  assert.equal(h.files().includes('風格B'), false);
  assert.equal(h.calls.length, 0);
  assert.equal(before.includes('風格B'), false);
});

test('a deleted tab or new settings come back from the notice button, not from the map history', async () => {
  const h = await tree();
  const shown = [];
  await h.pv.select(h.root.id, 'plain');
  const tab = h.pv.tabsOf(h.root.id)[0];
  const undos = [];
  h.pv.offerUndo = (message, undo) => { shown.push(message); undos.push(undo); };
  await h.pv.editTab(h.root.id, 'plain', { ...tab, name: '新名字' }, false);
  await h.pv.deleteTab(h.root.id, 'plain');
  assert.equal(h.pv.tabsOf(h.root.id).length, 0);
  assert.equal(shown.length, 2);
  await undos[1]();
  assert.equal(h.pv.tabsOf(h.root.id).length, 1, 'the deleted tab is back');
  assert.equal(h.pv.tabsOf(h.root.id)[0].name, '新名字');
  await undos[0]();
  assert.equal(h.pv.tabsOf(h.root.id)[0].name, tab.name, 'the old settings are back');
});

test('writing a tab again says when the cards came back with the text they already had', async () => {
  const h = await tree();
  await h.pv.select(h.root.id, 'plain');
  const tab = h.pv.tabsOf(h.root.id)[0];
  await h.pv.editTab(h.root.id, 'plain', { ...tab, instruction: '另一個風格 說明' }, true);
  assert.match(notices.find(text => /same text|一模一樣/.test(text)) ?? '', /3/);
});

test('"Save and write again" is one action: refusing its confirmation leaves the settings and the files as they were', async () => {
  const h = await tree();
  await h.pv.select(h.root.id, 'plain');
  const tab = h.pv.tabsOf(h.root.id)[0];
  const stored = () => JSON.stringify(h.view.map.plainTabs);
  const mapBefore = stored();
  const filesBefore = h.files();
  h.mode = null;
  await h.pv.editTab(h.root.id, 'plain', { ...tab, name: '新名字', instruction: '新風格 國中生' }, true);
  assert.equal(stored(), mapBefore, 'the settings are not saved');
  assert.equal(h.files(), filesBefore, 'Map.md and the notes keep their bytes');
  h.mode = 'all';
  await h.pv.editTab(h.root.id, 'plain', { ...tab, name: '新名字', instruction: '新風格 國中生' }, true);
  assert.equal(h.pv.tabsOf(h.root.id)[0].name, '新名字', 'saved with the run once confirmed');
  assert.equal(h.calls.at(-1).style, '新風格 國中生');
});

// W3: older / edited / new cards of a tab.
const raw = (h, node) => h.app.vault.read(h.app.vault.getAbstractFileByPath(node.path));
async function shown(h) {
  await h.pv.select(h.root.id, 'plain');
  h.pv.display(h.view.map.nodes);
  await h.pv.afterPaint();
}

test('a card whose original summary was written again is "older"; writing that one card calls once, backs the old one up and is one undo step', async () => {
  const h = await tree();
  await shown(h);
  assert.equal(h.pv.stateOf(h.kids[0].id), 'fresh');
  assert.equal(h.pv.stateOf(h.kids[1].id), 'fresh');
  await h.repo.updateNote(h.kids[0].path, { summary: '原文 新的一版', autoPreview: '原文預覽 新的一版' });
  h.view.notes.set(h.kids[0].id, await h.repo.readNote(h.kids[0].path, h.view.map));
  h.pv.cache.clear(); // the test vault's files keep one modification time; a real edit changes it
  await h.pv.afterPaint();
  assert.equal(h.pv.stateOf(h.kids[0].id), 'older');
  assert.equal(h.pv.stateOf(h.kids[1].id), 'fresh', 'only the changed card is older');
  assert.equal(JSON.stringify(h.pv.differing(h.root.id).map(card => card.id)), JSON.stringify([h.kids[0].id]), 'Z2: the tab counts the cards that differ from the original; nothing is rewritten by itself');
  const others = [await raw(h, h.root), await raw(h, h.kids[1])];
  const steps = [];
  h.view.session.history.pushSolo = entry => steps.push(entry);
  const callsBefore = h.calls.length;
  const backups = () => [...h.contents.keys()].filter(file => /Backup/i.test(file)).length;
  const saved = backups();
  const old = await raw(h, h.kids[0]);
  await h.pv.regenerate(h.kids[0].id);
  assert.equal(h.confirms.at(-1).all, 1);
  assert.equal(h.calls.length, callsBefore + 1);
  assert.deepEqual([...h.calls.at(-1).cards.map(card => card.id)], [h.kids[0].id], 'only that card is sent');
  assert.ok(backups() > saved, 'the old plain version was backed up');
  assert.deepEqual([await raw(h, h.root), await raw(h, h.kids[1])], others, 'no other card changes');
  await h.pv.afterPaint();
  assert.equal(h.pv.stateOf(h.kids[0].id), 'fresh');
  assert.match(h.pv.summaryOf(h.kids[0].id), /新的一版/);
  assert.equal(steps.length, 1);
  await steps[0].undo();
  assert.equal(await raw(h, h.kids[0]), old);
});

test('cancelling the question of one card changes nothing', async () => {
  const h = await tree();
  await shown(h);
  await h.repo.updateNote(h.kids[0].path, { summary: '原文 新的一版', autoPreview: '原文預覽 新的一版' });
  const before = h.files();
  h.mode = null;
  const callsBefore = h.calls.length;
  await h.pv.regenerate(h.kids[0].id);
  assert.equal(h.calls.length, callsBefore);
  assert.equal(h.files(), before);
});

test('a plain version the user edited is "edited": writing that card asks nothing, calls nothing and leaves it; a whole rewrite skips it and says so', async () => {
  const h = await tree();
  await shown(h);
  const file = h.app.vault.getAbstractFileByPath(h.kids[0].path);
  await h.app.vault.process(file, text => text.replace('白話：', '我改過的：'));
  await h.repo.updateNote(h.kids[0].path, { summary: '原文 又改了', autoPreview: '原文預覽 又改了' });
  h.view.notes.set(h.kids[0].id, await h.repo.readNote(h.kids[0].path, h.view.map));
  h.pv.cache.clear();
  await h.pv.afterPaint();
  assert.equal(h.pv.stateOf(h.kids[0].id), 'edited', 'edited wins over older');
  const mine = await raw(h, h.kids[0]);
  const asked = h.confirms.length;
  const callsBefore = h.calls.length;
  await h.pv.regenerate(h.kids[0].id);
  assert.equal(h.confirms.length, asked);
  assert.equal(h.calls.length, callsBefore);
  assert.equal(await raw(h, h.kids[0]), mine);
  await h.view.treeProof.levels.start('plain', [h.root.id], { tabId: 'plain', redo: true });
  assert.equal(await raw(h, h.kids[0]), mine, 'the whole rewrite leaves it');
  assert.match(h.confirms.at(-1).body, /edited|改過/);
});

test('a card added after the tab was written has no plain version: it shows the original and "write this one" writes only it', async () => {
  const h = await tree();
  await shown(h);
  const extra = h.kids[1];
  const text = await raw(h, extra);
  const file = h.app.vault.getAbstractFileByPath(extra.path);
  await h.app.vault.process(file, current => current.replace(/^plain-[a-z]+-plain:.*\n/gm, '').replace(/<!-- vam-plain:plain -->[\s\S]*?<!-- \/vam-plain:plain -->/, ''));
  assert.notEqual(await raw(h, extra), text);
  h.pv.cache.delete(extra.id);
  await h.pv.afterPaint();
  assert.equal(h.pv.stateOf(extra.id), 'none');
  assert.equal(h.pv.summaryOf(extra.id), undefined);
  const callsBefore = h.calls.length;
  await h.pv.regenerate(extra.id);
  assert.equal(h.calls.length, callsBefore + 1);
  assert.deepEqual([...h.calls.at(-1).cards.map(card => card.id)], [extra.id]);
  await h.pv.afterPaint();
  assert.equal(h.pv.stateOf(extra.id), 'fresh');
});

test('a map nobody gave a tab, and the original notes, are untouched by all of this', async () => {
  const h = await tree();
  const before = h.files();
  h.pv.display(h.view.map.nodes);
  assert.equal(h.pv.stateOf(h.kids[0].id), undefined, 'no tab shown: no state, no button');
  assert.equal(h.files(), before);
});

test('folding a card on a tab is this view only: Map.md stays byte for byte, the original tree still writes its folds, and going back drops them', async () => {
  const h = await tree();
  const stored = h.view.map.nodes.find(node => node.id === h.kids[0].id);
  const original = !!stored.collapsed;
  assert.equal(h.pv.toggleFold(h.kids[0].id), false, 'with no tab shown the fold is the usual written one');
  await h.pv.select(h.root.id, 'plain');
  h.pv.display(h.view.map.nodes);
  const before = h.files();
  assert.equal(h.pv.toggleFold(h.kids[0].id), true);
  assert.equal(h.pv.folded(h.view.map.nodes).find(node => node.id === h.kids[0].id).collapsed, !original, 'drawn folded the other way');
  assert.equal(!!stored.collapsed, original, 'the map itself is not changed');
  assert.equal(h.files(), before, 'nothing written');
  await h.pv.select(h.root.id, null);
  assert.equal(h.pv.folded(h.view.map.nodes).find(node => node.id === h.kids[0].id).collapsed, original, 'back on the original the fold is gone, before any repaint');
});

test('a card with no plain version is listed by the tab even when a folded card hides it, and picking it unfolds the cards above it', async () => {
  const h = await tree();
  const lost = h.kids[0].id;
  h.view.treeProof.levels.plainRun.call = async request => ({
    texts: new Map(request.cards.filter(card => card.id !== lost).map(card => [card.id, plainOf(card.summary)])),
    rejected: new Map([[lost, 'links']])
  });
  await h.pv.select(h.root.id, 'plain');
  h.pv.display(h.view.map.nodes);
  assert.deepEqual(JSON.stringify(h.pv.missing(h.root.id).map(card => card.id)), JSON.stringify([lost]));
  assert.equal(h.pv.toggleFold(h.root.id), true);
  const rootFolded = () => h.pv.folded(h.view.map.nodes).find(node => node.id === h.root.id).collapsed;
  const was = rootFolded();
  const before = h.files();
  h.pv.reveal(lost);
  assert.equal(rootFolded(), false, 'the parent is unfolded for this view');
  assert.ok(was === true || was === false);
  assert.equal(h.files(), before, 'Map.md and the notes are not written');
});

test('the tab bar offers the list of cards without a plain version and a retry', () => {
  const bar = read('experiences/visual-map/plain-tab-bar.ts');
  assert.match(bar, /view\.missing\(rootId\)/);
  assert.match(bar, /view\.reveal\(card\.id\)/);
  assert.match(bar, /plain_missing_retry_0/);
});

test('a card of a tab can be edited by the user: the ⋯ list and a double click open the editor, the text is stored as the user\'s own; the card itself has no buttons', () => {
  const body = read('experiences/visual-map/card-body.ts');
  assert.doesNotMatch(body, /createEl\("button"|vam-plain-mark|paintPlainDetail/, 'no always-on button or tab-name text on the card');
  assert.match(read('experiences/visual-map/card-actions.ts'), /id: "plain-edit",[\s\S]{0,700}ctx\.host\.plainEdit/);
  assert.match(read('experiences/visual-map/view.ts'), /plainEdit: card => this\.treeProof\.plain\.editText\(card\.id\)/);
  assert.match(body, /addEventListener\("dblclick"[\s\S]{0,120}plainView\.editText\(node\.id\)/);
  assert.match(read('experiences/visual-map/plain-detail-reader.ts'), /plain_edit_open/);
  const store = load('core/plain-language/note-store.ts', { obsidian });
  const written = store.writePlain('---\ntitle: A\n---\n\n## S\n\nx\n', 'p1', { summary: '我自己寫的', preview: '', source: 'v1:old', hash: 'v1:user' }, 'Plain');
  const back = store.readPlain(written, 'p1');
  assert.equal(back.summary, '我自己寫的');
  assert.notEqual(back.hash, store.plainTextHash(back), 'a card with the user\'s hash is shown as edited, so no run replaces it');
});

test('the tree of a tab is read-only: every entry that changes the tree waits for the original tab (actions, keys, menus, clipboard, add entries, drag)', () => {
  const view = read('experiences/visual-map/view.ts');
  assert.match(view, /private whenEditing[\s\S]{0,300}this\.treeProof\.plain\.any\(\)\) return;/, 'the add-topic entries and card tools');
  assert.match(view, /readOnly: this\.noteLoading\.notesLoading\(\) \|\| \(this\.treeProof\.plain\.any\(\) && "plain"\),/, 'every card action (keys, ⋯, right click, palette: remove, add, rename, move...) reads it as read-only');
  assert.match(view, /readOnly: \(\) => this\.clipboardReadOnly\(\) \|\| this\.treeProof\.plain\.any\(\),/, 'cut and paste');
  assert.match(view, /pinned = \(!group && !rooted && !!barBox\) \|\| this\.treeProof\.plain\.any\(\)/, 'a card of a tab is pinned: it cannot be dragged');
  assert.match(read('styles.css'), /\.vam-plain-held > \.vam-card-edge\.vam-card-edge \{ visibility: hidden; pointer-events: none; \}/);
  assert.match(read('experiences/visual-map/card-body.ts'), /const textEditable = !!note && this\.cardTextEdit\.cardTextEditable\(\) && !held;/, 'no title or summary typing in place');
});

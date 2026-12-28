'use strict';
// Reading stays reading (Kevin, 2026-12-24): only the switch 逐層看｜摘要全開 changes the view of a map. What the AI proposes, adds or
// changes shows up where the user reads. A new chat action, a new tool that needs the map's own cards or a new place that writes the
// setting fails here until someone decides about it.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readdirSync, readFileSync } = require('node:fs');
const { join, relative } = require('node:path');
const { obsidian, plain } = require('./support.cjs');
const dom = require('./support-dom.cjs');
const replay = require('./support-replay.cjs');
const { chatHarness } = require('./support-chat-harness.cjs');

const root = join(__dirname, '..');
const { MAP_CHAT_ACTION_KINDS, MAP_RUN_ACTIONS } = replay.load('core/steps/map-chat/step.ts', { obsidian });
const { mapTools, usesMapCards } = replay.load('experiences/visual-map/levels/map-tools.ts');

/** What the user reads: a card open in 逐層看. */
const settle = h => { h.view.levels.settle(); return [h.view.levels.showing, h.view.levels.readingId]; };
async function reading() {
  const h = await chatHarness();
  h.view.edgeLayer.zonesEl = dom.element('g');
  h.view.levels.settle();
  h.view.levels.at = h.ids.a;
  assert.deepEqual(settle(h), [true, h.ids.a], 'the test starts while a card is read');
  return h;
}

/** One action of every kind, as the AI may answer. */
const samples = ({ root: top, a, b }) => ({
  add_child: [{ parentId: a, title: 'New', summary: 'Said', ref: 'n1' }, { parentId: 'new:n1', title: 'Below new', summary: '' }, { parentId: '', title: 'New topic', summary: '' }],
  rename_topic: [{ nodeId: a, title: 'Other name' }],
  update_summary: [{ nodeId: a, summary: 'Other words' }],
  edit_topic_note: [{ nodeId: a, detail: 'Text' }],
  move_topic: [{ nodeId: a, newParentId: b }],
  delete_topic: [{ nodeId: b, branch: true }],
  edit_md_file: [{ path: 'x.md', find: 'a', replace: 'b' }],
  create_md_file: [{ path: 'x.md', content: 'a' }],
  select_topics: [{ nodeIds: [a, b], all: false }],
  run_map_action: MAP_RUN_ACTIONS.map(action => ({ action, nodeIds: [a, b], title: 'T', direction: '', mode: '', images: false })),
  create_map: [{ title: 'Another map' }],
  open_map: [{ title: 'Another map' }],
  collapse_topic: [{ nodeId: a }],
  expand_topic: [{ nodeId: a }],
  auto_layout: [{}],
  focus_topic: [{ nodeId: b }],
  set_topic_kind: [{ nodeIds: [a], topicKind: 'question' }],
  ask_topic_kind: [{ nodeIds: [a], topicKind: 'question' }],
  add_relation: [{ fromId: a, toId: b, relationKind: 'related' }],
  remove_relation: [{ fromId: a, toId: b }],
  set_appearance: [{ nodeIds: [a], color: 'blue' }],
  rename_map: [{ title: 'Other title' }],
  reorder_topics: [{ parentId: top, nodeIds: [b, a] }],
  add_anchor: [{ imageId: 'img', ref: 'p1', x: 0.5, y: 0.5, note: '' }],
  link_anchor: [{ imageId: 'img', anchorId: 'anchor:p1', nodeId: a, relationKind: 'related' }],
  read_md_file: [{ path: 'x.md' }],
  edit_book_plan: [{ changes: [] }],
  edit_book_thread: [{ content: 'a' }],
  place_image: [{ direction: 'steak' }],
  move_anchor: [{ imageId: 'img', anchorId: 'p', x: 0.5, y: 0.5 }],
  set_image_note: [{ imageId: 'img', note: 'a' }]
});
/** They ask for another map or another card: going there is the answer. Shown as a proposal they stay too. */
const GOES = ['create_map', 'open_map', 'focus_topic'];
/** They start a background run or read files: nothing here answers them. Seen in Obsidian by scripts/wander. */
const RUNS = ['run_map_action', 'place_image', 'read_md_file', 'edit_md_file', 'create_md_file'];

test('every kind of chat action has a sample here: a new one is tried before it ships', () => {
  assert.deepEqual(Object.keys(samples({})).sort(), [...plain(MAP_CHAT_ACTION_KINDS)].sort());
});

for (const kind of MAP_CHAT_ACTION_KINDS)
  test(`${kind}: the AI's proposal leaves the open card open, also after Cancel`, async () => {
    const h = await reading();
    const actions = samples(h.ids)[kind].map(fields => ({ kind, ...fields }));
    h.control.reply = async () => ({ reply: 'Shall I?', changeRequested: false, actions, rejected: [] });
    await h.send('what is missing?');
    assert.deepEqual(settle(h), [true, h.ids.a], 'while it waits');
    h.chat.plans[0]?.cancel();
    assert.deepEqual(settle(h), [true, h.ids.a], 'after Cancel');
    if (GOES.includes(kind) || RUNS.includes(kind)) return;
    h.control.reply = async () => ({ reply: 'Done', changeRequested: true, actions: samples(h.ids)[kind].map(fields => ({ kind, ...fields })), rejected: [] });
    await h.send('do it');
    assert.deepEqual(settle(h), [true, h.ids.a], 'after it was done');
  });

test('a plan of many cards waits: 逐層看 stays and has the new cards in its tree; after Apply they are real', async () => {
  const h = await reading(), { levels, planPreview } = h.view, titles = Array.from({ length: 18 }, (_, i) => `Planned${i}`);
  h.control.reply = async () => ({ reply: 'Plan', actions: titles.map(title => ({ kind: 'add_child', parentId: h.ids.a, title, summary: 'S' })), rejected: [] });
  await h.send('add many');
  assert.equal(h.chat.plans.length, 1);
  assert.equal(planPreview.cards().length, 18);
  assert.deepEqual(settle(h), [true, h.ids.a]);
  const { tree } = [...levels.trees.values()][0];
  assert.deepEqual([tree.kids(h.ids.a).length, tree.there(h.ids.a).length], [18, 0], 'drawn, and not counted as cards the map has');
  assert.equal(levels.open(tree.kids(h.ids.a)[0]), false, 'nothing to open yet');
  assert.equal(tree.step(h.ids.a, 1), h.ids.b, 'the arrows pass them by');
  assert.equal(h.view.map.nodes.length, 3, 'never in the map');
  await h.chat.plans[0].apply();
  for (let i = 0; i < 100 && h.view.map.nodes.length < 21; i++) await new Promise(done => setTimeout(done, 20));
  assert.deepEqual(settle(h), [true, h.ids.a]);
  assert.equal([...levels.trees.values()][0].tree.there(h.ids.a).length, 18);
});

test('a tree that only the waiting cards made goes with them: the map is painted anew, not left as it was', async () => {
  const h = await reading(), { levels } = h.view;
  let painted = 0;
  levels.host.render = () => painted++;
  levels.layer = { isConnected: true };
  levels.readTrees = () => false;
  levels.planChanged();
  assert.equal(painted, 1);
});

test('only these tools, each started by the user, put the map itself in place of 逐層看', () => {
  const none = { presentationSession: { presentation: null }, branchFocusView: { branchFocus: null }, summaries: { drawing: false }, textNodes: { linkingTextId: null }, imageAnchors: { placing: null, picking: null } };
  // Adding one here takes Kevin's yes: the user is moved out of what they read.
  assert.deepEqual(Object.keys(mapTools(none)).sort(), ['frameText', 'linkingText', 'oneBranch', 'pictureAnchor', 'presenting']);
  assert.equal(usesMapCards(none), false);
  for (const on of [{ presentationSession: { presentation: {} } }, { branchFocusView: { branchFocus: {} } }, { summaries: { drawing: true } }, { textNodes: { linkingTextId: 't' } }, { imageAnchors: { placing: {}, picking: null } }])
    assert.equal(usesMapCards({ ...none, ...on }), true);
  assert.match(readFileSync(join(root, 'experiences/visual-map/view.ts'), 'utf8'), /suspended: \(\) => usesMapCards\(this\),/, 'nothing is added beside the list');
  assert.match(readFileSync(join(root, 'experiences/visual-map/levels/level-view.ts'), 'utf8'), /plugin\(\)\.settings\?\.mapView !== "all" &&\s*!canvas\.hiddenTab\(\) &&\s*!this\.host\.suspended\(\)\s*\);/, 'and nothing decides beside it');
});

test('the setting is written in one place: the switch', () => {
  const files = folder => readdirSync(folder, { withFileTypes: true }).flatMap(item => {
    if (/^(node_modules|tests|\.|dist|scripts)/.test(item.name)) return [];
    const path = join(folder, item.name);
    return item.isDirectory() ? files(path) : /(?<!\.d|\.generated)\.ts$/.test(item.name) ? [path] : [];
  });
  const writes = files(root).flatMap(path => (readFileSync(path, 'utf8').match(/(?<!const )\bmapView\s*(?:=(?!=)|:)[^;,\n]*/g) ?? []).map(text => `${relative(root, path)}: ${text.trim()}`));
  assert.deepEqual(writes.sort(), [
    'core/repository-settings.ts: mapView: "levels"',
    'core/repository-settings.ts: mapView: "levels" | "all"',
    // An exported page has no settings: it starts as the map stood when it was exported, and writes nothing.
    'experiences/sharing/viewer/levels.ts: mapView: told.shown ? "levels" : "all"',
    'experiences/visual-map/levels/level-view.ts: mapView = view',
    // The page of a picture is read whichever way the map stands: its own view is told so, and nothing is kept.
    'experiences/visual-map/levels/picture-reader.ts: mapView: "levels"',
    'settings-from-saved.ts: mapView: saved?.mapView === "all" ? "all" : "levels"'
  ]);
});

test('folding a branch from a card\'s list leaves the open card open', async () => {
  const h = await reading(), asked = [];
  h.view.plugin.settings.autoTidyOnFold = true;
  h.view.mapCamera.focusNode = node => asked.push(node.id);
  h.view.layoutControls.toggleCollapsed(h.view.map.nodes.find(node => node.id === h.ids.root));
  await h.view.mapQueue.idle?.();
  for (let i = 0; i < 100 && !h.view.map.nodes[0].collapsed; i++) await new Promise(done => setTimeout(done, 10));
  await new Promise(done => setTimeout(done, 50));
  assert.equal(h.view.map.nodes[0].collapsed, true, 'it was folded');
  assert.deepEqual(asked, [], 'to 逐層看, showing a card means opening it');
  assert.deepEqual(settle(h), [true, h.ids.a]);
});

test('a map opens in 逐層看 with its first paint, not with all its cards for a moment', async () => {
  const h = await chatHarness();
  h.view.edgeLayer.zonesEl = null; // Nothing was painted yet.
  h.view.levels.settle();
  assert.equal(h.view.levels.showing, true);
});

test('a pinch over the open card or the tree beside it scrolls nothing away; an ordinary scroll does its work', async () => {
  const { keepsPlaceOnPinch } = replay.load('experiences/visual-map/levels/reading-page.ts', { obsidian });
  const page = dom.element('div'), stopped = [];
  keepsPlaceOnPinch(page);
  for (const ctrlKey of [true, false]) page.fire('wheel', { ctrlKey, preventDefault: () => stopped.push(ctrlKey) });
  assert.deepEqual(stopped, [true]);
  assert.match(readFileSync(join(root, 'experiences/visual-map/levels/level-view.ts'), 'utf8'), /this\.page = page;\s*keepsPlaceOnPinch\(page\);/, 'on the whole page, whatever scrolls in it');
});

test('Escape closes an open search before it leaves the card, also when the focus is back on the map', async () => {
  const h = await reading(), key = () => ({ key: 'Escape', target: null, preventDefault() {}, stopPropagation() {} });
  let left = 0, closed = 0;
  h.view.levels.escape = () => { left++; return true; };
  h.view.mapFind.closeMapSearch = () => { closed++; h.view.mapFind.mapSearch = null; };
  h.view.mapFind.mapSearch = {};
  h.view.contentEl.ownerDocument = { querySelector: () => null };
  h.view.onMapKeydown(key());
  assert.deepEqual([closed, left], [1, 0]);
  h.view.onMapKeydown(key());
  assert.deepEqual([closed, left], [1, 1]);
});

test('Escape with the keyboard on nothing stays with the map, and leaves whatever is open to itself', async () => {
  const h = await chatHarness(), body = {}, nav = h.view.keyboardNav, press = { isComposing: false, defaultPrevented: false };
  let open = null;
  const doc = h.view.contentEl.ownerDocument = { body, activeElement: body, querySelector: selector => (selector.split(', ').includes(open) ? {} : null) };
  assert.equal(nav.nowhere(press), true);
  for (open of ['.menu', '.modal-container', '.vam-batch-popover', '.vam-usage-panel', '.vam-image-action', '.vam-presentation-bar']) assert.equal(nav.nowhere(press), false, open);
  open = null;
  doc.activeElement = {};
  assert.equal(nav.nowhere(press), false, 'the keyboard is in a field, a note or on a card');
  doc.activeElement = body;
  assert.equal(nav.nowhere({ ...press, defaultPrevented: true }), false);
  assert.match(readFileSync(join(root, 'experiences/visual-map/view.ts'), 'utf8'), /scope\.register\(\[\], "Escape",[^;]*\{\s*if \(this\.closed \|\| !this\.keyboardNav\.nowhere\(event\)\) return true;\s*this\.onMapKeydown\(event\);\s*return false;/);
});

test('a card made out of several others does not take the place of the one being read', async () => {
  const h = await reading(), { mapCamera: camera, levels } = h.view, made = { id: h.ids.b }, went = [];
  assert.ok(levels.holds(made.id), 'this view could open it');
  camera.showCard = id => went.push(`scrolls to ${id}`);
  camera.focusNode = node => went.push(`opens ${node.id}`);
  h.view.integratedNode.host.showMade(made);
  assert.deepEqual([went, levels.readingId], [[], h.ids.a], 'the open card stays');
  levels.at = null;
  h.view.integratedNode.host.showMade(made);
  assert.deepEqual(went, [`scrolls to ${made.id}`], 'on the whole map it is brought into view, not opened');
  levels.active = false;
  h.view.integratedNode.host.showMade(made);
  assert.equal(went.at(-1), `opens ${made.id}`, 'in 編輯 as before');
});

test('a page drawn anew puts the line being read back where it stood, whatever came above it and however wide it is now', () => {
  const { inSight, scrollFor } = replay.load('experiences/visual-map/levels/reading-place.ts');
  // [name, height] from the top down; the paper holds what follows it.
  const page = (scrollTop, parts) => {
    const flow = { scrollTop, clientHeight: 600, clientTop: 0, offsetTop: 100, offsetParent: null };
    let at = 0;
    const els = parts.map(([name, height]) => {
      const top = at, own = name.startsWith('vam-');
      if (name !== 'vam-read-paper') at += height;
      return { dataset: name.startsWith('card') ? { levelId: name } : {}, textContent: name, classList: { contains: other => own && other === name }, offsetHeight: height, offsetTop: top, offsetParent: flow };
    });
    flow.querySelectorAll = () => els;
    return { flow, root: { querySelector: () => flow } };
  };
  const cards = [['vam-read-title', 100], ['card a', 200], ['card b', 200]], text = [['vam-read-paper', 2000], ['First', 400], ['Again', 300], ['Again', 300], ['Last', 1000]];
  assert.equal(inSight(page(0, cards).root), null, 'at its start the page stays at its start');
  const deep = inSight(page(1250, [...cards, ...text]).root);
  assert.deepEqual(plain(deep[0]), { key: 'Again', nth: 1, top: -50 }, 'the second of two alike');
  const added = page(0, [['vam-read-title', 100], ['card a', 200], ['card new', 200], ['card b', 260], ...text]);
  assert.equal(scrollFor(added.flow, deep), 1510, 'a card above it and a taller one: 260 further down');
  assert.equal(scrollFor(page(0, [...cards, ['vam-read-paper', 0]]).flow, deep), 1250, 'its text is not drawn yet: by the start of the text');
  const onCards = inSight(page(150, [...cards, ...text]).root);
  assert.equal(scrollFor(added.flow, onCards), 350, 'the card in the middle of the screen stays, and the new one above it goes out at the top');
  const half = inSight(page(300, [...cards, ...text]).root);
  assert.equal(half[0].key, 'First', 'cards in the upper half, text in the middle: the text is what is read');
  const many = page(0, [...cards, ['card c', 200], ['card d', 200], ['card e', 200], ...text]);
  assert.equal(scrollFor(many.flow, half), 900, 'three cards planned between them do not push it away');
  assert.equal(scrollFor(page(0, [['card z', 50]]).flow, onCards), null, 'nothing of it is left');
});

test('the place on the page is the one the reader scrolled to: a page squeezed for a moment, or drawn again by itself, does not move it', async () => {
  const { PagePlace } = replay.load('experiences/visual-map/levels/reading-place.ts');
  // Two paragraphs; a narrow page makes the first one higher.
  const page = (scrollTop, clientWidth) => {
    const flow = { scrollTop, clientWidth, clientHeight: 600, isConnected: true, clientTop: 0, offsetTop: 0, offsetParent: null };
    const el = (name, top, height) => ({ dataset: {}, textContent: name, classList: { contains: () => false }, offsetHeight: height, offsetTop: top(), offsetParent: flow });
    const first = () => 300000 / flow.clientWidth;
    flow.querySelectorAll = () => [el('First', () => 0, first()), el('Second', first, 200), el('Third', () => first() + 200, 200)];
    return { flow, root: { querySelector: () => flow } };
  };
  const place = new PagePlace(), wide = page(0, 1000);
  place.drawn(wide.flow, null, []);
  wide.flow.scrollTop = 100;
  place.note(wide.root); // Second stands at 200, in the middle
  wide.flow.clientWidth = 150; // the chat slides in: the old page is squeezed before anything is drawn
  place.note(wide.root);
  const thin = page(0, 150), wanted = place.wanted(thin.flow);
  assert.equal(wanted, 1800);
  thin.flow.scrollTop = 1200; // its text is not there yet, so it is shorter
  place.drawn(thin.flow, wanted, [Promise.resolve()]);
  place.note(thin.root);
  await new Promise(done => setTimeout(done));
  assert.equal(thin.flow.scrollTop, 1800, 'put right when the text is there');
  place.note(thin.root);
  const last = page(0, 600);
  assert.equal(place.wanted(last.flow), 300, 'the same line, at the same height');
  last.flow.scrollTop = 300;
  place.drawn(last.flow, 300, []);
  last.flow.scrollTop = 500;
  place.note(last.root);
  assert.equal(place.wanted(page(0, 600).flow), 500, 'the reader scrolled on: that place counts now');
  place.clear();
  assert.equal(place.wanted(last.flow), null, 'another card is opened');
  assert.match(readFileSync(join(root, 'experiences/visual-map/levels/level-view.ts'), 'utf8'), /private keepPlace\(\): void \{[^}]*this\.pagePlace\.note\(this\.page\)/, 'noted before a paint of the whole map takes the page away');
});

test('the list on the left is not taken back to the open card while the reader looks further along it', () => {
  const { PagePlace } = replay.load('experiences/visual-map/levels/reading-place.ts');
  // The open card is 40 high and stands 300 down in a list of which 200 are in sight.
  const page = scrollTop => {
    const list = { scrollTop, clientHeight: 200, clientTop: 0, offsetTop: 50, offsetParent: null };
    const here = { offsetHeight: 40, shown: 0, scrollIntoView: () => here.shown++, offsetTop: 300, offsetParent: list };
    list.querySelector = () => here;
    return { list, here, root: { querySelector: what => (what.includes('menu') ? list : null) } };
  };
  const place = new PagePlace(), drawn = () => { const { here } = page(0); place.showInList(here); return here.shown; };
  assert.equal(drawn(), 1, 'a card just opened is brought into sight');
  for (const [scrollTop, shown, why] of [[0, 0, 'above it'], [150, 1, 'a part of it is in sight'], [340, 0, 'just past it'], [320, 1, 'back']]) {
    place.scrolled(page(scrollTop).root);
    assert.equal(drawn(), shown, why);
  }
  place.scrolled(page(0).root);
  place.clear();
  assert.equal(drawn(), 1, 'another card is opened');
});

test('the place on the page is where the layout puts a card, also while the card still slides there', () => {
  const { topIn } = replay.load('experiences/visual-map/levels/reading-place.ts');
  // Read halfway, left, opened again: the page is noted while its cards are still painted on their way from the map.
  const sliding = { getBoundingClientRect: () => ({ top: 132 }) };
  const outer = { ...sliding, offsetTop: 40, offsetParent: null, clientTop: 0 }, flow = { ...sliding, offsetTop: 60, offsetParent: outer, clientTop: 1, scrollTop: 300 };
  assert.equal(topIn(flow, { ...sliding, offsetTop: 700, offsetParent: flow }), 701, 'the border of the page counts, how far it is scrolled does not');
  const paper = { ...sliding, offsetTop: 800, offsetParent: flow, clientTop: 2 };
  assert.equal(topIn(flow, { ...sliding, offsetTop: 50, offsetParent: paper }), 853, 'a line in a box');
  assert.equal(topIn({ ...flow, offsetParent: outer }, { ...sliding, offsetTop: 760, offsetParent: outer }), 700, 'a page that is no reference for its cards');
});

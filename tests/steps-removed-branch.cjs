// Removing a card that has cards below it: the whole branch leaves at once, nothing is asked, and a bar in its place offers
// Undo and "only this card" until the user goes on.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture, DEFAULT_SETTINGS, obsidian, core, withExpansionCoordinator } = require('./support.cjs');
const dom = require('./support-dom.cjs');
const { element, find, findAll } = dom;
const TOPICS = 'Agent Workspace/Topics';
const MAP = `${TOPICS}/map-r/Map.md`;
const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });

// Root > (Rent > (Street, Lease), Staff); every card is drawn on a 1000 × 800 canvas.
async function harness({ writing } = {}) {
  const { repo, app } = fixture('en', { linkIndex: true });
  const settings = { ...DEFAULT_SETTINGS, language: 'en', cliModel: 'gpt-6-luna' };
  repo.settings = settings;
  const doc = { id: 'map-r', title: 'R', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders(`${TOPICS}/map-r`);
  await app.vault.create(MAP, core.serializeMap(doc));
  const made = {};
  for (const [title, parent] of [['Root'], ['Rent', 'Root'], ['Street', 'Rent'], ['Lease', 'Rent'], ['Staff', 'Root']]) {
    const card = await repo.createNote(title, 'gpt-6-luna', doc, MAP, 'workspace');
    if (parent) card.parentId = made[parent].id;
    doc.nodes.push(card);
    made[title] = card;
  }
  doc.topicRelations = [{ kind: 'supports', from: made.Lease.id, to: made.Staff.id }];
  await repo.saveMap(MAP, doc);
  await repo.rebuildDerivedData();
  let pending = Promise.resolve();
  const notices = [], modals = [];
  class Modal { constructor() { this.titleEl = element('title'); this.contentEl = element('div'); this.modalEl = element('div'); } open() { modals.push(this); } close() {} }
  const { VisualAgentMapView } = load('main.ts', { obsidian: { ...obsidian, Modal, Notice: dom.makeNotice(notices) } }, { createFragment: dom.createFragment, requestAnimationFrame: () => 1, cancelAnimationFrame() {} });
  const plugin = withExpansionCoordinator({
    repo, settings, running: new Set(), logs: { appendLog() {} }, rebuildDerivedData: () => repo.rebuildDerivedData(), expansionBatches: new Map(), releaseOutline() {}, setOutlineActive() {}, detailsShown: () => false,
    mutate: work => (pending = pending.then(work))
  });
  const view = new VisualAgentMapView({ app }, plugin);
  const pressed = [];
  const doc2 = { addEventListener: (_name, fn) => pressed.push(fn), removeEventListener: (_name, fn) => pressed.splice(pressed.indexOf(fn), 1) };
  view.path = MAP; view.map = await repo.readMap(MAP); view.contentEl = element('div'); view.mapCanvas.stageEl = element('div');
  view.mapCanvas.viewportEl = { getBoundingClientRect: () => box(0, 0, 1000, 800), querySelectorAll: () => [] };
  view.mapCamera.focusNode = () => {}; view.openDetails = () => {};
  view.mapWrite.hydrate = async () => { view.notes = new Map(await Promise.all(view.map.nodes.map(async n => [n.id, await repo.readNote(n.path)]))); };
  await view.mapWrite.hydrate();
  if (writing) view.topicRemoval.host.aiWriting = card => card.id === made[writing].id;
  const spots = { Root: box(0, 300, 200, 60), Rent: box(300, 200, 200, 60), Street: box(600, 150, 200, 60), Lease: box(600, 250, 200, 60), Staff: box(300, 400, 200, 60) };
  const stage = view.mapCanvas.stageEl, build = stage.createDiv.bind(stage);
  stage.createDiv = options => Object.assign(build(options), { ownerDocument: doc2, getBoundingClientRect() { return box(parseFloat(this.style.left), parseFloat(this.style.top), 300, 76); } });
  view.render = () => {
    stage.children = [];
    view.mapCanvas.cardEls = new Map(view.map.nodes.map(n => {
      const at = spots[Object.keys(made).find(title => made[title].id === n.id)];
      return [n.id, Object.assign(element('div'), { offsetLeft: at.left, offsetTop: at.top, getBoundingClientRect: () => at })];
    }));
    view.topicRemoval.paintRemovedBranch();
  };
  view.render();
  const settle = async () => { for (let i = 0; i < 4; i++) { await pending; await dom.tick(); } };
  const card = title => view.map.nodes.find(n => n.id === made[title].id);
  const titles = () => Object.keys(made).filter(card);
  const bar = () => find(stage, i => i.hasClass('vam-removed-branch'));
  const button = label => findAll(bar(), i => i.tag === 'button').find(i => i.text === label);
  const shape = () => JSON.stringify(view.map.nodes.map(n => [n.id, n.parentId ?? null, n.path]).concat([view.map.topicRelations]));
  return { view, made, settle, card, titles, bar, button, shape, notices, modals, pressed, spots };
}
const ONLY = 'Remove only this card, keep the ones below';

test('a card with cards below leaves with its branch at once: no question, no notice, a bar that says what left', async () => {
  const h = await harness();
  h.view.topicRemoval.removeByKey(h.card('Rent'));
  await h.settle();
  assert.deepEqual(h.titles(), ['Root', 'Staff']);
  assert.equal(h.modals.length, 0);
  assert.equal(h.notices.length, 0);
  assert.equal(find(h.bar(), i => i.hasClass('vam-removed-branch-text')).text, 'Removed “Rent” with its branch: 3 cards. The notes are kept.');
});

test('Undo in the bar brings back cards, order, parents, places of the notes and relation lines exactly', async () => {
  const h = await harness();
  const before = h.shape();
  assert.equal(h.view.map.topicRelations.length, 1);
  h.view.topicRemoval.removeByKey(h.card('Rent'));
  await h.settle();
  h.button('Undo').click();
  await h.settle();
  assert.equal(h.shape(), before);
  assert.equal(h.bar(), undefined);
});

test('"only this card" keeps the cards below on the map, and one undo leads back to the map as it was', async () => {
  const h = await harness();
  const before = h.shape();
  h.view.topicRemoval.removeByKey(h.card('Rent'));
  await h.settle();
  h.button(ONLY).click();
  await h.settle();
  assert.deepEqual(h.titles(), ['Root', 'Street', 'Lease', 'Staff']);
  assert.equal(h.card('Street').parentId ?? null, null);
  await h.view.historyTravel.travel(false);
  assert.equal(h.shape(), before);
});

test('the bar survives a repaint and goes when the user goes on: a press on a card, or another change', async () => {
  const h = await harness();
  h.view.topicRemoval.removeByKey(h.card('Rent'));
  await h.settle();
  h.view.render();
  assert.ok(h.bar(), 'a repaint draws it again');
  h.pressed[0]({ target: { closest: () => null } });
  assert.ok(h.bar(), 'a press on the empty canvas only moves the map');
  h.pressed[0]({ target: { closest: selector => (selector.includes('.vam-node') ? {} : null) } });
  assert.equal(h.bar(), undefined);
  assert.equal(h.pressed.length, 0, 'nothing keeps listening');
  const other = await harness();
  other.view.topicRemoval.removeByKey(other.card('Rent'));
  await other.settle();
  await other.view.topicRemoval.removeToUnassigned(other.card('Staff'), false);
  other.view.render();
  assert.equal(other.bar(), undefined, 'Undo would no longer mean this removal');
});

test('a second Delete takes nothing: the focus is on Undo, not on the next card; Escape goes on with that card', async () => {
  const h = await harness();
  h.view.topicRemoval.removeByKey(h.card('Rent'));
  await h.settle();
  assert.equal(dom.focusedNow(), h.button('Undo'));
  h.button('Undo').fire('focus');
  h.view.render();
  assert.equal(dom.focusedNow(), h.button('Undo'), 'a repaint gives the focus back');
  let passedOn = true;
  h.bar().fire('keydown', { key: 'Delete', stopPropagation() { passedOn = false; } });
  await h.settle();
  assert.equal(passedOn, false, 'the map does not hear it');
  assert.deepEqual(h.titles(), ['Root', 'Staff'], 'one branch is gone, not two');
  h.bar().fire('keydown', { key: 'Escape' });
  assert.equal(h.bar(), undefined);
  assert.equal(dom.focusedNow(), h.view.mapCanvas.cardEls.get(h.card('Staff').id));
});

test('a branch with a card AI is writing stays, and the notice names that card', async () => {
  const h = await harness({ writing: 'Lease' });
  h.view.topicRemoval.removeByKey(h.card('Rent'));
  await h.settle();
  assert.equal(h.titles().length, 5);
  assert.equal(h.bar(), undefined);
  assert.equal(h.notices.length, 1);
});

test('a card without cards below, or one that stands off screen, still gets the usual Undo notice', async () => {
  const h = await harness();
  h.view.topicRemoval.removeByKey(h.card('Staff'));
  await h.settle();
  assert.equal(h.bar(), undefined);
  assert.equal(h.notices.length, 1);
  const far = await harness();
  far.spots.Rent = box(3000, 200, 200, 60);
  far.view.render();
  far.view.topicRemoval.removeByKey(far.card('Rent'));
  await far.settle();
  assert.deepEqual(far.titles(), ['Root', 'Staff']);
  assert.equal(far.bar(), undefined);
  assert.equal(far.notices.length, 1);
});

test('the bar takes the nearest place that covers no card and stays inside the canvas', () => {
  const { nearestFreePlace } = load('experiences/visual-map/topic-removal.ts', { obsidian });
  const view = box(0, 0, 1000, 800), bar = box(300, 200, 300, 76);
  assert.deepEqual({ ...nearestFreePlace(bar, view, [])}, { x: 300, y: 200 }, 'free: it stays where the card was');
  const card = box(280, 210, 200, 60);
  const at = nearestFreePlace(bar, view, [card]);
  assert.ok(at.x >= card.right || at.x + 300 <= card.left || at.y >= card.bottom || at.y + 76 <= card.top, 'covers no card');
  assert.ok(Math.hypot(at.x - 300, at.y - 200) < 120, 'and stays near');
  const edge = nearestFreePlace(box(900, 780, 300, 76), view, []);
  assert.ok(edge.x + 300 <= 1000 && edge.y + 76 <= 800);
  assert.deepEqual({ ...nearestFreePlace(bar, view, [view]) }, { x: 300, y: 200 }, 'no free place: its own');
});

test('逐層看 shows the cards at places of its own: the bar stands at the bottom of the map, over an opened card too, and still undoes', async () => {
  const h = await harness();
  const map = element('div');
  map.createDiv = (build => options => Object.assign(build(options), { ownerDocument: { addEventListener() {}, removeEventListener() {} } }))(map.createDiv.bind(map));
  h.view.mapCanvas.viewportEl = Object.assign(map, { classList: { contains: name => name === 'has-levels' } });
  h.spots.Rent = box(3000, 200, 200, 60); // where the map keeps the card is not where it was seen
  h.view.render();
  h.view.topicRemoval.removeByKey(h.card('Rent'));
  await h.settle();
  assert.equal(h.bar(), undefined, 'not on the stage, which an opened card covers');
  const bar = find(map, i => i.hasClass('vam-removed-branch'));
  assert.ok(bar.hasClass('is-pinned'));
  assert.equal(bar.style.left, undefined);
  assert.equal(h.notices.length, 0);
  findAll(bar, i => i.tag === 'button').find(i => i.text === 'Undo').click();
  await h.settle();
  assert.equal(h.titles().length, 5);
  assert.equal(find(map, i => i.hasClass('vam-removed-branch')), undefined);
});

test('a single card AI is writing stays, from its own menu, Delete and the AI chat alike: the AI goes on and the user reads what to do first', async () => {
  const SAY = 'AI is still working on "Lease". Wait until it finishes, or stop it first, then remove the card.';
  const h = await harness({ writing: 'Lease' });
  const task = new AbortController();
  h.view.plugin.topicRuns.registerTask(h.card('Lease').path, task);
  h.view.topicRemoval.removeByKey(h.card('Lease'));
  await h.settle();
  assert.equal(h.titles().length, 5, 'the key and the menu take nothing');
  assert.deepEqual(h.notices.map(String), [SAY]);
  h.view.plugin.views ??= () => [h.view];
  h.view.plugin.orphansAdopted ??= Promise.resolve();
  for (const [title, branch] of [['Lease', false], ['Rent', true]]) {
    const actions = [{ kind: 'delete_topic', nodeId: h.card(title).id, branch }];
    const [line] = await h.view.chatTurns.apply({ actions, rejected: [] }, { mdHashes: {}, topicHashes: {} }, () => true);
    assert.equal(line.status, 'skipped');
    assert.ok(line.text.includes(SAY), line.text);
  }
  assert.equal(h.titles().length, 5, 'nor does the AI chat');
  assert.equal(h.notices.length, 1, 'the chat says it in its own line');
  assert.equal(task.signal.aborted, false);
  // The card above it, alone, is not being written: it may go.
  await h.view.topicRemoval.removeToUnassigned(h.card('Rent'), false);
  await h.settle();
  assert.deepEqual(h.titles(), ['Root', 'Street', 'Lease', 'Staff']);
});

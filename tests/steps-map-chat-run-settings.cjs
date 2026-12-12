'use strict';
// The ⚙ popover rows that follow the view's state, driven through the module's own interface.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const S = require('./support.cjs');
const { element, find, findAll } = require('./support-dom.cjs');

const { MapChatRunSettings } = S.load('experiences/visual-map/map-chat-run-settings.ts', { obsidian: S.obsidian });
const steps = { steps: [{ name: 'A', status: 'done' }, { name: 'B', status: 'current' }], round: 2, calls: 2, maxCalls: 300 };
const byClass = (root, name) => find(root, i => i.hasClass(name));

function rows({ hero = false } = {}) {
  const state = { auto: false, mode: 'preview', image: { id: 'i' }, sets: [], opened: 0 };
  const settings = new MapChatRunSettings({
    host: {
      autoApply: () => state.auto,
      setAutoApply: on => { state.sets.push(on); state.auto = on; },
      findImages: () => true,
      openFindImagesSettings: () => { state.opened++; },
      image: () => state.image,
      imageMode: () => state.mode,
      setImageMode: mode => { state.mode = mode; }
    },
    idBase: 'p',
    built: () => true,
    hero: () => hero
  });
  const body = element('body'), menu = element('menu'), label = element('span');
  settings.buildWarning(body);
  settings.build(menu, label);
  settings.renderImageMode();
  settings.render();
  return { settings, state, body, menu, label };
}
const names = keys => S.plain(keys.map(key => key.cls.split(' ')[0]));

test('run settings: the keys follow what is on screen, in reading order', () => {
  const f = rows();
  assert.deepEqual(names(f.settings.keys()), ['vam-map-chat-image-mode-button', 'vam-map-chat-image-mode-button', 'vam-map-chat-image-mode-button', 'vam-map-chat-image-mode-button', 'vam-map-chat-find-images-link']);
  findAll(byClass(f.menu, 'vam-map-chat-auto-apply-group'), i => i.tag === 'button')[1].click();
  assert.deepEqual(f.state.sets, [true]);
  assert.equal(f.label.hidden, false);
  f.settings.setFlow(steps);
  assert.deepEqual(names(f.settings.keys()).slice(2), ['vam-map-chat-auto-apply-more', 'vam-map-chat-image-mode-button', 'vam-map-chat-image-mode-button', 'vam-map-chat-flow-head', 'vam-map-chat-find-images-link']);
});

test('run settings: switching off drops the flow, closes the warning and tells the host only when it was on', () => {
  const f = rows();
  f.settings.switchOff();
  assert.deepEqual(f.state.sets, []);
  f.state.auto = true;
  f.settings.render();
  f.settings.setFlow(steps);
  byClass(f.menu, 'vam-map-chat-auto-apply-more').click();
  byClass(f.menu, 'vam-map-chat-flow-head').click();
  assert.equal(byClass(f.body, 'vam-map-chat-auto-apply-warning').hidden, false);
  assert.equal(byClass(f.menu, 'vam-map-chat-flow-steps').hidden, false);
  f.settings.switchOff();
  assert.deepEqual(f.state.sets, [false]);
  assert.equal(f.settings.flow, null);
  assert.equal(f.label.hidden, true);
  assert.equal(byClass(f.body, 'vam-map-chat-auto-apply-warning').hidden, true);
  assert.equal(byClass(f.menu, 'vam-map-chat-flow').hidden, true);
  f.state.auto = true;
  f.settings.setFlow(steps);
  assert.equal(byClass(f.menu, 'vam-map-chat-flow-steps').hidden, true, 'the step list starts closed again');
});

test('run settings: the opening screen has no switch, and the module writes no markup from strings', () => {
  const f = rows({ hero: true });
  assert.equal(byClass(f.menu, 'vam-map-chat-auto-apply').hidden, true);
  assert.equal(byClass(f.menu, 'vam-map-chat-find-images').hidden, false);
  const source = fs.readFileSync(path.join(__dirname, '..', 'experiences', 'visual-map', 'map-chat-run-settings.ts'), 'utf8');
  assert.doesNotMatch(source, /innerHTML|outerHTML|insertAdjacentHTML|MarkdownRenderer/);
});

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
const SWITCHES = Array(4).fill('vam-map-chat-switch');

function rows({ hero = false } = {}) {
  const state = { auto: false, mode: 'preview', image: { id: 'i' }, sets: [], on: { web: true, images: true, videos: true, proof: true } };
  const settings = new MapChatRunSettings({
    host: {
      autoApply: () => state.auto,
      setAutoApply: on => { state.sets.push(on); state.auto = on; },
      researchSwitches: () => ['web', 'images', 'videos', 'proof'].map(key => ({
        key, title: key, quick: key !== 'web', checked: state.on[key], disabled: !state.on.web && key !== 'web',
        toggle: () => { state.on[key] = !state.on[key]; }
      })),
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
  assert.deepEqual(names(f.settings.keys()), ['vam-map-chat-image-mode-button', 'vam-map-chat-image-mode-button', 'vam-map-chat-image-mode-button', 'vam-map-chat-image-mode-button', ...SWITCHES]);
  findAll(byClass(f.menu, 'vam-map-chat-auto-apply-group'), i => i.tag === 'button')[1].click();
  assert.deepEqual(f.state.sets, [true]);
  assert.equal(f.label.hidden, false);
  f.settings.setFlow(steps);
  assert.deepEqual(names(f.settings.keys()).slice(2), ['vam-map-chat-auto-apply-more', 'vam-map-chat-image-mode-button', 'vam-map-chat-image-mode-button', 'vam-map-chat-flow-head', ...SWITCHES]);
});

test('run settings: a switch key turns its setting over; web off greys out what a quick research does besides and keeps the values', () => {
  const f = rows();
  const buttons = () => findAll(f.menu, i => i.hasClass('vam-map-chat-switch'))
    .filter(i => i.tag === 'button');
  buttons()[0].click();
  assert.equal(f.state.on.web, false);
  assert.deepEqual(buttons().map(button => !!button.disabled), [false, true, true, true]);
  assert.equal(f.state.on.images, true);
  assert.equal(names(f.settings.keys()).filter(name => name === 'vam-map-chat-switch').length, 1);
  assert.match(require('./support-dom.cjs').texts(f.menu).join(' '), /Quick research: also/);
});

test('run settings: 「保存對話」 turns the setting over and says where the conversation is kept while on', () => {
  const state = { on: true };
  const settings = new MapChatRunSettings({
    host: { autoApply: () => false, setAutoApply: () => {}, recordsEnabled: () => state.on, setRecords: async on => { state.on = on; } },
    idBase: 'p', built: () => true, hero: () => false
  });
  const menu = element('menu');
  settings.buildWarning(element('body'));
  settings.build(menu, element('span'));
  settings.render();
  const key = () => findAll(menu, i => i.tag === 'button' && i.attrs['aria-pressed'] !== undefined && /Save conversations/.test(i.text))[0];
  const words = () => require('./support-dom.cjs').texts(menu).join(' ');
  assert.equal(key().attrs['aria-pressed'], 'true');
  assert.match(words(), /in this map.s folder: Chats/i);
  assert.ok(settings.keys().includes(key()));
  key().click();
  assert.equal(state.on, false);
  assert.equal(key().attrs['aria-pressed'], 'false');
  assert.doesNotMatch(words(), /Chats\/records/);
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
  assert.equal(byClass(f.menu, 'vam-map-chat-switches').hidden, false);
  const source = fs.readFileSync(path.join(__dirname, '..', 'experiences', 'visual-map', 'map-chat-run-settings.ts'), 'utf8');
  assert.doesNotMatch(source, /innerHTML|outerHTML|insertAdjacentHTML|MarkdownRenderer/);
});

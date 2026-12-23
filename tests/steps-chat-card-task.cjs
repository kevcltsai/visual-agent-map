// The strip above the chat's message field for the work picked in a card's AI menu (experiences/visual-map/chat-card-task.ts).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');
const dom = require('./support-dom.cjs');
const { ChatCardTask, isCardTaskSentence } = load('experiences/visual-map/chat-card-task.ts', { obsidian });
const { topicChatSuggestion } = load('experiences/visual-map/topic-chat.ts', { obsidian });

function strip(kind, typed = '') {
  const box = dom.element('div');
  const input = Object.assign(dom.element('textarea'), { value: typed, focus() {}, select() {}, setSelectionRange() {} });
  const task = new ChatCardTask({ toggleFromCommand() {}, draftChanged() {} }, () => ({ selectedIds: () => ['a'], topicTitle: () => 'Card A' }));
  task.build(box, () => input);
  task.start({ kind, nodeId: 'a', quick: false });
  return { task, input, keys: () => dom.findAll(box, el => (el.cls ?? '').includes('vam-map-chat-task-key')) };
}

test('no list of ways: research shows its two depths, expand and integrate no key at all; one sentence waits to be changed', () => {
  assert.equal(strip('research').keys().length, 2);
  for (const kind of ['expand', 'synthesize']) {
    const f = strip(kind);
    assert.equal(f.keys().length, 0, kind);
    assert.equal(f.input.value, topicChatSuggestion(kind));
  }
});

test('the depth keys turn quick research on and off', () => {
  const f = strip('research');
  f.keys()[0].click();
  assert.equal(f.task.current.quick, true);
  f.keys()[1].click();
  assert.equal(f.task.current.quick, false);
});

test('what the user typed stays in front; any change makes the sentence the user\'s own', () => {
  assert.equal(strip('expand', 'by cost').input.value, `by cost\n\n${topicChatSuggestion('expand')}`);
  assert.equal(isCardTaskSentence('synthesize', ` ${topicChatSuggestion('synthesize')} `), true);
  assert.equal(isCardTaskSentence('synthesize', `${topicChatSuggestion('synthesize')} Compare them.`), false);
});

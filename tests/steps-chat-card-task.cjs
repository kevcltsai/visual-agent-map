// The strip above the chat's message field for the work picked in a card's AI menu (experiences/visual-map/chat-card-task.ts).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');
const dom = require('./support-dom.cjs');
const { cardTaskSentence, ChatCardTask, isCardTaskSentence } = load('experiences/visual-map/chat-card-task.ts', { obsidian });
const { topicChatSuggestion } = load('experiences/visual-map/topic-chat.ts', { obsidian });

function strip(kind, typed = '', summary = null) {
  const box = dom.element('div');
  const input = Object.assign(dom.element('textarea'), { value: typed, focus() {}, select() {}, setSelectionRange() {} });
  const task = new ChatCardTask({ toggleFromCommand() {}, draftChanged() {} }, () => ({ selectedIds: () => ['a'], topicTitle: () => 'Card A', topicSummary: () => summary }));
  task.build(box, () => input);
  task.start({ kind, nodeId: 'a' });
  return { task, input, keys: () => dom.findAll(box, el => (el.cls ?? '').includes('vam-map-chat-task-key')) };
}

test('no list of ways and no depth to choose: one sentence waits to be changed', () => {
  for (const kind of ['research', 'expand', 'synthesize']) {
    const f = strip(kind);
    assert.equal(f.keys().length, 0, kind);
    assert.equal(f.input.value, cardTaskSentence(kind, { title: 'Card A', summary: null }));
  }
});

test('what the user typed stays in front; any change makes the sentence the user\'s own', () => {
  assert.equal(strip('expand', 'by cost').input.value, `by cost\n\n${topicChatSuggestion('expand')}`);
  assert.equal(isCardTaskSentence('synthesize', ` ${topicChatSuggestion('synthesize')} `), true);
  assert.equal(isCardTaskSentence('synthesize', `${topicChatSuggestion('synthesize')} Compare them.`), false);
});

test('a full research names what the card says; that sentence is the strip\'s, a changed one is the user\'s', () => {
  const f = strip('research', '', 'It keeps the best.');
  assert.ok(f.input.value.includes('It keeps the best'));
  assert.equal(f.task.untouched(f.input.value), true);
  assert.equal(f.task.untouched(`${f.input.value} Compare prices.`), false);
  // Another card: its sentence takes the place of the one nobody changed.
  f.task.start({ kind: 'expand', nodeId: 'a' });
  assert.equal(f.input.value, topicChatSuggestion('expand'));
});

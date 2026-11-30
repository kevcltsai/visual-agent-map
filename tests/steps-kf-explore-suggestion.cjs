// KF-T2 (KF16 unit part): the local, path-aware Explore suggestion in the topic chat window. No model call; the text stays editable.
const { test, load, obsidian } = require('./support.cjs');
const assert = require('node:assert/strict');
const dom = require('./support-dom.cjs');
const { element, find } = dom;

const { TopicChatWindow, topicChatSuggestion } = load('experiences/visual-map/topic-chat.ts', { obsidian });
const { t } = load('i18n.ts');

function windowFor(title, path) {
  const doc = { activeElement: null, addEventListener() {}, removeEventListener() {} };
  const root = element('div'); root.root = doc; root.ownerDocument = doc;
  const session = { turns: [], mode: 'quick', running: false, draftKind: null, draftText: '' };
  const submits = [];
  const host = {
    topicTitle: () => title, ...(path ? { suggestionPath: () => path } : {}), mapSourceCount: () => 0, anchor: () => null,
    session: () => session, subscribe: () => () => {}, setMode() {},
    setDraft: (kind, text) => { session.draftKind = kind; session.draftText = text; },
    submit: async (kind, text) => { submits.push([kind, text]); return true; },
    steer: () => true, canStop: () => false, stop() {}, close() {}, cancelChoice() {}, showOtherWays() {}
  };
  const win = new TopicChatWindow(host, null, root);
  win.mount(root);
  const input = find(win.el, i => i.tag === 'textarea');
  input.select = () => {};
  // Research / expand live in the composer's ＋ menu, which builds its items when it opens.
  const action = kind => {
    const menu = find(win.el, i => i.classes.includes('vam-topic-chat-plus-menu'));
    if (menu.hidden) find(win.el, i => i.tag === 'button' && i.attrs?.['aria-label'] === t('ui.topic_chat_plus_label')).click();
    return find(win.el, i => i.tag === 'button' && i.text === t(`ui.topic_chat_${kind}`));
  };
  return { input, action, submits, session };
}

test('KF16: research and expand put the card title, the map root and the path in the box', () => {
  for (const kind of ['research', 'expand']) {
    const text = topicChatSuggestion(kind, 'Leaf', ['Root', 'A', 'B']);
    assert.ok(text.startsWith(t(`ui.topic_chat_suggest_${kind}`)), 'keeps the existing sentence');
    assert.ok(text.includes('Leaf') && text.includes('Root'), text);
    assert.ok(text.includes('Root > A > B > Leaf'), text);
  }
});

test('KF16: the path is bounded to the last 3 ancestors; the root stays named', () => {
  const text = topicChatSuggestion('research', 'Leaf', ['Root', 'A', 'B', 'C', 'D']);
  assert.ok(text.includes('… > B > C > D > Leaf'), text);
  assert.ok(text.includes(t('ui.topic_chat_suggest_where_0_1_2', 'Leaf', 'Root', '… > B > C > D > Leaf')));
  const long = topicChatSuggestion('research', 'x'.repeat(500), ['Root']);
  assert.ok(long.length < 600, 'a long title is clipped');
});

test('KF16: the root card names itself as the root; integrate and a host without a path keep the old text', () => {
  assert.equal(topicChatSuggestion('expand', 'Root', []), `${t('ui.topic_chat_suggest_expand')} ${t('ui.topic_chat_suggest_root_0', 'Root')}`);
  assert.equal(topicChatSuggestion('synthesize', 'Leaf', ['Root', 'A']), t('ui.topic_chat_suggest_synthesize'));
  assert.equal(topicChatSuggestion('research', 'Leaf'), t('ui.topic_chat_suggest_research'));
  assert.equal(topicChatSuggestion('research', '  ', ['Root']), t('ui.topic_chat_suggest_research'), 'no title: nothing to fill');
});

test('KF16: all three languages have both templates with the same placeholders', () => {
  const { translate } = load('i18n.ts');
  for (const lang of ['en', 'zh-TW', 'zh-CN']) {
    const where = translate(lang, 'ui.topic_chat_suggest_where_0_1_2', 'T', 'R', 'P');
    assert.ok(where.includes('T') && where.includes('R') && where.includes('P'), `${lang}: ${where}`);
    assert.ok(translate(lang, 'ui.topic_chat_suggest_root_0', 'T').includes('T'), lang);
  }
});

test('KF16: the button fills the box (selected, no send); edited text is sent verbatim; the draft belongs to this card only', async () => {
  const f = windowFor('Leaf', ['Root', 'A']);
  f.action('research').click();
  assert.ok(f.input.value.includes('Leaf') && f.input.value.includes('Root'), f.input.value);
  assert.equal(f.submits.length, 0, 'filling the box sends nothing');
  assert.equal(f.session.draftText, f.input.value);
  f.input.value = 'my own words'; f.input.input();
  f.input.keydown({ key: 'Enter', preventDefault() {} });
  await dom.tick();
  assert.deepEqual(f.submits, [['research', 'my own words']]);
  // A second card's window has its own host: its draft text names its own title.
  const g = windowFor('Other', ['Root']);
  g.action('expand').click();
  assert.ok(g.input.value.includes('Other') && !g.input.value.includes('Leaf'));
});

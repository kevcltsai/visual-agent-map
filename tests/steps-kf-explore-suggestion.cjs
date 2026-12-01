// KF-T2 (KF16 unit part): the local Explore suggestion in the topic chat window. No model call; the text stays editable. Root and
// path reach the model through the request's ancestorPath context (owner 2026-12-01), never through this text.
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

test('KF16 (owner 2026-12-01): the box gets the short instruction only; no root, path or card title in it', () => {
  for (const kind of ['research', 'expand', 'synthesize']) assert.equal(topicChatSuggestion(kind), t(`ui.topic_chat_suggest_${kind}`));
  for (const lang of ['en', 'zh-TW', 'zh-CN']) {
    const { translate } = load('i18n.ts');
    for (const kind of ['research', 'expand', 'synthesize']) assert.ok(translate(lang, `ui.topic_chat_suggest_${kind}`), `${lang} ${kind}`);
  }
});

test('KF16: the button fills the box (selected, no send); edited text is sent verbatim; the draft belongs to this card only', async () => {
  const f = windowFor('Leaf', ['Root', 'A']);
  f.action('research').click();
  assert.equal(f.input.value, t('ui.topic_chat_suggest_research'));
  assert.ok(!f.input.value.includes('Leaf') && !f.input.value.includes('Root'), 'root and path stay out of the box');
  assert.equal(f.submits.length, 0, 'filling the box sends nothing');
  assert.equal(f.session.draftText, f.input.value);
  f.input.value = 'my own words'; f.input.input();
  f.input.keydown({ key: 'Enter', preventDefault() {} });
  await dom.tick();
  assert.deepEqual(f.submits, [['research', 'my own words']]);
  // A second card's window has its own host: its draft text names its own title.
  const g = windowFor('Other', ['Root']);
  g.action('expand').click();
  assert.equal(g.input.value, t('ui.topic_chat_suggest_expand'));
  assert.notEqual(g.session, f.session, 'each card has its own draft');
});

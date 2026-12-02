// Writer matrix, editor side: the annotations run and image translate run the same Living Node admission as the Repository.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const { assertLockedBeforeRunAndApply } = require('./support-annotation-guards.cjs');
const { t } = S.load('i18n.ts');
const { livingEditorRefusal } = S.load('core/living-node-region.ts');
const BEGIN = '<!-- vam-living-node:begin v1 -->', END = '<!-- vam-living-node:end v1 -->';
const RUN_CARD = /Run card|執行卡片/;
const DAMAGED = /Living Node markers|Living Node 標記/;
const embed = '![egg](https://x/egg.png)';
const cases = {
  'healthy region': { fm: 'type: topic\nai-card: true\n', tail: `${BEGIN}\nr\n${END}\n`, refusal: RUN_CARD },
  'converted region (no flag)': { fm: 'type: topic\n', tail: `${BEGIN}\nr\n${END}\n`, refusal: RUN_CARD },
  'unpaired begin': { fm: 'type: topic\nai-card: true\n', tail: `${BEGIN}\nr\n`, refusal: DAMAGED },
  'duplicate end': { fm: 'type: topic\n', tail: `${BEGIN}\nr\n${END}\n${END}\n`, refusal: DAMAGED },
  'flag only': { fm: 'type: topic\nai-card: true\n', tail: '', refusal: RUN_CARD }
};
const note = c => `---\n${c.fm}---\n\nSome text to rewrite. ${embed}\n\n${c.tail}`;

for (const [name, c] of Object.entries(cases)) {
  test(`editor writers: annotations controller source: lock check before the AI call and before the edit; admission refuses ${name}`, () => {
    const parse = text => require('yaml').parse(text);
    const refusal = livingEditorRefusal(note(c), parse);
    assert.ok(refusal, 'the editor-side admission refuses this note');
    assert.equal(refusal, c.refusal === DAMAGED ? 'damaged' : 'living');
    assert.match(t(refusal === 'damaged' ? 'error.living_node_markers_damaged' : 'ui.living_node_use_run_card'), c.refusal);
    assertLockedBeforeRunAndApply();
  });
  test(`editor writers: image translate refuses ${name} in an open editor and in a closed file`, async () => {
    const notices = [];
    class Component { load() {} unload() {} registerDomEvent() {} }
    class MarkdownView { constructor(editor) { this.editor = editor; this.file = { path: 'Note.md' }; } }
    const { ImageTranslateAction } = S.load('experiences/markdown-context/image-translate-action.ts', { obsidian: { Component, MarkdownView, Notice: class { constructor(m) { notices.push(m); } }, setIcon() {}, parseYaml: text => require('yaml').parse(text) } });
    const text = note(c);
    const target = { token: { text: embed, occurrence: 0, count: 1 } };
    // Closed file: through the injected guarded process.
    let content = text;
    const closed = new ImageTranslateAction({ workspace: { getLeavesOfType: () => [] }, vault: { process: async () => assert.fail('the unguarded vault must not be used') } }, { processNote: async (_f, edit) => { content = edit(content); } });
    await assert.rejects(() => closed.write(target, { path: 'Note.md' }, '![[egg-en.png]]', 'replace'), c.refusal);
    assert.equal(content, text);
    // Open editor.
    const replaced = [];
    const editor = { getValue: () => text, replaceRange: (...a) => replaced.push(a), offsetToPos: n => n };
    const view = new MarkdownView(editor);
    const open = new ImageTranslateAction({ workspace: { getLeavesOfType: () => [{ view }] } }, {});
    await assert.rejects(() => open.write(target, { path: 'Note.md' }, '![[egg-en.png]]', 'replace'), c.refusal);
    assert.equal(replaced.length, 0);
  });
}

test('editor writers: an ordinary note still takes the annotation and image edits', async () => {
  const plain = `---\ntype: topic\n---\n\nSome text to rewrite. ${embed}\n`;
  assert.equal(livingEditorRefusal(plain, text => require('yaml').parse(text)), null);
  class Component { load() {} unload() {} registerDomEvent() {} }
  class MarkdownView {}
  const { ImageTranslateAction } = S.load('experiences/markdown-context/image-translate-action.ts', { obsidian: { Component, MarkdownView, Notice: class {}, setIcon() {}, parseYaml: text => require('yaml').parse(text) } });
  let content = plain;
  await new ImageTranslateAction({ workspace: { getLeavesOfType: () => [] } }, { processNote: async (_f, edit) => { content = edit(content); } }).write({ token: { text: embed, occurrence: 0, count: 1 } }, { path: 'Note.md' }, '![[egg-en.png]]', 'replace');
  assert.ok(content.includes('![[egg-en.png]]'));
});

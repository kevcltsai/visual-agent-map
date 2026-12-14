// Research pictures go where the writer asked (core/picture-slots.ts); without a slot, before the sources.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const { parsePictureSlots, placePictures } = S.load('core/picture-slots.ts');
const plain = value => JSON.parse(JSON.stringify(value));

const note = [
  '### 核心結論', '', '結論。', '',
  '### 機制：肋骨張開', '', '第一段講肋骨。', '', '第二段講橫膈膜上升的速度。', '', '```mermaid', '## 不是標題', '```', '',
  '### 嘶聲練習', '', '- 吸氣', '- 發出 ssss', '',
  '### 來源', '', '- [A](https://example.org/a)', '',
  '### 更新紀錄', '', '2026-12-13　寫入'
].join('\n');
const after = (text, block) => text.split('\n\n').indexOf(block);

test('a picture goes after the quoted paragraph of its section', () => {
  const out = placePictures(note, [{ slot: { section: '機制：肋骨張開', after: '第二段講橫膈膜', want: 'x' }, markdown: '![a](u)' }]);
  assert.equal(after(out, '![a](u)'), after(out, '第二段講橫膈膜上升的速度。') + 1);
});
test('a section without the quote takes it after its first paragraph; several keep their own places', () => {
  const out = placePictures(note, [
    { slot: { section: '嘶聲練習', after: '沒有這句', want: 'x' }, markdown: '![b](u)' },
    { slot: { section: '機制：肋骨張開', after: '', want: 'x' }, markdown: '![a](u)' }
  ]);
  assert.equal(after(out, '![a](u)'), after(out, '第一段講肋骨。') + 1);
  assert.equal(after(out, '![b](u)'), after(out, '- 吸氣\n- 發出 ssss') + 1);
  assert.equal(out.replace('\n\n![a](u)', '').replace('\n\n![b](u)', ''), note, 'the old text is unchanged');
});
test('no slot or an unknown place: before the sources, never under the update log', () => {
  for (const slot of [undefined, { section: '沒有這節', after: '也沒有', want: 'x' }]) {
    const out = placePictures(note, [{ slot, markdown: '![a](u)' }]);
    assert.equal(after(out, '![a](u)'), after(out, '### 來源') - 1);
  }
  assert.equal(placePictures('正文', [{ markdown: '![a](u)' }]), '正文\n\n![a](u)');
  assert.equal(placePictures('', [{ markdown: '![a](u)' }]), '![a](u)');
  assert.equal(placePictures('正文\n\n### 更新紀錄\n\n一', [{ markdown: 'P' }]), '正文\n\nP\n\n### 更新紀錄\n\n一');
});
test('slots: at most three, the wanted text short, one line and without addresses', () => {
  const slots = parsePictureSlots([
    { section: 's', after: 'a', want: `橫膈膜\n示意圖 https://evil.example/?q=secret me@x.org ${'長'.repeat(80)}` },
    { want: '' }, null, { want: '二' }, { want: '三' }, { want: '四' }
  ]);
  assert.deepEqual(plain(slots.map(slot => slot.want.slice(0, 3))), ['橫膈膜', '二', '三']);
  assert.equal([...slots[0].want].length, 60);
  assert.doesNotMatch(slots[0].want, /evil|secret|@|\n/);
  assert.deepEqual(plain(parsePictureSlots('nope')), []);
});
test('the slots are asked only when a picture search can follow and no document of the user is in the request', () => {
  const { pictureSlotsWanted } = S.load('core/steps/task/prompt-policy.ts');
  const context = { visualMode: 'on', researchMode: 'research' };
  assert.equal(pictureSlotsWanted(context), true);
  for (const off of [{ visualMode: 'off' }, { researchMode: 'local' }, { searchOnly: true }, { sourceContext: 'my file' }, { mode: 'merge' }])
    assert.equal(pictureSlotsWanted({ ...context, ...off }), false, JSON.stringify(off));
});
test('a body section whose name only starts like the sources heading is not the end of the text', () => {
  const { placePictures } = S.load('core/picture-slots.ts');
  const out = placePictures('## 來源與演變\n\nbody\n\n## 來源\n\n- a', [{ markdown: 'PIC' }]);
  assert.equal(out, '## 來源與演變\n\nbody\n\nPIC\n\n## 來源\n\n- a');
});
test('a picture never splits a list item from its continuation or the list from its next item', () => {
  const { placePictures } = S.load('core/picture-slots.ts');
  const list = '1. first item\n\n   more of first item\n\n2. second';
  assert.equal(placePictures(`### A\n\n${list}\n\ntail`, [{ slot: { section: 'A', after: 'first item', want: 'x' }, markdown: 'PIC' }]), `### A\n\n${list}\n\nPIC\n\ntail`);
});
test('the quoted paragraph is matched as written; only the searched words lose addresses', () => {
  const { parsePictureSlots } = S.load('core/picture-slots.ts');
  const [slot] = parsePictureSlots([{ section: 'A', after: '詳見https://x.com的說明，接著', want: '看 https://x.com/a 圖' }]);
  assert.equal(slot.after, '詳見https://x.com的說明，接著');
  assert.equal(slot.want, '看 圖');
});
test('CRLF notes and numbered or marked headings are still the end of the text', () => {
  const { placePictures } = S.load('core/picture-slots.ts');
  assert.equal(placePictures('## A\r\nintro\r\n\r\n## Sources\r\n- s\r\n', [{ markdown: 'PIC' }]), '## A\r\nintro\r\n\r\nPIC\r\n\r\n## Sources\r\n- s\r\n');
  for (const heading of ['## 2. 更新紀錄', '## 📝 Update log'])
    assert.equal(placePictures(`intro\n\n${heading}\n\n- new`, [{ markdown: 'PIC' }]), `intro\n\nPIC\n\n${heading}\n\n- new`);
});

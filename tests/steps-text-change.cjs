// What the user changed on a checked card (core/text-change.ts, core/checked-texts.ts): other words leave its trust, what it states does not (B04, B65).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const { load, obsidian, fixture } = S;
// Loaded where they are used: the tests below that go the user's way also run on a program without them.
const textChange = (...texts) => load('core/text-change.ts', { obsidian }).textChange(...texts);
const { trustLevel } = load('core/card-trust.ts', { obsidian });
const checkedTexts = (...made) => new (load('core/checked-texts.ts', { obsidian }).CheckedTexts)(...made);

const SUMMARY = '台北市區店面租金每坪 3,000 元。';
const DETAIL = [
  '### 重點', '', '台北市區店面租金每坪 3,000 元[^1]。租約多半一次簽滿，中途退租要賠押金。', '',
  '### 說明', '', '- 房東喜歡做過生意的房客，所以第一次開店比較難談。', '- 2025 年 Starbucks 關了 12 家店[^2]。', '',
  '[^1]: [租金報告](https://a.example/rent)', '[^2]: [關店新聞](https://b.example/news)'
].join('\n');
const change = (from, to) => textChange({ summary: SUMMARY, detail: DETAIL }, { summary: SUMMARY, detail: DETAIL.replace(from, to) });

test('numbers in words, and a sentence turned round, are no other words', () => {
  const change = (from, to) => { const text = said => ({ summary: SUMMARY, detail: `租約多半要先付押金。${said}` }); return textChange(text(from), text(to)); };
  for (const [from, to] of [['房東通常會先收三成的押金。', '房東通常會先收五成的押金。'], ['租約通常要簽兩年才划算。', '租約通常要簽五年才划算。'], ['這一區的租金明年會提高。', '這一區的租金明年會降低。'], ['Most owners ask for two months of rent.', 'Most owners ask for six months of rent.'], ['Rents rose in this district last year.', 'Rents fell in this district last year.']])
    assert.equal(change(from, to), 'content', `${from} → ${to}`);
  for (const [from, to] of [['這一區的租金明年會提高。', '這一區的租金明年會上升。'], ['房東和房客通常都一樣急著簽約。', '房東和房客通常都同樣急著簽約。']])
    assert.equal(change(from, to), 'wording', `${from} → ${to}`);
});

test('two amounts or names that change places, a number in words and a limit taken out are no other words', () => {
  const change = (from, to) => textChange({ summary: '', detail: `租約多半要先付押金。${from}` }, { summary: '', detail: `租約多半要先付押金。${to}` });
  const cases = {
    content: [['房東分三成，房客分五成。', '房東分五成，房客分三成。'], ['押金收 3 萬元，租金收 5 萬元。', '押金收 5 萬元，租金收 3 萬元。'], ['一般說來 Louisa 的租金比 Starbucks 便宜。', '一般說來 Starbucks 的租金比 Louisa 便宜。']],
    sentence: [['房東通常會先收三成的押金。', '房東多半會先收三成的押金。'], ['這個算法在大部分的店面都很準，但只適用台北。', '這個算法在大部分的店面都很準，適用台北。'], ['房東通常很願意把店面租給 Louisa 這種連鎖店。', '房東通常很願意把店面租給這種連鎖店。'], ['這個算法很準。但只適用台北。', '這個算法很準。']],
    wording: [['Shop owners ask for a deposit.', 'Store owners ask for a deposit.'], ['房東通常一次就簽滿。', '房東多半一次就簽滿。']]
  };
  for (const [want, edits] of Object.entries(cases)) for (const [from, to] of edits) assert.equal(change(from, to), want, `${from} → ${to}`);
});

test('the program tells other words from another statement', () => {
  const cases = {
    wording: [['中途退租要賠押金', '半途退租要賠押金'], ['租約多半一次簽滿，中途', '租約多半一次簽滿、 中途'], ['### 說明', '### 說　明'], ['- 房東喜歡做過生意的房客，所以第一次開店比較難談。\n', ''], ['每坪 3,000 元', '每坪 3000 元']],
    sentence: [['市區店面租金', '市中心店面租金'], ['Starbucks 關了', 'Starbuks 關了']],
    content: [['Starbucks 關了', 'Louisa 關了'], ['每坪 3,000', '每坪 3,500'], ['12 家', '12 萬家'], ['要賠押金', '不用賠押金'], ['比較難談', '比較容易談'], ['比較難談。', '比較難談。捷運旁的店面都是同一個房東。'], ['中途退租要賠押金', '裝潢的錢房東會出一半'], ['https://a.example/rent', 'https://c.example/other']]
  };
  for (const [want, edits] of Object.entries(cases)) for (const [from, to] of edits) {
    assert.ok(DETAIL.includes(from), from);
    assert.equal(change(from, to), want, `${from} → ${to}`);
  }
  assert.equal(textChange({ summary: SUMMARY, detail: DETAIL }, { summary: SUMMARY.replace('3,000', '5,000'), detail: DETAIL }), 'content', 'the conclusion counts too');
});

/** A researched card whose proofread found every number, in a real note file; `edit` changes the file as Obsidian's editor or a plugin such as Linter does. */
async function card(record = { researchChecked: true }) {
  const MAP = 'Agent Workspace/Topics/map-a/Map.md';
  const { repo, app, contents } = fixture('zh-TW');
  const map = { id: 'map-a', title: 'map-a', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-a');
  await app.vault.create(MAP, S.core.serializeMap(map));
  const node = await repo.createNote('租金', 'm', map, MAP, 'workspace');
  map.nodes.push(node);
  await repo.updateNote(node.path, { summary: SUMMARY, detail: DETAIL, aiDetail: 'rewrite', status: 'completed', researchMode: 'research', researchRetrievedAt: '2026-12-22T10:00:00.000Z', ...record });
  const read = () => repo.readNote(node.path, map);
  const edit = change => contents.set(node.path, change(contents.get(node.path)));
  return { repo, read, edit, raw: () => contents.get(node.path), node };
}
const levelAfter = async (from, to, record) => {
  const h = await card(record);
  const before = trustLevel(await h.read());
  const was = h.raw();
  h.edit(raw => raw.replaceAll(from, to));
  assert.notEqual(h.raw(), was, from);
  const after = trustLevel(await h.read());
  h.edit(() => was);
  assert.equal(trustLevel(await h.read()), before, 'an undo brings the level back');
  return [before, after];
};

test('a typo or another word leaves 高 where it is; a sentence with a number is 中 at most; a changed number is 低', async () => {
  assert.deepEqual(await levelAfter('中途退租', '半途退租'), [3, 3]);
  assert.deepEqual(await levelAfter('店面租金', '店租'), [3, 2]);
  assert.deepEqual(await levelAfter('3,000', '3,500'), [3, 1]);
  assert.deepEqual(await levelAfter('中途退租', '半途退租', { researchChecked: 'part' }), [2, 2]);
  assert.deepEqual(await levelAfter('3,000', '3,500', { researchChecked: 'part' }), [2, 1]);
  assert.deepEqual(await levelAfter('中途退租', '半途退租', { webBasis: 'cards' }), [2, 2], 'a card put together from cards that were looked up');
  assert.deepEqual(await levelAfter('3,000', '3,500', { webBasis: 'cards' }), [2, 1]);
  assert.deepEqual(await levelAfter('中途退租', '半途退租', { webBasis: 'mixed' }), [1, 1], 'never higher than it was');
});

test('a card that shows 查不到來源 is not lifted by an edit', async () => {
  const h = await card({ researchUnsourced: { count: 4 } });
  await h.repo.updateNote(h.node.path, { researchChecked: 'part' });
  assert.equal(trustLevel(await h.read()), 1);
  h.edit(raw => raw.replace('中途退租', '半途退租'));
  assert.equal(trustLevel(await h.read()), 1);
});

test('a formatter such as Linter that moves the footnotes to the end of the file and changes spaces and blank lines leaves the level', async () => {
  const h = await card();
  assert.equal(trustLevel(await h.read()), 3);
  h.edit(raw => {
    const notes = raw.split('\n').filter(line => /^\[\^\w+\]:/.test(line));
    assert.equal(notes.length, 2);
    return `${raw.split('\n').filter(line => !notes.includes(line)).join('\n').replace(/元\[/g, '元 [').replace(/^- /gm, '* ')}\n\n${notes.join('\n')}\n`;
  });
  assert.equal(trustLevel(await h.read()), 3);
});

test('without the kept text (another computer) any change counts as one of what is stated', async () => {
  const h = await card();
  h.repo.checkedTexts.of = () => undefined;
  h.edit(raw => raw.replace('中途退租', '半途退租'));
  assert.equal(trustLevel(await h.read()), 1);
});

test('the kept texts stay in the plugin folder over a restart, a broken line is left out, and nothing is written twice', async () => {
  const files = new Map();
  const adapter = { exists: async path => files.has(path), read: async path => files.get(path), write: async (path, text) => void files.set(path, text), append: async (path, text) => void files.set(path, files.get(path) + text), rename: async (a, b) => { files.set(b, files.get(a)); files.delete(a); }, remove: async path => void files.delete(path) };
  const fail = error => assert.fail(String(error));
  const h = await card();
  const note = { ...(await h.read()), checkedText: undefined };
  const first = checkedTexts();
  await first.load(adapter, 'checked.txt', fail);
  assert.equal(first.of(note).detail, note.detail);
  first.of(note);
  await first.flush();
  const saved = files.get('checked.txt');
  assert.equal(saved.trim().split('\n').length, 1);
  files.set('checked.txt', `${saved}\nv1:00000000000000 ["half`);
  const again = checkedTexts();
  await again.load(adapter, 'checked.txt', fail);
  assert.equal(again.of({ ...note, detail: note.detail.replace('中途', '半途') }).detail, note.detail);
});

test('after Linter moved the footnotes the card has its sources, its text is still the AI\'s, and the next AI text leaves no second [^1]', async () => {
  const { isPureAiDetail } = load('core/detail-ai-hash.ts', { obsidian });
  const h = await card();
  const before = await h.read();
  const linter = raw => {
    const notes = raw.split('\n').filter(line => /^\[\^\w+\]:/.test(line));
    return `${raw.split('\n').filter(line => !notes.includes(line)).join('\n').trimEnd()}\n\n${notes.join('\n')}\n`;
  };
  h.edit(raw => linter(`${raw.trimEnd()}\n\n## 我的筆記\n\n自己查的[^9]。\n\n[^9]: 我的來源\n`));
  const after = await h.read();
  assert.equal(after.detail, before.detail);
  assert.ok(isPureAiDetail(after));
  await h.repo.updateNote(h.node.path, { detail: '乙區 4,000 元[^1]。\n\n[^1]: [新的](https://new.example/x)', aiDetail: 'result' });
  assert.equal(h.raw().match(/^\[\^1\]:/gm).length, 1, h.raw());
  assert.ok(!h.raw().includes('a.example') && h.raw().includes('new.example'));
  assert.ok(h.raw().includes('自己查的[^9]。') && h.raw().includes('[^9]: 我的來源'), 'the user\'s own footnote stays');
});

// 白話版 storage (W1 step 1): the plain text of a card lives in its own note (frontmatter keys + one marked section per tab) and the
// tab list in the map's data. A note that never had one is byte-identical; writing or removing one changes nothing else; the
// writers of the note that run later (summary, preview, detail) keep it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const store = S.load('core/plain-language/note-store.ts', { obsidian: S.obsidian });
const tabs = S.load('core/plain-language/tabs.ts');
const { core, fixture, plain } = S;

const HEAD = '白話預覽 · 白話';
async function note() {
  const { repo, app, contents } = fixture('zh-TW');
  const created = await S.topicNote(repo, '核心 CPI');
  await repo.updateNote(created.path, { summary: '核心 CPI 排除食品與能源，2024 年為 3.2%。', detail: '詳細內容 1\n\n## 使用者自己的小節\n\n我自己寫的字' });
  return { repo, app, contents, path: created.path };
}

test('a note without 白話版 reads as none and is not changed by a read', async () => {
  const { contents, path } = await note();
  const before = contents.get(path);
  assert.equal(store.readPlain(before, 'plain'), undefined);
  assert.equal(contents.get(path), before);
});

test('write then remove returns the note byte for byte; the write changes only its keys and section', async () => {
  const { contents, path } = await note();
  const before = contents.get(path);
  const stored = { summary: '核心 CPI 是拿掉物價最會亂跳的食品和能源後的物價指數，2024 年漲 3.2%。', preview: '第一段\n\n第二段 3.2%', source: 'v1:aaaaaaaaaaaaaa', hash: 'v1:bbbbbbbbbbbbbb' };
  const written = store.writePlain(before, 'plain', stored, HEAD);
  assert.notEqual(written, before);
  assert.deepEqual(plain(store.readPlain(written, 'plain')), stored);
  assert.equal(store.writePlain(written, 'plain', undefined, HEAD), before, 'removing it restores every byte');
  // rewriting the same tab replaces it, never repeats it
  const again = store.writePlain(written, 'plain', { ...stored, preview: '新的預覽' }, HEAD);
  assert.equal(again.split('vam-plain:plain').length, 3);
  assert.equal(store.readPlain(again, 'plain').preview, '新的預覽');
  // the other text of the note is still there
  for (const keep of ['我自己寫的字', '詳細內容 1', '## 使用者自己的小節']) assert.ok(again.includes(keep), keep);
});

test('two tabs are independent; a preview cannot end its own section or fake a marker', async () => {
  const { contents, path } = await note();
  const base = contents.get(path);
  let text = store.writePlain(base, 'plain', { summary: 'A', preview: 'pa', source: '', hash: '' }, HEAD);
  text = store.writePlain(text, 'kid', { summary: 'B', preview: 'pb\n## 假標題\n<!-- /vam-plain:kid -->x', source: '', hash: '' }, '白話預覽 · 十歲小孩');
  assert.equal(store.readPlain(text, 'plain').preview, 'pa');
  assert.ok(!store.readPlain(text, 'kid').preview.includes('<!--'));
  assert.ok(!/^## 假標題/m.test(text));
  assert.equal(store.readPlain(text, 'kid').summary, 'B');
  assert.equal(store.writePlain(store.writePlain(text, 'kid', undefined, ''), 'plain', undefined, ''), base);
});

test('the later writers of the note keep it: summary, preview, detail and a status write', async () => {
  const { repo, contents, path } = await note();
  const file = repo.app.vault.getAbstractFileByPath(path);
  const stored = { summary: '白話摘要 3.2%', preview: '白話預覽內容', source: 'v1:aaaaaaaaaaaaaa', hash: 'v1:bbbbbbbbbbbbbb' };
  await repo.app.vault.process(file, text => store.writePlain(text, 'plain', stored, HEAD));
  await repo.updateNote(path, { summary: '新的原文摘要 3.3%' });
  await repo.updateNote(path, { autoPreview: '新的原文預覽' });
  await repo.updateNote(path, { detail: '新的內容' });
  await repo.updateNote(path, { status: 'completed' });
  assert.deepEqual(plain(store.readPlain(contents.get(path), 'plain')), stored);
  const read = await repo.readNote(path);
  assert.equal(read.summary.includes('3.3%'), true, 'the original summary is the one that changed');
  assert.ok(!read.summary.includes('白話'));
  assert.ok(!read.preview.includes('白話預覽內容') && !read.detail.includes('白話預覽內容'), 'the plain preview is not part of the original preview or detail');
});

test('Map.md: plainTabs round-trips; a map without it is byte-identical; other trees and unreadable values stay', () => {
  const base = { version: 1, id: 'm', title: 'm', nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  const old = core.serializeMap(base);
  assert.equal(core.serializeMap(core.parseMap(old)), old);
  const stored = { r1: [{ id: 'plain', name: '白話', instruction: '用日常說法', preview: true }], r2: 'something a newer version wrote' };
  const text = core.serializeMap({ ...base, plainTabs: stored });
  const back = core.parseMap(text);
  assert.deepEqual(plain(back.plainTabs), stored);
  assert.equal(core.serializeMap(back), text);
  assert.deepEqual(plain(tabs.readPlainTabs(back.plainTabs, 'r1')).map(tab => tab.name), ['白話']);
  assert.deepEqual(plain(tabs.readPlainTabs(back.plainTabs, 'r2')), []);
  const changed = tabs.withPlainTabs(back.plainTabs, 'r1', []);
  assert.deepEqual(plain(changed), { r2: stored.r2 });
  assert.equal(tabs.withPlainTabs({ r1: stored.r1 }, 'r1', []), undefined);
});

test('tabs: at most 3, ids and names checked, the instruction cut to its limit', () => {
  const list = Array.from({ length: 5 }, (_, i) => ({ id: `t${i}`, name: `N${i}`, instruction: 'x'.repeat(400), preview: i % 2 === 0 }));
  const read = tabs.readPlainTabs({ r: [{ id: 'Bad Id', name: 'x', instruction: '' }, { id: 't0', name: '', instruction: '' }, ...list, list[0]] }, 'r');
  assert.equal(read.length, tabs.PLAIN_TABS_MAX);
  assert.equal(read[0].instruction.length, tabs.PLAIN_INSTRUCTION_MAX);
  assert.equal(tabs.isPlainTabId('plain'), true);
  assert.equal(tabs.isPlainTabId('../x'), false);
});

test('a tab stored by an earlier version is still read: its choices are left out, its instruction is the tone', () => {
  const read = tabs.readPlainTabs({ r: [{ id: 'plain', name: '白話', instruction: '用日常說法', preview: false, options: { aud: 'kid' } }] }, 'r');
  assert.deepEqual(plain(read), [{ id: 'plain', name: '白話', instruction: '用日常說法' }]);
});

test('a card whose original has only a preview keeps a preview only; plainLine is where the text of the tab starts', async () => {
  const { contents, path } = await note();
  const before = contents.get(path);
  let text = store.writePlain(before, 'kid', { summary: '', preview: '只有預覽', source: 's', hash: 'h' }, HEAD);
  assert.equal(store.readPlain(text, 'kid').preview, '只有預覽');
  assert.equal(store.plainLine(before, 'kid'), undefined);
  assert.match(text.split('\n').slice(store.plainLine(text, 'kid')).join('\n').trimStart(), /^(<!-- vam-plain:kid|## )/);
  text = store.writePlainDetail(text, 'kid', { text: '內容文字', source: 's', hash: 'h' }, '十歲小孩 · 內容');
  assert.match(text.split('\n').slice(store.plainLine(text, 'kid')).join('\n'), /內容文字/);
  assert.ok(!text.split('\n').slice(store.plainLine(text, 'kid')).join('\n').includes('只有預覽'), 'the content comes first');
});

test('a summary the user typed is theirs; an emptied one is the AI\'s to write again', async () => {
  const { contents, path } = await note();
  const ai = { summary: 'AI 寫的', preview: '預覽' };
  const written = store.writePlain(contents.get(path), 'kid', { ...ai, source: 's', hash: store.plainTextHash(ai) }, HEAD);
  assert.equal(store.plainEdited(store.readPlain(written, 'kid')), false);
  const own = store.writeOwnPlainSummary(written, 'kid', '我改的', HEAD);
  assert.deepEqual([store.readPlain(own, 'kid').summary, store.readPlain(own, 'kid').preview], ['我改的', '預覽']);
  assert.equal(store.plainEdited(store.readPlain(own, 'kid')), true);
  const emptied = store.readPlain(store.writeOwnPlainSummary(own, 'kid', '', HEAD), 'kid');
  assert.equal(store.plainEdited(emptied), false);
  assert.equal(emptied.source, '', 'it counts as not written');
});

test('deleting a tab takes out only what is its own: no-op without it, the same when done twice, and the way back is byte for byte', async () => {
  const { contents, path } = await note();
  const base = contents.get(path);
  assert.equal(store.removePlainTab(base, 'kid'), base);
  const user = `${base.trimEnd()}\n\n| a | b |\n|---|---|\n\n\n- [ ] 我的清單  \n`;
  assert.equal(store.removePlainTab(user, 'kid'), user, 'a note that is not the tool\'s layout stays as it is');
  const crlf = base.replace(/\n/g, '\r\n');
  assert.equal(store.removePlainTab(crlf, 'kid'), crlf);
  const add = (text, tab) => store.writePlainDetail(store.writePlain(text, tab, { summary: `短 ${tab}`, preview: `長 ${tab}\n\n第二段`, source: 'v1:a', hash: 'v1:b' }, `預覽 · ${tab}`), tab, { text: `內容 ${tab}`, source: 'v1:c', hash: 'v1:d' }, `內容 · ${tab}`);
  for (const start of [base, user]) {
    const one = add(start, 'plain');
    const both = add(one, 'kid');
    const gone = store.removePlainTab(both, 'kid');
    assert.equal(gone, one, 'the other tab and the user\'s text stay');
    assert.equal(store.removePlainTab(gone, 'kid'), gone);
    assert.equal(store.putPlainTabBack(gone, both, 'kid'), both);
    assert.equal(store.putPlainTabBack(both, both, 'kid'), both);
    const first = store.removePlainTab(both, 'plain');
    assert.deepEqual(plain(store.readPlain(first, 'kid')), plain(store.readPlain(both, 'kid')));
    assert.equal(store.putPlainTabBack(first, both, 'plain'), both);
    // Edited since: only the tab comes back, with the user's own text of it.
    const edited = gone.replace('我自己寫的字', '我又改了');
    const back = store.putPlainTabBack(edited, both, 'kid');
    assert.ok(back.includes('我又改了'));
    assert.deepEqual(plain([store.readPlain(back, 'kid'), store.readPlainDetail(back, 'kid')]), plain([store.readPlain(both, 'kid'), store.readPlainDetail(both, 'kid')]));
    assert.equal(store.removePlainTab(back, 'kid'), edited);
  }
  // A note an editor or git turned to CRLF, one with both endings, and one where a merge left the sections twice.
  assert.equal(store.removePlainTab(add(base, 'kid').replace(/\n/g, '\r\n'), 'kid'), crlf);
  assert.equal(store.removePlainTab(add(crlf, 'kid'), 'kid'), crlf, 'also when the tool wrote into it');
  assert.equal(store.removePlainTab(add(add(crlf, 'kid'), 'kid'), 'kid'), crlf, 'and wrote twice');
  const mixed = base.replace('我自己寫的字', 'code\r\n我自己寫的字');
  assert.notEqual(mixed, base);
  assert.equal(store.removePlainTab(add(mixed, 'kid'), 'kid'), mixed);
  const one = add(base, 'kid');
  const twice = `${one}\n${one.slice(one.indexOf('## 預覽 · kid'))}`;
  const cleared = store.removePlainTab(twice, 'kid');
  assert.ok(!cleared.includes('vam-plain'));
  assert.equal(store.putPlainTabBack(cleared, twice, 'kid'), twice);
  assert.equal(store.putPlainTabBack(cleared.replace('我自己寫的字', '改'), twice, 'kid').split('<!-- vam-plain:kid -->').length, 3);
  const typed = add(base, 'kid').replace('<!-- /vam-plain-detail:kid -->', '<!-- /vam-plain-detail:kid -->\n緊接著寫的字');
  assert.match(store.removePlainTab(typed, 'kid'), /\n\n\n緊接著寫的字/);
});

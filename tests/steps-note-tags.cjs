// A `#` VAM writes into a note is no tag in the user's tag list, reads as it was written, and the user's own tags stay.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const { readTags, writeTags, repairTags } = S.load('core/note-tags.ts');

test('note-tags: the AI\'s `#` gets a backslash wherever Obsidian would make a tag of it', () => {
  const cases = [
    ['第 #12：晨跑 的做法', '第 \\#12：晨跑 的做法'],
    ['#12：晨跑', '\\#12：晨跑'],
    ['變成 #N 和 #次數', '變成 \\#N 和 \\#次數'],
    ['**#abc** _#abc_ [#abc](https://a.example/#abc)', '**\\#abc** _\\#abc_ [\\#abc](https://a.example/#abc)'],
    ['| #a1 | b |', '| \\#a1 | b |'],
    ['## #a1 的標題', '## \\#a1 的標題'],
    ['> [!note] #a1', '> [!note] \\#a1'],
    ['全形空格　#a1', '全形空格　\\#a1']
  ];
  for (const [text, file] of cases) {
    assert.equal(writeTags(text, 'ai'), file);
    assert.equal(readTags(file), text);
  }
});

test('note-tags: what is no tag in Obsidian is left alone', () => {
  for (const text of [
    '第 #12 題', '（#a1）', 'C#', 'a#b', '# 標題', '## 標題', '`#a1`', '```\n#a1\n```', '~~~md\n#a1\n~~~', '> ```\n> #a1\n> ```',
    '$ #a1 $'.replace('$ ', '$').replace(' $', '$'), '$$\n#a1\n$$', '[[Note#a1]]', '[[#a1 b]]', '<!-- #a1 -->', '%% #a1 %%',
    '<span style="color: #abc123">x</span>', 'https://a.example/x #'.trim(), '---\ntags: [a]\ncolor: "#a1"\n---\nx'
  ])
    assert.equal(writeTags(text, 'ai'), text, text);
});

test('note-tags: a line of tags the AI was asked for keeps them; in someone else\'s text only the unmistakable goes', () => {
  assert.equal(writeTags('#sleep #coffee', 'ai'), '#sleep #coffee');
  assert.equal(writeTags('標籤：#睡眠 #咖啡', 'ai'), '標籤：#睡眠 #咖啡');
  assert.equal(writeTags('看 #睡眠 的筆記', 'unsure'), '看 #睡眠 的筆記');
  assert.equal(writeTags('看 #12：晨跑 和 #2024年', 'unsure'), '看 \\#12：晨跑 和 \\#2024年');
  assert.equal(writeTags('看 #12：晨跑', 'user'), '看 #12：晨跑');
});

test('note-tags: a tag the note had stays a tag; what had a backslash keeps it when the user saves', () => {
  assert.equal(writeTags('說 #idea 和 #other', 'ai', '我的 #idea'), '說 #idea 和 \\#other');
  assert.equal(writeTags('改過的 #a1', 'user', '原本的 \\#a1'), '改過的 \\#a1');
});

test('note-tags: written and read again is the same text, for text put together at random', () => {
  const parts = ['#', '\\', ' ', '\n', '`', '```', '$', '$$', '[[', ']]', '](', ')', '<', '>', '<!--', '-->', '%%', '*', '_', '|', '12', '：', 'ab', '睡', '- ', '> ', '\n\n', 'https://a.b/', '，'];
  let seed = 7;
  const next = n => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  for (let i = 0; i < 20000; i++) {
    const text = Array.from({ length: 1 + next(14) }, () => parts[next(parts.length)]).join('');
    if (readTags(text) !== text) continue; // it already holds a backslash of this kind
    for (const writer of ['ai', 'unsure', 'user']) {
      const file = writeTags(text, writer);
      assert.equal(readTags(file), text, JSON.stringify({ writer, text, file }));
      assert.equal(writeTags(readTags(file), 'user', file), file, JSON.stringify({ writer, text, file }));
    }
  }
});

test('note-tags: the repair of an older card changes only what was never meant as a tag', () => {
  const ai = '第 #12：晨跑，變成 #N 和 #次數。';
  const file = `---\nagent-map-node: true\n---\n## 摘要\n\n我的 #idea，#2024年\n\n## 細節\n\n${ai}\n`;
  assert.equal(repairTags(file, [ai]), file.replace(ai, '第 \\#12：晨跑，變成 \\#N 和 \\#次數。'));
  assert.equal(repairTags(file, []), file.replace('#12：晨跑', '\\#12：晨跑'));
  assert.equal(repairTags(repairTags(file, [ai]), []), repairTags(file, [ai]));
  const kept = file.replace('#次數。', '#次數 。');
  assert.ok(repairTags(kept, [ai.replace('#次數。', '#次數 。')], new Set(['次數'])).includes('和 #次數 。'), 'a tag the user has in a note of their own stays');
});

test('note-tags: a card the AI writes makes no tag, reads as written, is still known as the AI\'s, and keeps the user\'s tags', async () => {
  const { repo, contents } = S.fixture();
  const mapPath = await repo.createMap('Tags'), map = await repo.readMap(mapPath);
  const card = await repo.createNote('卡片', 'm', map, mapPath, 'workspace');
  const text = '第 #12：晨跑 之後改成 #N。\n\n`#code` 不變。';
  await repo.updateNoteGuarded(card.path, { detail: text, summary: '先做 #12：晨跑', aiDetail: 'result', status: 'completed' }, { rejectAiCard: true });
  assert.match(contents.get(card.path), /第 \\#12：晨跑 之後改成 \\#N。\n\n`#code` 不變。/);
  let note = await repo.readNote(card.path, map);
  assert.equal(note.detail, text);
  assert.equal(note.summary, '先做 #12：晨跑');
  const { matchesAiHash } = S.load('core/detail-ai-hash.ts');
  assert.equal(matchesAiHash(note), true, 'nobody edited it');
  // The user types a tag of their own in the file, then changes the title: nothing else moves.
  contents.set(card.path, contents.get(card.path).replace('之後', '#我的標籤 之後'));
  const before = contents.get(card.path);
  await repo.updateNote(card.path, { prompt: '問 #新標籤' });
  assert.match(contents.get(card.path), /問 #新標籤/);
  assert.ok(contents.get(card.path).includes(/第 .*N。/.exec(before)[0]));
  // The next research keeps the user's tag a tag.
  note = await repo.readNote(card.path, map);
  await repo.updateNoteGuarded(card.path, { detail: `${note.detail}\n\n又一段 #另一個`, aiDetail: 'result' }, { rejectAiCard: true });
  assert.match(contents.get(card.path), / #我的標籤 [\s\S]*又一段 \\#另一個/);
});

test('note-tags: undo and redo of a text bring its tags back as they were', async () => {
  const { noteUndoStep } = S.load('experiences/visual-map/note-undo.ts', { obsidian: S.obsidian });
  const { repo, contents } = S.fixture();
  const mapPath = await repo.createMap('Tags'), map = await repo.readMap(mapPath);
  const card = await repo.createNote('卡片', 'm', map, mapPath, 'workspace');
  await repo.updateNoteGuarded(card.path, { summary: '先做 #12：晨跑', aiDetail: 'result', detail: '甲' }, { rejectAiCard: true });
  const before = await repo.readNote(card.path, map);
  await repo.updateNoteGuarded(card.path, { summary: '改成 #次數', aiDetail: 'result', detail: '乙' }, { rejectAiCard: true });
  const after = await repo.readNote(card.path, map);
  const step = noteUndoStep({ repo, path: card.path, before, after, label: 'x' });
  await step.undo();
  assert.match(contents.get(card.path), /先做 \\#12：晨跑/);
  await step.redo();
  assert.match(contents.get(card.path), /改成 \\#次數/);
});

test('note-tags: a fix of a book reaches a sentence whose `#` has a backslash, and leaves the others', () => {
  const { applyAiEdits } = S.load('core/book-pipeline/ai-fix.ts');
  const { settleUnread } = S.load('core/book-pipeline/source-marks.ts');
  const text = '第 \\#12：晨跑 是五公里。\n\n第 \\#N 個 #我的 不變。';
  const fixed = applyAiEdits(text, [{ id: 'P1' }], [{ id: 'P1', quote: '第 #12：晨跑 是五公里。', replacement: '第 #12：晨跑 是六公里。' }]);
  assert.equal(fixed.applied, 1);
  assert.equal(fixed.text, text.replace('五', '六'));
  assert.equal(applyAiEdits(text, [{ id: 'P1' }], [{ id: 'P1', quote: '沒有', replacement: 'x' }]).text, text);
  const chapter = { listed: true, mayWrite: true, language: 'zh-TW' };
  assert.equal(settleUnread(text, [], chapter).text, undefined, 'nothing to mark, nothing to write');
});

test('note-tags: the one repair of older cards saves each first, changes only the signs, and is done once', async () => {
  const { repairNoteTags } = S.load('experiences/visual-map/note-tag-repair.ts', { obsidian: S.obsidian });
  const { repo, contents, app } = S.fixture();
  const mapPath = await repo.createMap('Tags'), map = await repo.readMap(mapPath);
  const made = async (title, detail, patch) => {
    const card = await repo.createNote(title, 'm', map, mapPath, 'workspace');
    await repo.updateNoteGuarded(card.path, { detail, ...patch }, patch.aiDetail ? { rejectAiCard: true } : {});
    contents.set(card.path, contents.get(card.path).replaceAll('\\#', '#')); // as 0.40.0 wrote it
    return card.path;
  };
  const ai = await made('甲', '第 #12：晨跑 改成 #N', { aiDetail: 'result' });
  const own = await made('乙', '我的 #想法 和 #2024年 還有 #12：晨跑 或 #N，#NBA，好', {});
  const was = new Map(contents);
  const getFileCache = app.metadataCache.getFileCache;
  app.metadataCache.getFileCache = file => ({ ...getFileCache(file), tags: / #\S*\D/.test(contents.get(file.path)) ? [{}] : undefined });
  const saved = [];
  let ok = false;
  const plugin = { app, repo, backupBookNote: async (path, raw) => { saved.push([path, raw]); return { ok }; } };
  assert.match(await repairNoteTags(plugin, () => false), /no backup/);
  assert.deepEqual([...contents], [...was], 'without a saved version nothing is changed');
  ok = true;
  saved.length = 0;
  assert.equal(await repairNoteTags(plugin, () => false), null);
  assert.deepEqual(saved.sort(), [[ai, was.get(ai)], [own, was.get(own)]].sort());
  assert.match(contents.get(ai), /第 \\#12：晨跑 改成 \\#N/);
  assert.match(contents.get(own), /我的 #想法 和 #2024年 還有 \\#12：晨跑 或 \\#N，#NBA，好/);
  for (const path of [ai, own]) assert.equal(contents.get(path).replaceAll('\\#', '#'), was.get(path));
});

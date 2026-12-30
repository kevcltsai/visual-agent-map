// 匯出成筆記 (experiences/note-export): cards written as plain notes into another vault. Real files in two temporary folders: what is there
// already is never written over, what the user changed stays, an export comes out whole or not at all and can be taken back, and the map's
// vault is only read.
const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { load, obsidian, plain, root } = require('./support.cjs');

// One bundle, so the records and the vaults share the folder the test sets.
const contents = [...['session', 'records', 'vaults', 'undo', 'clean', 'names', 'compare', 'compose'].map(name => `export * from './experiences/note-export/${name}';`), "export { setExternalSourcesDir } from './experiences/visual-map/external-sources';"].join('\n');
const program = () => load('', { obsidian }, {}, { entryPoints: undefined, stdin: { contents, resolveDir: root, loader: 'ts', sourcefile: 'note-export-entry.ts' } });
let X = program();
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const base = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'vam-note-export-'));
let at = 0, home, source, brain;
beforeEach(() => {
  home = path.join(base, String(++at)); source = path.join(home, 'map vault'); brain = path.join(home, 'brain');
  for (const folder of [source, brain]) { fs.mkdirSync(path.join(folder, '.obsidian'), { recursive: true }); fs.writeFileSync(path.join(folder, '.obsidian/app.json'), '{}'); }
  fs.writeFileSync(path.join(source, 'photo.png'), 'picture');
  X.setExternalSourcesDir(path.join(home, 'device'));
});
after(() => { X.setExternalSourcesDir(undefined); fs.rmSync(base, { recursive: true, force: true }); });

const words = {
  author: '誰寫的', proof: '查證', date: '日期', authors: { ai: 'AI 寫的', edited: 'AI 寫，我改過', user: '我寫的', unknown: '不確定' }, authorUnknown: '不確定誰寫的',
  proofs: { matched: '數字對過原網頁', part: '有些數字沒找到', unsourced: '有些說法查不到來源', cards: '由底下的卡整理的', unproofed: '沒有逐句核對', none: '沒有查證' },
  comma: '，', colon: '：', brackets: text => `（${text}）`, question: text => `回答的問題：${text}`, beside: note => `你改過的那一篇：${note}`,
  openHeading: '還沒查到的', listHeading: '底下還有', oldHeading: '以前的結論', index: map => `${map}（目錄）`, missing: file => `（找不到檔案：${file}）`, titleOf: (card, map) => `${card}（${map}）`
};
const card = (id, parentId, title, summary, body = '', more = {}) => ({ id, parentId, title, summary, question: '', author: 'ai', proof: 'none', date: '2026-12-20', body: X.bodyParts(body), settled: X.bodyParts(body), questions: [], ...more });
const coffee = () => [
  card('root', null, '手沖咖啡怎麼沖', '先固定水。', '看[[水溫]]。\n\n![[photo.png|300]]'),
  card('water', 'root', '水', '水最多。', '水的內文。'), card('temp', 'water', '水溫', '90 到 96°C。', '內文。'), card('ratio', 'water', '粉水比', '一比十六。'), card('sub', 'ratio', '小杯', '少一點。')
];
let day = '2026-12-27';
async function open({ cards = coffee(), top = 'root', vault = brain, folder = '咖啡' } = {}) {
  const records = new X.ExportRecords(source, 'map');
  await records.alone(() => X.recover(records));
  const byTitle = new Map(cards.map(item => [item.title, item.id]));
  const session = new X.ExportSession({ cards, words, mapTitle: '手沖咖啡', today: () => day, cardAt: target => byTitle.get(target), file: ref => { const full = path.join(source, ref); return fs.existsSync(full) ? full : undefined; } }, records, top);
  await session.useVault(await X.VaultFiles.open(await X.vaultAt(vault)));
  session.folder = folder; session.tickFirst();
  const ticked = () => session.rows.map(row => row.id).filter(id => session.isPicked(id)).join();
  return { session, records, ticked, undo: batch => records.alone(async () => { await X.recover(records, vault); return X.takeBack(batch, await X.VaultFiles.open(await X.vaultAt(vault)), records); }) };
}
function tree(root) {
  const out = {};
  const go = folder => { for (const entry of fs.readdirSync(path.join(root, folder), { withFileTypes: true })) { const name = path.posix.join(folder, entry.name); if (entry.isDirectory()) { out[`${name}/`] = ''; go(name); } else out[name] = fs.readFileSync(path.join(root, name), 'utf8'); } };
  go(''); return out;
}
const read = name => fs.readFileSync(path.join(brain, name), 'utf8');
const write = (name, text) => { fs.mkdirSync(path.dirname(path.join(brain, name)), { recursive: true }); fs.writeFileSync(path.join(brain, name), text); };
const change = (name, from, to) => { const text = read(name); assert.ok(text.includes(from), `${name} has ${from}: ${text}`); write(name, text.replace(from, to)); };
const TEMP = '咖啡/水溫（手沖咖啡）.md', WATER = '咖啡/水（手沖咖啡）.md', ROOT = '咖啡/手沖咖啡怎麼沖.md', LIST = '咖啡/手沖咖啡（目錄）.md';

test('the first export: one plain note per ticked card, the others in the note above, and one that lists them', async () => {
  const before = tree(source);
  const { session, ticked } = await open();
  assert.equal(ticked(), 'root,water,temp', 'a card without a text is not ticked');
  const done = await session.run();
  assert.deepEqual([done.added, done.updated, done.index, done.first], [3, 0, 'made', LIST]);
  assert.deepEqual(tree(source), before, 'the vault of the map is only read');
  assert.equal(read(ROOT), '---\n誰寫的: AI 寫的\n查證: 沒有查證\n日期: 2026-12-20\n---\n**先固定水。**\n\n看[[水溫（手沖咖啡）|水溫]]。\n\n![[photo.png|300]]\n');
  assert.equal(read(WATER), '---\n誰寫的: AI 寫的\n查證: 沒有查證\n日期: 2026-12-20\n---\n**水最多。**\n\n水的內文。\n\n## 底下還有\n\n- 粉水比：一比十六。（AI 寫的，沒有查證）\n    - 小杯：少一點。（AI 寫的，沒有查證）\n');
  assert.equal(read(LIST), '- [[手沖咖啡怎麼沖]]：先固定水。（AI 寫的，沒有查證）\n    - [[水（手沖咖啡）|水]]：水最多。（AI 寫的，沒有查證）\n        - [[水溫（手沖咖啡）|水溫]]：90 到 96°C。（AI 寫的，沒有查證）\n');
  assert.equal(read('photo.png'), 'picture', 'a picture goes where that vault keeps them');
  assert.ok(!Object.keys(tree(brain)).some(name => name.includes('.tmp')));
});

test('one card alone makes no list, and a card without a text can still be one', async () => {
  const { session } = await open({ top: 'ratio' });
  const done = await session.run();
  assert.deepEqual([done.added, done.index], [1, 'none']);
  assert.match(read('咖啡/粉水比（手沖咖啡）.md'), /\*\*一比十六。\*\*\n\n## 底下還有\n\n- 小杯/);
});

test('from the whole map nothing is ticked', async () => {
  assert.equal((await open({ top: null })).ticked(), '');
});

test('a name that is taken anywhere in the vault, in other letters too, is never written over', async () => {
  write('別處/水溫（手沖咖啡）.md', 'mine'); write('photo.png', 'another picture'); write('水（手沖咖啡）.MD', 'mine too');
  const before = tree(brain);
  await (await open()).session.run();
  const now = tree(brain);
  for (const [name, text] of Object.entries(before)) assert.equal(now[name], text, name);
  assert.ok(now['咖啡/水溫（手沖咖啡） 2.md'] && now['咖啡/水（手沖咖啡） 2.md']);
  assert.equal(now['photo 2.png'], 'picture');
  assert.match(now[ROOT], /\[\[水溫（手沖咖啡） 2\|水溫\]\][\s\S]*!\[\[photo 2\.png\|300\]\]/);
});

test('the same picture there already is used, not copied again', async () => {
  write('圖/photo.png', 'picture');
  await (await open()).session.run();
  assert.equal(Object.keys(tree(brain)).filter(name => name.includes('photo')).length, 1);
});

test('a file that turns up while it is being written stops the export, and nothing of it stays', async () => {
  const { session, records } = await open();
  const create = session.vault.create.bind(session.vault);
  session.vault.create = (name, data) => { if (name === TEMP) write(TEMP, 'mine'); return create(name, data); };
  await assert.rejects(session.run());
  assert.deepEqual(Object.keys(tree(brain)).sort(), ['.obsidian/', '.obsidian/app.json', '咖啡/', TEMP].sort());
  assert.equal(read(TEMP), 'mine');
  assert.equal(records.pending().length, 0);
  assert.deepEqual(plain(records.of(brain)), {});
});

test('a failure half way through an update puts the old texts back', async () => {
  await (await open()).session.run();
  const before = tree(brain), cards = coffee();
  cards[1].summary = '水要乾淨。'; cards[2].summary = '88°C 也可以。';
  const { session } = await open({ cards });
  const replace = session.vault.replace.bind(session.vault); let count = 0;
  session.vault.replace = (...args) => { if (++count === 2) throw new Error('disk full'); return replace(...args); };
  await assert.rejects(session.run(), error => error.left === 0 && /disk full/.test(error.cause.message));
  assert.deepEqual(tree(brain), before);
});

test('an export that was cut off is taken back at the next opening', async () => {
  const before = tree(brain);
  const { session } = await open();
  const create = session.vault.create.bind(session.vault); let count = 0;
  session.vault.create = async (name, data) => { if (++count === 3) { fs.writeFileSync(path.join(brain, '咖啡', '.vam-export-00000000-0000-0000-0000-000000000000.tmp'), 'half'); return new Promise(() => {}); } return create(name, data); };
  void session.run();
  while (count < 3) await new Promise(resolve => setTimeout(resolve, 5));
  assert.ok(Object.keys(tree(brain)).length > Object.keys(before).length);
  const old = X; X = program(); X.setExternalSourcesDir(path.join(home, 'device')); // Obsidian is started again
  const again = await open();
  assert.deepEqual(tree(brain), before);
  assert.ok(old);
  await again.session.run();
  assert.ok(!Object.keys(tree(brain)).some(name => / 2\./.test(name)));
});

test('records that can not be written: nothing is exported', async () => {
  const { session } = await open();
  const before = tree(brain);
  fs.writeFileSync(path.join(home, 'device'), 'a file where the folder should be');
  await assert.rejects(session.run());
  assert.deepEqual(tree(brain), before);
});

test('undo puts the vault back as it was, folders too', async () => {
  write('own.md', 'mine');
  const before = tree(brain);
  const one = await open({ folder: '新/咖啡' });
  assert.equal(await one.undo((await one.session.run()).batch), 0);
  assert.deepEqual(tree(brain), before);
  assert.deepEqual(plain(one.records.of(brain)), {});
  // Of an update: the texts from before it.
  await (await open()).session.run();
  const first = tree(brain), cards = coffee(); cards[2].summary = '88°C 也可以。';
  const two = await open({ cards });
  const done = await two.session.run();
  assert.notDeepEqual(tree(brain), first);
  assert.equal(await two.undo(done.batch), 0);
  assert.deepEqual(tree(brain), first);
  assert.equal((await open()).ticked(), '', 'and the records as they were');
});

test('undo leaves what the user changed since, a tag or a property too, and a picture used in another note', async () => {
  const { session, undo } = await open();
  const { batch } = await session.run();
  change(TEMP, '---\n**', 'tags: [咖啡]\n---\n**'); write('own.md', '![[photo.png]]');
  assert.equal(await undo(batch), 1);
  assert.deepEqual(Object.keys(tree(brain)).sort(), ['.obsidian/', '.obsidian/app.json', 'own.md', 'photo.png', '咖啡/', TEMP].sort());
});

test('undo of an update keeps a property the user added since, and says when a text stayed', async () => {
  await (await open()).session.run();
  const cards = coffee(); cards[2].summary = '88°C 也可以。'; cards[1].summary = '水要乾淨。';
  const { session, undo } = await open({ cards });
  const { batch } = await session.run();
  change(TEMP, '---\n**', 'tags: [咖啡]\n---\n**'); change(WATER, '水要乾淨。', '水要乾淨，我試過。');
  assert.equal(await undo(batch), 1);
  assert.match(read(TEMP), /tags: \[咖啡\]\n---\n\*\*90 到 96°C。\*\*/);
  assert.match(read(WATER), /我試過/);
});

test('the same export again: nothing is out of date', async () => {
  await (await open()).session.run();
  const { session, ticked } = await open();
  assert.equal(ticked(), '');
  assert.deepEqual(plain(session.rows.map(row => session.state(row.id))), ['same', 'same', 'same', 'new', 'new']);
  session.options = { why: false, old: false, open: false };
  assert.equal(session.state('temp'), 'options');
  assert.equal(ticked(), '', 'other choices alone tick nothing');
});

test('a new conclusion: ticked, written into the note, the old one kept on request, the user\'s properties left', async () => {
  await (await open()).session.run();
  change(TEMP, '---\n**', 'tags:\n  - 咖啡\n---\n**'); change(TEMP, '誰寫的: AI 寫的', '誰寫的: 我寫的');
  const cards = coffee(); cards[2].summary = '88°C 也可以。'; cards[2].proof = 'matched';
  const { session, ticked } = await open({ cards });
  assert.equal(session.state('temp'), 'conclusion');
  assert.equal(ticked(), 'temp', 'the note above is not out of date: the text of this card is in its own note');
  session.options = { why: true, old: true, open: false }; day = '2027-01-27';
  const done = await session.run();
  day = '2026-12-27';
  assert.deepEqual([done.added, done.updated, done.index], [0, 1, 'updated']);
  assert.equal(read(TEMP), '---\n誰寫的: 我寫的\n查證: 數字對過原網頁\n日期: 2026-12-20\ntags:\n  - 咖啡\n---\n**88°C 也可以。**\n\n內文。\n\n## 以前的結論\n\n- 2026-12-27：90 到 96°C。\n');
  assert.match(read(LIST), /88°C 也可以。（AI 寫的，數字對過原網頁）/);
});

test('the list says what a note says that is not written again', async () => {
  await (await open()).session.run();
  const cards = coffee(); cards[2].summary = '88°C 也可以。'; cards[1].summary = '水要乾淨。';
  const { session } = await open({ cards });
  session.pick('temp', false);
  await session.run();
  assert.match(read(LIST), /水要乾淨[\s\S]*90 到 96°C/);
});

test('a card below that has no text of its own changed', async () => {
  await (await open()).session.run();
  const cards = coffee(); cards[4].summary = '多一點。';
  const { session, ticked } = await open({ cards });
  assert.deepEqual([session.state('water'), ticked()], ['below', 'water']);
});

test('a note the user changed is left alone; ticked, a new one is written beside it', async () => {
  await (await open()).session.run();
  change(TEMP, '內文。', '內文。\n\n我自己加的。');
  const mine = read(TEMP), cards = coffee(); cards[2].summary = '88°C 也可以。';
  const { session, ticked } = await open({ cards });
  assert.deepEqual([session.state('temp'), ticked()], ['edited', '']);
  session.pick('temp', true);
  await session.run();
  assert.equal(read(TEMP), mine);
  const beside = read('咖啡/水溫（手沖咖啡） 2026-12-27.md');
  assert.match(beside, /88°C 也可以。\*\*\n\n你改過的那一篇：\[\[水溫（手沖咖啡）\]\]/);
  assert.equal((await open({ cards })).session.state('temp'), 'same', 'from then on the new one is followed');
});

test('a note that was moved away is left alone', async () => {
  await (await open()).session.run();
  fs.renameSync(path.join(brain, TEMP), path.join(brain, '水溫（手沖咖啡）.md'));
  const { session } = await open();
  assert.equal(session.state('temp'), 'gone');
  assert.equal(session.state('root'), 'same');
});

test('a file the user gave another name: the links Obsidian changed are no change of the user\'s, and stay', async () => {
  await (await open()).session.run();
  fs.renameSync(path.join(brain, TEMP), path.join(brain, '咖啡/我的水溫.md'));
  for (const name of [ROOT, LIST]) change(name, '[[水溫（手沖咖啡）|水溫]]', '[[我的水溫|水溫]]');
  const cards = coffee(); cards[0].summary = '先固定粉水比。';
  const { session } = await open({ cards });
  assert.equal(session.state('root'), 'conclusion');
  await session.run();
  assert.match(read(ROOT), /先固定粉水比[\s\S]*\[\[我的水溫\|水溫\]\]/);
  assert.match(read(LIST), /\[\[我的水溫\|水溫\]\]/);
});

test('a link the user pointed at another note is a change of the user\'s', async () => {
  await (await open()).session.run();
  write('own.md', 'mine'); change(ROOT, '[[水溫（手沖咖啡）|水溫]]', '[[own|水溫]]');
  assert.equal((await open()).session.state('root'), 'edited');
});

test('a list the user changed is left alone', async () => {
  await (await open()).session.run();
  change(LIST, '- [[手', '我的話\n\n- [[手');
  const mine = read(LIST), cards = coffee(); cards[2].summary = '88°C 也可以。';
  assert.equal((await (await open({ cards })).session.run()).index, 'edited');
  assert.equal(read(LIST), mine);
});

test('that vault\'s own settings: its attachment folder, Markdown links, the title in the text', async () => {
  fs.writeFileSync(path.join(brain, '.obsidian/app.json'), JSON.stringify({ attachmentFolderPath: './圖 片', useMarkdownLinks: true, showInlineTitle: false }));
  await (await open()).session.run();
  assert.equal(read('咖啡/圖 片/photo.png'), 'picture');
  const text = read(ROOT);
  assert.match(text, /---\n# 手沖咖啡怎麼沖\n\n\*\*先固定水。/);
  assert.ok(text.includes(`[水溫](${encodeURI('水溫（手沖咖啡）.md')})`) && text.includes(`![300](${encodeURI('圖 片/photo.png')})`), text);
  const cards = coffee(); cards[0].summary = '先固定粉水比。';
  const { session } = await open({ cards });
  assert.deepEqual(['root', 'water'].map(id => session.state(id)), ['conclusion', 'same']);
  await session.run();
  assert.equal(read(ROOT).match(/# 手沖咖啡怎麼沖/g).length, 1);
});

test('a folder that leads out of the vault is refused', async () => {
  const outside = path.join(home, 'outside'); fs.mkdirSync(outside); fs.symlinkSync(outside, path.join(brain, '捷徑'));
  await assert.rejects((await open({ folder: '捷徑' })).session.run(), error => error.left === 0 && /outside the vault/.test(error.cause.message));
  await assert.rejects((await open({ folder: '../outside' })).session.run());
  assert.deepEqual(fs.readdirSync(outside), []);
});

test('into the vault of the map itself: only new files', async () => {
  fs.writeFileSync(path.join(source, '水溫.md'), 'the card');
  const before = tree(source);
  await (await open({ vault: source })).session.run();
  const now = tree(source);
  for (const [name, text] of Object.entries(before)) assert.equal(now[name], text);
  assert.equal(now['photo 2.png'], undefined, 'the picture is there already');
});

test('file names every system takes', () => {
  assert.equal(X.fileName('A/B: 要幾度？ "熱" #1 [x]|y'), 'A／B：要幾度？ 熱 1 x y');
  assert.equal(X.fileName('CON'), 'CON -'); assert.equal(X.fileName(' ..隱藏. '), '隱藏'); assert.equal(X.fileName('???'), '？？？'); assert.equal(X.fileName('***'), '');
  assert.ok(Buffer.byteLength(X.fileName('水'.repeat(300))) <= 200);
  assert.ok(!X.fileName('😀'.repeat(300)).includes('\ufffd'));
});

test('a title too long for a file name opens the note in full; one that fits is not said twice', () => {
  const long = `${'水'.repeat(80)}的結尾`, note = title => ({ id: 'a', title, summary: '結論。', question: '', body: [], settled: [], questions: [], author: 'user' });
  const head = title => X.noteParts('a', { tree: { card: () => note(title), kids: () => [] }, notes: new Set(['a']), words }, {}).head;
  assert.equal(head(long), `# ${long}\n\n**結論。**`);
  assert.equal(head('水'), '**結論。**');
});

test('the text of a card without a trace of the program', () => {
  const text = part => X.bodyParts(part).map(item => (typeof item === 'string' ? item : `<${item.kind}:${item.target ?? item.ref}:${item.label}>`)).join('');
  assert.equal(text('一句。 %%vam-q:9212ebc6%%\n<!-- visual-agent-map:callout:end -->\n\n```js\n"%%vam-q:9212ebc6%%"\n```'), '一句。\n\n```js\n"%%vam-q:9212ebc6%%"\n```');
  assert.equal(text('內文\n\n### 更新紀錄\n\n2026-12-22\u3000已重新寫入，舊版備份在 Agent Workspace/備份/影響因素 2026-12-22 160006.md'), '內文');
  assert.equal(text('> [!vam-book]- 研究備註\n> 紀錄\n\n內文'), '內文');
  assert.equal(text('| a |\n|---|\n| [[卡\\|名]] |'), '| a |\n|---|\n| <link:卡:名> |');
  assert.equal(text('[網頁](https://a.b/c) [檔](資料/x.pdf) ![[a.png]] [[#段落]] `[[code]]`'), '[網頁](https://a.b/c) <file:資料/x.pdf:檔> <file:a.png:> [[#段落]] `[[code]]`');
  assert.equal(text('```vam-figure\n{"type":"bar","unit":"°C","stacked":false,"groups":[{"label":"淺焙","values":[{"value":"94"}]}]}\n```'), '|  | °C |\n| --- | --- |\n| 淺焙 | 94 |');
});

test('the user\'s words outside the parts the program writes', () => {
  const note = '---\ntitle: x\n---\n# 水溫\n\n## 目前摘要\n\n九十度。\n\n## 詳細內容\n\n開頭是我寫的。\n\n<!-- visual-agent-map:detail:start -->\nAI 的內文\n<!-- visual-agent-map:detail:end -->\n\n## 我的想法\n\n換淺焙試試。\n';
  assert.equal(X.ownWords(note), '開頭是我寫的。\n\n## 我的想法\n\n換淺焙試試。');
  assert.equal(X.ownWords(note.replace('開頭是我寫的。\n\n', '').split('## 我的想法')[0]), '');
});

test('a picture of the user\'s that turns up with the same content while an export fails is not taken away', async () => {
  const { session } = await open();
  const create = session.vault.create.bind(session.vault);
  session.vault.create = (name, data) => { if (name === 'photo.png') write('photo.png', 'picture'); return create(name, data); };
  await assert.rejects(session.run(), error => error.left === 0);
  assert.equal(read('photo.png'), 'picture');
  // Put there while the window was open: seen, and used.
  const again = await open({}); fs.rmSync(path.join(brain, 'photo.png'));
  const late = await open(); write('圖/photo.png', 'picture'); write('咖啡/水溫（手沖咖啡）.md', 'mine');
  await late.session.run();
  assert.equal(read('咖啡/水溫（手沖咖啡）.md'), 'mine');
  assert.ok(!fs.existsSync(path.join(brain, 'photo.png')) && again);
});

test('after a crash only what came with the export goes', async () => {
  const { session } = await open();
  const create = session.vault.create.bind(session.vault);
  session.vault.create = (name, data) => name === 'photo.png' ? new Promise(() => {}) : create(name, data);
  void session.run(); await wait(100);
  write('photo.png', 'picture'); write('own.md', '![[photo.png]]');
  X = program(); X.setExternalSourcesDir(path.join(home, 'device'));
  await open();
  assert.equal(read('photo.png'), 'picture', 'another note uses it');
});

test('a link the user pointed at another folder or heading is a change of the user\'s; one Obsidian wrote after a move is not', async () => {
  await (await open()).session.run();
  const state = async () => (await open()).session.state('root');
  change(ROOT, '[[水溫（手沖咖啡）|水溫]]', '[[水溫（手沖咖啡）#淺焙|水溫]]');
  assert.equal(await state(), 'edited');
  change(ROOT, '#淺焙', ''); assert.equal(await state(), 'same');
  write('別處/水溫（手沖咖啡）.md', 'mine'); change(ROOT, '[[水溫（手沖咖啡）|', '[[別處/水溫（手沖咖啡）|');
  assert.equal(await state(), 'edited');
  // By folder: moved, so the old link leads nowhere.
  const { untouched } = X, leads = there => target => target === there;
  assert.ok(untouched('[[A/x]]\n', '[[B/x]]\n', false, leads('B/x')));
  assert.ok(!untouched('[[A/x]]\n', '[[B/x]]\n', false, () => true));
});

test('undo leaves a picture another note shows, however the link is written', async () => {
  fs.renameSync(path.join(source, 'photo.png'), path.join(source, 'my photo & (1).png'));
  for (const link of ['![](my%20photo%20&%20(1).png)', `![](${encodeURIComponent('my photo & (1).png')})`, '![[My Photo & (1).png]]']) {
    const cards = coffee(); cards[0].settled = X.bodyParts('![[my photo & (1).png]]');
    const { session, undo } = await open({ cards });
    const { batch } = await session.run();
    write('own.md', link);
    await undo(batch);
    assert.equal(read('my photo & (1).png'), 'picture', link);
    fs.rmSync(path.join(brain, 'my photo & (1).png')); fs.rmSync(path.join(brain, 'own.md'));
  }
});

test('the vault goes away in the middle: noted as not ended, and taken back when it is there again', async () => {
  const before = tree(brain), away = path.join(home, 'away');
  const { session } = await open();
  const create = session.vault.create.bind(session.vault); let count = 0;
  session.vault.create = (name, data) => { if (++count === 3) fs.renameSync(brain, away); return create(name, data); };
  await assert.rejects(session.run(), error => error.left === 'stuck');
  const { records } = await open({ vault: source });
  assert.equal(records.pending().length, 1, 'another vault can be used meanwhile');
  fs.renameSync(away, brain);
  await open();
  assert.deepEqual(tree(brain), before);
});

test('two exports of one map at once: one after the other', async () => {
  const one = await open(), two = await open();
  await Promise.all([one.session.run(), two.session.run()]);
  assert.ok(!Object.keys(tree(brain)).some(name => / 2\./.test(name)), 'the second one finds what the first one wrote');
});

test('a disk without hard links: whole or not at all, and never over a file that is there', async () => {
  const { constants } = fs, promises = require('node:fs/promises'), { link } = promises;
  promises.link = async () => { throw Object.assign(new Error('no links'), { code: 'EPERM' }); };
  try {
    write('水溫.md', 'mine');
    const vault = await X.VaultFiles.open(await X.vaultAt(brain));
    await vault.create('new.md', 'text');
    assert.equal(read('new.md'), 'text');
    await assert.rejects(vault.create('水溫.md', 'text'), { code: 'EEXIST' });
    assert.equal(read('水溫.md'), 'mine');
    assert.ok(constants && !Object.keys(tree(brain)).some(name => name.includes('.tmp')));
  } finally { promises.link = link; }
});

test('undo of an export after a later one stopped half way: both go', async () => {
  const before = tree(brain), away = path.join(home, 'away'), one = await open({ top: 'temp' });
  const { batch } = await one.session.run();
  const { session } = await open({ top: 'root' });
  const create = session.vault.create.bind(session.vault); let count = 0;
  session.vault.create = (name, data) => { if (++count === 3) fs.renameSync(brain, away); return create(name, data); };
  await assert.rejects(session.run(), error => error.left === 'stuck');
  fs.renameSync(away, brain);
  assert.equal(await one.undo(batch), 0);
  assert.deepEqual(tree(brain), before);
});

test('a picture the user drew on stays the one the note shows', async () => {
  await (await open()).session.run();
  write('photo.png', 'picture with a circle');
  const cards = coffee(); cards[0].summary = '先固定粉水比。';
  await (await open({ cards })).session.run();
  assert.match(read(ROOT), /先固定粉水比[\s\S]*!\[\[photo\.png\|300\]\]/);
  assert.ok(!fs.existsSync(path.join(brain, 'photo 2.png')));
  // The card has another picture now: that one is new.
  fs.writeFileSync(path.join(source, 'photo.png'), 'a new picture'); cards[0].summary = '先固定水溫。';
  await (await open({ cards })).session.run();
  assert.match(read(ROOT), /photo 2\.png/);
  assert.equal(read('photo.png'), 'picture with a circle');
});

test('a picture the user gave another name keeps it', async () => {
  await (await open()).session.run();
  fs.renameSync(path.join(brain, 'photo.png'), path.join(brain, '手沖.png')); change(ROOT, '![[photo.png|300]]', '![[手沖.png|300]]');
  const cards = coffee(); cards[0].summary = '先固定粉水比。';
  await (await open({ cards })).session.run();
  assert.match(read(ROOT), /先固定粉水比[\s\S]*!\[\[手沖\.png\|300\]\]/);
  assert.ok(!fs.existsSync(path.join(brain, 'photo.png')));
});

test('the list can be left out, and a property an update took out comes back with undo', async () => {
  const first = await open(); first.session.withIndex = false;
  assert.equal((await first.session.run()).index, 'none');
  assert.ok(!fs.existsSync(path.join(brain, LIST)));
  const cards = coffee(); cards[2].summary = '88°C 也可以。'; cards[2].proof = undefined;
  const { session, undo } = await open({ cards });
  const { batch } = await session.run();
  assert.doesNotMatch(read(TEMP), /查證/);
  change(TEMP, '---\n**', 'tags: [咖啡]\n---\n**');
  await undo(batch);
  assert.match(read(TEMP), /tags: \[咖啡\]\n查證: 沒有查證/);
});

const { exportCard, questionOf, localDay } = load('experiences/note-export/cards.ts', { obsidian });
const hashes = load('core/detail-ai-hash.ts', { obsidian });
const aiText = detail => ({ detail, detailAiHash: hashes.detailAiHash(detail) });
const aiSummary = summary => ({ summary, summaryAiHash: hashes.summaryAiHash(summary), summaryTextHash: hashes.summaryTextHash(summary) });
const noteOf = more => ({ title: '水溫', prompt: '水溫', status: 'completed', researchMode: 'fast', previewSection: '', previewAutoHash: '', visualReferences: '', ...aiSummary('90 到 96°C。'), ...aiText('AI 的內文。'), ...more });
const made = (note, raw = '', updated = '2026-12-20T10:00:00+08:00') => exportCard({ id: 'a', parentId: null }, note, raw, updated);

test('a card: the AI\'s only when both its text and its conclusion are as the AI left them', () => {
  assert.equal(made(noteOf({})).author, 'ai');
  assert.equal(made(noteOf({ detail: '我改過的內文。' })).author, 'unknown', 'no record of who wrote which sentence');
  assert.equal(made(noteOf({ summary: '我覺得 88°C 最好。' })).author, 'edited');
  const own = made(noteOf({}), '# 水溫\n\n## 我的想法\n\n換淺焙試試。\n');
  assert.deepEqual([own.author, own.proof], ['edited', 'none'], 'words of the user go with it');
  assert.equal(own.body.join(''), 'AI 的內文。\n\n## 我的想法\n\n換淺焙試試。');
});

test('who wrote a card, by the record of its sentences; what an older version said does not go with it', () => {
  const { recordOver, storedWords } = load('core/user-words.ts', { obsidian });
  const detailWords = storedWords(recordOver('', undefined, true, 'AI 的內文。'));
  const by = detail => made(noteOf({ detail, detailAiHash: 'v2:1', detailWords }));
  assert.equal(by('AI 的內文。').author, 'ai');
  assert.equal(by('AI 的內文。\n\n我的預算是 8 萬。').author, 'edited');
  const mine = made(noteOf({ detail: '我的預算是 8 萬。', detailAiHash: 'v2:1', detailWords, summary: '我的結論。', summaryAiHash: '' }));
  assert.deepEqual([mine.author, mine.proof], ['user', undefined]);
  const kept = by('AI 的內文。\n\n> [!note] 你寫的內容\n> 我的預算是 8 萬。\n\n> [!note]- 以前的內文\n> 不知道誰寫的。\n\n### 來源');
  assert.deepEqual([kept.author, kept.earlier], ['edited', true]);
  const text = kept.body.join('');
  assert.ok(text.includes('我的預算是 8 萬。') && !text.includes('以前的內文') && !text.includes('不知道誰寫的') && text.includes('### 來源'), text);
  assert.equal(by('AI 的內文。').earlier, undefined);
});

test('how far it was checked: never more than the record says', () => {
  const research = { researchMode: 'research', researchRetrievedAt: '2026-12-19T10:00:00Z' };
  assert.equal(made(noteOf({})).proof, 'none');
  assert.equal(made(noteOf(research)).proof, 'unproofed');
  assert.equal(made(noteOf({ ...research, detail: '我改過的內文。' })).proof, 'none', 'changed since it was looked up');
});

test('a card without a text, and what else it carries', () => {
  const bare = made(noteOf({ detail: '', detailAiHash: '' }));
  assert.equal(bare.body.length, 0);
  assert.equal(made(noteOf({ detail: '', detailAiHash: '', previewSection: '90 到 96°C。\n' })).body.length, 0, 'the program filled the preview with the conclusion');
  const quick = made(noteOf({ detail: '', detailAiHash: '', previewSection: '簡短的說明。' }));
  assert.equal(quick.body.join(''), '簡短的說明。');
  assert.equal(made(noteOf({})).date, localDay('2026-12-20T10:00:00+08:00'));
  assert.equal(made(noteOf({}), '', null).date, '');
  assert.equal(questionOf('水溫多少才好？請查三個來源', '水溫'), '水溫多少才好？');
  assert.equal(questionOf('水溫', '水溫'), '');
  assert.equal(questionOf('水溫？', '水溫？'), '');
});

test('the other vaults come from the list Obsidian keeps on this computer, the last opened first; folders that are gone are left out', async () => {
  const data = path.join(home, 'obsidian data');
  fs.mkdirSync(data, { recursive: true });
  assert.equal((await X.knownVaults(data)).length, 0, 'no list: the user picks a folder');
  fs.writeFileSync(path.join(data, 'obsidian.json'), 'not json');
  assert.equal((await X.knownVaults(data)).length, 0);
  const vaults = { a: { path: source, ts: 1 }, b: { path: brain, ts: 2 }, c: { path: path.join(home, 'gone'), ts: 3 }, d: null };
  fs.writeFileSync(path.join(data, 'obsidian.json'), JSON.stringify({ vaults }));
  assert.deepEqual(plain((await X.knownVaults(data)).map(vault => vault.name)), ['brain', 'map vault']);
});

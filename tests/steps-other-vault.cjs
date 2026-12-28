// Another vault as a data source: which notes the program picks (no AI), who wrote them, what is remembered for new maps, and what stays as it was.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { obsidian } = require('./support.cjs');
const { load } = require('./support-replay.cjs');
const plain = value => JSON.parse(JSON.stringify(value));
const same = (actual, expected, message) => assert.deepEqual(plain(actual), expected, message);

const pick = load('core/source-pick.ts');
const { noteAuthor, isMapFile } = load('core/note-author.ts', { obsidian });
const { detailAiHash } = load('core/detail-ai-hash.ts');
const ext = load('experiences/visual-map/external-sources.ts', { obsidian });
const quiet = { setTimeout: (...args) => { const timer = setTimeout(...args); if (args[1] > 1000) timer.unref(); return timer; }, clearTimeout };
const reading = load('experiences/visual-map/external-read.ts', { obsidian }, { window: quiet });
const refs = load('ai/reference-materials.ts', { obsidian });
const gateway = load('core/source-gateway.ts');
const chat = load('core/map-chat-sources.ts');

const mk = (...parts) => { const dir = path.join(...parts); fs.mkdirSync(dir, { recursive: true }); return dir; };
const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };
/** Two vaults side by side, each with its .obsidian folder; the lists go to a folder of the test. */
function world() {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vam-other-')));
  const home = mk(tmp, 'home'), here = mk(home, 'Here'), brain = mk(home, 'Brain');
  put(path.join(here, '.obsidian', 'app.json'), '{}'); put(path.join(brain, '.obsidian', 'app.json'), '{}');
  ext.setExternalSourcesDir(path.join(tmp, 'appdata'));
  return { tmp, home, here, brain, scope: { vaultBase: here, home } };
}
const inWorld = body => async () => { const w = world(); try { await body(w); } finally { ext.setExternalSourcesDir(undefined); fs.rmSync(w.tmp, { recursive: true, force: true }); } };
const appAt = base => { const store = new Map(); return { vault: { adapter: { getBasePath: () => base } }, loadLocalStorage: key => store.get(key) ?? null, saveLocalStorage: (key, value) => store.set(key, value) }; };
const signal = () => new AbortController().signal;
const read = async (w, sources, over = {}) => reading.readExternalSources(sources, { scope: w.scope, signal: signal(), roots: await ext.externalScrubRoots(sources), beside: false, topics: [{ own: '' }], fits: () => true, ...over });
const auto = dir => ({ path: dir, label: path.basename(dir), auto: true });
const names = group => plain((group?.documents ?? []).map(document => document.path));

const ranked = (topic, notes) => {
  const picker = pick.notePicker([topic]);
  return plain(picker.rank(notes.map(([name, text, author = 'user']) => picker.measure(name, text, author)), 0));
};
const filler = Array.from({ length: 30 }, (_, i) => [`雜記 ${i}`, `今天買菜，天氣很好，第 ${i} 天散步。`]);

// ---- picking -----------------------------------------------------------------------------------------------------

test('picking: title, heading and text count; Traditional finds Simplified, capitals and full width do not matter', () => {
  same(ranked({ own: '間隔重複' }, [...filler, ['间隔重复', '每天复习一点。']]), [30]);
  same(ranked({ own: '間隔重複' }, [...filler, ['筆記', '## 间隔重复的做法\n每天一點。']]), [30]);
  same(ranked({ own: 'Spaced Repetition' }, [...filler, ['a', 'ｓｐａｃｅｄ repetition works']]), [30]);
  same(ranked({ own: '完全沒有的題目' }, filler), [], 'nothing related, nothing picked');
});
test('picking: one word in common is not enough unless it is in the title; a word everyone uses weighs little', () => {
  same(ranked({ own: '記憶 睡眠' }, [...filler, ['a', '記憶，記憶，記憶。'], ['b', '這裡只提到睡眠一次。']]), [30], 'the word the vault says most about counts alone, another does not');
  same(ranked({ own: '記憶 睡眠' }, [...filler, ['睡眠', '別的內容。']]), [30]);
  same(ranked({ own: '睡眠' }, [...filler, ['a', '這裡只提到睡眠一次。']]), [30], 'a topic of one word: that one is enough');
  const common = Array.from({ length: 40 }, (_, i) => [`學習 ${i}`, '學習 學習 學習']);
  assert.equal(ranked({ own: '學習 費曼技巧' }, [...common, ['x', '費曼技巧：把它教給別人。學習的一種方法。']])[0], 40, 'the rare words win');
});
test('picking: what the card says counts more than what it hangs under', () => {
  const notes = [...filler, ['上層', '咖啡烘焙 咖啡烘焙'], ['自己', '水溫控制 水溫控制']];
  assert.equal(ranked({ own: '水溫控制', around: '咖啡烘焙' }, notes)[0], 31);
});
test('picking: the user\'s own first, then unsure, then the AI\'s, among those related enough', () => {
  const text = '間隔重複能讓記憶更久。間隔重複要慢慢拉長。';
  same(ranked({ own: '間隔重複' }, [...filler, ['a', text, 'ai'], ['b', text, 'unsure'], ['c', text, 'user']]), [32, 31, 30]);
  const best = '間隔重複 '.repeat(20);
  assert.ok(!ranked({ own: '間隔重複 遺忘曲線 提取練習' }, [...filler, ['間隔重複 遺忘曲線 提取練習', `${best} 遺忘曲線 提取練習`, 'ai'], ['b', `${'別的事。'.repeat(400)}間隔重複`]]).includes(31), 'a weak match of the user\'s does not push in');
});
test('picking: the words of asking are not the subject; a place name with such a character in it still is', () => {
  const asking = ['清單', '整理了一張圖，可以知道為什麼。整理，一張圖，為什麼。'];
  same(ranked({ own: '把我筆記裡關於睡眠的整理成一張圖，我想搞懂為什麼' }, [...filler, asking, ['a', '睡眠要固定。']]), [31]);
  same(ranked({ own: '幫我安排去京都玩' }, [...filler, ['都', '大家都去玩了，都安排好了。'], ['旅行', '## 京都\n第一天去寺廟。']])[0], 31);
  same(ranked({ own: 'Use my notes to make a map of the marathon' }, [...filler, ['x', 'make a map, use the notes, make a map'], ['b', 'My first marathon.']]), [31]);
});
test('picking: a message that only asks has no subject; a card with the same words keeps them', () => {
  const notes = [...filler, ['a', '整理資料的方法：先整理，再歸納。']];
  same(ranked({ own: '把我的筆記整理成一張圖', message: true }, notes), []);
  same(ranked({ own: '整理資料' }, notes), [30]);
});
test('picking: a note the user filed with those found comes along: by a tag of any form, or by a folder mostly found; it ranks below them', () => {
  const tagged = [['a', '睡眠，睡眠。 #作息'], ['b', '---\ntags:\n  - 作息\n---\n睡眠不足。'], ['c', '---\ntags: [作息, 其他]\n---\n咖啡喝太晚。'], ['d', '咖啡。']];
  same(ranked({ own: '睡眠' }, [...filler, ...tagged]).sort(), [30, 31, 32]);
  assert.equal(ranked({ own: '睡眠' }, [...filler, ...tagged])[2], 32);
  const sleep = n => [`作息/${n}`, `睡眠紀錄 ${n}，睡眠。`];
  same(ranked({ own: '睡眠' }, [...filler, sleep(1), sleep(2), sleep(3), ['作息/4', '咖啡喝太晚。'], ['其他/5', '咖啡。']]).sort(), [30, 31, 32, 33]);
  same(ranked({ own: '睡眠' }, [...filler, sleep(1), ['作息/2', '咖啡。'], ['作息/3', '買菜。']]), [30], 'one of three is no shared folder');
});
test('picking: a long note goes in as its related parts, marked, within the limit; a short one as it is', () => {
  const picker = pick.notePicker([{ own: '間隔重複' }]);
  const text = [...Array.from({ length: 40 }, () => '無關的一段。'.repeat(60)), '間隔重複就寫在這裡。', ...Array.from({ length: 40 }, () => '後面的一段。'.repeat(60))].join('\n\n');
  picker.rank([picker.measure('a', text, 'user')], 0);
  const part = picker.excerpt(text, 0);
  assert.ok(part.includes('間隔重複就寫在這裡。') && part.includes('[…]') && part.length <= pick.PICK_NOTE_CHARACTER_LIMIT);
  assert.equal(picker.excerpt('短的', 0), '短的');
});

// ---- who wrote it ------------------------------------------------------------------------------------------------

test('who wrote it: the exported property in three languages, a VAM card by its hashes, no mark = the user', () => {
  const note = (key, value) => `---\n${key}: ${value}\n---\n內文`;
  for (const [key, ai, edited, own] of [['誰寫的', 'AI 寫的', 'AI 寫，我改過', '我寫的'], ['谁写的', 'AI 写的', 'AI 写，我改过', '我写的'], ['Written by', 'AI', 'AI, edited by me', 'Me']]) {
    assert.equal(noteAuthor(note(key, ai)), 'ai'); assert.equal(noteAuthor(note(key, `"${ai}"`)), 'ai');
    assert.equal(noteAuthor(note(key, edited)), 'unsure'); assert.equal(noteAuthor(note(key, own)), 'user');
  }
  assert.equal(noteAuthor('# 我的筆記\n誰寫的: AI 寫的'), 'user', 'only a property counts');
  assert.equal(noteAuthor('---\ntags: [a]\n---\nx'), 'user');
  const detail = 'AI 寫的內文。';
  const card = (body, hash) => `---\nagent-map-node: true\ndetail-ai-hash: "${hash}"\n---\n# 卡片\n\n## Detail\n\n${body}\n`;
  assert.notEqual(noteAuthor(card(`${detail}我補一句。`, detailAiHash(detail))), 'user', 'a VAM card is never taken for the user\'s own');
  assert.equal(noteAuthor(card(`${detail}我補一句。`, detailAiHash(detail))), 'unsure');
  assert.equal(isMapFile('---\nvisual-agent-map: true\n---\n# M'), true); assert.equal(isMapFile('# visual-agent-map: true'), false);
});

// ---- reading a folder ----------------------------------------------------------------------------------------------

test('a vault that came with a new map is searched: only related notes go in, at most twelve and 24,000 characters; the report says how many there were', inWorld(async w => {
  for (let i = 0; i < 60; i++) put(path.join(w.brain, `雜記${i}.md`), `買菜 ${i}`);
  for (let i = 0; i < 20; i++) put(path.join(w.brain, 'k', `間隔重複${i}.md`), `間隔重複第 ${i} 篇。${'字'.repeat(500)}`);
  put(path.join(w.brain, 'Map.md'), '---\nvisual-agent-map: true\n---\n# 間隔重複');
  const source = auto(w.brain);
  const { groups, reads } = await read(w, [source], { topics: [{ own: '間隔重複' }] });
  assert.equal(groups[0].documents.length, 12); assert.equal(groups[0].picked, true);
  assert.ok(names(groups[0]).every(name => name.startsWith('Brain/k/')), 'and no map file');
  const report = reads.get('Brain'); assert.equal(report.total, 80); assert.equal(report.read.length, 12);
  put(path.join(w.brain, 'k', '長.md'), `間隔重複 ${'無關的字。'.repeat(3000)}`);
  const second = await read(w, [source], { topics: [{ own: '間隔重複' }] });
  const chars = second.groups[0].documents.reduce((sum, document) => sum + document.content.length, 0);
  assert.ok(chars <= pick.PICK_CHARACTER_LIMIT);
  const half = await read(w, [source], { topics: [{ own: '間隔重複' }], beside: true });
  assert.ok(half.groups[0].documents.reduce((sum, document) => sum + document.content.length, 0) <= pick.PICK_CHARACTER_LIMIT / 2);
  same((await read(w, [source], { topics: [{ own: '量子電腦' }] })).groups, [], 'nothing related: nothing is handed over');
}));
test('a note that cannot be opened when it is read is named and never counted as read, whole or picked', inWorld(async w => {
  put(path.join(w.brain, 'a.md'), '間隔重複'); put(path.join(w.brain, 'b.md'), '間隔重複');
  // Running as root opens everything, so the note that may not be opened is played.
  const { open } = fs.promises; fs.promises.open = async (file, ...rest) => { if (path.basename(String(file)) === 'b.md') throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); return open(file, ...rest); };
  try {
    const locked = load('experiences/visual-map/external-read.ts', { obsidian }, { window: quiet });
    for (const source of [{ path: w.brain, label: 'Brain' }, auto(w.brain)]) {
      const { reads } = await locked.readExternalSources([source], { scope: w.scope, signal: signal(), roots: await ext.externalScrubRoots([source]), beside: false, topics: [{ own: '間隔重複' }], fits: () => true });
      assert.deepEqual(plain(reads.get('Brain')), { read: [{ name: 'a.md', part: false }], failed: ['b.md'], total: 2 });
    }
  } finally { fs.promises.open = open; }
}));
test('two folders share the one limit', inWorld(async w => {
  const other = mk(w.home, 'Second');
  for (const dir of [w.brain, other]) for (let i = 0; i < 10; i++) put(path.join(dir, `間隔重複${i}.md`), '間隔重複');
  const { groups } = await read(w, [auto(w.brain), auto(other)], { topics: [{ own: '間隔重複' }] });
  assert.equal(groups.reduce((sum, group) => sum + group.documents.length, 0), 12);
}));
test('a folder the user added goes in whole while it fits, else it is searched', inWorld(async w => {
  put(path.join(w.brain, 'a.md'), '間隔重複'); put(path.join(w.brain, 'b.md'), '買菜');
  const source = { path: w.brain, label: 'Brain' };
  const whole = await read(w, [source], { topics: [{ own: '間隔重複' }] });
  same(names(whole.groups[0]), ['Brain/a.md', 'Brain/b.md']); assert.equal(whole.groups[0].picked, undefined);
  same(whole.reads.get('Brain'), { read: [{ name: 'a.md', part: false }, { name: 'b.md', part: false }], failed: [], total: 2 });
  const over = await read(w, [source], { topics: [{ own: '間隔重複' }], fits: () => false });
  same(names(over.groups[0]), ['Brain/a.md']); assert.equal(over.groups[0].picked, true);
}));
test('a batch reads every note once and gives each card its own', inWorld(async w => {
  put(path.join(w.brain, '間隔重複.md'), '間隔重複'); put(path.join(w.brain, '水溫控制.md'), '水溫控制'); put(path.join(w.brain, '雜.md'), '買菜');
  const { open } = fs.promises; let opens = 0;
  fs.promises.open = (...args) => { opens++; return open(...args); };
  let result;
  try { result = await read(w, [auto(w.brain)], { topics: [{ card: 'c1', own: '間隔重複' }, { card: 'c2', own: '水溫控制' }, { card: 'c3', own: '沒有' }] }); } finally { fs.promises.open = open; }
  assert.ok(opens <= 5, `three notes to measure and two to hand over, not three per card: ${opens}`);
  same(refs.groupsForCard(result.groups, 'c1').map(names), [['Brain/間隔重複.md']]);
  same(refs.groupsForCard(result.groups, 'c2').map(names), [['Brain/水溫控制.md']]);
  same(refs.groupsForCard(result.groups, 'c3'), []);
}));
test('a card whose map keeps the data of its cards: who wrote it stands in that map; without the map nobody knows', inWorld(async w => {
  const words = '間隔重複，每次隔久一點。', folder = path.join(w.brain, 'VAM', '圖');
  const card = `---\nagent-map-node: true\nnode-id: k1\nsummary: 尚未形成結論\n---\n# 卡片\n\n## Detail\n\n${words}\n`;
  put(path.join(folder, 'Notes', '卡片.md'), card);
  // The map has the card under another id than the note says: the place of the note tells.
  const line = JSON.stringify({ id: 'on-the-map', props: { status: ' idea', 'detail-ai-hash': ` "${detailAiHash(words)}"` } });
  const map = props => `---\nvisual-agent-map: true\n---\n# 圖\n\n\`\`\`agent-map\n{"id":"m","nodes":[{"id":"on-the-map","path":"VAM/圖/Notes/卡片.md"},{"id":"k1","path":"VAM/圖/Notes/別張.md"}]}\n\`\`\`\n\n%%\n\`\`\`agent-map-cards 1\n${props}\n\`\`\`\n%%\n`;
  const ofCard = async (source, over = {}) => { const { groups } = await read(w, [source], over); return groups[0].documents.find(document => document.path.endsWith('卡片.md')); };
  for (const [source, over] of [[{ path: w.brain, label: 'Brain' }, {}], [auto(w.brain), { topics: [{ own: '間隔重複' }] }]]) {
    put(path.join(folder, 'Map.md'), map(line)); assert.equal((await ofCard(source, over)).byAi, true);
    fs.appendFileSync(path.join(folder, 'Notes', '卡片.md'), '我補一句。\n'); assert.equal((await ofCard(source, over)).byAi, undefined);
    put(path.join(folder, 'Notes', '卡片.md'), card);
  }
  const whole = (await read(w, [{ path: w.brain, label: 'Brain' }])).groups[0].documents.find(document => document.path.endsWith('Map.md'));
  assert.ok(!whole.content.includes('detail-ai-hash'), 'the program\'s data is no source');
  fs.rmSync(path.join(folder, 'Map.md')); assert.equal((await ofCard({ path: w.brain, label: 'Brain' })).byAi, undefined);
}));

test('the AI\'s notes are labelled, picked or whole; without one the prompt is what it always was', inWorld(async w => {
  put(path.join(w.brain, 'a.md'), '---\n誰寫的: AI 寫的\n---\n間隔重複'); put(path.join(w.brain, 'b.md'), '間隔重複');
  const topics = [{ own: '間隔重複' }];
  for (const source of [{ path: w.brain, label: 'Brain' }, auto(w.brain)]) {
    const text = refs.referenceBatches((await read(w, [source], { topics })).groups).join('\n');
    assert.match(text, /earlier AI answer: where it differs from the user's own notes, go by the user's notes[^\n]*Brain\/a\.md/);
    assert.equal(text.match(/earlier AI answer/g).length, 1);
  }
  fs.rmSync(path.join(w.brain, 'a.md'));
  const text = refs.referenceBatches((await read(w, [{ path: w.brain, label: 'Brain' }], { topics })).groups).join('\n');
  assert.ok(!text.includes('earlier AI')); assert.match(text, /external Markdown; cite the exact path as plain text[^;]/);
}));
test('the user\'s notes stand before the AI\'s in the prompt, also over several cards', inWorld(async w => {
  put(path.join(w.brain, 'a.md'), '---\n誰寫的: AI 寫的\n---\n間隔重複'); put(path.join(w.brain, 'b.md'), '間隔重複'); put(path.join(w.brain, 'c.md'), '番茄工作法');
  const order = groups => plain(groups.flatMap(group => group.documents.map(document => document.path.split('/').pop())));
  assert.deepEqual(order((await read(w, [auto(w.brain)], { topics: [{ own: '間隔重複' }] })).groups), ['b.md', 'a.md']);
  const topics = [{ card: 'x', own: '間隔重複' }, { card: 'y', own: '番茄工作法' }];
  assert.deepEqual(order((await read(w, [auto(w.brain)], { topics })).groups), ['b.md', 'c.md', 'a.md']);
}));
test('nothing is written into the other vault and no path of it goes out', inWorld(async w => {
  put(path.join(w.brain, 'a.md'), `間隔重複 ${w.brain}/a.md`); put(path.join(w.brain, 'sub', 'b.md'), '間隔重複');
  const state = dir => fs.readdirSync(dir, { recursive: true }).sort().map(name => { const at = path.join(dir, name), info = fs.statSync(at); return [name, info.mtimeMs, info.isFile() ? fs.readFileSync(at, 'utf8') : '']; });
  const before = state(w.brain);
  const app = appAt(w.here);
  await ext.addExternalSource(app, 'm1', w.brain, w.scope); ext.startExternalSources(app, 'm2');
  const { groups, reads } = await read(w, ext.loadExternalSources(app, 'm2'), { topics: [{ own: '間隔重複' }] });
  assert.equal(groups[0].documents.length, 2);
  assert.ok(!JSON.stringify([groups, [...reads]]).includes(w.tmp));
  same(state(w.brain), plain(before));
}));

// ---- picked notes beside the vault's own sources ----------------------------------------------------------------

const inside = size => ({ id: 'g', name: 'g', location: 'l', documents: [{ path: 'big.md', content: 'x'.repeat(size) }] });
const chosen = (name, content) => ({ id: 'e', name: 'Brain', location: 'Brain', picked: true, documents: [{ path: `Brain/${name}`, content, external: true }] });
test('AI calls: three chat messages that pick different notes condense the vault\'s own sources once; picked notes alone never', async () => {
  let calls = 0, cache = null;
  for (const word of ['一', '二', '三']) {
    const result = await chat.mapChatSourceMaterial({ groups: [inside(100_000), chosen(`${word}.md`, `筆記${word}`)], mapPath: 'M', cache, condense: async () => { calls++; return '濃縮'; }, refuse: () => new Error('no') });
    cache = result.cache; assert.ok(result.text.includes('濃縮') && result.text.includes(`筆記${word}`));
  }
  assert.equal(calls, 1);
  const alone = await chat.mapChatSourceMaterial({ groups: [chosen('a.md', '筆'.repeat(pick.PICK_CHARACTER_LIMIT))], mapPath: 'M', cache: null, condense: async () => { calls++; return ''; }, refuse: () => new Error('no') });
  assert.equal(calls, 1); assert.ok(alone.text.includes('筆'));
});
test('AI calls: a card whose batch already condensed the shared sources gets those findings and its own notes', async () => {
  const text = await gateway.resolveSourceDelivery({ groups: [inside(400_000), chosen('a.md', '我的筆記')], parts: {}, allowDirect: false, prepared: '共用的濃縮', condense: () => assert.fail('no AI call'), overBudget: () => new Error('no') });
  assert.ok(text.includes('共用的濃縮') && text.includes('我的筆記') && text.includes('[S2]'), text.slice(0, 200));
});

// ---- remembering --------------------------------------------------------------------------------------------------

test('another vault added once comes with every new map of this vault, searched; not with another vault\'s, not with maps that are there', inWorld(async w => {
  const app = appAt(w.here), elsewhere = appAt(mk(w.home, 'Third'));
  await ext.addExternalSource(app, 'old', w.brain, w.scope);
  ext.startExternalSources(app, 'new'); ext.startExternalSources(elsewhere, 'new');
  same(ext.loadExternalSources(app, 'new'), [{ path: w.brain, label: 'Brain', auto: true }]);
  same(ext.loadExternalSources(elsewhere, 'new'), []); same(ext.loadExternalSources(app, 'other-old'), []);
}));
test('a plain folder, and what was added before this version, are only offered', inWorld(async w => {
  const app = appAt(w.here), docs = mk(w.home, 'docs');
  ext.saveExternalSources(app, 'before', [{ path: w.brain, label: 'Brain' }]);
  same(ext.rememberedSources(app), [{ path: w.brain, label: 'Brain' }]);
  await ext.addExternalSource(app, 'm', docs, w.scope);
  ext.startExternalSources(app, 'new'); same(ext.loadExternalSources(app, 'new'), []);
  same(ext.rememberedSources(app).map(item => item.label).sort(), ['Brain', 'docs']);
}));
test('removing touches this map only; forgetting ends it for new maps and leaves the maps that have it', inWorld(async w => {
  const app = appAt(w.here);
  await ext.addExternalSource(app, 'm1', w.brain, w.scope); ext.startExternalSources(app, 'm2');
  await ext.removeExternalSource(app, 'm1', ext.loadExternalSources(app, 'm1')[0]);
  same(ext.loadExternalSources(app, 'm1'), []); assert.equal(ext.loadExternalSources(app, 'm2').length, 1); assert.equal(ext.rememberedSources(app).length, 1);
  ext.startExternalSources(app, 'm1'); same(ext.loadExternalSources(app, 'm1'), [], 'a removed one does not come back');
  ext.forgetSource(app, w.brain); same(ext.rememberedSources(app), []);
  ext.startExternalSources(app, 'm3'); same(ext.loadExternalSources(app, 'm3'), []); assert.equal(ext.loadExternalSources(app, 'm2').length, 1);
}));
test('a copy and a split branch have what their map had, also when that was nothing', inWorld(async w => {
  const app = appAt(w.here);
  await ext.addExternalSource(app, 'with', w.brain, w.scope); ext.startExternalSources(app, 'copy', 'with'); ext.startExternalSources(app, 'bare', 'without');
  same(ext.loadExternalSources(app, 'copy'), [{ path: w.brain, label: 'Brain' }]);
  ext.startExternalSources(app, 'bare'); same(ext.loadExternalSources(app, 'bare'), [], 'publishing it afterwards adds nothing');
}));

// ---- where new maps come from ---------------------------------------------------------------------------------------

test('every way to a new map: a blank one and a published one start with the vault, a duplicate has what its map had', inWorld(async w => {
  const { fixture } = require('./support.cjs');
  const { repo, app } = fixture();
  app.vault.adapter.getBasePath = () => w.here;
  // The repository is loaded in a realm of its own, with its own idea of where the lists are: the user's data folder, here the test's.
  const before = process.env.XDG_CONFIG_HOME, home = process.env.HOME;
  process.env.XDG_CONFIG_HOME = w.tmp; process.env.HOME = w.home;
  try {
    const listAt = fresh => { ext.setExternalSourcesDir(undefined); return ext.loadExternalSources(app, fresh); };
    const id = async mapPath => (await repo.readMap(mapPath)).id;
    listAt('x');
    const bare = await id(await repo.createMap('Before'));
    assert.equal((await ext.addExternalSource(app, bare, w.brain, w.scope)).ok, true);
    const blank = await repo.createMap('Blank');
    same(listAt(await id(blank)), [{ path: w.brain, label: 'Brain', auto: true }]);
    const root = 'Agent Workspace/Mind Maps/Published'; await app.vault.createFolder(root);
    const map = { ...(await repo.readMap(blank)), id: 'published', title: 'Published', nodes: [] };
    await repo.publishMap(root, map);
    same(listAt('published'), [{ path: w.brain, label: 'Brain', auto: true }]);
    await ext.removeExternalSource(app, await id(blank), listAt(await id(blank))[0]);
    const copy = await repo.duplicateMap(blank, 'Copy');
    same(listAt(await id(copy)), [], 'removed in the original: not in its copy');
  } finally {
    if (before === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = before;
    process.env.HOME = home;
  }
}));
test('a split branch takes its map\'s list along', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map/branch-split/branch-split.ts'), 'utf8');
  assert.match(source, /createMap\(title, \[\], map\.id\)/);
});
test('a folder the user added that is too large: a message nothing matches gets its newest notes; a remembered vault and a card get none', inWorld(async w => {
  for (const [i, name] of ['old', 'new'].entries()) fs.utimesSync(put(path.join(w.brain, `${name}.md`), '買菜'), 1000 + i, 1000 + i);
  const vague = { topics: [{ own: '幫我看看', message: true }], fits: () => false };
  const { groups } = await read(w, [{ path: w.brain, label: 'Brain' }], vague);
  same(names(groups[0]), ['Brain/new.md', 'Brain/old.md']);
  same((await read(w, [auto(w.brain)], vague)).groups, []);
  same((await read(w, [{ path: w.brain, label: 'Brain' }], { ...vague, topics: [{ own: '量子穿隧' }] })).groups, []);
}));

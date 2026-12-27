// This vault's own notes as a data source: which words ask for them, which notes count as the user's, and what goes to the AI. No AI, nothing written.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { obsidian } = require('./support.cjs');
const { load } = require('./support-replay.cjs');
const plain = value => JSON.parse(JSON.stringify(value));
const same = (actual, expected, message) => assert.deepEqual(plain(actual), expected, message);

const { asksForOwnNotes } = load('core/own-notes.ts');
const quiet = { setTimeout: (...args) => { const timer = setTimeout(...args); if (args[1] > 1000) timer.unref(); return timer; }, clearTimeout };
const own = load('experiences/visual-map/own-notes.ts', { obsidian });
const sources = load('experiences/visual-map/map-sources.ts', { obsidian }, { window: quiet });
const pick = load('core/source-pick.ts');
const { TFile } = obsidian;

const ASKS = [
  "把我筆記裡關於睡眠的整理成一張圖，我想搞懂為什麼睡滿八小時還是累",
  "用我的筆記做一張讀書方法的圖",
  "從我寫過的筆記找出我該注意什麼",
  "看一下我的筆記，幫我安排帶爸媽去京都玩五天",
  "帮我用笔记里的内容看看花粉季要怎么准备",
  "我想把筆記裡京都的東西整理成一張圖",
  "用我笔记里写过的整理一下",
  "根據我的第二大腦，整理習慣養成",
  "把我 vault 裡面試的東西拆成一張圖",
  "我以前寫過的東西裡有什麼關於時間管理的",
  "Use my notes to make a map of the marathon",
  "Look at what I wrote and help me see why",
  "Make a mind map from my existing notes on sleep",
  "What do my notes say about budgeting?",
  "把我的筆記整理成一張圖",
  "我的筆記中有哪些跟投資有關",
  "把我的筆記變成一張圖",
  "把我的筆記弄成一張圖",
  "這個主題用我的筆記整理",
  "這張圖參考我的筆記補充",
  "用這個 vault 的筆記做一張睡眠的圖",
  "用筆記做一張圖",
  "我的筆記整理成一張圖",
  "Turn my notes into a mind map",
  "Summarize my notes",
  "Use my sleep notes",
  "用我的筆記做一張睡眠的圖，每張卡片都附上原筆記",
  "不要漏掉我筆記裡的京都行程",
  "從我關於睡眠的筆記整理",
  "用我的睡眠筆記做圖",
  "What have I written about sleep?",
  "Use notes from this vault",
  "把我的讀書筆記畫成一張圖",
  "找找我之前記的筆記有沒有講到咖啡",
  "Don't forget to use my notes",
  "我想用自己的筆記做一張圖",
  "整理我的筆記",
  "幫我整理筆記裡關於理財的部分",
  "參考我以前的會議筆記，列出重點",
  "特別想從我的筆記看看投資",
  "Could you go through my old notes and find what matters for a baby?",
  "照我筆記寫的做一張流程圖",
  "我的 Obsidian 裡有很多睡眠筆記，幫我整理成圖",
  "把我 Obsidian 的筆記做成心智圖",
  "我記了很多京都的筆記，幫我排成五天行程",
  "以我的筆記為主，畫一張理財的圖",
  "Based on my notes, plan a Kyoto trip",
  "I have lots of notes on sleep; make a map",
  "從我的 vault 找睡眠的資料",
  "先看我的筆記再回答",
  "我想整理我所有關於習慣的筆記",
  "結合我的筆記和網路資料做一張圖",
  "讀我的筆記",
  "我筆記裡有寫過番茄鐘，幫我擴充成一張圖",
  "幫我把以前的讀書筆記串起來",
  "從筆記挑出跟創業有關的",
  "用我 Obsidian 裡的資料研究減重",
  "我過去的筆記有沒有矛盾的地方",
  "把我的第二大腦裡和育兒有關的畫成圖",
  "根據我寫的日記和筆記，整理我的情緒模式",
  "翻翻我的筆記，看看我對 AI 的看法",
  "Pull from my notes on leadership and build a map",
  "Use only my notes",
  "Compare my notes on keto and fasting",
  "Using what I noted last year, plan my garden",
  "用我的筆記整理睡眠，不要加筆記裡沒有的東西",
  "用我的筆記做一張圖，不要改到我的筆記",
  "Use my sleep notes. Don't add anything that isn't in my notes",
  "把我的學習筆記整理成一張圖",
  "用我的心理學筆記做圖",
  "整理我的大學筆記",
  "把我的摘要筆記做成圖",
  "把我所有的筆記整理成一張圖",
  "整理我的全部筆記",
  "把關於睡眠的筆記整理成一張圖",
  "Go over my notes on sleep",
  "不用太長 用我的筆記",
  "怎麼用我的筆記準備考試",
  "把我的成長筆記畫成圖",
  "整理我的重要筆記",
  "把我收集到的筆記整理成圖",
  "把我的教學筆記整理成圖",
  "用我的筆記做圖",
];
const OTHER = [
  "把這張卡的筆記改短",
  "幫我把這張卡片的筆記寫得更好讀",
  "我想學怎麼做筆記",
  "比較筆記軟體：Notion 和 Obsidian",
  "筆記方法有哪些",
  "推薦筆記本電腦",
  "幫我研究睡眠",
  "我的筆記改成英文",
  "Rewrite this card's notes",
  "How do I take better notes?",
  "make a map about note taking",
  "把選取的卡片筆記合併",
  "幫我規劃我的旅行",
  "我想買一台筆記型電腦，幫我整理重點",
  "用康乃爾筆記法整理這本書",
  "my car notes payment",
  "幫我把每張卡片的筆記都補上來源",
  "不要用我的筆記，上網查就好",
  "Don't use my notes",
  "別參考我的筆記",
  "把重點加到我的筆記",
  "把結論寫進我的筆記",
  "put it in my notes",
  "Save this to my notes",
  "讓我學會做筆記",
  "我想讓自己養成做筆記的習慣",
  "根據我的需求推薦筆記 App",
  "Make what I wrote shorter",
  "整理成筆記",
  "幫我寫一篇讀書筆記",
  "Make a map without using my notes",
  "這張圖的筆記太長",
  "translate this note",
  "用筆記的方式整理",
  "把這篇筆記縮短",
  "匯出到我的 vault",
  "不用看我的筆記",
  "改寫這個主題的筆記",
  "I want to learn how to organize a trip",
  "我不想用筆記",
  "這張卡要怎麼寫筆記",
  "幫我把圖做成筆記",
  "把這些卡片存成筆記",
  "我有做筆記的困擾",
  "what is a second brain?",
  "什麼是第二大腦",
  "介紹卡片盒筆記法",
  "把我的卡片改短",
  "my notes app is slow",
  "教我寫讀書筆記",
  "別人的筆記怎麼看",
  "幫我想筆記的標題",
  "寫一段筆記介紹咖啡",
  "這張卡太長，筆記縮短一點",
  "我要買筆電",
  "別用筆記",
  "不要參考 vault 裡的東西",
  "把研究結果放進筆記",
  "Add a note to this card",
  "Write the notes in English",
  "make the note longer",
  "No need to look at my notes",
  "有哪些好用的筆記 app",
  "如何整理筆記",
  "教我怎麼整理筆記",
  "我想建立我的第二大腦",
  "把這張圖匯入我的第二大腦",
  "整理到我的 vault",
  "把這張圖存進我的 vault",
  "怎樣管理筆記比較好",
  "不要加太多字",
  "幫我研究睡眠",
];
const REFUSES = [
  "不要用我的筆記，上網查就好",
  "上網查就好，不要用我的筆記",
  "Don't use my notes",
  "不用看我的筆記",
  "別參考我的筆記",
  "不要用 vault 裡的東西",
  "Make a map without using my notes",
  "這次別用我的筆記",
  "不要從我的筆記找",
  "ignore my notes",
  "不靠我的筆記",
  "不要用我的筆記，上網查就好，查完整理成圖",
];
test('asking: the words that ask for the user\'s own notes, in Traditional, Simplified and English', () => {
  assert.deepEqual(ASKS.filter(words => asksForOwnNotes(words) !== true), []);
});
test('asking: a refusal, a card\'s own note, writing into a note, taking notes and a notebook do not count', () => {
  assert.deepEqual([...OTHER, ''].filter(words => asksForOwnNotes(words)), []);
});
test('asking: said not to use them is told apart from saying nothing about them; another part of the message may still ask', () => {
  assert.deepEqual(REFUSES.filter(words => asksForOwnNotes(words) !== false), []); assert.equal(asksForOwnNotes('幫我研究睡眠'), undefined);
});
test('a message that only asks names no subject; where to look is not what to look for', () => {
  for (const words of ['把我的筆記整理成一張圖', '用這個 vault 的筆記做一張圖', '把我的 Obsidian 筆記整理一下', 'Turn my notes into a mind map', 'organize my vault', '用我的筆記做圖', '用我的筆記畫圖', '把我所有的筆記整理成一張圖', '整理我的全部筆記', '把我的筆記弄成一張圖', '先看我的筆記再回答', 'Create a mind map from my notes', '給我我的筆記重點', 'Give me an overview of my notes', '幫我列出我的筆記重點']) assert.equal(pick.saysSubject(words), false, words);
  for (const words of ['把我筆記裡關於睡眠的整理成一張圖', 'Use my sleep notes', '分析我筆記裡的成本', '我的睡眠筆記重點', '用我的筆記整理睡眠，不要加筆記裡沒有的東西', 'Give me an overview of my sleep notes']) assert.equal(pick.saysSubject(words), true, words);
});
test('why none: a place that will not open, nothing there, no subject, nothing that fits', () => {
  const why = (run, words) => own.whyNoNotes(run, words).why;
  assert.equal(why({ searched: 9, broken: true }, '睡眠'), 'unreadable'); assert.equal(why({ searched: 0, broken: false }, '睡眠'), 'none');
  assert.equal(why({ searched: 9, broken: false }, '整理我的筆記'), 'topic'); assert.equal(why({ searched: 9, broken: false }, '睡眠'), 'unrelated');
  assert.equal(why({ searched: 9, broken: false }, ''), 'unrelated', 'a card names the subject');
  const { keepExternalReads, notesLookedThrough, forgetExternalReads } = load('experiences/visual-map/external-read.ts', { obsidian }, { window: quiet }); const app = {};
  same(notesLookedThrough(app, 'm'), { searched: 0, broken: true }, 'a run that broke off tells nothing');
  keepExternalReads(app, 'm', new Map([['', { read: [], failed: [], total: 5 }]])); same(notesLookedThrough(app, 'm'), { searched: 5, broken: false });
  keepExternalReads(app, 'm', new Map(), 1); assert.equal(notesLookedThrough(app, 'm').broken, true); forgetExternalReads(app, 'm'); assert.equal(notesLookedThrough(app, 'm').broken, true);
});

const FOLDERS = { mindMapsFolder: 'Agent Workspace/Mind Maps', aimFolder: 'Agent Workspace/AIM', topicsFolder: 'Agent Workspace/Topics' };
/** A vault that can only be read: any write throws. */
function vault(notes, { ignored = [], frontmatter = {} } = {}) {
  const files = new Map(Object.entries(notes).map(([path, text]) => { const file = new TFile(path); file.path = path; file.extension = 'md'; file.stat = { mtime: 1, size: text.length }; return [path, file]; }));
  const opened = [];
  const reads = { getName: () => 'My vault', getMarkdownFiles: () => [...files.values()], getAbstractFileByPath: path => files.get(path) ?? null, read: async file => { opened.push(file.path); return notes[file.path]; } };
  return { opened, files, app: {
    vault: new Proxy(reads, { get: (target, key) => target[key] ?? (() => { throw new Error(`the vault is only read: ${String(key)}`); }) }),
    metadataCache: { isUserIgnored: path => ignored.some(folder => path.startsWith(folder)), getFileCache: file => ({ frontmatter: frontmatter[file.path] }) } } };
}
const filler = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`Daily/${i}.md`, `今天買菜，天氣很好，第 ${i} 天散步。`]));

test('the user\'s notes: not VAM\'s maps and cards, not what Obsidian was told to leave out, not a file over 1 MB', () => {
  const v = vault({ 'a.md': 'x', 'Agent Workspace/Mind Maps/M/Map.md': 'x', 'Agent Workspace/Mind Maps/M/Notes/c.md': 'x', 'Agent Workspace/mine.md': 'x', 'Templates/t.md': 'x', 'moved.md': 'x', 'big.md': 'x' },
    { ignored: ['Templates/'], frontmatter: { 'moved.md': { 'agent-map-node': true } } });
  v.files.get('big.md').stat.size = 1024 * 1024 + 1;
  same(own.ownNoteFiles(v.app, FOLDERS).map(file => file.path), ['a.md', 'Agent Workspace/mine.md']);
  delete v.app.metadataCache.isUserIgnored;
  assert.equal(own.ownNoteFiles(v.app, FOLDERS).length, 3, 'an Obsidian without it: nothing counts as left out');
});

const resolve = (v, topics, list = [sources.OWN_NOTES_SOURCE]) => sources.resolveMapSources(
  { app: v.app, readMap: async () => { throw new Error('no map'); }, external: { sources: [], scope: {}, topics, fits: () => true, own: own.ownNotesPlace(v.app, FOLDERS) } },
  list, 'Agent Workspace/Mind Maps/M/Map.md', new AbortController().signal);

test('this vault as a source: the related notes go in under their vault path, like any other note of the vault, at most twelve', async () => {
  const sleep = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`Sleep/睡眠 ${i}.md`, `睡眠紀錄 ${i}。`]));
  const v = vault({ ...filler, ...sleep, 'Agent Workspace/Mind Maps/M/Notes/睡眠.md': '睡眠 睡眠 睡眠' });
  const { groups, unreadable, externalReads } = await resolve(v, [{ own: '把我筆記裡關於睡眠的整理成一張圖', message: true }]);
  same(unreadable, []);
  assert.equal(groups.length, 1); assert.equal(groups[0].name, 'My vault'); assert.equal(groups[0].picked, true);
  assert.equal(groups[0].documents.length, pick.PICK_MAX_NOTES);
  for (const document of groups[0].documents) { assert.match(document.path, /^Sleep\//); assert.equal(document.external, false); }
  const report = externalReads.get(own.OWN_NOTES);
  assert.equal(report.total, 50); assert.equal(report.read.length, 12);
});
test('a note that is a source of its own too goes in once, whole', async () => {
  const v = vault({ ...filler, 'Sleep/睡眠.md': '睡眠紀錄。' });
  const { groups } = await resolve(v, [{ own: '睡眠' }], [{ kind: 'file', path: 'Sleep/睡眠.md' }, sources.OWN_NOTES_SOURCE]);
  same(groups.flatMap(group => group.documents.map(document => document.path)), ['Sleep/睡眠.md']);
});
test('nothing related: nothing goes in and the report says how many were looked through; a message without a subject picks nothing', async () => {
  for (const words of ['用我的筆記解釋量子穿隧', '把我的筆記整理成一張圖']) {
    const { groups, externalReads } = await resolve(vault(filler), [{ own: words, message: true }]);
    same(groups, [], words); same(externalReads.get(own.OWN_NOTES), { read: [], failed: [], total: 30 });
  }
});
test('kept in Map.md as one entry; an entry of that kind with anything else in it is dropped', () => {
  same(sources.serializeMapSources([sources.OWN_NOTES_SOURCE, sources.OWN_NOTES_SOURCE]), ['vault:*']);
  same(sources.readMapSources({ 'map-sources': ['vault:*', 'vault:Other', 'folder:Notes'] }), [{ kind: 'vault', path: '*' }, { kind: 'folder', path: 'Notes' }]);
});

test('the AI is told that none went along, and only then', () => {
  const { buildMapChatPrompt } = load('core/map-chat-service.ts', { obsidian });
  const { buildMapChatContext } = load('core/map-chat-context.ts', { obsidian });
  const prompt = (language, missing) => {
    const context = buildMapChatContext({ mapTitle: 'M', mapFolder: 'F', mapTitles: [], outline: [], selected: [], references: [], snippets: [], files: [], activeFile: null, history: [] });
    if (missing) context.ownNotesMissing = missing;
    return buildMapChatPrompt({ language, message: 'q', context, model: 'm', reasoning: 'low' });
  };
  const cases = [['en', 'none', 'found none that bear on this message'], ['zh-TW', 'none', '沒有找到和這句話有關的筆記'], ['en', 'topic', 'which topic to look for'], ['zh-TW', 'topic', '要從筆記裡找哪個主題']];
  for (const [language, why, words] of cases) {
    assert.ok(prompt(language, why).includes(words), `${language} ${why}`);
    assert.ok(!prompt(language).includes(words), language);
  }
});

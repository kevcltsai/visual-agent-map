// Everything a reader sees in a translated share is translated (0 live AI calls): diagrams of every kind, the words on
// the map outside the cards, VAM's own words, and the look for what still shows the original language.
const assert = require('node:assert/strict');
const { test, load, obsidian, plain } = require('../support.cjs');
const html = require('../support-html-dom.cjs');

const mermaid = load('experiences/sharing/share-translate-mermaid.ts');
const leftover = load('experiences/sharing/share-translate-leftover.ts');
const words = load('experiences/sharing/share-program-words.ts');
const build = load('experiences/sharing/share-build.ts');
const ebook = load('experiences/sharing/share-ebook-format.ts');
const { mapWords } = load('experiences/sharing/viewer/map-words.ts');
const { hasPictures } = load('experiences/sharing/viewer/language.ts');
const { ShareTranslationCache, segmentHash } = load('experiences/sharing/share-translate-plan.ts');
const { ShareTranslateService } = load('experiences/sharing/share-translate-service.ts', { obsidian });

/** The source with each label as `Word 1`, `Word 2` … in the order they were cut. */
const drawn = (source, given) => {
  const plan = mermaid.prepareMermaidTranslation(source);
  assert.ok(plan.ok, source);
  const seen = [...new Set(plan.labels)];
  return plan.rebuild(plan.labels.map(label => (given ? given(label) : `Word ${seen.indexOf(label) + 1}`))).source;
};

test('share translate diagrams: every kind gives up all its words, and what other lines refer to stays', () => {
  const cases = {
    'graph LR\n開始 --> 結束\n結束 --> 甲[乙]': 'graph LR\n開始["Word 1"] --> 結束["Word 2"]\n結束 --> 甲[Word 3]',
    'flowchart TD\nsubgraph 前段\nA[甲]\nend\nsubgraph 大 組\nB[乙]\nend\nA -.-> 丙:::hot & 丁{要嗎}': 'flowchart TD\nsubgraph 前段["Word 1"]\nA[Word 2]\nend\nsubgraph "Word 3"\nB[Word 4]\nend\nA -.-> 丙["Word 5"]:::hot & 丁{Word 6}',
    'flowchart LR\nA["第一行\n第二行"] --> B["`粗體`"]': 'flowchart LR\nA["Word 1\nWord 2"] --> B["`Word 3`"]',
    '---\ntitle: 總覽\n---\nflowchart LR\nA[甲]': '---\ntitle: "Word 1"\n---\nflowchart LR\nA[Word 2]',
    'stateDiagram-v2\n[*] --> 待辦\n待辦 --> 進行 : 開始\nstate "審核中" as r\nr : 等主管\nstate 大狀態 {\n a --> b\n}\nnote left of r\n 多行\nend note': 'stateDiagram-v2\nstate "Word 1" as 待辦\n[*] --> 待辦\nstate "Word 2" as 進行\n待辦 --> 進行 : Word 3\nstate "Word 4" as r\nr : Word 5\nstate "Word 6" as 大狀態 {\n a --> b\n}\nnote left of r\n Word 7\nend note',
    'stateDiagram-v2\nstate 選 <<choice>>\n開 --> 選': 'stateDiagram-v2\nstate 選 <<choice>>\nstate "Word 1" as 開\n開 --> 選',
    'sequenceDiagram\nparticipant 店員\nA->>店員: 點餐\nNote over A,店員: 等待\nloop 每天\n店員-->>A: 上菜\nend': 'sequenceDiagram\nparticipant 店員 as Word 1\nA->>店員: Word 2\nNote over A,店員: Word 3\nloop Word 4\n店員-->>A: Word 5\nend',
    'sequenceDiagram\nB->>店員: 點餐': 'sequenceDiagram\nparticipant B\nparticipant 店員 as Word 1\nB->>店員: Word 2',
    'quadrantChart\ntitle 順序\nx-axis 低 --> 高\nquadrant-1 先做\n甲方案: [0.3, 0.6]': 'quadrantChart\ntitle Word 1\nx-axis "Word 2" --> "Word 3"\nquadrant-1 "Word 4"\n"Word 5": [0.3, 0.6]',
    'xychart-beta\nx-axis "月份" [jan, feb]\nbar [1,2]': 'xychart-beta\nx-axis "Word 1" ["Word 2", "Word 3"]\nbar [1,2]',
    'erDiagram\n顧客 ||--o{ 訂單 : 下單\n顧客 {\nstring 姓名 "全名"\n}': 'erDiagram\n顧客["Word 1"]\n訂單["Word 2"]\n顧客 ||--o{ 訂單 : "Word 3"\n顧客 {\nstring Word_4 "Word 5"\n}',
    'classDiagram\nclass 動物 {\n+String 名字\n+吃()\n}\n動物 <|-- 狗 : 繼承': 'classDiagram\nclass 動物["Word 1"] {\n+String Word 2\n+Word 3()\n}\nclass 狗["Word 4"]\n動物 <|-- 狗 : Word 5',
    'journey\ntitle 一天\nsection 早上\n起床: 5: 我, 家人': 'journey\ntitle Word 1\nsection Word 2\nWord 3: 5: Word 4, Word 5',
    'timeline\ntitle 歷史\n元年 : 建國 : 開戰': 'timeline\ntitle Word 1\nWord 2 : Word 3 : Word 4',
    'sankey-beta\n來源,去處,10\n去處,終點,4': 'sankey-beta\nWord 1,Word 2,10\nWord 2,Word 3,4',
    'kanban\n  待辦\n    t1[寫稿]': 'kanban\n  Word 1\n    t1[Word 2]',
    'requirementDiagram\nrequirement need {\nid: 1\ntext: 必須快\n}': 'requirementDiagram\nrequirement need {\nid: 1\ntext: "Word 1"\n}',
    'architecture-beta\ngroup api(cloud)[介面]\nservice db(database)[資料庫] in api': 'architecture-beta\ngroup api(cloud)[Word 1]\nservice db(database)[Word 2] in api'
  };
  for (const [source, expected] of Object.entries(cases)) assert.equal(drawn(source), expected);
});

test('share translate diagrams: two names with one translation stay two, a comma cannot split a name, and a name that would break the diagram stays', () => {
  assert.equal(drawn('sankey-beta\n來源,去處,10', () => 'Place'), 'sankey-beta\nPlace 2,Place,10');
  assert.equal(drawn('sankey-beta\n來源,去處,10', label => (label === '來源' ? 'Here, now' : 'There')), 'sankey-beta\n"Here, now",There,10');
  assert.equal(drawn('graph LR\n開始 --> 結束', label => (label === '開始' ? 'x"] --> C["y' : 'End')), 'graph LR\n開始 --> 結束["End"]');
  // Kinds that find a bar, a slice or a commit by its word, also where the word stands in quotes; a title may say the same.
  const alike = () => 'PM';
  assert.equal(drawn('xychart-beta\ntitle "誰"\nx-axis "職位" ["產品", "專案"]\nbar [1,2]', alike), 'xychart-beta\ntitle "PM"\nx-axis "PM" ["PM 2", "PM"]\nbar [1,2]');
  assert.equal(drawn('pie\n"產品": 1\n"專案": 2', alike), 'pie\n"PM 2": 1\n"PM": 2');
  assert.equal(drawn('sankey-beta\n"產品","專案",3', alike), 'sankey-beta\n"PM 2","PM",3');
  assert.equal(drawn('gitGraph\ncommit id: "產品"\ncommit id: "專案"', alike), 'gitGraph\ncommit id: "PM 2"\ncommit id: "PM"');
  // One that stays keeps its word to itself.
  assert.equal(drawn('pie\n"Bad": 1\n"專案": 2', label => (label === 'Bad' ? 'x"y' : 'Bad')), 'pie\n"Bad": 1\n"Bad 2": 2');
  // A word that would read as a statement at the start of its line stays; the others are translated.
  assert.equal(drawn('journey\ntitle 一天\n打電話: 5: 我\n回家: 3: 我', label => ({ 一天: 'A day', 打電話: 'Call the client', 回家: 'Go home', 我: 'Me' })[label]), 'journey\ntitle A day\n打電話: 5: Me\nGo home: 3: Me');
  // Only what is written as a label, for a diagram the names would not draw in.
  const plan = mermaid.prepareMermaidTranslation('graph LR\n開始 --> 甲[乙]');
  assert.equal(plan.rebuild(['Start', 'B'], true).source, 'graph LR\n開始 --> 甲[B]');
});

test('share translate leftovers: what counts is a script the language has no use for, outside code, addresses, tags and file names', () => {
  const left = (text, language) => leftover.leftoverLetters(text, language) > 0;
  for (const [text, language, expected] of [
    ['Plain words', 'en', false], ['Words 漢字', 'en', true], ['Words かな', 'es', true], ['Words 한글', 'en', true],
    ['漢字 한글', 'ko', true], ['한글', 'ko', false], ['漢字 かな', 'ja', false], ['한글', 'ja', true], ['汉字', 'zh-CN', false], ['かな', 'zh-CN', true],
    ['See https://example.com/漢字 and #標籤', 'en', false], ['Open 銷售報表.pdf', 'en', false]
  ]) assert.equal(left(text, language), expected, `${language}: ${text}`);
  const root = html.parse('<p>Text <code>變數</code> <a class="tag">標籤</a></p><pre><code>程式</code></pre><span class="vam-image-omitted">圖</span><p>Seen 看到</p><svg><text>圖表</text></svg>');
  assert.equal(leftover.visibleWords(root).replace(/\s+/g, ' ').trim(), 'Text Seen 看到');
});

const note = detailHtml => ({ id: 'a', title: '卡', summary: '摘', detailHtml });
const baseOptions = extra => ({ dom: html.makeDom(), signal: new AbortController().signal, cache: new ShareTranslationCache(), model: 'm', reasoning: 'low', forbidden: [], ...extra });
const service = answer => {
  const asked = [];
  const run = async request => {
    asked.push(...request.items.map(item => item.text));
    return JSON.stringify({ segments: request.items.flatMap(({ id, text }) => { const said = answer(text, asked.filter(one => one === text).length); return said === null ? [] : [{ id, text: said }]; }) });
  };
  return { asked, translate: async (source, options, language = 'en') => (await new ShareTranslateService(run).translate(source, [language], options)).languages[0] };
};

test('share translate service: a translation that still holds the original is asked for once more; the better one stays, and it is never asked again', async () => {
  const source = { mapId: 'map', title: '圖', sourceLanguage: 'zh-TW', nodes: [note('<p>一次就好。</p><p>永遠都夾。</p>')] };
  const answer = (text, time) => (text.includes('永遠') ? `Always 永遠${time > 1 ? '都夾' : ''}` : text.includes('一次') && time === 1 ? 'Once 一次' : 'Words');
  const options = baseOptions();
  const first = service(answer);
  const result = await first.translate(source, options);
  assert.equal(first.asked.filter(text => text.includes('一次')).length, 2);
  assert.equal(first.asked.filter(text => text.includes('永遠')).length, 2);
  assert.deepEqual(plain(result.nodes.a.detailSegments), ['Words', 'Always 永遠'], 'the second answer was worse');
  assert.equal(result.failedSegments, 0);
  assert.deepEqual(plain(result.leftovers), [{ kind: 'body', name: '卡' }]);
  const second = service(answer);
  await second.translate(source, options);
  assert.deepEqual(second.asked, [], 'nothing changed, nothing is asked');
});

test('share translate service: a mixed translation from an older version is asked for once; a second call that fails is tried again next time', async () => {
  const source = { mapId: 'map', title: '圖', sourceLanguage: 'zh-TW', nodes: [note('<p>舊的一句。</p>')] };
  const cache = new ShareTranslationCache();
  for (const [text, value] of [['圖', 'Map'], ['卡', 'Card'], ['摘', 'Sum'], ['舊的一句。', 'Old 一句']]) cache.set('map', 'en', 'm', segmentHash(text), value);
  const options = baseOptions({ cache });
  const down = service(() => null);
  assert.equal((await down.translate(source, options)).failedSegments, 0, 'the first translation is there');
  assert.deepEqual(down.asked, ['舊的一句。']);
  const again = service(() => 'Still 一句');
  assert.equal(new ShareTranslateService(async () => '').estimate(source, ['en'], options).calls, 1, 'the estimate counts it');
  await again.translate(source, options);
  assert.deepEqual(again.asked, ['舊的一句。']);
  const third = service(() => 'x');
  await third.translate(source, options);
  assert.deepEqual(third.asked, []);
});

test('share translate service: a diagram label that is refused is a leftover and not asked again; one that never came back is a failure and is', async () => {
  const svg = '<svg><rect></rect><text>甲</text></svg>';
  const source = { mapId: 'map', title: '圖', sourceLanguage: 'zh-TW', nodes: [{ ...note(svg), diagrams: [{ svgIndex: 0, source: 'flowchart LR\nA[甲] --> B[弄壞]' }] }] };
  const renderMermaid = async () => html.parse('<svg><rect></rect><text>Words 弄壞</text></svg>').children[0];
  for (const [answer, failed, next] of [['x] --> C[y', 0, []], [null, 1, ['弄壞', '弄壞']], ['  ', 1, ['弄壞', '弄壞']]]) {
    const options = baseOptions({ renderMermaid });
    const say = text => (text === '弄壞' ? answer : 'Words');
    const result = await service(say).translate(source, options);
    assert.equal(result.failedSegments, failed, String(answer));
    assert.deepEqual(plain(result.leftovers), [{ kind: 'diagram', name: '卡' }]);
    const second = service(say);
    await second.translate(source, options);
    assert.deepEqual(second.asked, next);
  }
  // Refused first, then no answer at all: that is a failure, asked again next time.
  let times = 0;
  const options = baseOptions({ renderMermaid });
  const run = new ShareTranslateService(async request => {
    if (request.items.some(item => item.text === '弄壞') && ++times === 2) throw new Error('offline');
    return JSON.stringify({ segments: request.items.map(({ id, text }) => ({ id, text: text === '弄壞' ? 'x] --> C[y' : 'Words' })) });
  });
  assert.equal((await run.translate(source, ['en'], options)).languages[0].failedSegments, 1);
  await run.translate(source, ['en'], options);
  assert.ok(times > 2, 'asked again');
  // So does one that stays because it would read as a statement, where the letters do not tell.
  const calling = { ...source, nodes: [{ ...note('<svg><rect></rect><text>甲</text></svg>'), diagrams: [{ svgIndex: 0, source: 'journey\n打電話: 5: 我' }] }] };
  const stays = await service(text => (text === '打電話' ? 'Call 甲' : 'わたし')).translate(calling, baseOptions({ renderMermaid: async () => html.parse('<svg><rect></rect><text>甲</text></svg>').children[0] }), 'ja');
  assert.deepEqual(plain(stays.leftovers), [{ kind: 'diagram', name: '卡' }]);
  // A refused word counts whatever the languages are: nobody can tell English from Spanish by its letters.
  const spanish = await service(text => (text === '弄壞' ? 'x] --> C[y' : 'Words')).translate(source, baseOptions({ renderMermaid: async () => html.parse('<svg><rect></rect><text>ok</text></svg>').children[0] }), 'es');
  assert.deepEqual(plain(spanish.leftovers), [{ kind: 'diagram', name: '卡' }]);
});

test('share translate service: a drawing with other boxes than the original is tried with the labels only, then left as it was', async () => {
  const source = { mapId: 'map', title: '圖', sourceLanguage: 'zh-TW', nodes: [{ ...note('<svg><rect></rect><text>甲</text></svg>'), diagrams: [{ svgIndex: 0, source: 'graph LR\n開始 --> A[甲]' }] }] };
  const tried = [];
  const drawing = shapes => async text => { tried.push(text); return html.parse(`<svg>${'<rect></rect>'.repeat(shapes(text))}<text>Words</text></svg>`).children[0]; };
  const labelsOnly = await service(() => 'Words').translate(source, baseOptions({ renderMermaid: drawing(text => (text.includes('"') ? 2 : 1)) }));
  assert.deepEqual(tried, ['graph LR\n開始["Words"] --> A[Words]', 'graph LR\n開始 --> A[Words]']);
  assert.equal(labelsOnly.diagramsKept, 0);
  const none = await service(() => 'Words').translate(source, baseOptions({ renderMermaid: drawing(() => 3) }));
  assert.equal(none.nodes.a.detailDiagrams, undefined);
  assert.deepEqual(plain(none.leftovers), [{ kind: 'diagram', name: '卡' }]);
});

test('share translate service: while many notes are put together the window gets its turn, and stopping then stops', async () => {
  const nodes = Array.from({ length: 6 }, (_, i) => ({ id: `n${i}`, title: `卡${i}`, summary: '摘', detailHtml: '<svg><rect></rect><text>甲</text></svg>', diagrams: [{ svgIndex: 0, source: 'flowchart LR\nA[甲]' }] }));
  const source = { mapId: 'map', title: '圖', sourceLanguage: 'zh-TW', nodes };
  const slow = async () => { const end = Date.now() + 60; while (Date.now() < end); return html.parse('<svg><rect></rect><text>Words</text></svg>').children[0]; };
  let turns = 0;
  const result = await service(() => 'Words').translate(source, baseOptions({ renderMermaid: slow, nextTurn: async () => { turns++; } }));
  assert.equal(turns, 5, 'between every two slow notes');
  assert.equal(Object.keys(result.nodes).length, 6);
  const stop = new AbortController();
  await assert.rejects(service(() => 'Words').translate(source, baseOptions({ signal: stop.signal, renderMermaid: slow, nextTurn: async () => stop.abort() })), error => error.code === 'stopped');
});

test('share translate service: the same words in a frame and a text block are two places, in two frames one; a video link gives up its title', async () => {
  const texts = [{ kind: 'frame', text: '結論' }, { kind: 'text', text: '結論' }, { kind: 'frame', text: '結論' }];
  const detailHtml = '<p>看 <a class="vam-video-link" href="https://www.youtube.com/watch?v=dQw4w9WgXcQ">▶ 貓的影片</a></p>';
  const asked = service(text => (text === '結論' ? text : text.replace(/[\u3400-\u9fff]+/g, 'words')));
  const result = await asked.translate({ mapId: 'map', title: 'T', sourceLanguage: 'zh-TW', texts, nodes: [note(detailHtml)] }, baseOptions());
  assert.deepEqual(plain(result.leftovers), [{ kind: 'frame', name: '結論' }, { kind: 'text', name: '結論' }]);
  assert.ok(asked.asked.some(text => text.includes('貓的影片')));
  const { rebuilt } = build.rebuildTranslationsForPayload([{ id: 'a', detailHtml }], [{ language: 'en', piece: { top: result.top, nodes: result.nodes } }], { parse: html.parse, serialize: html.serialize, createDiv: () => html.makeDom().createDiv() });
  assert.equal(rebuilt.en.a, '<p>words <a class="vam-video-link" href="https://www.youtube.com/watch?v=dQw4w9WgXcQ">▶ words</a></p>');
});

test('share translate: the words on the map outside the cards travel by their original, switch with the language and come back whole; a book has none', async () => {
  const texts = [{ kind: 'frame', text: 'constructor' }, { kind: 'text', text: '一行\n兩行' }, { kind: 'relation', text: '因為' }, { kind: 'reference', text: '因為' }];
  const said = { constructor: 'Builder', '一行\n兩行': 'One\ntwo', 因為: 'Because' };
  const own = text => (Object.prototype.hasOwnProperty.call(said, text) ? said[text] : 'Words');
  const { top } = await service(own).translate({ mapId: 'map', title: '圖', sourceLanguage: 'zh-TW', texts, nodes: [] }, baseOptions());
  assert.deepEqual(plain(Object.entries(top.texts)), [['constructor', 'Builder'], ['一行\n兩行', 'One\ntwo'], ['因為', 'Because']]);
  const parts = {
    texts: [{ text: '一行\n兩行' }, { text: 'toString' }], summaries: [], frames: [{ label: 'constructor' }], relations: [{ description: '因為' }],
    images: [{ note: '因為', anchors: [{ note: '因為' }], links: [{ description: '因為' }] }], refs: [{ title: '因為' }, { title: null }]
  };
  const before = plain(parts);
  const show = mapWords({ translations: { en: JSON.parse(JSON.stringify(top)) } }, parts);
  show('en');
  assert.deepEqual(plain(parts), {
    texts: [{ text: 'One\ntwo' }, { text: 'toString' }], summaries: [], frames: [{ label: 'Builder' }], relations: [{ description: 'Because' }],
    images: [{ note: 'Because', anchors: [{ note: 'Because' }], links: [{ description: 'Because' }] }], refs: [{ title: 'Because' }, { title: null }]
  });
  show(undefined);
  assert.deepEqual(plain(parts), before);
  // The page cuts a long original; its longer translation is not cut with it.
  const long = '字'.repeat(500);
  const cut = { ...parts, images: [{ note: long, anchors: [], links: [] }] };
  mapWords({ translations: { en: { title: 'T', texts: { [`${long}字字`]: 'word '.repeat(300).trim() } } } }, cut)('en');
  assert.equal(cut.images[0].note, 'word '.repeat(300).trim());
  const payload = { title: '圖', exportedAt: 'x', source: {}, nodes: [{ id: 'r', parentId: null, title: '圖', summary: '' }], assets: {}, translations: { en: top } };
  assert.deepEqual(plain(ebook.toEbookPayload(payload).translations), { en: { title: 'Words' } });
  // What stands in them is looked at for private text like everything else.
  const forbidden = load('experiences/sharing/share-leak-scan.ts').forbiddenStringsFor({ vaultPath: '/Users/me/Vault', mapFolder: 'F' }, { nodes: [] }, []);
  assert.ok(build.leakCategoriesInTranslation('en', { top: { title: 'T', texts: { 甲: 'in /Users/me/Vault/x' } }, nodes: {} }, forbidden).includes('vault-path'));
});

test('share translate: the words VAM wrote itself come from the dictionaries, in all six languages', () => {
  const zh = ['[圖片未包含]', '［圖表未能畫完，改顯示原始碼。］', '［圖表未繪製：製作此檔時尚未允許 Mermaid，改顯示原始碼。］', '影片：example.com', '音訊：app', '嵌入內容：example.com', '嵌入內容'];
  assert.deepEqual(zh.map(text => words.noteWordIn(text, 'zh-TW', 'en')), ['[image not included]', '[Diagram did not finish drawing. Source shown instead.]', '[Diagram not drawn: Mermaid was not allowed when this file was made. Source shown instead.]', 'Video: example.com', 'Audio: app', 'Embedded content: example.com', 'Embedded content']);
  for (const language of ['zh-CN', 'ja', 'ko', 'es']) for (const text of zh) {
    const word = words.noteWordIn(text, 'zh-TW', language);
    assert.ok(word && !word.includes('{0}'), `${language}: ${text}`);
    assert.equal(leftover.leftoverLetters(word, language), 0, word);
  }
  assert.equal(words.noteWordIn('影片很好看', 'zh-TW', 'en'), undefined);
  assert.equal(words.cardWordIn('不在這本書', 'zh-TW', 'en', title => title), 'Not in this book');
  assert.equal(words.cardWordIn('已併入〈第一章〉', 'zh-TW', 'en', title => (title === '第一章' ? 'Chapter $& one' : title)), 'Merged into "Chapter $& one"');
  const dom = { parse: html.parse, serialize: html.serialize, createDiv: () => html.makeDom().createDiv() };
  const detailHtml = '<p>x <span class="vam-image-omitted">[圖片未包含]</span></p><a class="vam-media-link" href="https://example.com">影片：example.com</a>';
  const pieces = [{ language: 'en', piece: { top: { title: 'T' }, nodes: { a: { title: 't', summary: 's' } } } }];
  const { rebuilt } = build.rebuildTranslationsForPayload([{ id: 'a', detailHtml }], pieces, dom, (text, to) => words.noteWordIn(text, 'zh-TW', to));
  assert.equal(rebuilt.en.a, detailHtml.replace('[圖片未包含]', '[image not included]').replace('影片：', 'Video: '));
});

test('share viewer: a file has pictures when it carries one or shows one from the web; a diagram or an attached file is none', () => {
  const has = (assets, detailHtml) => hasPictures({ assets, nodes: [{ detailHtml }] });
  assert.equal(has({ a: 'data:image/png;base64,AA' }), true);
  assert.equal(has({}, '<p><img alt="x" src="https://example.com/a.png"></p>'), true);
  assert.equal(has({ f: 'data:application/octet-stream;base64,AA' }, '<svg><text>a</text></svg><span class="vam-image-omitted">x</span>'), false);
  assert.equal(hasPictures({ nodes: [{}] }), false);
});

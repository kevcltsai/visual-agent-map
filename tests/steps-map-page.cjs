// The file of a map that keeps its own data, as a person sees it: a list of its cards, found by the map's title, with the program's part
// in a comment (core/map-page.ts); and its notes, which no longer say where they stand on the map.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, load, obsidian, DEFAULT_SETTINGS } = require('./support.cjs');
const { Repository } = load('repository.ts', { obsidian });
const { readCardData, withCardBlock } = load('core/card-data.ts', { obsidian });
const { writeMapContent } = load('core/repository-map-content.ts', { obsidian });
const { parseMap, serializeMap } = load('map-model.ts', { obsidian });

const N = name => `M/Notes/${name}.md`;
const card = (id, parentId = null, name = id) => ({ id, path: N(name), parentId, x: 0, y: 0, collapsed: false });
const mapOf = (nodes, title = '咖啡廳') => ({ version: 1, id: 'm', title, nodes, viewport: { x: 0, y: 0, zoom: 1 } });
const page = (map, has = () => true) => writeMapContent(withCardBlock(serializeMap(map)), map, has);
const list = text => text.split('contents:start -->\n')[1].split('<!-- visual-agent-map:contents:end')[0].split('\n').filter(Boolean);
const count = (text, part) => text.split(part).length - 1;

test('the list follows the levels and the order of the map; a card without its note is a name; the data is in comments', () => {
  const text = page(mapOf([card('a'), card('b', 'a'), card('c', 'a'), card('d', 'b'), card('e')]), path => path !== N('c'));
  assert.deepEqual(list(text), ['- [[M/Notes/a|a]]', '\t- [[M/Notes/b|b]]', '\t\t- [[M/Notes/d|d]]', '\t- c', '- [[M/Notes/e|e]]']);
  assert.match(text, /\n%%\n```agent-map\n[\s\S]*\n```\n%%\n/);
  assert.ok(text.indexOf('contents:end') < text.indexOf('```agent-map'));
  assert.equal(writeMapContent(text, parseMap(text), path => path !== N('c')), text, 'written again it is the same');
});

test('a map of the old kind gets no list, no name and no comment', () => {
  const map = mapOf([card('a')]), text = serializeMap(map);
  assert.equal(writeMapContent(text, map, () => true), text);
});

test('a comment in the properties of a map file is not taken for its title', () => {
  const map = mapOf([card('a')]), text = serializeMap(map).replace('---\n', '---\n# 我的註解\n');
  assert.equal(writeMapContent(text, { ...map, title: '開店' }, () => true), text.replace('# 咖啡廳', '# 開店').replace('"title": "咖啡廳"', '"title": "開店"'));
});

test('names with %%, brackets, bars and backticks: the list and the data read back, and nothing ends the comment early', () => {
  const names = ['一%%二', 'a [b] c', 'x|y', '`code`', '%%%', '# 標題'], map = mapOf(names.map((name, i) => card(`n${i}`, null, name)), '圖 %% `x` ]] |');
  map.canvasItems = [{ kind: 'text', id: 't', x: 0, y: 0, width: 10, height: 10, text: '他寫的 %% 和 ``` 還有 %%%%' }];
  const text = page(map), back = parseMap(text);
  assert.equal(count(text, '- [['), 1, 'a link cannot hold the other names');
  assert.deepEqual(JSON.parse(JSON.stringify(back.nodes)), map.nodes); assert.equal(back.title, map.title);
  assert.equal(list(text).length, names.length);
  const data = text.slice(text.indexOf('```agent-map\n'), text.indexOf('\n```\n%%')); assert.doesNotMatch(data, /%%/);
  const again = writeMapContent(text, back, () => true); assert.deepEqual(list(again), list(text)); assert.equal(writeMapContent(again, back, () => true), again);
});

test('what the user wrote stays: around the list, between its lines, and when a marker is deleted', () => {
  const map = mapOf([card('a'), card('b', 'a')]), first = page(map);
  const typed = first.replace('# 咖啡廳\n', '# 咖啡廳\n\n前面的字。\n').replace('\t- [[M/Notes/b|b]]\n', '- 我的 [[別的筆記]]\n\t- [[M/Notes/b|b]]\n中間的一段。\n').replace(/$/, '\n最後的字。\n');
  const next = mapOf([card('a'), card('c', 'a')]);
  const text = writeMapContent(typed, next, () => true);
  assert.deepEqual(list(text), ['- [[M/Notes/a|a]]', '\t- [[M/Notes/c|c]]']);
  for (const own of ['前面的字。', '- 我的 [[別的筆記]]', '中間的一段。', '最後的字。']) assert.equal(count(text, own), 1, own);
  assert.equal(writeMapContent(text, next, () => true), text);
  for (const gone of ['start', 'end']) {
    const cut = writeMapContent(text.replace(`<!-- visual-agent-map:contents:${gone} -->\n`, ''), next, () => true);
    assert.equal(count(cut, 'contents:start'), 1, gone); assert.equal(count(cut, 'contents:end'), 1, gone); assert.equal(count(cut, '[[M/Notes/a|a]]'), 1, gone); assert.equal(count(cut, '中間的一段。'), 1, gone);
  }
  const none = writeMapContent(text.replace(/<!-- visual-agent-map:contents:start[\s\S]*?contents:end -->\n/, ''), next, () => true);
  assert.deepEqual(list(none), list(text));
});

test('a link of the list that Obsidian wrote its own way is still the program\'s', () => {
  const map = mapOf([card('a'), card('b')]), text = page(map);
  for (const link of ['- [[a|a]]', '- [a](M/Notes/a.md)', '- [a](<M/Notes/a.md>)', '- [[M/Other/a|a]]'])
    assert.deepEqual(list(writeMapContent(text.replace('- [[M/Notes/a|a]]', link), map, () => true)), ['- [[M/Notes/a|a]]', '- [[M/Notes/b|b]]'], link);
});

test('the map is found by its title; the user\'s own names stay when it gets another one', () => {
  const map = mapOf([card('a')]), first = page(map);
  const { parseYaml } = obsidian, names = text => parseYaml(/^---\n([\s\S]*?)\n---/.exec(text)[1]).aliases;
  assert.deepEqual(names(first), ['咖啡廳']);
  const renamed = { ...map, title: '開店' };
  assert.deepEqual(names(writeMapContent(first, renamed, () => true)), ['開店']);
  for (const own of ['aliases: 我的名字', 'aliases:\n  - 我的名字\n  - 咖啡廳', 'aliases:\n- 我的名字\n- 咖啡廳\ntags: [x]', 'aliases:', 'aliases: [我的名字, 咖啡廳]']) {
    const text = writeMapContent(first.replace('aliases:\n  - 咖啡廳', own), renamed, () => true), now = names(text);
    assert.ok(now.includes('開店'), own); assert.equal(now.includes('我的名字'), own.includes('我的名字'), own); assert.ok(!now.includes('咖啡廳'), own);
    if (own.includes('tags')) assert.match(text, /\ntags: \[x\]\n/);
    assert.equal(writeMapContent(text, renamed, () => true), text, own);
  }
});

test('a line of the list the user changed or typed is theirs, also when it names a card', () => {
  const map = mapOf([card('甲'), card('乙', '甲')]), first = page(map);
  const typed = first.replace('- [[M/Notes/甲|甲]]\n', '- [[M/Notes/甲|甲]]\n- [[M/Notes/甲|我的說明]]\n- [[別處/甲|我的註]]\n- 甲\n第一段。\n\n第二段。\n');
  const text = writeMapContent(typed, map, () => true);
  assert.deepEqual(list(text), ['- [[M/Notes/甲|甲]]', '\t- [[M/Notes/乙|乙]]']);
  assert.match(text, /contents:end -->\n\n- \[\[M\/Notes\/甲\|我的說明\]\]\n- \[\[別處\/甲\|我的註\]\]\n- 甲\n第一段。\n\n第二段。\n/);
  assert.equal(writeMapContent(text, map, () => true), text);
  // Its note is not there: the program's own line without a link is not taken for the user's, whatever stands around the list.
  const bare = writeMapContent(text, map, path => path !== N('甲'));
  assert.equal(writeMapContent(bare, map, path => path !== N('甲')), bare); assert.equal(writeMapContent(bare, map, () => true), text);
});

test('two cards of one name, one of them without its note: the list does not grow with every write', () => {
  const map = mapOf([card('甲'), { ...card('x'), path: 'M/別處/甲.md' }]), has = path => path === N('甲');
  let text = page(map, has); assert.deepEqual(list(text), ['- [[M/Notes/甲|甲]]', '- 甲']);
  for (let i = 0; i < 3; i++) { const next = writeMapContent(text, map, has); assert.equal(next, text); text = next; }
  assert.deepEqual(list(writeMapContent(text, map, () => true)), ['- [[M/Notes/甲|甲]]', '- [[M/別處/甲|甲]]']);
});

test('a card that an older VAM took off the map, which knows no list, leaves the list with the next write', () => {
  const map = mapOf([card('a'), card('b', 'a')]), text = page(map), less = mapOf([card('a')]);
  const old = text.replace(/```agent-map\n[\s\S]*?\n```/, () => '```agent-map\n' + JSON.stringify(less, null, 2) + '\n```');
  assert.equal(writeMapContent(old, less, () => true), page(less));
});

test('a file whose line ends became CRLF, or that a formatter spread out, is written again without growing', () => {
  const map = mapOf([card('a'), card('b', 'a')]), text = page(map);
  const crlf = text.replace(/\n/g, '\r\n'), again = writeMapContent(crlf, map, () => true); assert.equal(again, crlf);
  const mixed = crlf.replace(/```agent-map\r\n[\s\S]*?\r\n```/, block => block.replace(/\r\n/g, '\n')); assert.equal(writeMapContent(mixed, map, () => true), crlf);
  let spread = text;
  for (let i = 0; i < 3; i++) {
    spread = spread.replace(/([^\n])\n(```agent-map)/g, '$1\n\n$2').replace(/\n```\n(?=%%)/g, '\n```\n\n').replace(/(<!-- .*? -->)\n(?=[^\n])/g, '$1\n\n').replace(/([^\n])\n(<!-- )/g, '$1\n\n$2');
    const next = writeMapContent(spread, map, () => true);
    assert.equal(count(next, '%%\n'), 4, `${i}`); assert.equal(count(next, 'contents:start'), 1); assert.deepEqual(list(next), list(text)); assert.equal(readCardData(next).state, 'whole');
    assert.ok(next.length < text.length + 40, `${next.length} ${text.length}`); spread = next;
  }
  for (const [cut, what] of [[/%%\n(?=```agent-map\n)/, 'opening'], [/\n%%\n(?=\n%%\n```agent-map-cards)/, 'closing']]) {
    const next = writeMapContent(text.replace(cut, '\n'), map, () => true); assert.equal(count(next, '%%\n'), 4, what);
  }
});

test('the names in the properties: notes, empty lines and quotes of the user stay, and nothing else in there changes', () => {
  const map = mapOf([card('a')]), first = page(map), renamed = { ...map, title: '開店: 一' }, { parseYaml } = obsidian;
  for (const own of ['aliases:\n- 我的\n\n- 咖啡廳', 'aliases:\n  - "我的" # 註\n\n  - \'咖啡廳\' # 圖名\n# 頂格的註\ntags: [x]', 'aliases:\n# 註\n- 我的', 'aliases: 我的 # 註', 'aliases:\n  - 咖啡廳\n  - 我的']) {
    const text = writeMapContent(first.replace('aliases:\n  - 咖啡廳', own), renamed, () => true), front = /^---\n([\s\S]*?)\n---/.exec(text)[1], names = parseYaml(front).aliases;
    assert.deepEqual([...names].sort(), ['我的', '開店: 一'].sort(), own + '\n→\n' + front);
    for (const note of own.match(/#.*/g) ?? []) assert.ok(front.includes(note), `${note} in\n${front}`);
    if (own.includes('tags')) assert.match(front, /\ntags: \[x\]$/);
  }
});

async function setup() {
  const { app, contents, files } = fixture('zh-TW');
  const repo = new Repository(app, { ...DEFAULT_SETTINGS, language: 'zh-TW' });
  repo.cards.start();
  const path = await repo.createMap('圖');
  contents.set(path, withCardBlock(contents.get(path))); repo.cards.touch(path);
  const add = async (title, parentId = null) => {
    const doc = await repo.readMap(path), node = await repo.createNote(title, 'm', doc, path, 'workspace');
    await repo.updateMap(path, map => { map.nodes.push({ ...node, parentId }); });
    await repo.rebuildDerivedData({ roots: [], mapIds: [doc.id] });
    return { ...node, parentId };
  };
  return { app, contents, files, repo, path, add };
}
const PROGRAM = /^(?:status|model|model-source|preview-initialized|updated|title|topic-id|agent-map-references):/m;

test('a new card\'s note is clean at once and says nothing of its place; adding one below it changes the map file only', async () => {
  const s = await setup(), top = await s.add('上'), was = new Map(s.contents);
  assert.doesNotMatch(s.contents.get(top.path), PROGRAM); assert.doesNotMatch(s.contents.get(top.path), /Reference Links|references:start/);
  assert.equal((await s.repo.readNote(top.path)).status, 'idea');
  const below = await s.add('下', top.id);
  assert.deepEqual([...s.contents].filter(([path, text]) => was.get(path) !== text).map(([path]) => path).sort(), [s.path, below.path].sort());
  assert.equal(list(s.contents.get(s.path)).length, 2);
  assert.doesNotMatch(s.contents.get(below.path), PROGRAM);
});

test('a line drawn between two cards stands in both notes, and nothing else does', async () => {
  const s = await setup(), a = await s.add('甲'), b = await s.add('乙', a.id);
  await s.repo.updateMap(s.path, map => { map.topicRelations = [{ kind: 'supports', from: a.id, to: b.id }]; });
  await s.repo.rebuildDerivedData();
  const lines = path => s.contents.get(path).split('references:start -->')[1]?.split('\n').filter(line => line.startsWith('- '));
  assert.equal(lines(a.path).length, 1); assert.match(lines(a.path)[0], /乙\]\]$/); assert.match(lines(b.path)[0], /甲\]\]$/);
  await s.repo.updateMap(s.path, map => { delete map.topicRelations; }); await s.repo.rebuildDerivedData();
  for (const { path } of [a, b]) assert.doesNotMatch(s.contents.get(path), /Reference Links/);
});

test('a note that still has the old lines is not written for them alone; its next write takes them out and leaves the user\'s words', async () => {
  const s = await setup(), a = await s.add('甲'), b = await s.add('乙', a.id);
  const old = `${s.contents.get(b.path).trimEnd()}\n\n<!-- visual-agent-map:references:start -->\n## Reference Links\n\n- 所屬主題：[[M/Map|圖]]\n- 所屬心智圖：[[M/Map]]\n- 母議題：[[M/甲]]\n- 子議題：無\n<!-- visual-agent-map:references:end -->\n\n他寫在後面的字。\n`;
  s.contents.set(b.path, old); s.repo.cards.touch(b.path);
  await s.repo.rebuildDerivedData();
  assert.equal(s.contents.get(b.path), old);
  await s.repo.updateNote(b.path, { summary: '新的摘要' });
  assert.doesNotMatch(s.contents.get(b.path), /母議題|所屬|Reference Links/); assert.match(s.contents.get(b.path), /他寫在後面的字。/);
});

test('a card renamed: Obsidian\'s late update of a link, at the place it had before, does no harm to the map or the user\'s words', async () => {
  const s = await setup(), a = await s.add('甲'); await s.add('乙', a.id); await s.repo.updateNote(a.path, { status: 'completed' });
  const own = `[[${a.path.replace('.md', '')}]]`, end = '這一句在最後面。';
  s.contents.set(s.path, `${s.contents.get(s.path)}\n我的連結 ${own}${end}\n`); s.repo.cards.touch(s.path);
  await s.repo.updateViewport(s.path, { x: 1, y: 1, zoom: 1 });
  const before = s.contents.get(s.path), at = before.lastIndexOf(own), to = a.path.replace('甲', '很長很長的新名字'.repeat(3));
  await s.app.vault.rename(s.files.get(a.path), to);
  await s.repo.updateMap(s.path, map => { map.nodes[0].path = to; });
  const good = s.contents.get(s.path), now = `[[${to.replace('.md', '')}]]`;
  const stale = good.slice(0, at) + now + good.slice(at + own.length);
  assert.throws(() => assert.equal(readCardData(stale).state + count(stale, own), 'whole0'), 'the late update cuts into the program\'s part');
  s.contents.set(s.path, stale); s.repo.cards.touch(s.path);
  const logged = []; s.repo.renameWatch.log = line => logged.push(line);
  await s.repo.updateMap(s.path, map => { map.viewport.x = 5; });
  const text = s.contents.get(s.path), map = parseMap(text);
  assert.equal(logged.length, 1); assert.equal(map.viewport.x, 5); assert.equal(map.nodes[0].path, to);
  assert.equal(text.replace(/"x": \d+/g, ''), good.replace(own, now).replace(/"x": \d+/g, ''));
  assert.equal((await s.repo.readNote(to)).status, 'completed');
});

test('a map whose data is damaged, or was given back before the notes came: no note is written for it', async () => {
  const s = await setup(), a = await s.add('甲'); await s.add('乙', a.id); await s.repo.updateNote(a.path, { status: 'completed' });
  const good = s.contents.get(s.path), notes = () => [...s.contents].filter(([path]) => path !== s.path), was = notes();
  s.contents.set(s.path, good.replace(/^\{"id".*$/m, line => line.slice(0, 40))); s.repo.cards.touch(s.path);
  await s.repo.rebuildDerivedData(); assert.deepEqual(notes(), was, 'damaged');
  s.contents.set(s.path, good.slice(0, good.indexOf('%%\n```agent-map-cards')).replace('---\n', '---\nagent-map-cards-back: 1\n')); s.repo.cards.touch(s.path);
  await s.repo.rebuildDerivedData(); assert.deepEqual(notes(), was, 'given back');
});

test('the user\'s comments and quotes in a note\'s properties are no reason to write it', async () => {
  const s = await setup(), a = await s.add('甲');
  const own = s.contents.get(a.path).replace('---\n', '---\n# 我的註解\nmine: "引號"\n'); s.contents.set(a.path, own); s.repo.cards.touch(a.path);
  await s.add('乙', a.id); assert.equal(s.contents.get(a.path), own);
});

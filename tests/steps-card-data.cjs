// The program's own properties move from a card's note to its map file and back (core/card-data.ts, core/card-props.ts): nothing of the user's
// changes on the way, and every property VAM writes has a place.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load, obsidian, root } = require('./support.cjs');
const data = load('core/card-data.ts', { obsidian });
const props = load('core/card-props.ts', { obsidian });
const plain = value => JSON.parse(JSON.stringify(value));

const NOTE = ['---', '# his own comment', 'agent-map-node: true', 'node-id: n1', 'topic-id: m1', "agent-map-id: 'm1'", 'title: 租金', 'tags: [a,  b]', '', 'summary: "他的摘要"',
  'status: completed', 'aligned-to:', '  - "x:1"', '', '  - "y:2"', '# between', 'detail-ai-hash: v2:0123456789abcd', 'updated: 2026-12-27T01:02:03.004Z', 'agent-map-references:', '- 母議題：[[A]]', 'mine: |', '  status: not a property', '---', '# 租金', '', 'body', ''].join('\n');

test('only the lines of the program leave the note, and they come back as they were', () => {
  const { note, props: kept } = data.splitNote(NOTE);
  assert.equal(note, ['---', '# his own comment', 'agent-map-node: true', 'node-id: n1', "agent-map-id: 'm1'", 'tags: [a,  b]', '', 'summary: "他的摘要"', '# between', 'mine: |', '  status: not a property', '---', '# 租金', '', 'body', ''].join('\n'));
  assert.deepEqual(plain(kept), { status: ' completed', 'aligned-to': '\n  - "x:1"\n\n  - "y:2"', 'detail-ai-hash': ' v2:0123456789abcd' });
  const joined = data.joinNote(note, kept), again = data.splitNote(joined);
  assert.deepEqual(plain(again), plain({ note, props: kept }));
  assert.equal(data.joinNote(again.note, again.props), joined, 'the same text every time');
});

test('a property of the user in any language, or with a space in its name, stays in the note behind one of the program, whatever its value looks like', () => {
  const own = ['標籤:\n  - 房租', '關鍵 字:\n- a\n- b', 'Related notes:\n  - "[[A]]"', '說明: |\n  第一行\n\n  status: 第二行', '2024:\n  - x', '"a \\" b":\n  - c', "'他''s': [a,\n  b]", '? 奇怪的\n: - y', "'it''s: x':\n  - 1", '"a\\\\b: \\"c\\"": 1', '作者: 王'];
  for (const before of ['agent-map-references:\n  - "母議題：[[A]]"', 'updated: 2026-12-27T01:02:03.004Z', 'topic-id: m', 'status: completed', 'research-overview: >-\n  一\n  二']) for (const mine of own) {
    const text = `---\nagent-map-node: true\nagent-map-id: m\n${before}\n${mine}\n---\n# T\n`, { note, props: kept } = data.splitNote(text);
    assert.equal(note, `---\nagent-map-node: true\nagent-map-id: m\n${mine}\n---\n# T\n`); assert.ok(!JSON.stringify(kept).includes(mine.slice(0, 3)));
    // Written anew by a program: the user's stays as they wrote it, once.
    const fm = load('core/repository-frontmatter.ts', { obsidian }).frontmatter(note), next = `---\n${obsidian.stringifyYaml({ ...fm, title: 'T' })}---\n# T\n`;
    assert.equal(data.keepingProperties(note, next), note.replace(/\n---\n#/, '\ntitle: T\n---\n#'));
  }
});

test('what is not of VAM stays: other values under names others use too, the hand-written marks, a title that is nowhere else', () => {
  const stays = (lines, body = '# T\n') => { const text = `---\nagent-map-node: true\nagent-map-id: m\n${lines}\n---\n${body}`; assert.equal(data.splitNote(text).note, text, lines); };
  stays('status: done'); stays('updated: 2026-12-27'); stays('title: Another'); stays('title: T', 'no heading\n'); stays('model: Tesla'); stays('topic-id: other');
  stays('summary-text-hash: manual'); stays('preview-auto-hash: manual');
  stays('status: completed\nai-card: true'); stays('status: completed\nliving-node-ownership: x'); stays('status: completed\nbroken: [');
  const no = '---\nstatus: completed\n---\n# T\n'; assert.equal(data.splitNote(no).note, no, 'no card');
});

test('what the note says itself wins over what the map keeps', () => {
  const note = '---\nagent-map-node: true\nstatus: completed\n---\n# T\n';
  assert.equal(data.joinNote(note, { status: ' idea', 'research-overview': ' true' }), '---\nagent-map-node: true\nstatus: completed\nresearch-overview: true\n---\n# T\n');
});

test('the user\'s own status or model stands in the note, VAM reads its own beside it, and a write puts the user\'s back at its place', () => {
  const note = '---\nagent-map-node: true\nstatus: done\ntags: [a]\nmodel: Tesla\nmine: |\n  x\n---\n# T\n';
  const kept = { status: ' completed', model: ' gpt', 'model-source': ' card', 'last-error': ' e' }, eol = text => text.replace(/\n/g, '\r\n');
  for (const [text, own] of [[note, plain], [eol(note), plain]]) {
    const read = data.readNoteText(text, kept), front = plain(obsidian.parseYaml(read.split(/^---\r?$/m)[1].replace(/\r/g, '')));
    assert.equal(front.status, 'completed'); assert.equal(front.model, 'gpt'); assert.deepEqual(front.tags, ['a']);
    assert.deepEqual(own(data.splitNote(read)), { note: text, props: kept }); assert.equal(data.settledNote(read), read);
    // VAM changes its own; the user's is not touched.
    assert.deepEqual(own(data.splitNote(read.replace('status: completed', 'status: error'))), { note: text, props: { ...kept, status: ' error' } });
  }
  assert.equal(data.splitNote(data.readNoteText(note, {})).note, note);
  assert.match(data.readNoteText(note, {}), /^model: Tesla$/m, 'nothing of VAM to stand beside it');
});

const MAP = '---\nvisual-agent-map: true\n---\n# M\n\n```agent-map\n{"version": 1}\n```\n';
test('a write to the map file changes the named properties of the named cards and no other byte', () => {
  assert.equal(data.readCardData(MAP).state, 'none');
  assert.equal(data.writeCardData(MAP, new Map([['a', { status: ' idea' }]])), MAP, 'a map that does not keep its data gets none');
  let map = data.withCardBlock(MAP);
  assert.equal(data.withCardBlock(map), map);
  assert.ok(map.startsWith(MAP.trimEnd()));
  assert.equal(data.readCardData(map).state, 'whole');
  const odd = ' "100%%% `]]| \\n```"';
  map = data.writeCardData(map, new Map([['a', { status: ' idea', 'last-error': odd }], ['b', { status: ' error' }]]));
  assert.equal(map.split('%%').length, 3, 'the comment is not ended early');
  const lineB = map.split('\n').find(line => line.includes('"b"'));
  map = data.writeCardData(map, new Map([['a', { status: null, model: ' x' }]]));
  assert.deepEqual(plain(data.readCardData(map).cards.get('a')), { 'last-error': odd, model: ' x' });
  assert.ok(map.includes(`\n${lineB}\n`));
  map = data.writeCardData(map, new Map([['a', { 'last-error': null, model: null }], ['b', { status: null }]]));
  assert.equal(map, data.withCardBlock(MAP), 'a card without data has no line');
});

test('a block that is cut off or mixed up is known as damaged, its good lines are read, and nothing is written into it', () => {
  const map = data.writeCardData(data.withCardBlock(MAP), new Map([['a', { status: ' idea' }], ['b', { status: ' error' }]]));
  const cut = map.slice(0, map.indexOf('"b"') + 8), mixed = map.replace('{"id":"b"', '<<<<<<< {"id":"b"');
  for (const text of [cut, mixed]) {
    const read = data.readCardData(text);
    assert.equal(read.state, 'damaged'); assert.deepEqual([...read.cards.keys()], ['a']);
    assert.equal(data.writeCardData(text, new Map([['a', { status: null }]])), text);
  }
});

test('1,000 made-up notes: the same text back, with CRLF and with a byte order mark', () => {
  let seed = 7; const pick = n => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const lines = [...props.MOVED_PROPS.map(key => `${key}: ${key === 'status' ? 'completed' : key === 'aligned-to' ? '\n  - "a:b"\n  - "c:d"' : '"v1:00"'}`), 'plain-hash-kid: "v1:1"', 'tags:\n- a\n- b', '# note', '', 'status-of-mine: x', "'quoted': 1", 'long: >-\n  one\n\n  two', 'summary: "s"', 'updated: soon', 'empty:'];
  for (let i = 0; i < 1000; i++) {
    const some = lines.map(line => [pick(1000), line]).filter(([n]) => n % 3).sort((a, b) => a[0] - b[0]).map(([, line]) => line);
    let text = `---\nagent-map-node: true\nagent-map-id: m\n${some.join('\n')}\n---\n# T\n\nbody ${i}\n`;
    if (pick(3) === 0) text = text.replace(/\n/g, '\r\n');
    if (pick(5) === 0) text = `\uFEFF${text}`;
    const { note, props: kept } = data.splitNote(text), joined = data.joinNote(note, kept);
    assert.equal(joined.length, text.length, text); assert.deepEqual(joined.split(/\r?\n/).sort(), text.split(/\r?\n/).sort());
    assert.deepEqual(plain(obsidian.parseYaml(joined.split(/^---\r?$/m)[1].replace(/\r/g, ''))), plain(obsidian.parseYaml(text.split(/^---\r?$/m)[1].replace(/\r/g, ''))));
    const again = data.splitNote(joined); assert.equal(again.note, note); assert.equal(data.joinNote(again.note, again.props), joined);
  }
});

test('every property VAM reads or writes on a card has a place', () => {
  const known = new Set([...props.KEPT_PROPS, ...props.MOVED_PROPS, ...props.DROPPED_PROPS]);
  // Not on a card's note: the map file's own, words of other lists, and the marks of old AI cards (see isLegacyAiProps).
  const other = new Set(['visual-agent-map', 'agent-map-cards-back', 'agent-map-parent-links', 'map-sources', 'ai-card', 'ai-update-mode', 'aliases', 'tags', 'cssclass']);
  const missing = new Set();
  const walk = dir => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(item => ['node_modules', 'tests', 'scripts'].includes(item.name) || item.name.startsWith('.') ? [] : item.isDirectory() ? walk(path.join(dir, item.name)) : item.name.endsWith('.ts') ? [path.join(dir, item.name)] : []);
  for (const file of walk('.')) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    // Names in a constant, the keys handed over in a list, and the ones put together (`plain-hash-${tab}`).
    const front = /\b(?:fm|frontmatter|setFrontmatterKeys)\b/.test(text);
    if (front) for (const [, key] of text.matchAll(/\b[A-Z_]*(?:KEY|PROP)\s*(?::\s*\w+)?=\s*"([a-z]+(?:-[a-z]+)+)"/g)) if (!known.has(key) && !other.has(key)) missing.add(`${key} (${file})`);
    for (const [call] of text.matchAll(/setFrontmatterKeys\([^;]*;/g)) for (const [, key] of call.matchAll(/(?:^|[{,\[])\s*"([a-z][a-z-]*)"\]?\s*:/g)) if (!known.has(key) && !other.has(key)) missing.add(`${key} (${file})`);
    if (front) for (const [, key] of text.matchAll(/(?:\w+: |\bfm\[)`([a-z]+(?:-[a-z]+)*-)\$\{/g)) if (!key.startsWith('plain-') && key !== 'book-') missing.add(`${key} (${file})`);
    for (const [, key] of text.matchAll(/\b(?:fm|frontmatter|front|metadata|properties)\??\.?\["([a-z][a-z-]*)"\]/g)) if (!known.has(key) && !other.has(key) && !/^(?:living-node-|ai-run-|plain-)/.test(key)) missing.add(`${key} (${file})`);
  }
  assert.deepEqual([...missing], [], 'say in core/card-props.ts where it belongs');
});

// A card's note read past the store lacks what its map keeps of it, and written past it loses that. So a note is read and written through
// `repo.app` (or the scope of a transaction) or `cardVault(app)`; what goes to the plain vault stands here with the reason why it may.
const PLAIN = {
  'core/guarded-vault.ts': 'the guard stands under the store',
  'core/read-ahead.ts': 'the repository hands over its own app, the store asks for its maps',
  'core/moved-paths.ts': 'the repository hands over its own app.vault, which goes through the store',
  'core/link-index.ts': 'links, and properties that stay in the note',
  'experiences/live-figure/register.ts': 'the code file of a figure, which is no note',
  'experiences/markdown-context/annotations/controller.ts': 'places in the text of the file that is open',
  'experiences/markdown-context/image-translate-action.ts': 'places in the text of the file that is open',
  'experiences/note-export/session.ts': 'exported notes, which are no cards',
  'experiences/note-export/undo.ts': 'exported notes, which are no cards',
  'experiences/sharing/share-exporter.ts': 'an embedded note that is no card',
  'experiences/visual-map/book-bar.ts': 'the note with the open issues of a book',
  'experiences/visual-map/book-chapter-jobs.ts': 'a map file',
  'experiences/visual-map/book-note-view.ts': 'places in the text of the open editor',
  'experiences/visual-map/book-open-issues-file.ts': 'the note with the open issues of a book',
  'experiences/visual-map/cited-notice.ts': 'a map file',
  'experiences/visual-map/map-rescue.ts': 'a map file, byte for byte',
  'experiences/visual-map/node-details-sidebar.ts': 'line numbers in the file',
  'experiences/visual-map/note-backup-move.ts': 'an attachment list or a canvas',
  'experiences/visual-map/note-check-plain.ts': 'a note that is no card',
  'experiences/visual-map/note-style-host.ts': 'the file of a note style',
  'experiences/visual-map/open-issues-vault.ts': 'the note with the open issues of a book',
  'experiences/visual-map/plain-language-run.ts': 'the vault of the note record, which is cardVault',
  'experiences/visual-map/plain-texts.ts': 'its caller hands over cardVault',
  'experiences/visual-map/picture-tones.ts': 'its host hands over cardVault',
  'experiences/visual-map/plain-view.ts': 'its host hands over cardVault',
  'experiences/visual-map/math-repair.ts': 'its caller hands over cardVault',
  'experiences/visual-map/session/map-file.ts': 'a map file, byte for byte',
  'experiences/visual-map/topic-chat-record-writer.ts': 'the record of a chat',
  'experiences/visual-map/unused-pictures.ts': 'which pictures a text names',
  'main.ts': 'what an open tab holds against its file, and the key of a cover'
};
test('no new place reads or writes the note of a card past the store', () => {
  const listed = new Set(Object.keys(PLAIN)), open = [];
  const files = require('node:child_process').execFileSync('git', ['ls-files', '*.ts'], { cwd: root, encoding: 'utf8' }).trim().split('\n');
  for (const file of files) {
    if (/^(?:tests|scripts)\/|\.d\.ts$|\.generated\.ts$|^repository\.ts$|^core\/(?:repository-|card-store)/.test(file)) continue;
    const text = fs.readFileSync(path.join(root, file), 'utf8').replace(/^\s*(?:\/\/|\*|\/\*).*$/gm, '');
    const plainOnes = [...text.matchAll(/([\w.()?!]*)\bvault\s*\.\s*(?:adapter\s*\.\s*)?(?:read|cachedRead|process|modify)\(/g)]
      .filter(([, from]) => !/(?:\brepo|\bscoped|\bs)\.app\.$/.test(from) && !(from === '' && text.includes('cardVault(')));
    if (plainOnes.length && !listed.delete(file)) open.push(`${file}: ${plainOnes[0][0]}`);
  }
  assert.deepEqual(open, [], 'read and write a card through repo.app or cardVault(app), or say in PLAIN why the plain vault is right');
  assert.deepEqual([...listed], [], 'these no longer do: take them off the list');
});

// The index of Obsidian has a note as its file is: what the map keeps is not in it.
const INDEXED = {
  'experiences/note-export/cards.ts': 'without `updated` the time of the file is taken',
  'experiences/visual-map/note-backup.ts': 'without `topic-id` it takes `agent-map-id`',
  'repository.ts': '`topic-id` is taken from a whole note further down'
};
test('no property that the map keeps is read from the index of Obsidian', () => {
  const listed = new Set(Object.keys(INDEXED)), open = [];
  const files = require('node:child_process').execFileSync('git', ['ls-files', '*.ts'], { cwd: root, encoding: 'utf8' }).trim().split('\n');
  const names = [...props.MOVED_PROPS, ...props.DROPPED_PROPS].filter(name => name !== 'title');
  for (const file of files) {
    if (/^(?:tests|scripts)\/|\.d\.ts$|\.generated\.ts$|^core\/card-/.test(file)) continue;
    const text = fs.readFileSync(path.join(root, file), 'utf8').replace(/^\s*(?:\/\/|\*|\/\*).*$/gm, '');
    // The property is asked for within a few lines of the index.
    const found = [...text.matchAll(/get(?:File)?Cache\(/g)].flatMap(({ index }) => names.filter(name => new RegExp(`\\.${name}\\b|"${name}"`).test(text.slice(index, index + 500))));
    if (found.length && !listed.delete(file)) open.push(`${file}: ${found[0]}`);
  }
  assert.deepEqual(open, [], 'ask cardProperties (core/card-vault.ts), or say in INDEXED why the index is right');
  assert.deepEqual([...listed], [], 'these no longer do: take them off the list');
});

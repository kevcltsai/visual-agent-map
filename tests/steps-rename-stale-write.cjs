// A source rename with Obsidian's "update links" prompt (Just once): Obsidian applies its link replacements later, at
// offsets it took before VAM rewrote the referencing note. VAM rewrites at once (as for every rename) and remembers what
// it wrote; a later modify that is exactly such a stale-position link update and breaks the note is put back to VAM's text.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture, DEFAULT_SETTINGS, obsidian } = require('./support.cjs');

const quiet = { ...obsidian, Notice: class { setMessage() {} hide() {} } };
const { default: Plugin } = load('main.ts', { obsidian: quiet });
const { followRenamedLinks, isStaleLinkWrite, linkSpans, structureIsHealthy, markersLost } = load('core/rename-repair.ts');

const REGION = ['<!-- vam-living-node:begin v1 -->', 'living text', '<!-- vam-living-node:end v1 -->'].join('\n');

async function harness({ alwaysUpdate = false, living = true } = {}) {
  const { app, repo, contents, files } = fixture('en', { linkIndex: true });
  repo.settings = { ...DEFAULT_SETTINGS, language: 'en', cliModel: 'cur-model' };
  app.vault.getConfig = key => (key === 'alwaysUpdateLinks' ? alwaysUpdate : undefined);
  app.workspace = { getLeavesOfType: () => [], requestSaveLayout() {} };
  const plugin = new Plugin();
  const lines = [];
  Object.assign(plugin, { app, repo, settings: repo.settings, registerEvent: () => {}, logs: { appendLog: (...args) => lines.push(args.join(' ')) }, saveData: async () => {} });
  plugin.scheduleExternalReconciliation = () => {};
  plugin.rebuildDerivedData = async () => {};
  plugin.views = () => [];
  await app.vault.createFolder('Sources');
  for (const name of ['Src0', 'Src2']) await app.vault.create(`Sources/${name}.md`, 'source text');
  const mapPath = await repo.createMap('M');
  const doc = await repo.readMap(mapPath);
  const note = await repo.createNote('Alpha', 'model-a', doc, mapPath, 'workspace');
  doc.nodes.push(note);
  await repo.saveMap(mapPath, doc);
  await repo.updateNote(note.path, { sourcePaths: ['Sources/Src0.md'] });
  // Quoted scalars (the shape VAM's own writers leave); VAM's rewrite of the changed keys drops them and shrinks the text.
  const shape = raw => {
    let text = raw.replace(/^title: .*$/m, 'title: "Alpha"').replace(/^updated: .*$/m, 'updated: "2020-01-01T00:00:00.000Z"');
    text = text.replace(/^(\s+- )(Sources\/Src\d\.md)$/gm, '$1"$2"');
    return living ? `${text.replace(/\n+$/, '')}\n\n${REGION}\n` : text;
  };
  contents.set(note.path, shape(contents.get(note.path)));
  const addCard = async (title, source) => {
    const other = await repo.createNote(title, 'model-a', doc, mapPath, 'workspace');
    doc.nodes.push(other);
    await repo.saveMap(mapPath, doc);
    await repo.updateNote(other.path, { sourcePaths: [source] });
    contents.set(other.path, shape(contents.get(other.path)).replace('title: "Alpha"', `title: "${title}"`));
    return other;
  };
  return { app, repo, contents, files, plugin, note, lines, addCard };
}

/** What Obsidian collects when the rename starts: the spans of the links to the old file, in the note as it is then. */
function obsidianUpdater(h, oldLink, newLink, path = h.note.path) {
  const before = h.contents.get(path);
  const spans = [...before.matchAll(new RegExp(oldLink.replace(/[[\]/]/g, '\\$&'), 'g'))].map(m => [m.index, m.index + m[0].length]);
  assert.ok(spans.length > 0, 'the card links to the renamed file');
  return () => h.app.vault.process(h.files.get(path), current => {
    let out = current;
    for (const [start, end] of [...spans].reverse()) out = out.slice(0, start) + newLink + out.slice(end);
    return out;
  });
}
async function rename(h, from, to) {
  const file = h.files.get(from);
  await h.app.vault.rename(file, to);
  await h.plugin.applyRenames([{ pair: [from, to], file, external: true }]);
}
const modified = (h, path = h.note.path) => h.repo.renameWatch.check(path, line => h.lines.push(line));
function assertIntact(text, living = true) {
  for (const mark of ['references:start -->', 'references:end -->']) assert.ok(text.includes(mark), `${mark}\n${text}`);
  if (living) for (const mark of ['vam-living-node:begin v1 -->', 'vam-living-node:end v1 -->', 'living text']) assert.ok(text.includes(mark), `${mark}\n${text}`);
  assert.match(text, /^title: "Alpha"$/m, 'quoted frontmatter of untouched keys keeps its quotes');
}

test('Just once on a Living Node card: the stale-position update is put back, markers and references intact', async () => {
  const h = await harness();
  const stale = obsidianUpdater(h, '[[Sources/Src0]]', '[[S1]]');
  await rename(h, 'Sources/Src0.md', 'Sources/S1.md');
  const vam = h.contents.get(h.note.path);
  assert.ok(!vam.includes('Sources/Src0'), 'VAM already followed the rename');
  await stale();
  assert.equal(markersLost(vam, h.contents.get(h.note.path)), true, 'precondition: the stale write damaged the card');
  await modified(h);
  assert.equal(h.contents.get(h.note.path), vam);
  assertIntact(h.contents.get(h.note.path));
  assert.match(h.contents.get(h.note.path), /\[\[Sources\/S1\]\]/);
  assert.match(h.contents.get(h.note.path), /Sources\/S1\.md/);
  assert.ok(h.lines.some(line => line.includes('rename_stale_link_write_repaired')));
});

test('Just once on an ordinary card with quoted frontmatter is put back too', async () => {
  const h = await harness({ living: false });
  const stale = obsidianUpdater(h, '[[Sources/Src0]]', '[[S1]]');
  await rename(h, 'Sources/Src0.md', 'Sources/S1.md');
  const vam = h.contents.get(h.note.path);
  await stale();
  await modified(h);
  assert.equal(h.contents.get(h.note.path), vam);
  assertIntact(vam, false);
});

test('two cards, each hit by its own stale write: both are put back', async () => {
  const h = await harness();
  const other = await h.addCard('Beta', 'Sources/Src2.md');
  const staleA = obsidianUpdater(h, '[[Sources/Src0]]', '[[S1]]');
  const staleB = obsidianUpdater(h, '[[Sources/Src2]]', '[[S3]]', other.path);
  const fileA = h.files.get('Sources/Src0.md'),
    fileB = h.files.get('Sources/Src2.md');
  await h.app.vault.rename(fileA, 'Sources/S1.md');
  await h.app.vault.rename(fileB, 'Sources/S3.md');
  await h.plugin.applyRenames([
    { pair: ['Sources/Src0.md', 'Sources/S1.md'], file: fileA, external: true },
    { pair: ['Sources/Src2.md', 'Sources/S3.md'], file: fileB, external: true }
  ]);
  const vamA = h.contents.get(h.note.path),
    vamB = h.contents.get(other.path);
  await staleA();
  await staleB();
  await modified(h);
  await modified(h, other.path);
  assert.equal(h.contents.get(h.note.path), vamA);
  assert.equal(h.contents.get(other.path), vamB);
});

test('a user edit before the stale write ends the watch: nothing is repaired (documented residual)', async () => {
  const h = await harness();
  const stale = obsidianUpdater(h, '[[Sources/Src0]]', '[[S1]]');
  await rename(h, 'Sources/Src0.md', 'Sources/S1.md');
  h.contents.set(h.note.path, `${h.contents.get(h.note.path)}\nmy own words\n`);
  await modified(h);
  assert.equal(h.repo.renameWatch.watching(h.note.path), false);
  await stale();
  const damaged = h.contents.get(h.note.path);
  await modified(h);
  assert.equal(h.contents.get(h.note.path), damaged);
});

test('a write that is not exactly a link replacement is never touched', async () => {
  const h = await harness();
  await rename(h, 'Sources/Src0.md', 'Sources/S1.md');
  const vam = h.contents.get(h.note.path);
  const typed = vam.replace('living text', 'living [[Elsewhere]] text');
  h.contents.set(h.note.path, typed);
  await modified(h);
  assert.equal(h.contents.get(h.note.path), typed);
  const pair = [['Sources/Src0.md', 'Sources/S1.md']];
  assert.equal(isStaleLinkWrite('a [[X]] b', 'a [[Other]] b', pair, [[2, 7]]), false);
  assert.equal(isStaleLinkWrite('a XXXX b', 'a [[S1]] b', pair, [[2, 6]]), true);
  assert.equal(isStaleLinkWrite('a XXXX b', 'a [[S1]] b', pair, [[3, 6]]), false, 'a span that is not a recorded one');
  assert.equal(structureIsHealthy('<!-- visual-agent-map:references:start -->'), false);
});

test('Do not update: nothing waits, a Run Card commit right after the rename succeeds', async () => {
  const h = await harness();
  await rename(h, 'Sources/Src0.md', 'Sources/S1.md');
  const read = h.contents.get(h.note.path);
  const outcome = await h.repo.updateNoteGuarded(h.note.path, { summary: 'new summary' }, { expectedContent: read });
  assert.equal(outcome, 'written');
  assert.match(h.contents.get(h.note.path), /Sources\/S1\.md/);
});

test('Always update: Obsidian wrote first, VAM rewrites on the fresh content; the watch it starts has nothing to repair', async () => {
  const h = await harness({ alwaysUpdate: true });
  const stale = obsidianUpdater(h, '[[Sources/Src0]]', '[[S1]]');
  const file = h.files.get('Sources/Src0.md');
  await h.app.vault.rename(file, 'Sources/S1.md');
  await stale();
  await h.plugin.applyRenames([{ pair: ['Sources/Src0.md', 'Sources/S1.md'], file, external: true }]);
  const written = h.contents.get(h.note.path);
  await modified(h);
  assert.equal(h.contents.get(h.note.path), written, 'nothing to repair');
  assertIntact(h.contents.get(h.note.path));
  assert.ok(!h.contents.get(h.note.path).includes('Src0'));
});

test('P31: "Always update" already on from the start: Obsidian\'s stale write after VAM\'s rewrite is still put right', async () => {
  const h = await harness({ alwaysUpdate: true });
  h.repo.obsidianMayUpdateLinks();
  const stale = obsidianUpdater(h, '[[Sources/Src0]]', '[[S1]]');
  await rename(h, 'Sources/Src0.md', 'Sources/S1.md');
  const vam = h.contents.get(h.note.path);
  await stale();
  assert.equal(markersLost(vam, h.contents.get(h.note.path)), true, 'precondition: the stale write damaged the card');
  await modified(h);
  assert.equal(h.contents.get(h.note.path), vam);
  assertIntact(h.contents.get(h.note.path));
});

test('after a repair the user\'s own links to the renamed note follow it too, markers intact', async () => {
  const h = await harness();
  const withLink = h.contents.get(h.note.path).replace('<!-- visual-agent-map:detail:start -->\n', '<!-- visual-agent-map:detail:start -->\nSee [[Sources/Src0|the source]] and [Src](Sources/Src0.md) and [[Src0]].\n');
  assert.notEqual(withLink, h.contents.get(h.note.path), 'the Detail marker is in the fixture');
  h.contents.set(h.note.path, withLink);
  const stale = obsidianUpdater(h, '[[Sources/Src0]]', '[[S1]]');
  await rename(h, 'Sources/Src0.md', 'Sources/S1.md');
  const vam = h.contents.get(h.note.path);
  await stale();
  await modified(h);
  const text = h.contents.get(h.note.path);
  assertIntact(text);
  assert.ok(text.includes('See [[Sources/S1|the source]] and [Src](Sources/S1.md) and [[S1]].'), text);
  assert.equal(text, followRenamedLinks(vam, [['Sources/Src0.md', 'Sources/S1.md']]));
});

test('a user replacing a marker-bearing paragraph with a link to the renamed note is not repaired', async () => {
  const h = await harness();
  await rename(h, 'Sources/Src0.md', 'Sources/S1.md');
  const vam = h.contents.get(h.note.path);
  const region = /<!-- vam-living-node:begin v1 -->[\s\S]*<!-- vam-living-node:end v1 -->/.exec(vam)[0];
  const typed = vam.replace(region, '[[S1]]');
  h.contents.set(h.note.path, typed);
  await modified(h);
  assert.equal(h.contents.get(h.note.path), typed, 'left as the user wrote it');
  assert.equal(h.repo.renameWatch.watching(h.note.path), false);
});

test('a second rename of a watched note keeps the first one watched', async () => {
  const h = await harness();
  const staleFirst = obsidianUpdater(h, '[[Sources/Src0]]', '[[S1]]');
  await rename(h, 'Sources/Src0.md', 'Sources/S1.md');
  const vamFirst = h.contents.get(h.note.path);
  assert.ok(linkSpans(vamFirst, [['Sources/Src2.md', 'Sources/S3.md']]).length === 0);
  h.repo.renameWatch.remember(h.note.path, vamFirst, [['Sources/Src2.md', 'Sources/S3.md']], []);
  await staleFirst();
  await modified(h);
  assert.equal(h.contents.get(h.note.path), vamFirst, 'the first rename is still repaired');
});

test('P2.7-c: a stale write that lands in citation footnotes (no marker lost) is put back too', async () => {
  const h = await harness({ living: false });
  // Citation footnotes as the research writer leaves them: path + display name + id/revision comment.
  const body = ['', 'Claim.[^1] More.[^2]', '', '[^1]: [[Sources/Src0.md|Src0]]%%vam-src:ph-A:e13f2c5d%%', '[^2]: [[Sources/Src2.md|Src2]]%%vam-src:ph-B:ab7b00c6%%', ''].join('\n');
  h.contents.set(h.note.path, h.contents.get(h.note.path).replace('<!-- visual-agent-map:detail:start -->\n', `<!-- visual-agent-map:detail:start -->${body}`));
  // Obsidian collects every link to the old file, in the note as it is when the rename starts.
  const before = h.contents.get(h.note.path);
  const spans = [...before.matchAll(/\[\[Sources\/Src0(?:\.md)?(?:\|[^\]]*)?\]\]/g)].map(m => [m.index, m.index + m[0].length, m[0].includes('|') ? '[[S1|S1]]' : '[[S1]]']).filter(span => span[2].includes('|'));
  assert.equal(spans.length, 1, 'Obsidian updates the cited footnote link');
  const stale = () => h.app.vault.process(h.files.get(h.note.path), current => {
    let out = current;
    for (const [start, end, link] of [...spans].reverse()) out = out.slice(0, start) + link + out.slice(end);
    return out;
  });
  await rename(h, 'Sources/Src0.md', 'Sources/S1.md');
  const vam = h.contents.get(h.note.path);
  await stale();
  const corrupted = h.contents.get(h.note.path);
  assert.equal(markersLost(vam, corrupted), false, 'precondition: markers survive, only the footnote is damaged');
  assert.ok(!corrupted.includes('%%vam-src:ph-A:e13f2c5d%%') || !/^\[\^1\]: \[\[S1/m.test(corrupted), `precondition: footnote damaged\n${corrupted}`);
  await modified(h);
  const repaired = h.contents.get(h.note.path);
  assert.ok(repaired.includes('[^1]: [[Sources/S1.md|Src0]]%%vam-src:ph-A:e13f2c5d%%'), `the footnote keeps id and revision and follows the rename\n${repaired}`);
  assert.equal(repaired, vam.replace('[[Sources/Src0.md|Src0]]', '[[Sources/S1.md|Src0]]'));
  assert.ok(h.lines.some(line => line.includes('rename_stale_link_write_repaired')));
});

test('P2.7-c: a stale replacement that is a link cut by the next one (real note, footnote 3) is put back too', async () => {
  const h = await harness({ living: false });
  const body = ['', '[^1]: [[Sources/Src0.md|Src0]]%%vam-src:ph-A:e13f2c5d%%', '[^2]: [[Sources/Src0.md|Src0]]%%vam-src:pf1:2d654080%%', ''].join('\n');
  h.contents.set(h.note.path, h.contents.get(h.note.path).replace('<!-- visual-agent-map:detail:start -->\n', `<!-- visual-agent-map:detail:start -->${body}`));
  const before = h.contents.get(h.note.path);
  const spans = [...before.matchAll(/\[\[Sources\/Src0\.md\|Src0\]\]/g)].map(m => [m.index, m.index + m[0].length]);
  assert.equal(spans.length, 2);
  // As in the real note: one replaced stretch reads `[[pf1 re[[pf1|pf1 renamed]]`, whose target parses as `pf1 re[[pf1`.
  const links = ['[[Sour[[S1|Src0 renamed]]'];
  const stale = () => h.app.vault.process(h.files.get(h.note.path), current => {
    let out = current;
    spans.slice(1).forEach(([start, end], i) => { out = out.slice(0, start) + links[i] + out.slice(end); });
    return out;
  });
  await rename(h, 'Sources/Src0.md', 'Sources/S1.md');
  const vam = h.contents.get(h.note.path);
  await stale();
  assert.match(h.contents.get(h.note.path), /\[\[Sour\[\[S1\|Src0 renamed\]\]/, 'precondition: the cut-in shape of the real note');
  await modified(h);
  const repaired = h.contents.get(h.note.path);
  assert.equal(repaired, vam.replaceAll('[[Sources/Src0.md|Src0]]', '[[Sources/S1.md|Src0]]'));
  assert.ok(repaired.includes('%%vam-src:ph-A:e13f2c5d%%') && repaired.includes('%%vam-src:pf1:2d654080%%'));
});

// P2.7-c live (7c9ed8aa): Obsidian's update wrote the renamed note's link as `[[old name|new name]]` (target = the old
// bare name), at offsets taken before VAM's rewrite, and the research writer's own source line sits in front of the footnotes.
function liveNote(h) {
  const body = [
    '',
    '### 來源',
    '',
    '來源清單：[^1] Sources/Src0.md；[^2] Sources/Src2.md',
    '[^1]: [[Sources/Src0.md|Src0]]%%vam-src:ph-A:e13f2c5d%%',
    '[^2]: [[Sources/Src2.md|Src2]]%%vam-src:ph-B:ab7b00c6%%',
    ''
  ].join('\n');
  h.contents.set(h.note.path, h.contents.get(h.note.path).replace('<!-- visual-agent-map:detail:start -->\n', `<!-- visual-agent-map:detail:start -->${body}`));
  return h.contents.get(h.note.path);
}
const staleOldNameWrite = (h, before) => {
  const spans = [...before.matchAll(/\[\[Sources\/Src0\.md\|Src0\]\]/g)].map(m => [m.index, m.index + m[0].length]);
  assert.equal(spans.length, 1);
  return () => h.app.vault.process(h.files.get(h.note.path), current => {
    let out = current;
    for (const [start, end] of [...spans].reverse()) out = out.slice(0, start) + '[[Src0|Src0 renamed]]' + out.slice(end);
    return out;
  });
};

test('P2.7-c live: a stale write whose link keeps the old name as target (`[[Src0|Src0 renamed]]`) is put back', async () => {
  const h = await harness({ living: false });
  const stale = staleOldNameWrite(h, liveNote(h));
  await rename(h, 'Sources/Src0.md', 'Sources/Src0 renamed.md');
  const vam = h.contents.get(h.note.path);
  await stale();
  assert.notEqual(h.contents.get(h.note.path), vam, 'precondition: the stale write landed');
  await modified(h);
  const repaired = h.contents.get(h.note.path);
  assert.equal(repaired, vam.replace('[[Sources/Src0.md|Src0]]', '[[Sources/Src0 renamed.md|Src0]]'));
  assert.ok(repaired.includes('%%vam-src:ph-A:e13f2c5d%%') && !repaired.includes('[[Src0|'));
});

test('P2.7-c live: "Always update" chosen in this very dialog (config flips to true) still watches the first rename', async () => {
  const h = await harness({ living: false });
  let always = false;
  h.app.vault.getConfig = key => (key === 'alwaysUpdateLinks' ? always : undefined);
  h.repo.obsidianMayUpdateLinks();
  const stale = staleOldNameWrite(h, liveNote(h));
  always = true; // the click sets the config; Obsidian's write still comes after VAM's rewrite
  await rename(h, 'Sources/Src0.md', 'Sources/Src0 renamed.md');
  const vam = h.contents.get(h.note.path);
  await stale();
  await modified(h);
  assert.equal(h.contents.get(h.note.path), vam.replace('[[Sources/Src0.md|Src0]]', '[[Sources/Src0 renamed.md|Src0]]'));
});

test('P31: a folder rename that moves a card\'s embedded picture is put back when the plugin was turned on after Obsidian started', async () => {
  const h = await harness({ living: false });
  // Turned on while Obsidian runs: the picture already has a cache entry (the fixture answers `{}` for every file).
  await h.app.vault.createBinary('Sources/pic.png', 'PNG');
  assert.notEqual(h.app.metadataCache.getFileCache(h.files.get('Sources/pic.png')), null, 'precondition: the picture is cached');
  const card = h.contents
    .get(h.note.path)
    .replace(/^---\n/, '---\ntopic-cover: "[[Sources/pic.png]]"\n')
    .replace(/^(---\n[\s\S]*?\n---\n)/, '$1\n![[Sources/pic.png]]\n');
  h.contents.set(h.note.path, card);
  const handlers = {};
  h.app.vault.on = (name, handler) => { handlers[name] = handler; return {}; };
  h.plugin.collectUnsynced = () => {};
  h.plugin.registerVaultEvents();
  // What Obsidian collects before its dialog: every link to a moved file, at its offset in the card as it is now.
  const moves = [['[[Sources/Src0]]', '[[Sources moved/Src0]]'], ['![[Sources/pic.png]]', '![[Sources moved/pic.png]]'], ['"[[Sources/pic.png]]"', '"[[Sources moved/pic.png]]"']];
  const spans = moves.flatMap(([old, next]) => [...card.matchAll(new RegExp(old.replace(/[![\]/."]/g, '\\$&'), 'g'))].map(m => [m.index, m.index + old.length, next]));
  assert.equal(spans.length >= 2, true, 'precondition: the card links to a moved note and embeds the moved picture');
  const moved = [...h.files.keys()].filter(path => path.startsWith('Sources/'));
  const files = moved.map(path => h.files.get(path));
  await h.app.fileManager.renameFile(h.files.get('Sources'), 'Sources moved');
  for (const [index, file] of files.entries()) handlers.rename(file, moved[index]);
  for (let i = 0; i < 8; i++) await h.plugin.queue;
  const vam = h.contents.get(h.note.path);
  assert.notEqual(vam, card, 'precondition: VAM rewrote the card for the move');
  // "Just once": Obsidian replaces its stale offsets, from the end of the note backwards.
  await h.app.vault.process(h.files.get(h.note.path), current => {
    let out = current;
    for (const [start, end, next] of [...spans].sort((a, b) => b[0] - a[0])) out = out.slice(0, start) + next + out.slice(end);
    return out;
  });
  assert.equal(markersLost(vam, h.contents.get(h.note.path)) || h.contents.get(h.note.path) !== vam, true, 'precondition: the stale write landed');
  await modified(h);
  const repaired = h.contents.get(h.note.path);
  for (const mark of ['references:start -->', 'references:end -->']) assert.ok(repaired.includes(mark), `${mark}\n${repaired}`);
  assert.ok(repaired.includes('![[Sources moved/pic.png]]'), repaired);
  assert.match(repaired, /^topic-cover: "\[\[Sources moved\/pic\.png\]\]"$/m, 'the cover in the frontmatter follows too');
  assert.ok(!/\[\[Sources\/(?:Src0|pic)/.test(repaired), repaired);
  assert.ok(h.lines.some(line => line.includes('rename_stale_link_write_repaired')), h.lines.join('\n'));
});

test('P31: frontmatter wikilinks follow a rename unless the new path would need escaping in its YAML scalar', () => {
  const note = "---\ntopic-cover: '[[Sources/pic.png]]'\nsource-notes:\n  - Sources/Src0.md\n---\nbody ![[Sources/pic.png]]\n";
  const moved = followRenamedLinks(note, [['Sources/pic.png', 'Moved/pic.png'], ['Sources/Src0.md', 'Moved/Src0.md']]);
  assert.match(moved, /^topic-cover: '\[\[Moved\/pic\.png\]\]'$/m);
  assert.match(moved, /^ {2}- Sources\/Src0\.md$/m, "VAM's plain path list is left to VAM");
  assert.match(moved, /body !\[\[Moved\/pic\.png\]\]/);
  const quoted = followRenamedLinks(note, [['Sources/pic.png', "O'Brien/pic.png"]]);
  assert.match(quoted, /^topic-cover: '\[\[Sources\/pic\.png\]\]'$/m, 'an apostrophe would end the quoted scalar');
});

test('P31: a folder renamed and renamed back within the watch keeps links already at the original place', () => {
  const pairs = [
    ['W/Map.md', 'W2/Map.md'],
    ['W/pic.png', 'W2/pic.png'],
    ['W2/Map.md', 'W/Map.md'],
    ['W2/pic.png', 'W/pic.png']
  ];
  const note = '---\nagent-map-references:\n  - "所屬心智圖：[[W/Map]]"\ntopic-cover: "[[W/pic.png]]"\n---\nbody [[W/Map|W]] ![[W2/pic.png]]\n';
  const followed = followRenamedLinks(note, pairs);
  assert.match(followed, /所屬心智圖：\[\[W\/Map\]\]/, 'a frontmatter link VAM already wrote back stays');
  assert.match(followed, /^topic-cover: "\[\[W\/pic\.png\]\]"$/m);
  assert.match(followed, /body \[\[W\/Map\|W\]\]/, 'a body link at the original place stays');
  assert.match(followed, /!\[\[W\/pic\.png\]\]/, 'a link left at the middle name ends at the final one');
});

test('P31: relative image links (../Attachments/x.webp) are seen, followed and recognised in Obsidian\'s stale write', () => {
  const pairs = [
    ['Topics/A/Notes/journey.md', 'Topics/B/Notes/journey.md'],
    ['Topics/A/Attachments/x.webp', 'Topics/B/Attachments/x.webp']
  ];
  const path = 'Topics/B/Notes/journey.md';
  const vam = 'intro ![shot](../Attachments/x.webp) body\n<!-- visual-agent-map:detail:start -->\ntext\n<!-- visual-agent-map:detail:end -->\n';
  const spans = linkSpans(vam, pairs, path);
  assert.equal(spans.length, 1, 'the relative link is a span Obsidian collects');
  assert.equal(linkSpans(vam, pairs).length, 0, 'without the note path nothing resolves (old behaviour)');
  // Obsidian's stale write: the span at its recorded offset is replaced, here at an offset VAM's rewrite shifted.
  const shifted = [[spans[0][0] + 2, spans[0][1] + 2]];
  const stale = vam.slice(0, shifted[0][0]) + '![shot](../Attachments/x.webp)' + vam.slice(shifted[0][1]);
  assert.equal(isStaleLinkWrite(vam, stale, pairs, shifted, undefined, path), true);
  // Followed: a link written against the old folder ends at the new place, relative to the note.
  const moved = followRenamedLinks('a ![s](../Attachments/x.webp) [[Topics/A/Attachments/x.webp]]\n', pairs, path);
  assert.equal(moved, 'a ![s](../Attachments/x.webp) [[Topics/B/Attachments/x.webp]]\n');
  const other = followRenamedLinks('a ![s](../Attachments/x.webp)\n', [['Pics/x.webp', 'Pics2/x.webp'], ['Topics/A/Notes/journey.md', 'Topics/A/Deep/journey.md'], ['Topics/A/Attachments/x.webp', 'Topics/A/Attachments2/x.webp']], 'Topics/A/Deep/journey.md');
  assert.equal(other, 'a ![s](../Attachments2/x.webp)\n');
});

test('P31: Obsidian\'s stale write followed at once by VAM\'s derived rebuild is put right inside that rebuild', async () => {
  const h = await harness();
  const stale = obsidianUpdater(h, '[[Sources/Src0]]', '[[S1]]');
  await rename(h, 'Sources/Src0.md', 'Sources/S1.md');
  const vam = h.contents.get(h.note.path);
  await stale();
  assert.equal(markersLost(vam, h.contents.get(h.note.path)), true, 'precondition: the stale write damaged the card');
  // The rebuild writes before the watch's own check runs (14 ms apart in the live run of the 617 card).
  await h.repo.rebuildDerivedData('all');
  const whole = text => ['references:start -->', 'references:end -->', 'living text'].every(mark => text.includes(mark)) && structureIsHealthy(text) && !/\[\[Sour\[\[/.test(text);
  assert.ok(whole(h.contents.get(h.note.path)), h.contents.get(h.note.path));
  assert.ok(!markersLost(vam, h.contents.get(h.note.path)), h.contents.get(h.note.path));
  assert.ok(h.lines.some(line => line.includes('rename_stale_link_write_repaired')) || h.repo.renameWatch.watching(h.note.path), h.lines.join('\n'));
  await modified(h);
  assert.ok(whole(h.contents.get(h.note.path)), h.contents.get(h.note.path));
});

test('a file deleted before its check gets its turn: no error, and the watch ends', async () => {
  const h = await harness();
  await rename(h, 'Sources/Src0.md', 'Sources/S1.md');
  assert.equal(h.repo.renameWatch.watching(h.note.path), true, 'precondition: the rename is watched');
  h.contents.delete(h.note.path);
  h.files.delete(h.note.path);
  await modified(h);
  assert.equal(h.repo.renameWatch.watching(h.note.path), false);
  assert.deepEqual(h.lines, []);
});

// The map gets another name while AI works on it (core/moved-paths.ts): 全部研究 goes on at the new place, and every place that
// compares the path of a map is accounted for. The chat's own cases are in tests/suites/map-chat.cjs ("renamed while AI works").
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { root, withMoves, renameMapFolder, fixture, until } = require('./support.cjs');
const { raHarness, goodPlan, notices } = require('./support-research-plan.cjs');

const RENAMED = 'Agent Workspace/Topics/map-renamed';
const rename = (h, to = RENAMED) => renameMapFolder({ ...h, mutate: h.host.mutate }, to);
const FOLDER = 'experiences/visual-map';
const MAP_PATH = String.raw`(?:(?:this\.|[\w$]+(?:\(\))?[?!]?\.)*(?:(?:session|anchor|here|view|from|step|batch|staging|block|snapshot|run|target|saved|state|origin|turn|own|each|other|tab|v|host)(?:\(\))?[?!]?\.)path|this\.path|(?:[\w$]+(?:\(\))?[?!]?\.)*mapPath|anchorPath|currentPath)\b(?!\s*\()`;
const COMPARES = new RegExp(String.raw`\b(?:run|ask|batch|job|task|block|item|entry|anchor|last)[?!]?\.path\s*[!=]==\s*(?:path|mapPath)\b|${MAP_PATH}\s*[!=]==|[!=]==\s*${MAP_PATH}`);
/** The same for the note of a card (`card.path === path`), and for anything else that has a path. */
const COMPARES_CARD = /(?<!typeof [\w$.]*)\.path\s*[!=]==|[!=]==\s*[\w$]+(?:\.[\w$]+)*\.path\b(?!\s*\()/;
/** And for a variable: `this.asking === path`. */
const COMPARES_NAME = /(?<!typeof [\w$.]*)[!=]==\s*(?:path|[\w$]+Path)\b(?!\s*[.?(\[])|(?<!typeof [\w$.]*)\b(?:path|[\w$]+Path)\s*[!=]==(?!\s*(?:null|undefined|""))/;
const sources = folder => fs.readdirSync(path.join(root, folder), { withFileTypes: true }).flatMap(item => item.isDirectory() ? sources(`${folder}/${item.name}`) : /\.ts$/.test(item.name) && !/generated/.test(item.name) ? [`${folder}/${item.name}`] : []);

test('renamed while AI works, u4 every place that compares the path of a map or a card is on the list, with its reason', () => {
  const list = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/rename/path-compares.json'), 'utf8'));
  const found = [], follows = new Set();
  for (const file of sources(FOLDER)) {
    const text = fs.readFileSync(path.join(root, file), 'utf8'), name = file.slice(FOLDER.length + 1);
    if (/\b(?:movedPaths|PathMap|PathSet|presentPath|atPresentPath)\b/.test(text)) follows.add(name);
    for (const line of text.split('\n').map(line => line.trim())) if (!/^(?:\*|\/\/)/.test(line) && (COMPARES.test(line) || COMPARES_CARD.test(line) || COMPARES_NAME.test(line))) found.push(`${name}: ${line}`);
  }
  const listed = list.left.map(item => `${item.file}: ${item.line}`);
  assert.deepEqual(found.filter(item => !listed.includes(item)), [], 'compares the path of a map or a card and is not on the list: use movedPaths.same (core/moved-paths.ts), or add it to tests/fixtures/rename/path-compares.json with the reason why a renamed map must count as another one');
  assert.deepEqual(listed.filter(item => !found.includes(item)), [], 'on the list and gone: take it off');
  assert.deepEqual(list.changed.map(item => item.file).filter(file => !follows.has(file)), [], 'followed a rename before and does not any more');
  for (const item of [...list.changed, ...list.left]) assert.ok(item.why?.length > 10, `${item.file} has a reason`);
});

/** 全部研究 of a root with two cards; `onAsk(title, signal)` runs inside each AI call. */
const researchAll = onAsk => raHarness({ plan: goodPlan, ask: async (entry, signal) => { await onAsk(entry.title, signal); return { summary: `SUM-${entry.title}`, detail: `NEW-${entry.title}`, visualReferences: [], suggestions: [] }; } });
const running = h => h.view.researchAllRuns.isRunning(h.view.runAvailability.researchAllKey());

/** The work, or after 3 seconds a failure that names what did not end. */
const ends = (work, what) => { let timer; return Promise.race([work, new Promise((_, no) => { timer = setTimeout(() => no(new Error(`${what}: not over after 3 seconds`)), 3000); })]).finally(() => clearTimeout(timer)); };

test('renamed while AI works, u5 between the cards and the card above them: that card is still put together, in the renamed map; on another map it is not written', () => withMoves(async () => {
  for (const same of [true, false]) {
    let h, done = 0;
    h = await researchAll(async title => { if (title !== 'Root' && ++done === 2) { if (same) await rename(h); else h.view.map = { ...h.view.map, id: 'map-other' }; } });
    await ends(h.view.researchAll.startResearchAll(), same ? '全部研究 after the rename' : '全部研究 on another map');
    await until(() => !running(h));
    const text = name => h.contents.get(`${same ? RENAMED : 'Agent Workspace/Topics/map-a'}/Notes/${name}.md`) ?? '';
    if (same) { for (const name of ['Kid1', 'Kid2', 'Root']) assert.match(text(name), new RegExp(`NEW-${name}`), name); assert.deepEqual([...h.contents.keys()].filter(at => at.startsWith('Agent Workspace/Topics/map-a/')), [], 'nothing at the old place'); }
    else assert.doesNotMatch(text('Root'), /NEW-Root/, 'another map: not written');
  }
}));

test('renamed while AI works, u6 a second 全部研究 of the same map is refused while the first one runs, and can start once it is done', () => withMoves(async () => {
  let open; const gate = new Promise(resolve => { open = resolve; });
  const h = await researchAll(() => gate); const first = h.view.researchAll.startResearchAll();
  await until(() => h.asks.length > 0); await ends(rename(h), 'the rename'); assert.equal(running(h), true, 'still seen as running');
  const plans = h.planCalls.length; await ends(h.view.researchAll.startResearchAll(), 'refusing the second 全部研究'); assert.equal(h.planCalls.length, plans, 'the second one starts nothing');
  open(); await ends(first, 'the first 全部研究 after the rename'); await until(() => !running(h));
  const asked = h.asks.length; await ends(h.view.researchAll.startResearchAll(), '全部研究 once more'); await until(() => !running(h)); assert.ok(h.asks.length > asked, 'after the first one it runs again');
  void notices;
}));

test('renamed while AI works, u9 cards that failed: they can still be tried again in the renamed map, and on another map none is', () => withMoves(async () => {
  const h = await researchAll(async title => { if (title === 'Kid1') throw new Error('broken reply'); });
  await ends(h.view.researchAll.startResearchAll(), '全部研究'); await until(() => !running(h));
  const failed = () => [...h.view.plugin.expansionBatches.values()].flatMap(batch => h.view.researchStatus.retryableFailures(batch)).map(node => h.view.notes.get(node.id)?.title);
  assert.deepEqual(failed(), ['Kid1']);
  await rename(h); assert.deepEqual(failed(), ['Kid1'], 'after the rename');
  const { nodes } = h.view.map; h.view.map.nodes = nodes.map(node => ({ ...node, path: node.path.replace(RENAMED, 'Agent Workspace/Topics/map-z') })); assert.deepEqual(failed(), [], 'another map');
}));

test('renamed while AI works, u11 a card that was just made is read back just as its folder moves: it is read where it is now; a card that is gone fails soon', () => withMoves(async () => {
  const { app, repo, contents } = fixture('en'), mapPath = await repo.createMap('Old'), root = mapPath.replace(/\/Map\.md$/, ''), to = root.replace(/Old$/, 'New');
  const { read } = app.vault, missing = () => Object.assign(new Error('ENOENT: no such file or directory'), { code: 'ENOENT' });
  for (const told of ['before', 'after']) { // Obsidian tells of a move a moment after the files moved, so the read fails first or last.
    const [from, next] = told === 'before' ? [root, to] : [to, root], file = app.vault.getAbstractFileByPath(`${from}/Map.md`);
    let first = true;
    app.vault.read = async (...args) => {
      if (!first) return read(...args);
      first = false;
      const tell = async () => { await app.vault.rename(app.vault.getAbstractFileByPath(from), next); process.vamMovedPaths?.moved(from, next); };
      if (told === 'before') await tell(); else setImmediate(tell);
      throw missing();
    };
    assert.equal(await repo.app.vault.read(file), contents.get(`${next}/Map.md`), told);
  }
  app.vault.read = async () => { throw missing(); };
  await assert.rejects(repo.app.vault.read(app.vault.getAbstractFileByPath(mapPath)), /ENOENT/); app.vault.read = read;
  const own = process.env.VAM_TEST_OWN_DATA;
  try {
    for (const store of ['', '1']) for (const moved of ['before', 'after', 'deleted', 'deleted, another map moves']) {
      if (store) process.env.VAM_TEST_OWN_DATA = store; else delete process.env.VAM_TEST_OWN_DATA;
      const { app, repo, contents } = fixture('en'), mapPath = await repo.createMap('Old'), other = await repo.createMap('Other'), root = mapPath.replace(/\/Map\.md$/, ''), to = root.replace(/Old$/, 'New'), what = `${store ? 'own data, ' : ''}${moved}`;
      const doc = await repo.readMap(mapPath), card = await repo.createNote('Cost', 'm', doc, mapPath, 'workspace', { summary: 'The cost.', detail: 'Rent is 12 a day.' });
      const gone = moved.startsWith('deleted'), { read } = app.vault;
      let first = true;
      app.vault.read = async (...args) => {
        if (!args[0].path.endsWith('/Notes/Cost.md') || !(first || gone)) return read(...args);
        const again = !first; first = false;
        const tell = async (from = root, next = to) => { await app.vault.rename(app.vault.getAbstractFileByPath(from), next); process.vamMovedPaths?.moved(from, next); };
        if (moved === 'before') await tell(); else if (moved === 'after') setImmediate(tell);
        if (gone && !again) await app.vault.delete(args[0]);
        if (gone && !again && moved !== 'deleted') { const at = other.replace(/\/Map\.md$/, ''); await tell(at, `${at} 2`); }
        throw missing();
      };
      if (gone) { // Told before 80 waits of 25 ms (2 seconds) are over, counted beside it: the same clock, however busy the machine is.
        const late = async () => { for (let round = 0; round < 80; round++) await new Promise(done => setTimeout(done, 25)); return 'late'; };
        assert.equal(await Promise.race([repo.readNote(card.path).then(() => 'read', () => 'told'), late()]), 'told', what); continue;
      }
      const back = await repo.readNote(card.path), made = [back.mapId, back.title, back.summary, back.detail];
      assert.deepEqual(made, [doc.id, 'Cost', 'The cost.', 'Rent is 12 a day.'], what);
      assert.deepEqual([...contents.keys()].filter(at => at.includes('Cost')), [card.path.replace(root, to)], `${what}: one note, at the new place`);
    }
  } finally { if (own === undefined) delete process.env.VAM_TEST_OWN_DATA; else process.env.VAM_TEST_OWN_DATA = own; }
}));

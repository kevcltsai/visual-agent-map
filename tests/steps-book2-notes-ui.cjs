// Picture-book engine v2, C5: the program's callouts in the notes (AI proof box, please-look box, plan callouts read back as BibleEdit,
// "still open" page) driven by the engine's BookView. Unit level; the real look is UI evidence.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');

const co = load('experiences/visual-map/book-ui-callouts.ts');
const cf = load('core/book/chapter-file.ts');
const plain = v => JSON.parse(JSON.stringify(v));

const START = '<!-- visual-agent-map:detail:start -->';
const END = '<!-- visual-agent-map:detail:end -->';
const withText = text => `---\ntitle: c\n---\n# c\n\n${START}\n${cf.assembleChapter(text)}\n${END}\n`;
const raw = () => withText('第一段內容。\n\n第二段內容。');

test('writing the AI proof box or the plan callout never changes the chapter fingerprint', () => {
  const text = raw();
  const box = co.aiProofCallout({ checked: 2, fixes: [{ problem: '年份錯', replacement: '1969 年' }], open: [{ problem: '人名', reason: 'not_fixed' }] }, 'run1', 'c1');
  const withBox = co.putProgramCallout(text, box);
  assert.notEqual(withBox, text);
  assert.equal(cf.integrityFp(cf.detailBlockOf(withBox)), cf.integrityFp(cf.detailBlockOf(text)));
  assert.equal(co.putProgramCallout(withBox, box), withBox, 'writing it again changes nothing');
  assert.equal(cf.bodyStateRaw(withBox), cf.bodyStateRaw(text), 'the chapter does not turn hand-edited');
  const plan = co.putPlanCallout(withBox, co.CHAPTER_PLAN_TITLE, '> [!vam-book]- 章企劃\n> 論點：x');
  assert.equal(cf.integrityFp(cf.detailBlockOf(plan)), cf.integrityFp(cf.detailBlockOf(text)));
  assert.equal(co.removeProgramCallouts(withBox), text, 'taking the box off restores the text');
});

test('alignCallouts: same fingerprint stays, another run goes, no wanted box removes it', () => {
  const text = raw();
  const box = co.aiProofCallout({ checked: 1, fixes: [], open: [] }, 'run1', 'c1');
  const once = co.alignCallouts(text, { runId: 'run1', nodeId: 'c1', box });
  assert.equal(co.alignCallouts(once, { runId: 'run1', nodeId: 'c1', box }), once);
  assert.equal(co.alignCallouts(once, { runId: 'run2', nodeId: 'c1' }), text);
  assert.equal(co.alignCallouts(once, undefined), text);
});

const BIBLE = {
  v: 1, title: 'B', reader: '讀者甲', goal: '目標乙', architecture: 'narrative', through: '主軸丙', threads: [], voice: { sample: '', rules: [] },
  style: { years: '', numerals: '', quotes: '' }, terms: [], factSummaries: {},
  chapters: [{ id: 'c1', title: '一', role: 'body', thesis: '論點一', covers: ['甲', '乙'], overview: false, examples: [], bridge: '接下一章' }]
};

test('plan callouts as the bible wrote them read back as no edit; owner changes become BibleEdit', () => {
  const root = co.putPlanCallout(raw(), co.BOOK_PLAN_TITLE, co.bookPlanCallout(BIBLE));
  const chapter = co.putPlanCallout(raw(), co.CHAPTER_PLAN_TITLE, co.chapterPlanCallout(BIBLE.chapters[0]));
  assert.deepEqual(plain(co.planEditsFrom(BIBLE, { root, chapters: { c1: chapter } })), []);
  const root2 = root.replace('主軸：主軸丙', '主軸：新主軸').replace('架構：narrative', '架構：debate');
  const chapter2 = chapter.replace('論點：論點一', '論點：新論點').replace('涵蓋：甲、乙', '涵蓋：甲、乙、丙').replace('角色：body', '角色：不存在');
  assert.deepEqual(plain(co.planEditsFrom(BIBLE, { root: root2, chapters: { c1: chapter2 } })), [
    { kind: 'book', through: '新主軸', architecture: 'debate' },
    { kind: 'chapter', chapterId: 'c1', thesis: '新論點', covers: ['甲', '乙', '丙'] }
  ]);
});

test('BookCallouts writes the done book boxes only while the engine is idle, and never to a locked or hand-edited chapter', async () => {
  const files = { 'c1.md': raw(), 'c2.md': raw().replace('第一段內容。', '被我改過的內容。') };
  const writes = [];
  const callouts = new co.BookCallouts({
    readText: async p => files[p],
    write: async (p, f) => { const next = f(files[p]); writes.push(p); const was = files[p]; files[p] = next; return was === next ? 'unchanged' : 'written'; }
  });
  const chapters = { c1: { title: '一', path: 'c1.md', state: 'proofed', rev: 1, attempts: 0 }, c2: { title: '二', path: 'c2.md', state: 'hand-edited', rev: 1, attempts: 0 } };
  const view = { kind: 'usable', data: { runId: 'r1', phase: 'done', chapters }, open: [{ chapterId: 'c1', quote: 'q', problem: '人名不一致' }], busy: true, running: false, working: {}, timing: {} };
  await callouts.align(view);
  assert.deepEqual(writes, [], 'busy: nothing is written');
  await callouts.align({ ...view, busy: false });
  assert.ok(files['c1.md'].includes('[!vam-review]'), 'the proof box is written');
  assert.ok(files['c1.md'].includes('人名不一致'));
  assert.ok(!files['c2.md'].includes('[!vam-review]'), 'a hand-edited chapter without a box is left byte for byte');
  const before = files['c1.md'];
  await callouts.align({ ...view, busy: false });
  assert.equal(files['c1.md'], before, 'aligning again changes nothing');
  assert.equal(await callouts.clear(view), true);
  assert.ok(!files['c1.md'].includes('[!vam-review]'));
});

test('needs-review chapter gets the please-look box with its first open problem', () => {
  const view = { data: { runId: 'r1', chapters: { c1: { title: '一', path: 'c1.md', state: 'needs-review' } } }, open: [{ chapterId: 'c1', quote: 'q', problem: '位置不符' }] };
  const box = co.chapterBox(view, 'c1', raw());
  assert.ok(box.startsWith('> [!vam-review|vam-attention]'));
  assert.ok(box.includes('位置不符'));
});

test('the still-open page: only its own marked file is rewritten, a same-named note is never touched', async () => {
  const files = new Map([['書/仍有問題.md', '我自己的筆記']]);
  const vault = { read: async p => files.get(p), create: async (p, c) => { files.set(p, c); }, modify: async (p, c) => { files.set(p, c); } };
  const page = co.composeOpenIssuesNote({ bookTitle: 'B', language: 'zh-TW', checked: 1, issues: [{ chapterId: 'c1', quote: 'q', problem: '人名' }], attention: [], titleOf: () => '一' });
  assert.ok(page.startsWith(co.OPEN_ISSUES_MARKER));
  const name = co.openIssuesFileName('zh-TW');
  files.set(`書/${name}`, '我自己的筆記');
  const r = await co.writeOpenIssuesFile(vault, '書', 'zh-TW', page);
  assert.equal(r.ok, true);
  assert.equal(files.get(`書/${name}`), '我自己的筆記');
  assert.ok(files.get(r.path).startsWith(co.OPEN_ISSUES_MARKER));
  const again = await co.writeOpenIssuesFile(vault, '書', 'zh-TW', page + 'x');
  assert.equal(again.path, r.path, 'the earlier page is rewritten');
  const none = await co.writeOpenIssuesFile(vault, '空', 'zh-TW', page, true);
  assert.deepEqual(plain(none), { ok: true, path: '' });
});

test('a bible field cannot forge a managed marker, figure record, vam callout or owner marker in the note', () => {
  const evil = [
    '<!-- book-body:v2 {"fp":"x"} -->', '[!vam-book] 假', '%%vam-review%%', '<!<!-- x -->-- book-body:v2 {"fp":"y"} -->', '-->',
    '<!-- vam-figure:{"id":"1","hash":"h"} -->', '<!-- visual-agent-map:detail:end -->', '前\n<!-- visual-agent-map:detail:start -->\n後'
  ];
  const bible = { ...BIBLE, through: evil.join(' '), reader: evil[0], goal: evil[3], chapters: [{ ...BIBLE.chapters[0], thesis: evil[3], covers: evil, bridge: evil[7] }] };
  const text = raw();
  const before = { rec: cf.readBodyRecord(cf.detailBlockOf(text)), fp: cf.integrityFpRaw(text), state: cf.bodyStateRaw(text) };
  const callout = co.chapterPlanCallout(bible.chapters[0]) + '\n' + co.bookPlanCallout(bible);
  const rows = callout.split('\n').filter(l => !/^> \[!vam-book\]- (全書|章)企劃$/.test(l)).join('\n');
  assert.equal(callout.split('\n').filter(l => /\[!vam-/i.test(l)).length, 2, 'only the two own headings are vam callouts');
  for (const bad of [/<!-- book-body/, /<!<!--/, /<!-- vam-figure/, /\[!vam-/i, /%%\s*vam-/i, /detail:(start|end)/, /<!--/]) {
    assert.doesNotMatch(rows, bad);
  }
  const written = co.putPlanCallout(co.putPlanCallout(text, co.CHAPTER_PLAN_TITLE, co.chapterPlanCallout(bible.chapters[0])), co.BOOK_PLAN_TITLE, co.bookPlanCallout(bible));
  assert.notEqual(written, text);
  assert.deepEqual(cf.readBodyRecord(cf.detailBlockOf(written)), before.rec);
  assert.equal(cf.integrityFpRaw(written), before.fp);
  assert.equal(cf.bodyStateRaw(written), before.state);
  assert.equal(cf.detailBlockOf(written).includes('book-body:v2 {"fp":"x"}'), false);
  assert.deepEqual(plain(co.planEditsFrom(bible, { root: written, chapters: { c1: written } })).filter(e => e.kind === 'book'), [], 'what was written reads back as no book edit');
});

const EN_BIBLE = { ...BIBLE, reader: 'Reader A', goal: 'Goal B', through: 'Line C', chapters: [{ id: 'c1', title: 'One', role: 'body', thesis: 'Thesis one', covers: ['x', 'y'], overview: false, examples: [], bridge: 'next' }] };

test('plan callouts are titled and labelled in the book language and read back as no edit; boxes stored with Chinese titles still parse', () => {
  const root = co.putPlanCallout(raw(), co.BOOK_PLAN_TITLE, co.bookPlanCallout(EN_BIBLE, 'en'));
  const chapter = co.putPlanCallout(raw(), co.CHAPTER_PLAN_TITLE, co.chapterPlanCallout(EN_BIBLE.chapters[0], 'en'));
  assert.match(root, /^> \[!vam-book\]- Book plan$/m);
  assert.match(root, /^> Through-line: Line C$/m);
  assert.match(chapter, /^> \[!vam-book\]- Chapter plan$/m);
  assert.match(chapter, /^> Thesis: Thesis one$/m);
  assert.doesNotMatch(root + chapter, /全書企劃|章企劃|主軸|論點/);
  assert.deepEqual(plain(co.planEditsFrom(EN_BIBLE, { root, chapters: { c1: chapter } })), []);
  assert.deepEqual(plain(co.planEditsFrom(EN_BIBLE, { root: root.replace('Through-line: Line C', 'Through-line: New line'), chapters: { c1: chapter.replace('Thesis: Thesis one', 'Thesis: New thesis') } })), [
    { kind: 'book', through: 'New line' },
    { kind: 'chapter', chapterId: 'c1', thesis: 'New thesis' }
  ]);
  // A book written before: Chinese title and labels, read and replaced in place under an English book (never a second box).
  const old = co.putPlanCallout(raw(), co.BOOK_PLAN_TITLE, co.bookPlanCallout(EN_BIBLE));
  assert.match(old, /^> \[!vam-book\]- 全書企劃$/m);
  assert.deepEqual(plain(co.planEditsFrom(EN_BIBLE, { root: old.replace('主軸：Line C', '主軸：Changed'), chapters: {} })), [{ kind: 'book', through: 'Changed' }]);
  assert.equal(co.putPlanCallout(old, co.BOOK_PLAN_TITLE, co.bookPlanCallout(EN_BIBLE, 'en')), root);
  const cn = co.chapterPlanCallout(EN_BIBLE.chapters[0], 'zh-CN');
  assert.match(cn, /^> \[!vam-book\]- 章企划\n> 论点：Thesis one/);
  assert.deepEqual(plain(co.planEditsFrom(EN_BIBLE, { chapters: { c1: co.putPlanCallout(raw(), co.CHAPTER_PLAN_TITLE, cn) } })), []);
});

test('giving the book up takes off exactly the plan boxes the program wrote; a box holding anything the owner typed stays', async () => {
  for (const language of ['zh-TW', 'en']) {
    const clean = raw();
    const files = {
      'root.md': co.putPlanCallout(clean, co.BOOK_PLAN_TITLE, co.bookPlanCallout(EN_BIBLE, language)),
      'c1.md': co.putPlanCallout(clean, co.CHAPTER_PLAN_TITLE, co.chapterPlanCallout(EN_BIBLE.chapters[0], language))
    };
    const view = { bible: EN_BIBLE, data: { phase: 'done', chapters: { c1: { path: 'c1.md' } } } };
    const make = () => new co.BookPlanCallouts({
      rootPath: () => 'root.md',
      language: () => language,
      readText: async p => files[p],
      write: async (p, transform) => { const next = transform(files[p]); if (next === files[p]) return 'unchanged'; files[p] = next; return 'written'; }
    });
    const written = { ...files };
    await make().clear(view);
    assert.deepEqual(files, { 'root.md': clean, 'c1.md': clean }, language);
    // CRLF notes lose the box too.
    files['c1.md'] = written['c1.md'].replace(/\n/g, '\r\n');
    await make().clear(view);
    assert.equal(files['c1.md'], clean.replace(/\n/g, '\r\n'));
    const head = written['c1.md'].split('\n').find(l => l.startsWith('> [!vam-book]'));
    const kept = [
      written['c1.md'].replace(head, `${head}\n> my own thought`),
      written['c1.md'].replace('Thesis one', 'Thesis one, rewritten by me'),
      written['c1.md'].replace(head, '> [!vam-book]- My notes'),
      `${clean}\n\`\`\`\n${co.chapterPlanCallout(EN_BIBLE.chapters[0], language)}\n\`\`\`\n`
    ];
    for (const text of kept) {
      files['c1.md'] = text;
      await make().clear(view);
      assert.equal(files['c1.md'], text);
    }
  }
});

test('plan boxes follow a changed plan: only untouched rows move; a removed box stays removed; a new chapter gets a box; a chapter that left is left alone', async () => {
  for (const language of ['zh-TW', 'en']) {
    const [c1] = EN_BIBLE.chapters;
    const added = { ...c1, id: 'c9', thesis: 'Brand new', bridge: undefined };
    const after = { ...EN_BIBLE, through: 'Line from chat', chapters: [{ ...c1, thesis: 'Thesis from chat', bridge: 'Bridge from chat' }, added] };
    const gone = { ...c1, id: 'gone' };
    const before = { ...EN_BIBLE, chapters: [{ ...c1, bridge: undefined }, gone] };
    const box = c => co.putPlanCallout(raw(), co.CHAPTER_PLAN_TITLE, co.chapterPlanCallout(c, language));
    const files = { 'root.md': raw(), 'c1.md': box(before.chapters[0]).replace(/\n/g, '\r\n'), 'c9.md': raw(), 'gone.md': box(gone) };
    const logged = [];
    const make = () => new co.BookPlanCallouts({
      rootPath: () => 'root.md',
      language: () => language,
      readText: async p => files[p],
      write: async (p, transform) => { if (!(p in files)) throw new Error('missing'); const next = transform(files[p]); if (next === files[p]) return 'unchanged'; files[p] = next; return 'written'; },
      log: line => logged.push(line)
    });
    const view = (bible, ids) => ({ bible, data: { phase: 'gate', chapters: Object.fromEntries(ids.map(id => [id, { path: `${id}.md` }])) } });
    await make().follow(view(before, ['c1', 'gone']), view(after, ['c1', 'c9']));
    assert.equal(files['root.md'], raw(), 'a box the owner removed is not written again');
    assert.equal(files['c1.md'], box(after.chapters[0]).replace(/\n/g, '\r\n'), language);
    assert.equal(files['c9.md'], box(added), language);
    assert.equal(files['gone.md'], box(gone));
    // A chapter new to the plan whose note already holds a box keeps it; a fenced copy of a box is the owner's text.
    const held = box({ ...added, thesis: 'Held' });
    files['c9.md'] = held;
    const fenced = `${raw()}\n\`\`\`\n${co.chapterPlanCallout(before.chapters[0], language)}\n\`\`\`\n`;
    files['c1.md'] = fenced;
    await make().follow(view(before, ['c1']), view(after, ['c1', 'c9']));
    assert.equal(files['c9.md'], held);
    assert.equal(files['c1.md'], fenced);
    assert.deepEqual(logged, []);
    delete files['c1.md'];
    await make().follow(view(before, ['c1']), view(after, ['c1']));
    assert.deepEqual(logged, ['callout_failed error']);
  }
});

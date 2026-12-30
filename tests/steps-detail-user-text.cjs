// The user's own words in Detail, through the real view, batch and repository: a planned run may rewrite a Detail only when it is
// exactly what the AI last wrote (`detail-ai-hash`); any other Detail gets new findings on top and stays as it is. Neutral fixtures only.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const { keepHarness, harness, goodPlan, reportFig1, allIds, startRaw } = require('./support-research-plan.cjs');

const { withoutEarlierText } = load('core/earlier-text.ts');
const START = '<!-- visual-agent-map:detail:start -->', END = '<!-- visual-agent-map:detail:end -->';
const CHART = '```mermaid\nflowchart LR\n  A --> B\n```';
const rawOf = (h, node) => h.contents.get(node.path);
const detailOf = async (h, node) => (await h.repo.readNote(node.path)).detail;
/** The mark that the whole Detail is the AI's; `v2:` says that it holds sentences of others too. */
const hashOf = (h, node) => /^detail-ai-hash: "?(v1:[^"\n]*)"?$/m.exec(rawOf(h, node))?.[1];
const askOf = (h, node) => h.asks.filter(entry => entry.context.title === node.title).at(-1);
const reply = name => `### Core conclusions\n\n${name} conclusion.\n\n- ${name} item\n\n### Knowledge and evidence\n\n${name} knowledge.`;
/** The user edits the file itself, between the Detail markers. */
const typeIn = (h, node, edit) => {
  const now = rawOf(h, node), at = now.indexOf(START) + START.length, to = now.indexOf(END);
  assert.ok(now.includes(START), now);
  h.contents.set(node.path, `${now.slice(0, at)}\n${edit(now.slice(at, to).trim())}\n${now.slice(to)}`);
};
/** Every line of `old` is in `now`, in the same order and as often. */
const keepsAll = (now, old, step) => {
  const lines = now.split('\n');
  let at = 0;
  for (const line of old.split('\n').filter(item => item.trim())) {
    const found = lines.indexOf(line, at);
    assert.ok(found >= 0, `${step}: lost "${line}"\n--- old\n${old}\n--- now\n${now}`);
    at = found + 1;
  }
};

const KINDS = [
  { name: 'paragraph', text: 'USER-ONE plain words.\nUSER-TWO second line.' },
  { name: 'list', text: '- USER-ONE\n- USER-TWO' },
  { name: 'nested list', text: '- USER-ONE\n  - USER-TWO\n\n    USER-THREE an indented paragraph' },
  { name: 'callout', text: '> [!warning] USER-ONE\n> USER-TWO' },
  { name: 'callout titled Prompt', text: '> [!info] Prompt\n> USER-ONE' },
  { name: 'callout titled 提示', text: '> [!info] 提示\n> USER-ONE' },
  { name: 'callout titled Preview', text: '> [!info] Preview\n> USER-ONE' },
  { name: 'table', text: '| USER-ONE | b |\n| --- | --- |\n| USER-TWO | 2 |' },
  { name: 'footnote definition below the log', text: '[^mine]: USER-ONE told to me in person', at: 'end' },
  { name: 'paragraph, table and footnote below the log', text: 'USER-ONE note.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n[^9]: USER-TWO without a link', at: 'end' },
  { name: 'heading alone', text: '#### USER-ONE call back on Friday' },
  { name: 'fence with "## " lines', text: '```md\n## USER-ONE\n\n## USER-TWO\n```' },
  { name: 'fence that is never closed', text: '```md\nUSER-ONE', at: 'end' },
  { name: 'text beside a comment', text: '<!-- a --> USER-ONE a sentence <!-- b -->' },
  { name: 'duplicate paragraph', text: 'USER-ONE twice.\n\nUSER-ONE twice.' },
  { name: 'the same line under two headings', text: '### Plan A\n\nUSER-ONE ask the owner.\n\n### Plan B\n\nUSER-ONE ask the owner.' },
  { name: 'identical tables under two headings', text: '### Plan A\n\n| USER-ONE | b |\n| --- | --- |\n| x | 2 |\n\n### Plan B\n\n| USER-ONE | b |\n| --- | --- |\n| x | 2 |' },
  { name: 'text under a "### " heading', text: '### USER-ONE\n\nUSER-TWO under it.' },
  { name: 'inline tag before a link', text: 'USER-ONE <sup><https://example.test/u></sup> odd   spacing.  \nUSER-TWO' },
  { name: 'one character', text: '.', at: 'end' }
];
const typed = (old, kind) => {
  const heading = old.indexOf('### Knowledge and evidence');
  return kind.at === 'end' || heading < 0 ? `${old}\n\n${kind.text}`.trim() : `${old.slice(0, heading)}${kind.text}\n\n${old.slice(heading)}`;
};

/** The three planned ways to write one card: a parent of a batch, a parent of research all, and a card's own research. */
const ROUTES = [
  { name: 'parent in a batch', target: h => h.root },
  { name: 'parent in research all', research: true, target: h => h.root },
  { name: 'own research in a batch', target: h => h.kids[0] }
];
async function route(item, language = 'en') {
  const h = await keepHarness({ research: item.research, detail: '', language });
  const node = item.target(h);
  node.title = node === h.root ? 'Root' : 'Kid1';
  h.kidReply = () => h.reply;
  // A batch marks its cards without waiting for it (`aligned-to`, a write of its own): the chart step of the real app comes an AI
  // call later, so the run here is over only when the marks are written too.
  const marks = [], alignment = h.view.treeAlignment, mark = alignment.markAligned.bind(alignment);
  alignment.markAligned = (...args) => { const done = mark(...args); marks.push(done); return done; };
  h.ai = async name => {
    h.reply = reply(name);
    // Research all plans only cards still to do: every run finds the map as a new one.
    if (item.research) for (const note of h.view.notes.values()) note.status = 'idea';
    h.asks.length = 0;
    await h.run();
    await Promise.all(marks);
    return askOf(h, node);
  };
  /** The undo step of the last run's write to this card, as the view made it. */
  const record = h.view.noteRecord.recordNoteWrite.bind(h.view.noteRecord);
  h.view.noteRecord.recordNoteWrite = (path, ...rest) => { record(path, ...rest); if (path === node.path) h.entry = h.view.history.undoEntry; };
  return { h, node };
}

for (const item of ROUTES) for (const hashed of [true, false]) for (const kind of KINDS)
  test(`${item.name}, ${hashed ? 'typed into a pure AI note' : 'a note without a hash'}, ${kind.name}: planned merge becomes top and the old Detail stays`, async () => {
    const { h, node } = await route(item);
    if (hashed) {
      assert.equal((await h.ai('AI-ZERO')).updateMode, 'merge', 'an empty Detail is pure AI');
      assert.ok(hashOf(h, node));
    } else await h.repo.updateNote(node.path, { summary: 'OLD', detail: reply('OLDER') });
    typeIn(h, node, old => typed(old, kind));
    const before = await detailOf(h, node), mark = hashOf(h, node);
    assert.ok(before.includes(kind.text.trim()), before);
    const first = await h.ai('AI-ONE');
    assert.ok(first.planBrief && first.updateMode === 'top', `sent as ${first.updateMode}`);
    assert.equal(first.context.detail, withoutEarlierText(before), 'decided from the Detail it sends');
    const one = await detailOf(h, node), firstEntry = h.entry;
    keepsAll(one, before, 'first run');
    assert.ok(one.includes('AI-ONE conclusion.'));
    assert.equal(hashOf(h, node), undefined, 'a Detail with user text is never recorded as AI text');
    assert.equal((await h.ai('AI-TWO')).updateMode, 'top');
    const two = await detailOf(h, node);
    keepsAll(two, one, 'second run');
    keepsAll(two, before, 'second run');
    await h.entry.undo();
    assert.deepEqual([await detailOf(h, node), hashOf(h, node)], [one, undefined], 'undo');
    await h.entry.redo();
    assert.deepEqual([await detailOf(h, node), hashOf(h, node)], [two, undefined], 'redo');
    await h.entry.undo();
    await firstEntry.undo();
    assert.deepEqual([await detailOf(h, node), hashOf(h, node)], [before, mark], 'both undone: Detail and field as they were');
    await firstEntry.redo();
    assert.deepEqual([await detailOf(h, node), hashOf(h, node)], [one, undefined], 'redo of the first');
  });

for (const item of ROUTES) {
  test(`${item.name}: a pure AI note stays in merge over three planned runs with charts in between, and nothing piles up`, async () => {
    const { h, node } = await route(item), jobs = [];
    h.host.addChartsAfterWrite = job => jobs.push(job);
    const sizes = [];
    for (const name of ['AI-ONE', 'AI-TWO', 'AI-THREE']) {
      assert.equal((await h.ai(name)).updateMode, 'merge', name);
      const text = await detailOf(h, node), written = hashOf(h, node);
      assert.ok(written, name);
      for (const other of ['AI-ONE', 'AI-TWO', 'AI-THREE']) assert.equal(text.includes(`${other} conclusion`), other === name, `${other} after ${name}\n${text}`);
      assert.equal(text.includes('A --> B'), false, text);
      sizes.push(text.split('\n').filter(line => line.trim()).length);
      // The real chart write of the view, on the note as saved.
      const saved = await h.repo.readNote(node.path);
      delete h.view.plugin.topicRuns.charts.ask;
      h.view.plugin.topicRuns.charts.queue({ path: node.path, saved, context: { title: node.title }, detail: saved.detail, model: 'gpt-6-luna', language: 'en' }, h.view.noteRecord.charts());
      h.view.plugin.topicRuns.charts.ask = () => {};
      assert.equal(await jobs.at(-1).apply(text.replace(`${name} conclusion.`, `${name} conclusion.\n\n${CHART}`)), true);
      const charted = await detailOf(h, node), chartedHash = hashOf(h, node), entry = h.view.history.undoEntry;
      assert.ok(charted.includes('A --> B') && chartedHash && chartedHash !== written);
      await entry.undo();
      assert.deepEqual([await detailOf(h, node), hashOf(h, node)], [text, written]);
      await entry.redo();
      assert.deepEqual([await detailOf(h, node), hashOf(h, node)], [charted, chartedHash]);
    }
    assert.deepEqual(sizes.map(size => size - sizes[0]), [0, 1, 2], 'one update-log line for each run, nothing else');
  });
  test(`${item.name}: the Detail changes while the AI works: the stale check still refuses the write`, async () => {
    const { h, node } = await route(item);
    await h.ai('AI-ZERO');
    const ask = h.host.askModel;
    h.host.askModel = async (context, ...rest) => {
      const result = await ask(context, ...rest);
      if (context.title === node.title) typeIn(h, node, old => `${old}\n\nUSER-ONE while it ran.`);
      return result;
    };
    const before = await detailOf(h, node), mark = hashOf(h, node);
    assert.equal((await h.ai('AI-ONE')).updateMode, 'merge');
    assert.deepEqual([await detailOf(h, node), hashOf(h, node)], [`${before}\n\nUSER-ONE while it ran.`, mark]);
    h.host.askModel = ask;
    assert.equal((await h.ai('AI-TWO')).updateMode, 'top');
  });
}

test('a chart written into a note with user text does not bring the hash back', async () => {
  const { h, node } = await route(ROUTES[0]), jobs = [];
  h.host.addChartsAfterWrite = job => jobs.push(job);
  await h.ai('AI-ZERO');
  const chart = async () => {
    const saved = await h.repo.readNote(node.path);
    delete h.view.plugin.topicRuns.charts.ask;
    h.view.plugin.topicRuns.charts.queue({ path: node.path, saved, context: { title: 'Root' }, detail: saved.detail, model: 'gpt-6-luna', language: 'en' }, h.view.noteRecord.charts());
    h.view.plugin.topicRuns.charts.ask = () => {};
    assert.equal(await jobs.at(-1).apply(`${saved.detail}\n\n${CHART}`), true);
  };
  const mark = hashOf(h, node);
  typeIn(h, node, old => `${old}\n\nUSER-ONE`);
  await chart();
  assert.equal(hashOf(h, node), undefined, 'not all the AI\'s');
  assert.equal((await h.ai('AI-ONE')).updateMode, 'top');
  await chart();
  assert.equal(hashOf(h, node), undefined);
  assert.equal((await h.ai('AI-TWO')).updateMode, 'top');
  assert.ok((await detailOf(h, node)).includes('USER-ONE'));
});

test('two pure AI cards merged into one by the user: the merged Detail is no longer what the AI wrote, and stays through planned runs', async () => {
  const h = await keepHarness({ detail: '' });
  h.kidReply = entry => reply(`AI-${entry.title}`);
  h.reply = reply('AI-ROOT');
  await h.run();
  const [kid1, kid2] = h.kids;
  for (const kid of h.kids) typeIn(h, kid, old => `${old}\n\nUSER same line.`);
  await h.view.mergeFlow.mergeIntoParent('Kid1', [h.view.map.nodes.find(n => n.id === kid1.id), h.view.map.nodes.find(n => n.id === kid2.id)], undefined, structuredClone(h.view.map));
  const merged = await detailOf(h, kid1);
  assert.equal(merged.split('USER same line.').length - 1, 2, merged);
  for (const name of ['AI-ONE', 'AI-TWO']) {
    h.kidReply = () => reply(name);
    h.select([h.root.id, kid1.id]);
    await startRaw(h); await h.finished();
    const ask = h.asks.filter(entry => entry.mode === 'task').at(-1);
    assert.deepEqual([ask.title, ask.updateMode, !!ask.planBrief], ['Kid1', 'top', true]);
    keepsAll(await detailOf(h, kid1), merged, name);
  }
});

test('a merge keeps the tags of its cards tags, and what was no tag there does not become one', async () => {
  const content = { task: { model: 'm', state: 'applying' }, summary: 'AI #新的 一句', detail: '合起來 #12：晨跑，#我的 和 #次數。', visualReferences: [], formatIssues: [] };
  const cases = [
    { name: 'by hand', content: undefined, has: ['甲 #我的 #2024年 和 \\#次數', '乙 \\#12：晨跑'] },
    { name: 'by the AI', content, has: ['合起來 \\#12：晨跑，#我的 和 \\#次數。', 'AI \\#新的 一句'] }
  ];
  for (const { name, content, has } of cases)
    for (const into of ['parent', 'new']) {
      const h = await keepHarness({ detail: '' });
      h.kidReply = entry => reply(`AI-${entry.title}`);
      h.reply = reply('AI-ROOT');
      await h.run();
      typeIn(h, h.kids[0], () => '甲 #我的 #2024年 和 \\#次數');
      typeIn(h, h.kids[1], () => '乙 \\#12：晨跑');
      const nodes = h.kids.map(kid => h.view.map.nodes.find(n => n.id === kid.id));
      let path = h.kids[0].path;
      if (into === 'parent') await h.view.mergeFlow.mergeIntoParent('Kid1', nodes, content, structuredClone(h.view.map));
      else {
        if (content) {
          h.view.mergeFlow.mergeDrafts.tasks.set(h.view.path, content.task);
          content.sourceContent = (await h.view.mergeFlow.mergeSourceSnapshot(nodes)).content;
        }
        await h.view.mergeFlow.mergeSelected('Together', { path: h.view.path, mapId: h.view.map.id, parentId: nodes[0].parentId ?? null, targetId: null, sources: nodes.map(n => ({ id: n.id, path: n.path })) }, content);
        path = h.view.map.nodes.find(n => n.path.includes('Together')).path;
      }
      for (const part of has) assert.ok(h.contents.get(path).includes(part), `${name}, ${into}: ${part}\n${h.contents.get(path)}`);
    }
});

test('a user edit of one character turns the next planned run into top; the hash does not come back by itself', async () => {
  const { h, node } = await route(ROUTES[2]);
  await h.ai('AI-ZERO');
  typeIn(h, node, old => old.replace('AI-ZERO item', 'AI-ZERO items'));
  for (const name of ['AI-ONE', 'AI-TWO', 'AI-THREE']) {
    assert.equal((await h.ai(name)).updateMode, 'top', name);
    assert.equal(hashOf(h, node), undefined, name);
  }
  assert.ok((await detailOf(h, node)).includes('AI-ZERO items'));
});

test('a hash is read back the same from the saved file after visual references, a status write, a title change and a rebuild', async () => {
  const { detailAiHash, isPureAiDetail } = load('core/detail-ai-hash.ts');
  for (const language of ['en', 'zh-TW']) {
    const h = await harness({ plan: goodPlan, ask: reportFig1, language });
    const T = load('ai/detail-templates.ts').standardTemplate(language), path = h.root.path;
    await h.repo.updateNote(path, {
      summary: 'S', detail: `  ### ${T.sections[0].name}\n\nText  \n\n\n\n- a\n\n`, aiDetail: 'result', status: 'completed',
      visualReferences: '![p](https://example.test/p.png)\n\n[source](https://example.test/p)'
    }, { detailTemplate: T, newVisualReferences: true });
    const check = async step => {
      const note = await h.repo.readNote(path);
      assert.ok(note.detail.includes('example.test/p.png'), step);
      assert.equal(note.detailAiHash, detailAiHash(note.detail), step);
      assert.equal(isPureAiDetail(note), true, step);
    };
    await check('written');
    await h.repo.updateNote(path, { status: 'running' });
    await check('status');
    await h.repo.updateNote(path, { title: 'Another title', prompt: 'a task' });
    await check('title and prompt');
    await h.repo.rebuildDerivedData();
    await check('rebuild');
  }
});

test('empty or placeholder-only Detail is pure AI; anything else needs a matching hash', () => {
  const { detailAiHash, isPureAiDetail, plannedUpdateMode } = load('core/detail-ai-hash.ts'), { translate } = load('i18n.ts');
  for (const language of ['en', 'zh-TW']) assert.equal(isPureAiDetail({ detail: `${translate(language, 'note.no_new_information')}\n` }), true, language);
  assert.equal(isPureAiDetail({ detail: ' \n' }), true);
  for (const hash of [undefined, '', 'v1:zz', detailAiHash('other')]) assert.equal(isPureAiDetail({ detail: 'x', detailAiHash: hash }), false, String(hash));
  assert.equal(isPureAiDetail({ detail: 'x', detailAiHash: detailAiHash('x') }), true);
  const mine = { detail: 'x' };
  assert.deepEqual([plannedUpdateMode('merge', true, mine), plannedUpdateMode(undefined, true, mine), plannedUpdateMode('merge', false, mine)], ['top', 'top', 'merge']);
  assert.deepEqual([plannedUpdateMode('fresh', true, mine), plannedUpdateMode('top', true, { detail: '' }), plannedUpdateMode('merge', true, { detail: '' })], ['fresh', 'top', 'merge']);
});

// ---- runs without a plan, top and rewrite ----
/** One unplanned run of the parent (integration) or of a card (its own research), in the given update mode. */
const unplanned = async (h, node, updateMode) => {
  if (node === h.root) return h.view.topicIntegration.integrateSubtree(h.root, new AbortController().signal, [], { keepUpdateMode: true, ...(updateMode === 'fresh' ? { rewrite: true } : {}) });
  h.select([node.id]);
  await startRaw(h, updateMode === 'fresh' ? { rewrite: true } : {});
  await h.finished();
};
for (const item of [ROUTES[0], ROUTES[2]]) for (const mode of ['merge', 'top', 'fresh'])
  test(`${item.name.split(' ')[0]} without a plan, ${mode}: the Detail is the one origin/main writes; only a rewrite records a hash over handwriting`, async () => {
    const results = [];
    for (const marked of [true, false]) {
      const h = await keepHarness({ detail: '', style: { updateMode: mode === 'top' ? 'top' : 'merge' } }), node = item.target(h);
      h.view.plugin.settings.planThenSearch = false;
      h.kidReply = () => h.reply;
  // A batch marks its cards without waiting for it (`aligned-to`, a write of its own): the chart step of the real app comes an AI
  // call later, so the run here is over only when the marks are written too.
  const marks = [], alignment = h.view.treeAlignment, mark = alignment.markAligned.bind(alignment);
  alignment.markAligned = (...args) => { const done = mark(...args); marks.push(done); return done; };
      h.reply = reply('AI-ONE');
      await h.repo.updateNote(h.kids[1].path, { summary: 'K', detail: 'K' });
      await h.repo.updateNote(node.path, { summary: 'HAND', detail: 'Mine, revenue 42M [r](https://old.example/r).\n\nMine two.' });
      // origin/main's write is this one without the mark.
      if (!marked) for (const name of ['updateNoteGuarded', 'updateNote']) {
        const original = h.repo[name].bind(h.repo);
        h.repo[name] = (path, { aiDetail, ...patch }, ...rest) => original(path, patch, ...rest);
      }
      await unplanned(h, node, mode);
      const ask = h.asks.at(-1);
      // A card's own research keeps hand-written text: a merge becomes "top" (new findings above, the text untouched); the parent's integration is as before.
      assert.deepEqual([ask.updateMode, ask.planBrief], [item === ROUTES[2] && mode === 'merge' ? 'top' : mode, undefined]);
      results.push(await detailOf(h, node));
      // The parent's integration puts its answer in the place of the whole text also in "merge": backed up and recorded like a rewrite.
      const replaced = mode === 'fresh' || (item === ROUTES[0] && mode === 'merge');
      assert.equal(!!hashOf(h, node), marked && mode === 'fresh' && item === ROUTES[2], `all the AI's only where no old source stays: ${mode}`);
      if (replaced) assert.ok([...h.contents].some(([path, text]) => path !== node.path && text.includes('Mine two.')), 'the backup');
    }
    assert.ok(results[0].includes('AI-ONE conclusion.'));
    // The backup name in the log line holds the time of day: the two runs may be in different seconds.
    const timeless = text => text.replace(/\b\d{6}\b/g, 'HHMMSS');
    assert.equal(timeless(withoutEarlierText(results[0])), timeless(withoutEarlierText(results[1])));
    assert.ok(results[0].includes('Mine two.'), 'nobody knows who wrote it, so it is kept');
  });

test('an explicit planned rewrite replaces handwriting, keeps a backup and records the hash; the next planned run may merge', async () => {
  const { h, node } = await route(ROUTES[0]);
  await h.repo.updateNote(node.path, { detail: 'Mine one.' });
  h.reply = reply('AI-ONE');
  h.select(allIds(h));
  await startRaw(h, { rewrite: true }); await h.finished();
  assert.equal(askOf(h, node).updateMode, 'fresh');
  assert.match(await detailOf(h, node), /> \[!note\]- Earlier text\n> Mine one\./);
  assert.ok([...h.contents].some(([path, text]) => path !== node.path && text.includes('Mine one.')), 'the backup');
  assert.ok(hashOf(h, node));
  const entry = h.entry;
  await entry.undo();
  assert.deepEqual([await detailOf(h, node), hashOf(h, node)], ['Mine one.', undefined]);
  await entry.redo();
  assert.equal((await h.ai('AI-TWO')).updateMode, 'merge');
});

// ---- a plain research on hand-written text without headings ----
test('plain research on hand-written Detail without headings: the new findings go above, undo and redo are byte for byte, a second run adds a dated block, a later edit is not undone over', async () => {
  const h = await keepHarness({ detail: '', style: { updateMode: 'merge' } }), node = h.kids[0];
  h.view.plugin.settings.planThenSearch = false;
  h.kidReply = () => h.reply;
  // A batch marks its cards without waiting for it (`aligned-to`, a write of its own): the chart step of the real app comes an AI
  // call later, so the run here is over only when the marks are written too.
  const marks = [], alignment = h.view.treeAlignment, mark = alignment.markAligned.bind(alignment);
  alignment.markAligned = (...args) => { const done = mark(...args); marks.push(done); return done; };
  const record = h.view.noteRecord.recordNoteWrite.bind(h.view.noteRecord);
  h.view.noteRecord.recordNoteWrite = (path, ...rest) => { record(path, ...rest); if (path === node.path) h.entry = h.view.history.undoEntry; };
  await h.repo.updateNote(node.path, { summary: 'HAND', detail: 'Mine first.\n\nMy last paragraph.' });
  // The user's own spacing: a blank line before the end marker, which the app never writes itself.
  h.contents.set(node.path, rawOf(h, node).replace('My last paragraph.\n<!--', 'My last paragraph.\n\n<!--'));
  const original = rawOf(h, node);
  const run = async name => { h.reply = reply(name); h.select([node.id]); await startRaw(h, {}); await h.finished(); };
  await run('AI-ONE');
  const one = rawOf(h, node), detail = await detailOf(h, node);
  assert.ok(detail.indexOf('AI-ONE conclusion.') < detail.indexOf('Mine first.'), 'above the hand-written text');
  assert.ok(detail.includes('Mine first.\n\nMy last paragraph.'), 'the hand-written text is whole');
  const firstEntry = h.entry;
  await firstEntry.undo();
  assert.equal(rawOf(h, node), original, 'undo: the file is byte for byte as before the run');
  await firstEntry.redo();
  assert.equal(rawOf(h, node), one, 'redo: byte for byte as the run wrote it');
  await run('AI-TWO');
  const two = await detailOf(h, node);
  assert.ok(two.includes('AI-ONE conclusion.') && two.includes('AI-TWO conclusion.') && two.includes('Mine first.\n\nMy last paragraph.'));
  await h.entry.undo();
  assert.equal(rawOf(h, node), one, 'the second undo goes back to the first run');
  // The user types after the run: undo must not write over it.
  typeIn(h, node, old => `${old}\n\nTYPED-LATER`);
  const typedFile = rawOf(h, node);
  await assert.rejects(firstEntry.undo());
  assert.equal(rawOf(h, node), typedFile, 'nothing was written over the later text');
});

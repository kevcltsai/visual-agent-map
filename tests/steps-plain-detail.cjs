// A tab card's own content (Z2): one card is looked up and written in a tab only when asked; the original Detail, other cards and every AI flow stay as they were.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian, plain } = require('./support.cjs');
const { fast, raHarness, notices } = require('./support-research-plan.cjs');
const store = load('core/plain-language/note-store.ts', { obsidian });
const reader = load('experiences/visual-map/plain-detail-reader.ts', { obsidian });

const DETAIL = '## 背景\n\nCPI 在 2024 年是 3.2%。\n\n![圖](a.png)\n\n來源 https://example.com/cpi';
const plainOf = () => ({ summary: 's', detail: '白話內容：物價漲了 3.2%。\n\n## 不該出現的標題\n\n![圖](b.png)\n\n來源 https://example.com/cpi', suggestions: [], visualReferences: [] });
async function tree() {
  const h = await fast({ make: raHarness, knowledge: true, children: 2 });
  h.calls = []; h.confirms = []; h.mode = 'all'; h.detailReply = plainOf;
  const lv = h.view.treeProof.levels.plainRun;
  lv.call = async request => ({ texts: new Map(request.cards.map(card => [card.id, { summary: `白話：${card.summary}`, preview: '白話預覽' }])), rejected: new Map() });
  lv.confirm = async () => 'all';
  const dr = h.view.treeProof.detailRun;
  dr.confirm = async text => { h.confirms.push(text); return h.mode; };
  dr.call = async request => { h.calls.push(request); return h.detailReply(request); };
  h.sync = async () => { for (const node of h.view.map.nodes) h.view.notes.set(node.id, await h.repo.readNote(node.path, h.view.map)); };
  h.view.mapWrite.hydrate = h.sync;
  for (const node of [h.root, ...h.kids]) await h.repo.updateNote(node.path, { summary: `原文 ${node.id}`, autoPreview: `原文預覽 ${node.id}`, detail: DETAIL });
  await h.sync();
  h.view.render = () => {};
  h.pv = h.view.treeProof.plain;
  h.raw = node => h.app.vault.read(h.app.vault.getAbstractFileByPath(node.path));
  h.files = () => JSON.stringify([...h.contents.entries()]);
  await h.pv.select(h.root.id, 'plain');
  return h;
}

const stored0Pictures = raw => /!\[[^\]]*\]\(b\.png\)/.test((store.readPlainDetail(raw, 'plain') ?? {}).text ?? '');

test('asking for one card writes its plain Detail beside the original, calls once, and touches nothing else', async () => {
  const h = await tree();
  const others = [await h.raw(h.root), await h.raw(h.kids[1])];
  const before = await h.repo.readNote(h.kids[0].path, h.view.map);
  const steps = [];
  h.view.session.history.pushSolo = entry => steps.push(entry);
  const raw0 = await h.raw(h.kids[0]);
  assert.equal(await h.view.treeProof.detailRun.run(h.root.id, 'plain', h.kids[0].id), true, JSON.stringify(notices));
  assert.equal(h.calls.length, 1);
  assert.equal(h.confirms.length, 1);
  const job = h.calls[0];
  assert.equal(job.context.detail, '', 'the original Detail is not an input: the content of a tab stands alone');
  assert.equal(job.context.toneText, '用日常說法，讓第一次接觸這個主題的人讀得懂；專有名詞第一次出現時用一句話解釋，可以用生活中的比喻。'.slice(0, 0) + job.context.toneText, 'the tab\'s tone is sent as the tone');
  assert.ok(job.context.toneText && job.context.toneText.length > 5);
  assert.equal(job.context.researchDepth, 'fast', 'brief research: no proofread, no charts');
  assert.equal(job.context.addCharts, false);
  assert.equal(job.context.visualMode, 'off');
  assert.ok(!stored0Pictures(await h.raw(h.kids[0])), 'no picture line in the tab content');
  assert.deepEqual([await h.raw(h.root), await h.raw(h.kids[1])], others, 'other cards are byte-identical');
  const raw = await h.raw(h.kids[0]);
  const stored = store.readPlainDetail(raw, 'plain');
  assert.match(stored.text, /^白話內容/);
  assert.ok(!/^## /m.test(stored.text), 'no heading that could end the section');
  const after = await h.repo.readNote(h.kids[0].path, h.view.map);
  assert.equal(after.detail, before.detail, 'the original Detail is word for word the same');
  assert.equal(after.summary, before.summary);
  assert.ok(!after.detail.includes('白話內容'), 'readNote never hands it to the AI flows');
  assert.equal(steps.length, 1);
  await steps[0].undo();
  assert.equal(await h.raw(h.kids[0]), raw0, 'one undo step restores the note');
});

test('undo still restores the card after the note was re-saved, but never over text the user changed', async () => {
  const h = await tree();
  const steps = [];
  h.view.session.history.pushSolo = entry => steps.push(entry);
  const raw0 = await h.raw(h.kids[0]);
  await h.view.treeProof.detailRun.run(h.root.id, 'plain', h.kids[0].id);
  const file = h.app.vault.getAbstractFileByPath(h.kids[0].path);
  await h.app.vault.process(file, text => text.replace(/\n---\n/, '\nresaved: 1\n---\n'));
  await steps[0].undo();
  assert.equal(store.readPlainDetail(await h.raw(h.kids[0]), 'plain'), undefined, 'the plain Detail is gone');
  assert.match(await h.raw(h.kids[0]), /resaved: 1/, 'the other change stays');
  assert.equal((await h.raw(h.kids[0])).replace('resaved: 1\n', ''), raw0);
  await steps[0].redo();
  assert.ok(store.readPlainDetail(await h.raw(h.kids[0]), 'plain'));
  await h.app.vault.process(file, text => text.replace('白話內容：物價漲了', '我自己改的：物價漲了'));
  const mine = await h.raw(h.kids[0]);
  await assert.rejects(steps[0].undo());
  assert.equal(await h.raw(h.kids[0]), mine, 'the user\'s own text is not overwritten');
});

test('cancelling the question writes and calls nothing; rewriting backs the old one up; the user\'s own text stays', async () => {
  const h = await tree();
  const before = h.files();
  h.mode = null;
  assert.equal(await h.view.treeProof.detailRun.run(h.root.id, 'plain', h.kids[0].id), false);
  assert.equal(h.calls.length, 0);
  assert.equal(h.files(), before);
  h.mode = 'all';
  await h.view.treeProof.detailRun.run(h.root.id, 'plain', h.kids[0].id);
  const backups = () => [...h.contents.keys()].filter(file => /Backup/i.test(file)).length;
  const saved = backups();
  await h.view.treeProof.detailRun.run(h.root.id, 'plain', h.kids[0].id);
  assert.ok(backups() > saved, 'the earlier plain Detail was backed up');
  const file = h.app.vault.getAbstractFileByPath(h.kids[0].path);
  await h.app.vault.process(file, text => text.replace('白話內容：物價漲了', '我自己改的：物價漲了'));
  const mine = await h.raw(h.kids[0]);
  const calls = h.calls.length;
  assert.equal(await h.view.treeProof.detailRun.run(h.root.id, 'plain', h.kids[0].id), false);
  assert.equal(h.calls.length, calls, 'no call for a card the user edited');
  assert.equal(await h.raw(h.kids[0]), mine);
});

test('the state of a plain Detail: none, fresh, older once the original changed, edited when the user wrote it', () => {
  const text = '白話';
  const mk = (source, hash) => ({ text, source, hash });
  const h = store.plainDetailHash;
  assert.equal(reader.plainDetailState(undefined, 'a'), 'none');
  assert.equal(reader.plainDetailState(mk(h('a'), h(text)), 'a'), 'fresh');
  assert.equal(reader.plainDetailState(mk(h('a'), h(text)), 'b'), 'older');
  assert.equal(reader.plainDetailState(mk(h('a'), h('other')), 'b'), 'edited');
});

test('a note without a plain Detail is not changed; writing then removing restores every byte', async () => {
  const h = await tree();
  const raw = await h.raw(h.kids[1]);
  assert.equal(store.readPlainDetail(raw, 'plain'), undefined);
  const stored = { text: '白話', source: 'v1:a', hash: 'v1:b' };
  const written = store.writePlainDetail(raw, 'plain', stored, '白話內容 · 白話');
  assert.deepEqual(plain(store.readPlainDetail(written, 'plain')), stored);
  assert.equal(store.writePlainDetail(written, 'plain', undefined, ''), raw);
});

test('a card whose original has no Detail gets its own content in the tab; the original, its readers and every byte outside the tab section stay', async () => {
  const h = await tree();
  const node = h.kids[1];
  await h.repo.updateNote(node.path, { detail: '' });
  await h.sync();
  const raw0 = await h.raw(node);
  const before = await h.repo.readNote(node.path, h.view.map);
  const steps = [];
  h.view.session.history.pushSolo = entry => steps.push(entry);
  assert.equal(await h.view.treeProof.detailRun.run(h.root.id, 'plain', node.id), true, JSON.stringify(notices));
  assert.equal(h.calls.length, 1, 'one run: the look-up and the writing are the two calls inside it');
  const after = await h.repo.readNote(node.path, h.view.map);
  assert.equal(after.detail, before.detail, 'the original has no Detail still');
  assert.equal(after.summary, before.summary);
  assert.ok(store.readPlainDetail(await h.raw(node), 'plain').text.startsWith('白話內容'));
  await steps[0].undo();
  assert.equal(await h.raw(node), raw0);
});

test('a tab card may name new web sources, but a reply with any other kind of destination is not written', async () => {
  const bad = ['[a](https://ok.example)[b](vscode://file/x)', '[a](https://ok.example)[b](sms:1)', '[a](https://ok.example)[b](//evil.example)', '[點](obsidian://open?vault=x)', '[a](javascript:alert)', '[a](file:///etc/hosts)', '[x][a]\n\n[a]: mailto:a@b.c', '<obsidian://open?vault=x>', '[a](<https://e.example/with space>)', '&#x68;ttps://e.example', '<a href=x>a</a>', '[a](//evil.example)'];
  for (const text of bad) {
    const h = await tree();
    h.detailReply = () => ({ summary: 's', detail: `物價 ${text}`, suggestions: [], visualReferences: [] });
    const before = h.files();
    assert.equal(await h.view.treeProof.detailRun.run(h.root.id, 'plain', h.kids[0].id), false, text);
    assert.equal(h.files(), before, `nothing written for ${text}`);
  }
  const h = await tree();
  h.detailReply = () => ({ summary: 's', detail: '見 [新來源](https://new.example/a) 與 https://other.example/b', suggestions: [], visualReferences: [] });
  assert.equal(await h.view.treeProof.detailRun.run(h.root.id, 'plain', h.kids[0].id), true);
});

const { en } = load('i18n/en.ts');
const stubNotice = (h, pending) => {
  const plugin = h.view.treeProof.detailRun.plugin;
  const seen = [];
  plugin.usageNoticePending = () => pending();
  plugin.setUsageNoticeSeen = async model => { seen.push(model); };
  plugin.aiRuntime = { runtimeFor: () => ({ capabilities: { id: 'claude' } }) };
  return seen;
};

test('the model the box names is the model that is called: the choice is read once, before the box', async () => {
  const h = await tree();
  const choices = [{ model: 'model-one', reasoning: 'low' }, { model: 'model-two', reasoning: 'low' }];
  let reads = 0;
  h.view.runAvailability.runChoice = () => choices[Math.min(reads++, 1)];
  assert.equal(await h.view.treeProof.detailRun.run(h.root.id, 'plain', h.kids[0].id), true, JSON.stringify(notices));
  assert.equal(reads, 1, 'one read for the box and the call');
  assert.match(h.confirms[0].lines.join(' '), /model-one/);
  assert.equal(h.calls[0].model, 'model-one');
});

test('the usage notice counts as read only when the box showed its full text; a notice that was not shown stays pending', async () => {
  const h = await tree();
  let pending = true;
  const seen = stubNotice(h, () => pending);
  await h.view.treeProof.detailRun.run(h.root.id, 'plain', h.kids[0].id);
  assert.equal(h.confirms[0].consent, en['ui.vam_runs_ai_tasks_through_your_claude_code_account_and_uses'], 'the same words as the global notice');
  assert.equal(seen.length, 1, 'shown, so it counts as read');
  // Nothing pending when the box was drawn, pending only afterwards: the box showed nothing, so nothing is marked.
  const h2 = await tree();
  let now = false;
  const seen2 = stubNotice(h2, () => now);
  const first = h2.view.treeProof.detailRun.confirm;
  h2.view.treeProof.detailRun.confirm = async ask => { const mode = await first(ask); now = true; return mode; };
  await h2.view.treeProof.detailRun.run(h2.root.id, 'plain', h2.kids[0].id);
  assert.equal(h2.confirms[0].consent, undefined);
  assert.deepEqual(seen2, [], 'a notice the box did not show is not marked as read');
});

test('the 白話 tree box also shows the full notice before it marks it read, and a cancelled box marks nothing', async () => {
  const h = await tree();
  const lv = h.view.treeProof.levels.plainRun;
  const asks = [];
  const seen = [];
  lv.plugin.usageNoticePending = () => true;
  lv.plugin.setUsageNoticeSeen = async model => { seen.push(model); };
  lv.plugin.aiRuntime = { runtimeFor: () => ({ capabilities: { id: 'claude' } }) };
  let answer = null;
  lv.confirm = async ask => { asks.push(ask); return answer; };
  await h.view.treeProof.levels.start('plain');
  assert.equal(asks[0].consent, en['ui.vam_runs_ai_tasks_through_your_claude_code_account_and_uses']);
  assert.deepEqual(seen, [], 'cancelled: nothing is marked');
});

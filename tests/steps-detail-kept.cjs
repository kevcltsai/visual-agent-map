// H3 handwriting protection through the real note write: every kind of user text x every step. Neutral fixtures only.
// The text functions (compose, canonical form, carried sources) are the ones a research write runs; the AI reply is the fake part.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture, core, obsidian } = require('./support.cjs');

const W = load('ai/note-writeback.ts'), T = load('ai/detail-templates.ts'), C = load('core/steps/task/carry-sources.ts'), RU = load('ai/result-utils.ts');
const { translate } = load('i18n.ts');
const { VisualAgentMapView } = load('main.ts', { obsidian });
const MAP = 'Agent Workspace/Topics/map-a/Map.md';
const START = '<!-- visual-agent-map:detail:start -->', END = '<!-- visual-agent-map:detail:end -->';
const count = (text, part) => text.split(part).length - 1;
const keptHeadings = text => ['en', 'zh-TW'].reduce((n, language) => n + (text.match(new RegExp(`^#+ ${translate(language, 'note.kept_section_title').replace(/[()]/g, '\\$&')}$`, 'gm')) ?? []).length, 0);

async function card(language = 'en') {
  const { repo, app, contents } = fixture(language);
  const map = { id: 'map-a', title: 'map-a', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-a');
  await app.vault.create(MAP, core.serializeMap(map));
  const node = await repo.createNote('Root', 'gpt-6-luna', map, MAP, 'workspace'); map.nodes.push(node);
  const kid = await repo.createNote('Kid', 'gpt-6-luna', map, MAP, 'workspace'); kid.parentId = node.id; map.nodes.push(kid);
  await repo.saveMap(MAP, map);
  const template = T.standardTemplate(language);
  const [first, second] = template.sections.map(section => section.name);
  const log = template.sections.find(section => section.role === 'log').name, sources = template.sections.find(section => section.role === 'sources').name;
  const read = () => repo.readNote(node.path);
  const raw = () => contents.get(node.path);
  const detail = () => { const text = raw(); return text.slice(text.indexOf(START) + START.length, text.indexOf(END)).trim(); };
  const h = { repo, contents, node, read, raw, detail, template, first, second, log, sources, language };
  let run = 0;
  /** One research write as topic-run composes it. */
  h.ai = async (reply, { mode = 'merge', planned = true } = {}) => {
    const before = await read();
    const body = mode === 'top' ? reply : C.carryForwardSources(RU.canonicalDetail(reply, language, template), [], [reply], language, template, { linkOnly: planned });
    const composed = W.composeWriteback({ mode, oldDetail: before.detail, aiDetail: body, summary: `log line ${++run}`, template, language, now: new Date(2026, 11, 7) });
    assert.ok(composed.ok);
    await repo.updateNote(node.path, { detail: composed.detail, aiDetail: { keepDropped: planned && mode === 'merge' } }, { detailTemplate: template, newVisualReferences: true });
    await repo.rebuildDerivedData();
    const after = await read();
    // The view's own undo entry of such a write.
    VisualAgentMapView.prototype.recordNoteWrite.call({ plugin: { repo }, history: { push: entry => { h.entry = entry; } }, updateHistoryButtons() {} }, node.path, before, after, ['detail', 'visualReferences', 'previewSection', 'previewInitialized', 'previewAutoHash', 'detailAiBlocks'], 'x');
  };
  /** The user edits the file itself. */
  h.type = edit => { const now = raw(), at = now.indexOf(START) + START.length, to = now.indexOf(END); contents.set(node.path, `${now.slice(0, at)}\n${edit(now.slice(at, to).trim())}\n${now.slice(to)}`); };
  await repo.updateNote(node.path, { summary: 'SUMMARY-FIELD', prompt: 'PROMPT-FIELD', preview: 'PREVIEW-FIELD' });
  await repo.rebuildDerivedData();
  h.fields = async () => { const note = await read(); const text = raw(); return JSON.parse(JSON.stringify([note.summary, note.prompt, note.previewSection, text.slice(text.indexOf('<!-- visual-agent-map:references:start -->'), text.indexOf('<!-- visual-agent-map:references:end -->'))])); };
  return h;
}
const reply = (h, name) => `### ${h.first}\n\n${name} conclusion.\n\n- ${name} item\n\n### ${h.second}\n\n${name} knowledge.`;

/** `text` is what the user typed, `once` the distinctive parts that must be in the file; `at: "end"` is typed below the update log. */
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
  { name: 'heading alone', text: '#### USER-ONE call back on Friday' },
  { name: 'fence with "## " lines', text: '```md\n## USER-ONE\n\n## USER-TWO\n```' },
  { name: 'text beside a comment', text: '<!-- a --> USER-ONE a sentence <!-- b -->' },
  { name: 'duplicate paragraph', text: 'USER-ONE twice.\n\nUSER-ONE twice.', kept: 'USER-ONE twice.', typed: 2 }
];
for (const kind of KINDS) {
  kind.once = [...new Set(kind.text.match(/USER-[A-Z]+/g))];
  kind.kept ??= kind.text;
}
const type = (h, kind) => h.type(old => {
  if (kind.at === 'end' || !old) return `${old}\n\n${kind.text}`.trim();
  const heading = old.indexOf(`### ${h.second}`);
  return heading < 0 ? `${old}\n\n${kind.text}` : `${old.slice(0, heading)}${kind.text}\n\n${old.slice(heading)}`;
});

for (const language of ['en', 'zh-TW']) for (const ledger of [true, false]) for (const kind of KINDS) {
  const title = `${kind.name}, ${language}, ${ledger ? 'typed into an AI note' : 'a note without a ledger'}`;
  const start = async () => {
    const h = await card(language);
    if (ledger) await h.ai(reply(h, 'AI-ZERO'));
    type(h, kind);
    const fields = await h.fields();
    h.check = async (step, { times = 1, verbatim = true } = {}) => {
      const text = h.raw(), context = `${step}\n${text}`;
      for (const part of kind.once) assert.equal(count(text, part), times, `${part} at: ${context}`);
      if (verbatim) assert.ok(h.detail().includes(kind.kept), `as typed, inside Detail, at: ${context}`);
      assert.ok(keptHeadings(text) <= 1, `one kept heading at: ${context}`);
      assert.deepEqual(await h.fields(), fields, `other fields at: ${context}`);
    };
    return h;
  };
  test(`matrix: merge, plain write, merge, undo, redo, top, merge: ${title}`, async () => {
    const h = await start();
    await h.ai(reply(h, 'AI-ONE'));
    await h.check('planned merge');
    assert.equal(keptHeadings(h.detail()), 1);
    await h.repo.updateNote(h.node.path, { status: 'completed' });
    await h.repo.rebuildDerivedData();
    await h.check('a write that leaves Detail alone');
    const first = h.detail();
    await h.ai(reply(h, 'AI-TWO'));
    await h.check('second planned merge');
    const second = h.detail(), { entry } = h;
    if (ledger) assert.equal(count(second, 'AI-ONE'), 0, second);
    await entry.undo();
    await h.check('undo');
    assert.equal(h.detail(), first);
    await entry.redo();
    await h.check('redo');
    assert.equal(h.detail(), second);
    await h.ai(`### ${h.first}\n\nTOP-FINDING[^1]\n\n[^1]: TOP-SOURCE https://example.test/t`, { mode: 'top', planned: false });
    await h.check('top update');
    const heading = h.detail().search(/^### (Kept from|保留自)/m);
    for (const part of ['TOP-FINDING', 'TOP-SOURCE']) assert.ok(h.detail().indexOf(part) < heading, `${part} is in front of the kept part\n${h.detail()}`);
    await h.ai(reply(h, 'AI-THREE'));
    await h.check('planned merge after the top update');
    assert.equal(/TOP-(?:FINDING|SOURCE)/.test(h.detail()), false, `AI text is not kept\n${h.detail()}`);
    await h.ai(reply(h, 'AI-FOUR'), { planned: false });
    await h.check('an unplanned merge carries the kept part');
  });
  test(`matrix: top update first, then a planned merge: ${title}`, async () => {
    const h = await start();
    await h.ai(`### ${h.first}\n\n- TOP-ITEM\n\n### ${h.sources}\n\n- [s](https://example.test/s)`, { mode: 'top', planned: false });
    await h.check('top update', { times: kind.typed ?? 1 });
    await h.ai(reply(h, 'AI-ONE'));
    await h.check('planned merge');
    assert.equal(h.detail().includes('TOP-ITEM'), false, h.detail());
  });
}

// ---- the review's own inputs ----
test('R3-1: callouts titled like a field of the plugin, with text around them, stay where the user text goes and change no field', async () => {
  for (const [language, title] of [['zh-TW', '提示'], ['en', 'Prompt'], ['en', 'Preview']]) {
    const h = await card(language), fields = await h.fields();
    h.type(() => `Before, mine.\n\n> [!info] ${title}\n> CALLOUT-TEXT\n\nAfter, mine.`);
    await h.ai('AI one');
    await h.repo.updateNote(h.node.path, { status: 'completed' });
    assert.ok(h.detail().includes(`Before, mine.\n\n> [!info] ${title}\n> CALLOUT-TEXT\n\nAfter, mine.`), h.raw());
    assert.equal(count(h.raw(), 'CALLOUT-TEXT'), 1);
    assert.deepEqual(await h.fields(), fields);
  }
});
test('R3-2: text, a table and a footnote definition typed below the update log are kept', async () => {
  const h = await card('zh-TW');
  await h.ai(`### ${h.first}\n\nAI 結論。`, { planned: false });
  h.type(old => `${old}\n\n我的備註第一段。\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n[^9]: 我的註腳說明，沒有連結`);
  await h.ai(`### ${h.first}\n\nAI 重寫。`);
  for (const part of ['我的備註第一段。', '| a | b |\n|---|---|\n| 1 | 2 |', '[^9]: 我的註腳說明，沒有連結']) assert.equal(count(h.detail(), part), 1, part);
});
test('text typed below a folded update log (the log quotes it) is in the file once after every run', async () => {
  const h = await card();
  h.template.sections.find(section => section.role === 'log').name = 'Research notes';
  await h.ai(reply(h, 'AI-ZERO'));
  h.type(old => `${old}\n\nUSER-ONE below.\n\n- USER-TWO`);
  for (const [name, options] of [['AI-ONE'], ['AI-TWO'], ['AI-THREE', { planned: false }], ['AI-FOUR']]) {
    await h.ai(reply(h, name), options);
    for (const part of ['USER-ONE below.', '- USER-TWO']) assert.equal(count(h.raw(), part), 1, `${part} after ${name}\n${h.raw()}`);
  }
  await h.repo.updateNote(h.node.path, { detail: 'No log any more.', aiDetail: { keepDropped: true } });
  for (const part of ['USER-ONE below.', '- USER-TWO']) assert.equal(count(h.raw(), part), 1, `${part} without the log\n${h.raw()}`);
});
test('R3-3: a list item of the user stays the user\'s after the app added an item to the same list', async () => {
  const h = await card('zh-TW');
  h.type(() => `### ${h.first}\n\n舊結論。\n\n### ${h.sources}\n\n- 朋友口頭說明：可談到三年`);
  await h.ai(`### ${h.first}\n\n新結論。\n\n### ${h.sources}\n\n- [報告](https://a.example/r)`, { mode: 'top', planned: false });
  assert.match(h.detail(), /- 朋友口頭說明：可談到三年\n- \[報告\]/, 'one list now');
  await h.ai(`### ${h.first}\n\n重寫結論。\n\n### ${h.sources}\n\n- [報告](https://a.example/r)`);
  assert.equal(count(h.raw(), '朋友口頭說明：可談到三年'), 1, h.raw());
});
test('R3-4: a heading with nothing under it and a sentence between comments are kept', async () => {
  const h = await card('zh-TW');
  h.type(() => '<!-- a --> 我寫的重要句子 <!-- b -->\n\n#### 待辦：週五回電\n\n#### 另一個只有標題');
  await h.ai(`### ${h.first}\n\nAI 重寫。`);
  for (const part of ['<!-- a --> 我寫的重要句子 <!-- b -->', '#### 待辦：週五回電', '#### 另一個只有標題']) assert.equal(count(h.detail(), part), 1, part);
});
test('R3-6: the references block is no kept text; a second run can be undone and redone after a rebuild', async () => {
  const h = await card('zh-TW');
  h.type(() => '手寫一。');
  await h.ai('AI 一');
  const first = h.detail();
  await h.ai('AI 二');
  const second = h.detail(), { entry } = h;
  await entry.undo();
  await h.repo.rebuildDerivedData();
  assert.equal(h.detail(), first);
  await entry.redo();
  assert.equal(h.detail(), second);
  assert.equal(count(h.raw(), 'visual-agent-map:references:start'), 1);
  assert.equal(h.detail().includes('references:start'), false);
});

test('AI lines do not pile up over three planned runs', async () => {
  const h = await card();
  h.type(() => 'Mine, plain.');
  const sizes = [];
  for (const name of ['AI-ONE', 'AI-TWO', 'AI-THREE']) {
    await h.ai(reply(h, name));
    const text = h.detail();
    for (const other of ['AI-ONE', 'AI-TWO', 'AI-THREE']) assert.equal(text.includes(other), other === name, `${other} after ${name}\n${text}`);
    sizes.push(text.split('\n').filter(line => line.trim()).length);
  }
  assert.deepEqual(sizes.map(size => size - sizes[0]), [0, 1, 2], 'one update-log line for each run, nothing else');
});

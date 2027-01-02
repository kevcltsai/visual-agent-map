// A summary an AI wrote may name a web page's tags. In a note they must read as words: a live one hides what follows it. Every place
// where the program writes what an AI said is driven once (the drivers of steps-ai-writes); wherever the words land in a summary,
// a preview or a line of the update log, no tag of them is live.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const support = require('./support.cjs');
const { load } = support;
const list = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'scripts/ai-writes.json'), 'utf8'));

const SAID = 'Pages use <script> and <iframe> zq <!-- zq </textarea> tail.';
/** A proofread and 核對 refuse a change that brings a new tag: nothing of it is written. */
const REFUSES = new Set(['proof-summary', 'proof-detail', 'check-card', 'check-note']);
/** Read here on its own, not with the product's reading. */
const LIVE = /<(?:script|iframe|!--(?!\s*visual-agent-map)|\/textarea)/;

let vaults = [], own = new Set();
const { fixture } = support;
support.fixture = (...args) => {
  const made = fixture(...args), set = made.contents.set.bind(made.contents);
  made.contents.set = (file, text) => {
    if (String(text).includes('zq')) {
      const from = new Error().stack.split('\n').find(line => /evalmachine|support-ai-writes/.test(line)) ?? '';
      if (!from.includes('evalmachine')) own.add(text);
    }
    set(file, text);
    return made.contents;
  };
  vaults.push(made.contents);
  return made;
};
Error.stackTraceLimit = 100;
const { drivers } = require('./support-ai-writes.cjs');

/** The lines of a note that show a summary: its section, the preview callout and the update log. */
function summaryLines(note) {
  const out = [];
  let heading = '', preview = false, log = false;
  for (const line of note.replace(/^---\n[\s\S]*?\n---\n/, '').split('\n')) {
    const title = /^(#{1,6}) (.*)$/.exec(line);
    if (title) {
      heading = title[2].trim();
      log = /^(?:Update log|Research notes|更新紀錄|研究紀錄)$/.test(heading);
    }
    const callout = /^> \[!(\w+|vam-book)\][+-]? (.*)$/.exec(line);
    if (callout) preview = /^(?:Preview|預覽)$/.test(callout[2].trim()), log ||= /^(?:Update log|Research notes|更新紀錄|研究紀錄)$/.test(callout[2].trim());
    else if (!line.startsWith('>')) preview = false;
    if (heading === 'Current Summary' || heading === '目前摘要' || preview || log) out.push(line);
  }
  return out;
}

for (const { id } of list.entries.filter(row => drivers[row.id]))
  test(`a tag an AI names stays a word in the summary: ${id}`, async () => {
    vaults = [];
    own = new Set();
    const run = drivers[id]({ support, load, text: SAID });
    await (REFUSES.has(id) ? assert.rejects(run) : run);
    for (let i = 0; i < 3; i++) await new Promise(done => setImmediate(done));
    for (const [file, text] of vaults.flatMap(held => [...held]))
      if (typeof text === 'string' && !own.has(text) && file.endsWith('.md'))
        for (const line of summaryLines(text)) assert.doesNotMatch(line, LIVE, `${file}: ${line}`);
  });

const { summaryAsText } = load('ai/markdown-neutralize.ts');
const Z = '\u200b';
const DAY = new Date('2027-01-02T00:00:00Z');

test('what reads as text, what stays as it was', () => {
  assert.equal(summaryAsText('Load with <script>, style with <STYLE> and </style>.'), `Load with <${Z}script>, style with <${Z}STYLE> and <${Z}/style>.`);
  assert.equal(summaryAsText('<!-- a <title> <div class="x"> <% x %>'), `<${Z}!-- a <${Z}title> <${Z}div class="x"> <${Z}% x %>`);
  for (const kept of ['a < b, x<<2, <3', 'E = mc<sup>2</sup><br />', 'see <https://e.org/a>', '[a](<my note.md>)']) assert.equal(summaryAsText(kept), kept);
  assert.equal(summaryAsText('My <div> stays <iframe>', 'My <div> stays'), `My <div> stays <${Z}iframe>`);
  const once = summaryAsText(SAID);
  assert.equal(summaryAsText(once), once);
});

test('the update log line of a research that merges or rewrites', () => {
  const { composeWriteback } = load('ai/note-writeback.ts'), { standardTemplate } = load('ai/detail-templates.ts');
  for (const mode of ['merge', 'fresh', 'top']) {
    const done = composeWriteback({ mode, oldDetail: '### Key insights\n\nOld.', aiDetail: '### Key insights\n\nNew.', summary: SAID, changes: 'was <iframe>', template: standardTemplate('en'), language: 'en', now: DAY });
    assert.ok(done.ok, done.reason);
    assert.doesNotMatch(done.detail, LIVE, mode);
  }
});

test('the note on disk: a card an AI writes, and the map still reads the words', async () => {
  const { repo, contents } = support.fixture('en'), { path: at } = await support.topicNote(repo, 'Pages');
  await repo.updateNote(at, { summary: SAID, aiDetail: 'rewrite', detail: '### Key insights\n\nA.' });
  assert.doesNotMatch(contents.get(at).replace(/^---\n[\s\S]*?\n---\n/, ''), LIVE);
  assert.equal((await repo.readNote(at)).summary.replaceAll(Z, ''), SAID);
  // The user's own typing is left as typed.
  await repo.updateNote(at, { summary: SAID });
  assert.equal((await repo.readNote(at)).summary, SAID);
});

// A new card the chat adds gets its summary with the note's first write, not through the card's write.
test('a tag an AI names stays a word in the summary: a card the chat adds', async () => {
  const { turnWorld, SLEEP, applyReply } = require('./support-chat-turns.cjs');
  vaults = [];
  const h = await turnWorld(SLEEP);
  const [line] = await applyReply(h, [{ kind: 'add_child', parentId: h.ids.a, title: 'Tags', summary: SAID }]);
  assert.equal(line.status, 'done', JSON.stringify(line));
  const [, note] = [...vaults.at(-1)].find(([file]) => file.endsWith('/Tags.md'));
  assert.ok(note.includes('zq'), note);
  for (const text of summaryLines(note)) assert.doesNotMatch(text, LIVE, text);
});

// The next run hears the same words without the zero-width space: that is no change of the conclusion for the update log.
test('a saved tag and the same tag in a new reply are the same words', () => {
  const { conclusionBase, summaryChanges } = load('core/conclusion-base.ts');
  const said = 'Pages use <script> to load, and <!-- marks a note.';
  const saved = summaryAsText(said), base = conclusionBase(saved);
  assert.deepEqual(JSON.parse(JSON.stringify(summaryChanges(base, { statements: new Map(), detail: [] }, { now: said, reply: said, detail: '' }))), []);
});

// A card broken before: its summary was the AI's, so a new one that names the same tag is no reason to keep it live.
test('a summary that was already broken does not keep its tag when the AI writes it again', async () => {
  const { repo, contents } = support.fixture('en'), { path: at } = await support.topicNote(repo, 'Old');
  const { summaryTextHash } = load('core/detail-ai-hash.ts');
  await repo.updateNote(at, { summary: 'Load with <script>.' });
  contents.set(at, contents.get(at).replace(/^summary-text-hash:.*\n/m, '').replace(/^---\n/, `---\nsummary-text-hash: ${summaryTextHash('Load with <script>.')}\n`));
  await repo.updateNote(at, { summary: 'Pages load with <script> first.', aiDetail: 'rewrite', detail: '### Key insights\n\nA.' });
  for (const line of summaryLines(contents.get(at))) assert.doesNotMatch(line, LIVE);
  // A fold hides what follows it as well.
  assert.equal(summaryAsText('Use <details> to fold.'), `Use <${Z}details> to fold.`);
  // The user's own tag stays, also in an AI's new words around it.
  await repo.updateNote(at, { summary: 'My <iframe> note.' });
  await repo.updateNote(at, { summary: 'My <iframe> note, checked.', aiDetail: 'follow-up' });
  assert.equal((await repo.readNote(at)).summary, 'My <iframe> note, checked.');
});

test('a tag an AI names stays a word: selected words of a summary an AI rewrites', () => {
  const { makeAnnotation, batchTargets, planBatch, applyChanges } = load('experiences/markdown-context/annotations/model.ts');
  const doc = '# A\n\n## Current Summary\n\nShort line.\n\n## Detail\n\nBody.\n';
  const at = doc.indexOf('Short line.');
  const note = makeAnnotation(doc, at, at + 'Short line.'.length, 'name the tag', 'a1', 1);
  const targets = batchTargets(doc, [note]);
  const out = planBatch(doc, targets, [{ target: targets[0].id, status: 'ok', replacement: SAID }], () => ({ from: targets[0].from, to: targets[0].to }), undefined, new Set(['<script>', '<iframe>']));
  const next = applyChanges(doc, out.changes);
  assert.ok(next.includes('zq'), JSON.stringify(out));
  for (const line of summaryLines(next)) assert.doesNotMatch(line, LIVE);
});

test('a tag an AI names stays a word: the chat edits the summary in the note file', async () => {
  const { turnWorld, SLEEP, applyReply, topicBaseline } = require('./support-chat-turns.cjs');
  const h = await turnWorld(SLEEP), { path: at } = h.node('a');
  await h.repo.updateNote(at, { summary: 'Rest is short.' });
  await h.write.hydrate();
  const [line] = await applyReply(h, [{ kind: 'edit_md_file', path: at, find: '## Current Summary\n\nRest is short.', replace: '## Current Summary\n\n' + SAID }], { [at]: load('core/map-chat-context.ts').contentHash(await h.app.vault.read(h.app.vault.getAbstractFileByPath(at))) }, undefined, topicBaseline(h), { message: 'Say <script> and <iframe> there.' });
  assert.equal(line.status, 'done', JSON.stringify(line));
  const text = await h.app.vault.read(h.app.vault.getAbstractFileByPath(at));
  assert.ok(text.includes('zq'), text);
  for (const said of summaryLines(text)) assert.doesNotMatch(said, LIVE, said);
});

// Entries with no driver, and where their words are tried instead. The first group saves a card through `aiPatchAsText`, which
// the test of the note on disk drives; a new entry without a driver has to be named here.
test('every place an AI writes is tried above or named here', () => {
  const byCardWrite = ['research-summary', 'research-preview', 'points', 'parents', 'expand', 'integrate', 'merge-new', 'combine', 'chat-edit', 'chat-card', 'question-tree', 'chat-map'];
  const own = ['chat-file-edit', 'annotation'];
  // These write no summary: a card's body, its title, and a file that is no card.
  const noSummary = ['research-detail', 'title-apply', 'chat-new-file'];
  assert.deepEqual(list.entries.map(row => row.id).filter(id => !drivers[id] && ![...byCardWrite, ...own, ...noSummary].includes(id)), []);
});

test('an edit of part of a line leaves the user\'s tag in the rest of it', async () => {
  const { turnWorld, SLEEP, applyReply, topicBaseline } = require('./support-chat-turns.cjs');
  const h = await turnWorld(SLEEP), { path: at } = h.node('a');
  await h.repo.updateNote(at, { summary: 'My <iframe> map has a tpyo.' });
  await h.write.hydrate();
  const read = () => h.app.vault.read(h.app.vault.getAbstractFileByPath(at));
  const { contentHash } = load('core/map-chat-context.ts');
  const [line] = await applyReply(h, [{ kind: 'edit_md_file', path: at, find: '## Current Summary\n\nMy <iframe> map has a tpyo.', replace: '## Current Summary\n\nMy <iframe> map has a typo <script> tail.' }], { [at]: contentHash(await read()) }, undefined, topicBaseline(h), { message: 'Fix it.' });
  assert.equal(line.status, 'done', JSON.stringify(line));
  assert.ok((await read()).includes(`My <iframe> map has a typo <${Z}script> tail.`), await read());
});

test('a preview typed into the file, and one written back as it is, are not changed', async () => {
  const { repo, contents } = support.fixture('en'), { path: at } = await support.topicNote(repo, 'Pre');
  await repo.updateNote(at, { summary: 'Short.', aiDetail: 'rewrite', detail: '### Key insights\n\nA.' });
  const typed = 'See <iframe src="https://e.org"> here.';
  contents.set(at, contents.get(at).replace(/^> \[!info\]- Preview\n> .*$/m, () => `> [!info]- Preview\n> ${typed}`));
  const { preview } = await repo.readNote(at);
  assert.equal(preview, typed);
  await repo.updateNote(at, { previewSection: preview, aiDetail: 'follow-up' });
  assert.equal((await repo.readNote(at)).preview, typed);
  await repo.updateNote(at, { previewSection: `${typed} Checked.`, aiDetail: 'follow-up' });
  assert.equal((await repo.readNote(at)).preview, `${typed} Checked.`);
});

test('a card joined from a broken one does not get its live tag', async () => {
  const { aiPatchAsText } = load('core/ai-patch-text.ts'), { summaryTextHash } = load('core/detail-ai-hash.ts');
  const said = 'Load with <script>.';
  const broken = { title: 'A', summary: said, detail: '', summaryTextHash: summaryTextHash(said), status: 'completed' };
  const next = aiPatchAsText({ summary: said, madeFrom: [broken] }, () => ({ summary: '', detail: '' }));
  assert.equal(next.summary, `Load with <${Z}script>.`);
});

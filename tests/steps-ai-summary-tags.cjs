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

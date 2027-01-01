// Every place where the program writes what an AI said (scripts/ai-writes.json) is driven once with words a plugin would run: in every
// file they stand as text. And the record of who wrote a text is of the text that was saved.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const support = require('./support.cjs');
const { load } = support;
const root = path.join(__dirname, '..');
const list = JSON.parse(fs.readFileSync(path.join(root, 'scripts/ai-writes.json'), 'utf8'));

const WORDS = {
  text: 'See `$= dv.zq` and `= this.zq` and <% tp.zq %> here.',
  long: '### Key insights\n\nSee `$= dv.zq` and `= this.zq` and <% tp.zq %> here.\n\n```dataviewjs\ndv.zq\n```',
  title: 'See `$= dv.zq` `= this.zq` <% tp.zq %>'
};
/** Read here on its own, not with the product's reading. */
const RUNS = /(?<!\\)`\s*\$?=\s*(?:dv|this)\.zq|<%[^%]*zq|(?:```|~~~)\s*dataviewjs\s+dv\.zq/;

// The drivers' helpers take `fixture` when they load, so it is wrapped once: what it makes, and the texts the driver itself put there.
let vaults = [], own = new Set();
const { fixture } = support;
support.fixture = (...args) => {
  const made = fixture(...args), set = made.contents.set.bind(made.contents);
  made.contents.set = (file, text) => {
    if (String(text).includes('.zq')) {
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

/** Every file the vaults of a driver hold at the end, its path with it, without what the driver itself put there. */
async function filesAfter(id, what) {
  vaults = [];
  own = new Set();
  const got = await drivers[id]({ support, load, text: WORDS[what] });
  for (let i = 0; i < 3; i++) await new Promise(done => setImmediate(done));
  const files = vaults.flatMap(held => [...held]).filter(([, text]) => typeof text === 'string' && !own.has(text));
  return { got, files: files.map(([file, text]) => `${file}\n${text}`) };
}

for (const { id, what } of list.entries.filter(row => drivers[row.id]))
  test(`what an AI says is written as text: ${id}`, async () => {
    const { got, files } = await filesAfter(id, what), said = files.filter(text => text.includes('.zq'));
    if (got?.refused) return assert.deepEqual(said, []);
    assert.ok(said.length, 'the words were written somewhere');
    for (const text of said) assert.equal(RUNS.exec(text)?.[0], undefined, text.split('\n')[0]);
  });

test('every driver has its line in the list', () => {
  const ids = new Set(list.entries.map(row => row.id));
  assert.deepEqual(Object.keys(drivers).filter(id => !ids.has(id)), []);
});

test('scripts/check-ai-writes.mjs names a file that writes and is not listed, one more write, and a line that does not say whose words they are', async () => {
  const { problemsOf, writesIn } = await import('../scripts/check-ai-writes.mjs');
  const row = { id: 'a', name: 'a', file: 'a.ts', what: 'text' }, text = { 'a.ts': 'repo.updateNote(path, patch);', 'b.ts': '// repo.updateNote(x)\nconst a = 1;' };
  const say = (files, more = {}) => problemsOf({ entries: [row], files }, Object.keys({ ...text, ...more }), file => ({ ...text, ...more })[file]).join('\n');
  assert.equal(say({ 'a.ts': { writes: 1, ai: true } }), '');
  assert.match(say({ 'a.ts': { writes: 1, ai: true } }, { 'c.ts': 'await this.app.vault.process(file, f);' }), /c\.ts: writes once and is not listed/);
  assert.match(say({ 'a.ts': { writes: 1, ai: true } }, { 'a.ts': 'r.updateNote(a, b); r.createNote(c);' }), /a\.ts: writes 2 times, the list says 1/);
  assert.match(say({ 'a.ts': { writes: 1 } }), /whose words/);
  assert.match(say({ 'a.ts': { writes: 1, ai: true }, 'gone.ts': { writes: 1, ai: true } }), /gone\.ts: is listed and does not exist/);
  assert.equal(writesIn('app.vault.create(a, b); editor.replaceRange(a, b); view.dispatch({ changes });'), 3);
});

const CODE = 'Heat `= this.zq` rises.';
async function card() {
  const h = support.fixture(), map = await h.repo.createMap('Writes');
  const node = await h.repo.createNote('Card', '', await h.repo.readMap(map), map);
  return { h, path: node.path };
}

test('a note an AI wrote counts as the AI\'s in the words that were saved', async () => {
  const { h, path: note } = await card(), { summaryOwner, summaryTextHash, detailAiHash } = load('core/detail-ai-hash.ts');
  await h.repo.updateNote(note, { summary: CODE, summaryTextHash: summaryTextHash(CODE), detail: `### Key insights\n\n${CODE}`, aiDetail: 'result' });
  const saved = await h.repo.readNote(note);
  assert.ok(!RUNS.test(saved.summary) && !RUNS.test(saved.detail));
  assert.equal(summaryOwner(saved), 'ai');
  assert.equal(saved.detailAiHash, detailAiHash(saved.detail));
  await h.repo.updateNote(note, { summary: 'My own words.' });
  assert.notEqual(summaryOwner(await h.repo.readNote(note)), 'ai');
});

test('the user\'s own code stays when they type it and when an AI writes the card again around it', async () => {
  const { h, path: note } = await card();
  await h.repo.updateNote(note, { summary: CODE });
  assert.ok(h.contents.get(note).includes(CODE));
  await h.repo.updateNote(note, { summary: `${CODE} And \`= this.zqtwo\`.`, aiDetail: 'result' });
  const saved = await h.repo.readNote(note);
  assert.ok(saved.summary.startsWith(CODE));
  assert.ok(!saved.summary.includes('`= this.zqtwo`') && saved.summary.includes('= this.zqtwo`'));
});

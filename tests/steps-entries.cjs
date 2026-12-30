// scripts/check-entries.mjs: an entry nobody listed, a call that goes round the shared start, and a difference without a reason stop the lint.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const loaded = Promise.all([import('../scripts/check-entries.mjs'), import('../scripts/check-quiet-limits.mjs')]);

async function world() {
  const [{ findEntryProblems }, { productFiles }] = await loaded;
  const list = JSON.parse(fs.readFileSync(path.join(root, 'scripts/entries.json'), 'utf8'));
  const { files } = productFiles();
  return { list, files, find: more => findEntryProblems({ list, files, exists: file => fs.existsSync(path.join(root, file)), ...more }) };
}
const edit = (files, name, from, to) => { const code = files.get(name); assert.ok(code.includes(from), `${name}: ${from}`); files.set(name, code.replace(from, to)); };
const quick = list => list.functions.find(item => item.start?.runBriefs);

test('the program as it is has nothing unlisted', async () => {
  assert.deepEqual((await world()).find(), []);
});

test('a new card action, chat action or command that is not listed is named', async () => {
  const h = await world();
  edit(h.files, 'experiences/visual-map/card-actions.ts', '  | "ai"\n', '  | "ai"\n  | "research-now"\n');
  edit(h.files, 'core/steps/map-chat/step.ts', '  "research_standard",\n', '  "research_standard",\n  "research_again",\n');
  edit(h.files, 'main.ts', 'this.addLocalizedCommand("open-map"', 'this.addLocalizedCommand("research-map", "ui.command_open_map", () => {});\n    this.addLocalizedCommand("open-map"');
  const said = h.find().join('\n');
  for (const entry of ['card:research-now', 'chat:research_again', 'command:research-map']) assert.ok(said.includes(`"${entry}" is new`), entry);
});

test('a call that goes round the shared start is named with its file', async () => {
  const h = await world();
  h.files.set('experiences/visual-map/my-button.ts', 'export const press = (all, ids) => all.runBriefs(ids);\n');
  const [said, ...more] = h.find();
  assert.equal(more.length, 0);
  assert.match(said, /my-button\.ts calls runBriefs\(\) itself/);
});

test('a difference needs one of the three kinds and a reason, the owner\'s also his words', async () => {
  for (const [differs, wrong] of [
    [{ entry: '再研究', kind: 'easier', why: 'it was easier to build that way' }, /may differ only as/],
    [{ entry: '再研究', kind: 'scope', why: '' }, /why "再研究" differs/],
    [{ entry: '再研究', kind: 'owner', why: 'he wanted it to be like this' }, /needs his words/],
    [{ entry: '再研究', kind: 'owner', why: 'he wanted it to be like this', said: 'Kevin chose it 2026-12-23' }, /needs his words/],
    [{ entry: 'nowhere', kind: 'scope', why: 'several cards at once here' }, /none of its entries/]
  ]) {
    const h = await world();
    quick(h.list).differs = [differs];
    const said = h.find();
    assert.equal(said.length, 1, said.join('\n'));
    assert.match(said[0], wrong);
  }
});

test('the list of old differences only gets shorter', async () => {
  const h = await world();
  const before = structuredClone(h.list);
  before.old.pop();
  assert.match(h.find({ before }).join(), /takes nothing new/);
  assert.deepEqual(h.find({ before: h.list }), []);
});

test('a difference put off to a release stops that release until it is made the same', async () => {
  const h = await world();
  h.list.old = [{ function: h.list.functions[0].name, what: 'Put off.', until: '0.42.0' }];
  assert.deepEqual(h.find({ version: '0.41.10' }), []);
  for (const version of ['0.42.0', '0.100.0', '1.0.0']) assert.match(h.find({ version }).join(), /was to be made the same by 0\.42\.0/, version);
});
